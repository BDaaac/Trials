// Ход дела целиком на подставных участниках: квота не тратится, CLI не запускаются.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { AskResult, AskSpec, Agents } from '../src/core/agents.ts';
import type { FailureKind } from '../src/core/adapters.ts';
import { CaseRun, type Lab } from '../src/core/case.ts';
import type { ProviderId } from '../src/core/events.ts';
import { Journal } from '../src/core/journal.ts';
import type { SandboxRun } from '../src/core/sandbox.ts';
import type { CaseRequest } from '../src/shared/api.ts';
import { buildView } from '../src/shared/view.ts';
import { reportMarkdown } from '../src/core/report.ts';
import { doingOf } from '../src/ui/screens/work/facts.ts';

const tmp = mkdtempSync(join(tmpdir(), 'court-case-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const SOURCE = `def send(task, post, new_id):
    # Запрос может выполниться до потери ответа.
    for attempt in range(2):
        key = new_id()
        try:
            return post(task, key)
        except TimeoutError:
            pass
    raise TimeoutError
`;
let repoNo = 0;
function repo(): string {
  const dir = join(tmp, `repo${++repoNo}`);
  mkdirSync(dir);
  writeFileSync(join(dir, 'retry.py'), SOURCE);
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: dir });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'x');
  return dir;
}

const finding = (over = {}) => ({
  title: 'Двойная отправка', speech: 'Повтор создаёт новый ключ!', file: 'retry.py', line: 4, quote: 'key = new_id()',
  trigger: 'Ответ потерян', expected: 'Один ключ', expected_source: 'Комментарий', observed: 'Новый ключ для повтора',
  consequence: 'Две операции', falsifier: 'Сервер отсекает повторы', severity: 'high', ...over,
});
const FIX = [{ file: 'retry.py', old: '    for attempt in range(2):\n        key = new_id()', new: '    key = new_id()\n    for attempt in range(2):' }];

type Script = (step: string, p: ProviderId, s: AskSpec, n: number) => unknown | { fail: FailureKind };
const isFail = (v: unknown): v is { fail: FailureKind } => typeof v === 'object' && v !== null && 'fail' in v;

const HAPPY: Script = (step, p) => {
  switch (step) {
    case 'investigate':
      return { summary: '', findings: p === 'agy' ? [] : p === 'claude' ? [finding()] : [
        finding({ title: 'Двойная отправка запроса', observed: 'Новый ключ для повтора' }),
        finding({ title: 'Задача теряется', quote: 'raise TimeoutError', line: 9, observed: 'Исключение без записи', severity: 'medium' }),
        finding({ title: 'Выдумка', quote: 'delete_everything()' }),
      ] };
    case 'cross':
      return { replies: [
        { claim: 'F01', verdict: 'confirmed', speech: 'Вижу то же.', reason: 'Да', quote_file: '', quote: '' },
        { claim: 'F02', verdict: 'refuted', speech: 'Исключение поднимается наверх.', reason: 'raise', quote_file: 'retry.py', quote: 'raise TimeoutError' },
      ].filter((r) => (p === 'claude' ? r.claim !== 'F01' : p === 'codex' ? r.claim !== 'F02' : true)) };
    case 'rebuttal':
      return { answers: [{ claim: 'F02', stance: 'concede', speech: 'Согласен, снимаю.', reason: '' }] };
    case 'repro':
      return { tests: [{ claim: 'F01', possible: true, code: 'from retry import send', speech: 'Опыт готов.', why: '' }] };
    case 'relevance':
      return { reviews: [{ claim: 'F01', relevant: true, reason: 'Тот же путь.' }] };
    case 'patch':
      return { patches: [{ claim: 'F01', speech: 'Готово.', explanation: 'Ключ один.', edits: FIX }] };
    case 'review':
      return { reviews: [{ claim: 'F01', approved: true, speech: 'Согласен.', reason: '' }] };
    default:
      throw new Error(step);
  }
};

function fakeAgents(script: Script) {
  const calls: string[] = [];
  const agents: Agents = {
    start(s) {
      const n = Number(s.dir.split(/[\\/]/).at(-1));
      const step = s.dir.split(/[\\/]/).at(-2)!.replace(`-${s.provider}`, '');
      calls.push(`${step}:${s.provider}`);
      mkdirSync(s.dir, { recursive: true });
      writeFileSync(join(s.dir, 'stdout.jsonl'), '');
      const a = script(step, s.provider, s, n);
      const outcome: AskResult['outcome'] = isFail(a) ? { ok: false, kind: a.fail, detail: 'проверка' } : { ok: true, output: a };
      writeFileSync(join(s.dir, 'fake.json'), JSON.stringify(outcome));
      return { done: Promise.resolve({ outcome, state: null }), stop() {} };
    },
    async recover(s) {
      const f = join(s.dir, 'fake.json');
      if (existsSync(f)) return { outcome: JSON.parse(readFileSync(f, 'utf8')), state: null };
      return existsSync(join(s.dir, 'stdout.jsonl')) ? { outcome: { ok: false, kind: 'INTERRUPTED', detail: '' }, state: null } : null;
    },
  };
  return { agents, calls };
}

/** Песочница, которая судит по содержимому: новый ключ внутри цикла — ошибка. */
function fakeLab(ok = true) {
  const runs: SandboxRun[] = [];
  const lab: Lab = {
    status: async () => (ok ? { ok: true, version: '29' } : { ok: false, reason: 'DAEMON_OFF', detail: 'Docker установлен, но не запущен.' }),
    imageId: async () => 'sha256:x',
    pullBase: async () => 'sha256:x',
    prepareDeps: async () => ({ image: 'sha256:x', cached: true }),
    async run(r) {
      runs.push(r);
      const broken = r.files.get('retry.py')!.toString().includes('range(2):\n        key = new_id()');
      const probe = [...r.files].find(([f]) => f.startsWith('court_'))![1].toString();
      const row = probe.includes('BROKEN') ? { name: 't', status: 'error', message: 'ImportError' }
        : broken ? { name: 't', status: 'failed', message: 'COURT F01: ожидалось 1 операция, получено 2 операции' } : { name: 't', status: 'passed', message: '' };
      return {
        trouble: null, detail: '', code: row.status === 'passed' ? 0 : 1, log: 'COURT_STEP Запрос принят с ключом A\nшум\nCOURT_STEP Ответ потерян', ms: 5,
        out: new Map([['report.json', Buffer.from(JSON.stringify([row]))]]),
      };
    },
  };
  return { lab, runs };
}

const request = (r: string, over: Partial<CaseRequest> = {}): CaseRequest => ({
  repo: r, ref: 'main', scope: { kind: 'project' }, includeDirty: false, privatePaths: [], providers: ['claude', 'codex', 'agy'],
  mode: 'full', maxClaims: 3, allowDeps: false, onUnavailable: 'ask', ...over,
});

let caseNo = 0;
function open(script: Script, o: { req?: CaseRequest; docker?: boolean } = {}) {
  const dir = join(tmp, `case${++caseNo}`);
  const req = o.req ?? request(repo());
  const { agents, calls } = fakeAgents(script);
  const { lab, runs } = fakeLab(o.docker ?? true);
  const boot = () => {
    const journal = new Journal(join(dir, 'journal.jsonl'), `c${caseNo}`);
    return { journal, run: new CaseRun({ dir, request: req, project: 'проба', journal, agents, lab }) };
  };
  return { dir, calls, runs, boot, req };
}
const types = (j: Journal) => j.events.map((e) => e.type);

test('Компонент без компилятора у проекта: честный отказ с причиной, а подсказка о раскладке попадает в вопрос', async () => {
  const r = repo();
  const put = (f: string, s: string) => { mkdirSync(join(r, f, '..'), { recursive: true }); writeFileSync(join(r, f), s); };
  put('package.json', '{"dependencies":{"react":"19"}}');
  put('Panel.tsx', 'export const Panel = () => <b>1</b>;\n');
  put('src/app/x.py', 'x = 1\n');
  execFileSync('git', ['add', '.'], { cwd: r });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'y'], { cwd: r });
  const asked: string[] = [];
  const c = open((step, p, s, n) => {
    if (step.startsWith('repro')) asked.push(s.prompt);
    return step === 'investigate' ? { findings: p === 'claude' ? [finding(), finding({ title: 'Панель врёт', file: 'Panel.tsx', line: 1, quote: '<b>1</b>', trigger: 'Открыта панель', expected: 'Два', observed: 'Рисует один', consequence: 'Неверное число', severity: 'low' })] : [] }
      : step === 'cross' || step === 'rebuttal' ? { replies: [], answers: [] } : HAPPY(step, p, s, n);
  }, { req: request(r) });
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  const [f1, f2] = buildView(journal.events).claims;
  assert.deepEqual([f1!.status, f2!.status], ['CONFIRMED', 'BLOCKED']);
  assert.match(String(journal.events.find((e) => e.key === 'verdict:F02')!.data.reasons), /нечем собрать/);
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /Кроме корня в sys\.path уже есть src/);
  assert.ok(!asked[0]!.includes('Panel.tsx'), 'о невозможном опыте не спрашиваем');
  journal.close();

  // На вопрос без подсказки ответила прежняя версия: продолжение дела за него второй раз не платит.
  const old = asked[0]!.replace(/ Кроме корня в sys\.path[^\n]*/, '');
  writeFileSync(join(c.dir, 'attempts/repro-agy/question'), createHash('sha256').update(old).digest('hex').slice(0, 16));
  const again = c.boot();
  assert.equal(await again.run.run(), 'done');
  assert.equal(asked.length, 1);
  again.journal.close();
});

test('Полное дело: ошибка подтверждена опытом, ложное обвинение снято, патч проверен', async () => {
  const c = open(HAPPY);
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  const v = buildView(journal.events);
  assert.equal(v.status, 'done');
  assert.equal(v.claims.length, 2);
  const [f1, f2] = v.claims;
  assert.equal(f1!.status, 'CONFIRMED');
  assert.deepEqual(f1!.alsoFoundBy, ['codex'], 'одинаковые находки объединены');
  assert.equal(f1!.patch!.status, 'verified');
  assert.equal(f1!.steps.length, 2);
  assert.equal(f1!.runs[0]!.expected, '1 операция');
  assert.equal(f1!.runs[0]!.actual, '2 операции');
  assert.deepEqual(f1!.runs[0]!.repeats, ['ASSERTION_FAILED', 'ASSERTION_FAILED', 'ASSERTION_FAILED']);
  assert.equal(f1!.runs.at(-1)!.phase, 'after');
  assert.equal(f2!.status, 'INSUFFICIENT_EVIDENCE');
  assert.ok(f2!.replies.some((r) => r.quoteVerified));
  assert.ok(f2!.replies.some((r) => r.verdict === 'concede'));
  assert.equal(v.dropped, 1, 'находку с несуществующей цитатой не разбирают');

  // Патч ложится на чистую копию исходного репозитория, сам репозиторий не тронут.
  const patch = join(c.dir, 'patches/F01.patch');
  execFileSync('git', ['apply', '--check', patch], { cwd: c.req.repo });
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: c.req.repo }).toString(), '');

  // Повторный запуск законченного дела ничего не спрашивает и не дописывает.
  const before = { calls: c.calls.length, events: journal.events.length, runs: c.runs.length };
  journal.close();
  const again = c.boot();
  assert.equal(await again.run.run(), 'done');
  assert.deepEqual({ calls: c.calls.length, events: again.journal.events.length, runs: c.runs.length }, before);
  again.journal.close();
});

test('Недоступный участник: дело ждёт решения, чужие ответы не пропадают, повтор только с разрешения', async () => {
  let broken = true;
  const c = open((step, p, s, n) => (step === 'investigate' && p === 'agy' && broken ? { fail: 'RATE_LIMITED' } : HAPPY(step, p, s, n)));
  const a = c.boot();
  assert.equal(await a.run.run(), 'paused');
  assert.equal(buildView(a.journal.events).status, 'paused');
  assert.deepEqual(c.calls.sort(), ['investigate:agy', 'investigate:claude', 'investigate:codex']);
  a.journal.close();

  // Просто открыть дело снова мало: платный запрос не повторяется.
  const b = c.boot();
  assert.equal(await b.run.run(), 'paused');
  assert.equal(c.calls.length, 3);
  broken = false;
  b.journal.append({ actor: 'court', type: 'RETRY_APPROVED', data: { provider: 'agy' } });
  b.journal.append({ actor: 'court', type: 'CASE_RESUMED', data: {} });
  assert.equal(await b.run.run(), 'done');
  assert.equal(c.calls.filter((x) => x === 'investigate:agy').length, 2);
  assert.equal(c.calls.filter((x) => x === 'investigate:claude').length, 1);
  b.journal.close();
});

test('Политика «продолжать»: участник выбывает, его поручения видимо переходят другому', async () => {
  const req = request(repo(), { onUnavailable: 'continue' });
  const c = open((step, p, s, n) => (p === 'agy' ? { fail: 'AUTH_REQUIRED' } : HAPPY(step, p, s, n)), { req });
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  const v = buildView(journal.events);
  assert.equal(v.online, 2);
  assert.equal(v.claims[0]!.status, 'CONFIRMED');
  assert.ok(journal.events.some((e) => e.type === 'NOTE' && /берёт поручение/.test(String(e.data.text))));
  assert.ok(!c.calls.includes('repro:agy'));
  journal.close();
});

test('Сбой приложения: неизвестный исход не повторяется вслепую', async () => {
  const c = open(HAPPY);
  // Так выглядит диск, если приложение упало сразу после запуска CLI.
  mkdirSync(join(c.dir, 'attempts/investigate-codex/1'), { recursive: true });
  writeFileSync(join(c.dir, 'attempts/investigate-codex/1/stdout.jsonl'), '{"type":"thread.started"}\n');
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'paused');
  assert.ok(!c.calls.includes('investigate:codex'));
  assert.equal(buildView(journal.events).providers.codex.problem!.kind, 'INTERRUPTED');
  journal.close();
});

test('Без Docker обвинения помечаются BLOCKED, а не подтверждаются', async () => {
  const c = open(HAPPY, { docker: false });
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  const v = buildView(journal.events);
  assert.equal(v.claims[0]!.status, 'BLOCKED');
  assert.equal(c.runs.length, 0);
  assert.ok(!types(journal).includes('PATCH_CREATED'));
  journal.close();
});

test('Сломанный тест чинится один раз и не становится доказательством', async () => {
  const c = open((step, p, s, n) => (step === 'repro' ? { tests: [{ claim: 'F01', possible: true, code: 'from retry import send  # BROKEN', speech: '', why: '' }] }
    : step === 'repro-fix' ? { tests: [{ claim: 'F01', possible: true, code: 'from retry import send  # v2', speech: '', why: '' }] } : HAPPY(step, p, s, n)));
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  assert.equal(c.calls.filter((x) => x.startsWith('repro')).length, 2);
  assert.equal(buildView(journal.events).claims[0]!.status, 'CONFIRMED');
  journal.close();
});

test('Опыт, который рецензент не принял, ничего не доказывает', async () => {
  const c = open((step, p, s, n) => (step === 'relevance' ? { reviews: [{ claim: 'F01', relevant: false, reason: 'Проверяет подмену.' }] } : HAPPY(step, p, s, n)));
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  const v = buildView(journal.events);
  assert.equal(v.claims[0]!.status, 'INSUFFICIENT_EVIDENCE');
  assert.equal(v.claims[0]!.patch, null);
  journal.close();
});

test('Рецензент против: исправление отклонено, и причина видна', async () => {
  const c = open((step, p, s, n) => (step === 'review' ? { reviews: [{ claim: 'F01', approved: false, speech: 'Не дам.', reason: 'Пропадает запасной результат.' }] } : HAPPY(step, p, s, n)));
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  const patch = buildView(journal.events).claims[0]!.patch!;
  assert.equal(patch.status, 'rejected');
  assert.deepEqual([patch.review!.approved, patch.review!.reason], [false, 'Пропадает запасной результат.']);
  journal.close();
});

test('Рецензия на опыт звучит словами участника, без приписки программы', async () => {
  const { journal, run } = open(HAPPY).boot();
  assert.equal(await run.run(), 'done');
  const said = journal.events.filter((e) => e.key?.startsWith('note:relevance:'));
  assert.ok(said.length);
  for (const e of said) assert.deepEqual([e.data.text, e.data.relevant], ['Тот же путь.', true]);
  journal.close();
});

test('Остановка: CLI завершён, продолжение после неё не спрашивает готовых ответов', async () => {
  let release = () => {};
  const base = fakeAgents(HAPPY);
  let hang = true;
  const agents: Agents = {
    recover: async (s) => (existsSync(join(s.dir, 'hung')) ? { outcome: { ok: false, kind: 'STOPPED', detail: '' }, state: null } : base.agents.recover(s)),
    start(s) {
      if (!hang || s.provider !== 'codex') return base.agents.start(s);
      mkdirSync(s.dir, { recursive: true });
      writeFileSync(join(s.dir, 'hung'), '');
      const done = new Promise<AskResult>((r) => (release = () => r({ outcome: { ok: false, kind: 'STOPPED', detail: '' }, state: null })));
      return { done, stop: () => release() };
    },
  };
  const dir = join(tmp, 'stopcase');
  const req = request(repo());
  const boot = () => {
    const journal = new Journal(join(dir, 'journal.jsonl'), 'stop');
    return { journal, run: new CaseRun({ dir, request: req, project: 'п', journal, agents, lab: fakeLab().lab }) };
  };
  const a = boot();
  const going = a.run.run();
  await new Promise((r) => setTimeout(r, 300));
  a.run.stop();
  assert.equal(await going, 'stopped');
  assert.equal(types(a.journal).at(-1), 'CASE_STOPPED');
  a.journal.append({ actor: 'court', type: 'CASE_RESUMED', data: {} });
  a.journal.close();
  hang = false;
  const b = boot();
  assert.equal(await b.run.run(), 'done');
  assert.equal(base.calls.filter((x) => x === 'investigate:claude').length, 1);
  assert.equal(base.calls.filter((x) => x === 'investigate:codex').length, 1);
  b.journal.close();
});

test('Участник выбыл после составления списка: улики не меняют номеров, ответы не переходят к чужому обвинению', async () => {
  let limit = true;
  const asked: string[] = [];
  const c = open((step, p, s, n) => {
    if (step === 'investigate') return { summary: '', findings: p === 'claude' ? [finding()] : p === 'codex' ? [finding({ title: 'Задача теряется', quote: 'raise TimeoutError', line: 9, observed: 'Исключение без записи', severity: 'medium' })] : [] };
    if (step === 'cross') return p === 'claude' && limit ? { fail: 'RATE_LIMITED' } : { replies: [] };
    if (step === 'repro') asked.push(...[...s.prompt.matchAll(/<claim id="(F\d+)">[\s\S]*?Цитата: (.*)/g)].map((m) => `${m[1]} ${m[2]}`));
    return HAPPY(step, p, s, n);
  });
  const a = c.boot();
  assert.equal(await a.run.run(), 'paused');
  a.journal.append({ actor: 'court', type: 'PROVIDER_WAIVED', data: { provider: 'claude' } });
  a.journal.append({ actor: 'court', type: 'CASE_RESUMED', data: {} });
  a.journal.close();
  limit = false;
  const b = c.boot();
  assert.equal(await b.run.run(), 'done');
  const v = buildView(b.journal.events);
  assert.deepEqual(v.claims.map((x) => [x.id, x.author, x.title]), [['F01', 'claude', 'Двойная отправка'], ['F02', 'codex', 'Задача теряется']]);
  assert.deepEqual(asked, ['F01 key = new_id()', 'F02 raise TimeoutError']);
  assert.equal(v.claims[0]!.status, 'CONFIRMED');
  b.journal.close();
});

test('Запуски одного патча не подтверждают другой: сохранённый результат привязан к содержимому', async () => {
  const c = open(HAPPY);
  const a = c.boot();
  assert.equal(await a.run.run(), 'done');
  a.journal.close();
  const file = join(c.dir, 'runs/F01-v1-p1-after-1.json');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...saved, input: 'другие файлы' }));
  const runs = c.runs.length;
  const b = c.boot();
  await b.run.run();
  assert.equal(c.runs.length, runs + 1, 'чужой результат пересчитан, свои взяты с диска');
  b.journal.close();
});

test('Одно разрешение оплачивает один запрос', async () => {
  let kind: FailureKind = 'NOT_INSTALLED';
  const paid: string[] = [];
  const base = fakeAgents(() => ({ fail: 'TIMEOUT' }));
  const agents: Agents = {
    recover: base.agents.recover,
    start(s) {
      if (kind === 'NOT_INSTALLED') return { done: Promise.resolve({ outcome: { ok: false, kind, detail: '' }, state: null }), stop() {} };
      paid.push(s.dir);
      return base.agents.start(s);
    },
  };
  const dir = join(tmp, 'once');
  const req = request(repo(), { providers: ['claude'], mode: 'fast' });
  const go = async (...before: ('RETRY_APPROVED' | 'CASE_RESUMED')[]) => {
    const journal = new Journal(join(dir, 'journal.jsonl'), 'once');
    before.forEach((type) => journal.append({ actor: 'court', type, data: { provider: 'claude' } }));
    const end = await new CaseRun({ dir, request: req, project: 'п', journal, agents, lab: fakeLab().lab }).run();
    journal.close();
    return end;
  };
  assert.equal(await go(), 'paused');
  kind = 'TIMEOUT';
  assert.equal(await go('RETRY_APPROVED', 'CASE_RESUMED'), 'paused');
  assert.equal(await go('CASE_RESUMED'), 'paused');
  assert.equal(await go('CASE_RESUMED'), 'paused');
  assert.equal(paid.length, 1);
  assert.equal(await go('RETRY_APPROVED', 'CASE_RESUMED'), 'paused');
  assert.equal(paid.length, 2);
});

/** Репозиторий с собственными тестами: песочница занята, пока идёт расследование. */
function withSuite() {
  const r = repo();
  writeFileSync(join(r, 'test_retry.py'), 'import unittest\nclass T(unittest.TestCase):\n    def test_a(self): pass\n');
  execFileSync('git', ['add', '.'], { cwd: r });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'tests'], { cwd: r });
  return r;
}

test('Остановка прерывает песочницу, пауза записывается последней', async () => {
  const slow = (ms: number): Lab => ({ ...fakeLab().lab, run: (r) => new Promise((res) => {
    const end = () => res({ trouble: 'SETUP_ERROR', detail: 'x', code: null, log: '', out: new Map(), ms: 1 });
    const timer = setTimeout(end, ms);
    r.signal?.addEventListener('abort', () => (clearTimeout(timer), end()));
  }) });
  const start = (name: string, lab: Lab, agents: Agents) => {
    const journal = new Journal(join(tmp, name, 'journal.jsonl'), name);
    return { journal, run: new CaseRun({ dir: join(tmp, name), request: request(withSuite()), project: 'п', journal, agents, lab }) };
  };
  const a = start('pauselast', slow(400), fakeAgents(() => ({ fail: 'RATE_LIMITED' })).agents);
  assert.equal(await a.run.run(), 'paused');
  assert.equal(types(a.journal).at(-1), 'CASE_PAUSED');
  a.journal.close();
  assert.throws(() => a.journal.append({ actor: 'court', type: 'NOTE', data: {} }), /закрыт/);

  const b = start('stopfast', slow(60_000), fakeAgents(HAPPY).agents);
  const going = b.run.run();
  await new Promise((r) => setTimeout(r, 1500));
  const t0 = Date.now();
  b.run.stop();
  assert.equal(await going, 'stopped');
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(types(b.journal).at(-1), 'CASE_STOPPED');
  b.journal.close();
});

test('Тесты проекта не выполнились на исходном коде: патч не получает их одобрения', async () => {
  const base = fakeLab().lab;
  const lab: Lab = { ...base, run: async (r) => ([...r.files.keys()].some((f) => f.startsWith('court_')) ? base.run(r)
    : { trouble: 'TIMEOUT', detail: 'x', code: null, log: '', out: new Map(), ms: 1 }) };
  const dir = join(tmp, 'deadsuite');
  const journal = new Journal(join(dir, 'journal.jsonl'), 'dead');
  await new CaseRun({ dir, request: request(withSuite()), project: 'п', journal, agents: fakeAgents(HAPPY).agents, lab }).run();
  assert.match(String(journal.events.find((e) => e.type === 'PATCH_VERIFIED')!.data.scope), /^Только опыт/);
  journal.close();
});

// ——— Режим «Один ищет» ———

const lead = (over: Partial<CaseRequest> = {}) => request(repo(), { mode: 'lead', ...over });
const by = (calls: string[], step: string) => calls.filter((c) => c.startsWith(`${step}:`)).map((c) => c.split(':')[1]).sort();
const said = (j: Journal, re: RegExp) => j.events.some((e) => e.type === 'NOTE' && re.test(String(e.data.text)));

test('Один ищет: двое проверяют, роли не совпадают, ожидание не выдаётся за поиск', async () => {
  const prompts: string[] = [];
  const c = open((step, p, s, n) => {
    if (step === 'cross') prompts.push(s.prompt);
    return HAPPY(step, p, s, n);
  }, { req: lead() });
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  assert.deepEqual(c.calls.toSorted(), ['cross:agy', 'cross:codex', 'investigate:claude', 'patch:codex', 'relevance:codex', 'repro:agy', 'review:claude']);
  const v = buildView(journal.events);
  assert.equal(v.finder, 'claude');
  assert.equal(v.claims[0]!.status, 'CONFIRMED');
  assert.equal(v.claims[0]!.patch!.status, 'verified');
  assert.deepEqual(v.claims[0]!.replies.map((r) => r.actor), ['codex', 'agy']);
  for (const q of prompts) assert.doesNotMatch(q, /Рейна|Акира|Ирис|claude|codex|agy|Вижу то же/, 'проверяющий не знает автора и чужих ответов');

  const early = buildView(journal.events.slice(0, journal.events.findIndex((e) => e.type === 'ATTEMPT_STARTED') + 1));
  assert.equal(early.providers.claude.state, 'working');
  for (const p of ['codex', 'agy'] as const) assert.deepEqual(doingOf(early.providers[p], early, 'running', 0), { tone: 'wait', word: 'ждёт', text: 'ждёт обвинений' });

  const before = [c.calls.length, journal.events.length, c.runs.length];
  journal.close();
  const again = c.boot();
  assert.equal(await again.run.run(), 'done');
  assert.deepEqual([c.calls.length, again.journal.events.length, c.runs.length], before);
  again.journal.close();
});

test('Один ищет: спор остаётся, автор снимает опровергнутое обвинение', async () => {
  const c = open((step, p, s, n) => (step === 'cross'
    ? { replies: [{ claim: 'F01', verdict: 'refuted', speech: 'Не так.', reason: 'Иначе', quote_file: 'retry.py', quote: 'raise TimeoutError' }] }
    : step === 'rebuttal' ? { answers: [{ claim: 'F01', stance: 'concede', speech: 'Снимаю.', reason: '' }] } : HAPPY(step, p, s, n)), { req: lead() });
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  assert.equal(types(journal).filter((t) => t === 'OBJECTION').length, 2);
  assert.deepEqual(by(c.calls, 'rebuttal'), ['claude']);
  assert.equal(buildView(journal.events).claims[0]!.status, 'INSUFFICIENT_EVIDENCE');
  assert.ok(!c.calls.some((x) => x.startsWith('repro')));
  journal.close();
});

test('Один ищет, ищущий сорвался: дело ждёт решения, повтор идёт к нему же, замена только после выбытия и видна', async () => {
  for (const choice of ['RETRY_APPROVED', 'PROVIDER_WAIVED'] as const) {
    let broken = true;
    const c = open((step, p, s, n) => (step === 'investigate' && p === 'claude' && broken ? { fail: 'RATE_LIMITED' }
      : step === 'investigate' ? { summary: '', findings: [finding()] } : HAPPY(step, p, s, n)), { req: lead({ finder: 'claude' }) });
    const a = c.boot();
    assert.equal(await a.run.run(), 'paused');
    assert.deepEqual(c.calls, ['investigate:claude'], 'никого другого молча не позвали');
    a.journal.close();
    const b = c.boot();
    assert.equal(await b.run.run(), 'paused');
    assert.equal(c.calls.length, 1);
    broken = false;
    b.journal.append({ actor: 'court', type: choice, data: { provider: 'claude' } });
    b.journal.append({ actor: 'court', type: 'CASE_RESUMED', data: {} });
    assert.equal(await b.run.run(), 'done');
    const v = buildView(b.journal.events);
    const waived = choice === 'PROVIDER_WAIVED';
    assert.deepEqual(by(c.calls, 'investigate'), waived ? ['claude', 'codex'] : ['claude', 'claude']);
    assert.equal(said(b.journal, /Акира берёт поручение: Рейна не участвует/), waived);
    assert.equal(v.finder, waived ? 'codex' : 'claude');
    assert.equal(v.claims[0]!.author, v.finder);
    b.journal.close();
  }
});

test('Один ищет, политика «продолжать»: после выбывшего опыт пишет искавший, рецензирует третий', async () => {
  const c = open((step, p, s, n) => (p === 'agy' ? { fail: 'AUTH_REQUIRED' } : HAPPY(step, p, s, n)), { req: lead({ finder: 'agy', onUnavailable: 'continue' }) });
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  assert.deepEqual([by(c.calls, 'investigate'), by(c.calls, 'cross'), by(c.calls, 'repro'), by(c.calls, 'relevance')], [['agy', 'claude'], ['codex'], ['claude'], ['codex']]);
  assert.equal(buildView(journal.events).claims[0]!.status, 'CONFIRMED');
  journal.close();
});

test('Один ищет: автор починки опыт не рецензирует, перезапуск не меняет авторов', async () => {
  const c = open((step, p, s, n) => (step === 'investigate' ? { summary: '', findings: [finding()] }
    : step === 'repro' ? { tests: [{ claim: 'F01', possible: true, code: "import retry\n# BROKEN", speech: '', why: '' }] }
      : step === 'repro-fix' ? (p === 'agy' ? { fail: 'RATE_LIMITED' } : { tests: [{ claim: 'F01', possible: true, code: "from retry import send\n# v2", speech: '', why: '' }] })
        : HAPPY(step, p, s, n)), { req: lead({ finder: 'codex', onUnavailable: 'continue' }) });
  const a = c.boot();
  assert.equal(await a.run.run(), 'done');
  assert.deepEqual([by(c.calls, 'repro'), by(c.calls, 'repro-fix'), by(c.calls, 'relevance')], [['agy'], ['agy', 'codex'], ['claude']]);
  assert.equal(buildView(a.journal.events).claims[0]!.status, 'CONFIRMED');
  const before = [c.calls.length, a.journal.events.length];
  a.journal.close();
  const b = c.boot();
  assert.equal(await b.run.run(), 'done');
  assert.deepEqual([c.calls.length, b.journal.events.length], before);
  b.journal.close();
});

test('Один ищет: независимого рецензента не осталось — не доказано, причина в вердикте', async () => {
  const c = open((step, p, s, n) => (step === 'relevance' ? { fail: 'TIMEOUT' } : HAPPY(step, p, s, n)), { req: lead({ onUnavailable: 'continue' }) });
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  assert.deepEqual(by(c.calls, 'relevance'), ['codex'], 'искавшего и автора опыта рецензировать не просили');
  const f = buildView(journal.events).claims[0]!;
  assert.equal(f.status, 'INSUFFICIENT_EVIDENCE');
  assert.ok(f.reasons.some((r) => r.startsWith('Независимого рецензента нет')), f.reasons.join(' '));
  journal.close();
});

test('Один ищет вдвоём: искавший пишет опыт, второй рецензирует', async () => {
  const c = open(HAPPY, { req: lead({ providers: ['claude', 'agy'] }) });
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  assert.deepEqual([by(c.calls, 'investigate'), by(c.calls, 'cross'), by(c.calls, 'repro'), by(c.calls, 'relevance')], [['claude'], ['agy'], ['claude'], ['agy']]);
  assert.equal(buildView(journal.events).claims[0]!.status, 'CONFIRMED');
  journal.close();
});

test('Один ищет и ничего не нашёл: проверяющим не приписана работа', async () => {
  const c = open(() => ({ summary: '', findings: [] }), { req: lead() });
  const { journal, run } = c.boot();
  assert.equal(await run.run(), 'done');
  assert.deepEqual(c.calls, ['investigate:claude']);
  const v = buildView(journal.events);
  assert.equal(doingOf(v.providers.codex, v, 'done', 0).text, 'проверять было нечего');
  const md = reportMarkdown(v, { id: 'x', project: 'п', branch: 'main', demo: false, startedAt: null, durationMs: 0, status: 'done', counts: { confirmed: 0, refuted: 0, open: 0 } });
  assert.match(md, /Акира \(Codex, модель по умолчанию\): проверять было нечего/);
  assert.match(md, /Рейна \(Claude Code, модель по умолчанию\): работа сдана/);
  journal.close();
});

test('Характер доходит до участников, а его правка не заставляет платить за ответ второй раз', async () => {
  const characters = join(tmp, 'characters');
  mkdirSync(characters);
  const write = (mood: string) => { for (const f of ['reina.md', 'akira.md', 'iris.md']) writeFileSync(join(characters, f), `${mood} ${f}`); };
  write('Весёлый нрав');
  const file: Record<ProviderId, string> = { claude: 'reina.md', codex: 'akira.md', agy: 'iris.md' };
  const asked: string[] = [];
  const { agents, calls } = fakeAgents((step, p, s, n) => {
    assert.ok(s.prompt.includes(`Весёлый нрав ${file[p]}`), `${step}:${p}`);
    for (const other of Object.values(file)) if (other !== file[p]) assert.ok(!s.prompt.includes(other), 'чужой характер не попадает');
    assert.match(s.prompt, step === 'relevance' ? /Поле reason звучит/ : /Поле speech звучит/);
    asked.push(step);
    return HAPPY(step, p, s, n);
  });
  const dir = join(tmp, 'moodcase');
  const req = request(repo());
  const boot = () => {
    const journal = new Journal(join(dir, 'journal.jsonl'), 'mood');
    return { journal, run: new CaseRun({ dir, request: req, project: 'п', journal, agents, lab: fakeLab().lab, characters }) };
  };
  const a = boot();
  assert.equal(await a.run.run(), 'done');
  a.journal.close();
  for (const step of ['investigate', 'cross', 'rebuttal', 'repro', 'relevance', 'patch', 'review']) assert.ok(asked.includes(step), step);
  const paid = calls.length;
  write('Угрюмый нрав');
  const b = boot();
  assert.equal(await b.run.run(), 'done');
  b.journal.close();
  assert.equal(calls.length, paid);
});
