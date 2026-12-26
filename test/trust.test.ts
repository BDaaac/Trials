// Можно ли верить вердикту: здесь каждая проверка когда-то пропускала ложный вывод. Квота и Docker не тратятся.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Agents, AskResult, AskSpec } from '../src/core/agents.ts';
import { LOST_FORM, type FailureKind } from '../src/core/adapters.ts';
import { CaseRun, type Lab } from '../src/core/case.ts';
import { buildDocket, isProtected, locateQuote, type Finding } from '../src/core/claims.ts';
import type { EventType, ProviderId } from '../src/core/events.ts';
import { Journal } from '../src/core/journal.ts';
import * as P from '../src/core/prompts.ts';
import { detectToolchain } from '../src/core/runners.ts';
import { Sandbox, type SandboxResult, type SandboxRun } from '../src/core/sandbox.ts';
import type { CaseRequest } from '../src/shared/api.ts';
import { buildView } from '../src/shared/view.ts';

const tmp = mkdtempSync(join(tmpdir(), 'court-trust-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const SOURCE = 'def bump(x):\n    return x + 1\n';
const git = (dir: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: dir });
const bytes = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
let no = 0;
function repo(files: Record<string, string>): string {
  const dir = join(tmp, `repo${++no}`);
  for (const [name, text] of Object.entries({ 'calc.py': SOURCE, ...files })) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'x');
  return dir;
}

const finding = (over: Partial<Finding> = {}): Finding => ({
  title: 'Лишняя единица', speech: 'Прибавляет!', file: 'calc.py', line: 2, quote: 'return x + 1', trigger: 'x = 1', expected: 'вернётся 1',
  expected_source: 'имя', observed: 'возвращается 2', consequence: 'неверный счёт', falsifier: 'нет', severity: 'high', ...over,
});
const reply = (over: object = {}) => ({ claim: 'F01', verdict: 'confirmed', speech: 'Да.', reason: '', quote_file: '', quote: '', ...over });
const draft = (code: string) => ({ tests: [{ claim: 'F01', possible: true, code, speech: '', why: '' }] });
const EDIT = [{ file: 'calc.py', old: 'return x + 1', new: 'return x' }];

type Script = (step: string, p: ProviderId, s: AskSpec) => unknown;
const HAPPY: Script = (step, p) => ({
  investigate: { summary: '', findings: p === 'claude' ? [finding()] : [] },
  cross: { replies: [reply()] },
  rebuttal: { answers: [{ claim: 'F01', stance: 'concede', speech: 'Снимаю.', reason: '' }] },
  repro: draft('from calc import bump  # V1'),
  'repro-fix': draft('from calc import bump  # V2'),
  relevance: { reviews: [{ claim: 'F01', relevant: true, reason: 'Тот же путь.' }] },
  patch: { patches: [{ claim: 'F01', speech: '', explanation: '', edits: EDIT }] },
  'patch-fix': { patches: [] },
  review: { reviews: [{ claim: 'F01', approved: true, speech: '', reason: '' }] },
} as Record<string, unknown>)[step];
/** Подменяет ответ на отдельных шагах, остальное как в HAPPY. */
const but = (over: Record<string, unknown | ((p: ProviderId, s: AskSpec) => unknown)>): Script => (step, p, s) => {
  const v = over[step];
  return (typeof v === 'function' ? v(p, s) : v) ?? HAPPY(step, p, s);
};
const lost = (kind: FailureKind = 'RATE_LIMITED') => ({ fail: kind });

const report = (row: { status: string; message?: string }, log = 'COURT_STEP шаг'): SandboxResult => ({
  trouble: null, detail: '', code: row.status === 'passed' ? 0 : 1, log, ms: 1,
  out: new Map([['report.json', Buffer.from(JSON.stringify([{ name: 't', message: '', ...row }]))]]),
});
const OK = report({ status: 'passed' });
const FAIL = report({ status: 'failed', message: 'COURT F01: ожидалось 1, получено 2' });
const DOWN: SandboxResult = { trouble: 'NO_SANDBOX', detail: 'Контейнер не создан.', code: null, log: '', out: new Map(), ms: 1 };
type Shot = (code: string, r: SandboxRun, n: number) => SandboxResult;
/** Опыт судит по содержимому calc.py. Тесты проекта по умолчанию проходят. */
const honest: Shot = (code, r) => (!code ? OK : r.files.get('calc.py')!.toString() === SOURCE ? FAIL : OK);

function open(o: { script?: Script; shot?: Shot; files?: Record<string, string>; req?: Partial<CaseRequest> } = {}) {
  const dir = join(tmp, `case${++no}`);
  const calls: string[] = [];
  const prompts = new Map<string, string>();
  const suites: string[] = [];
  let n = 0;
  const agents: Agents = {
    start(s) {
      const step = s.dir.split(/[\\/]/).at(-2)!.replace(`-${s.provider}`, '');
      calls.push(`${step}:${s.provider}`);
      prompts.set(`${step}:${s.provider}`, s.prompt);
      mkdirSync(s.dir, { recursive: true });
      const a = (o.script ?? HAPPY)(step.replace(/-[0-9a-f]{8}$/, ''), s.provider, s) as { fail?: FailureKind; detail?: string };
      const outcome: AskResult['outcome'] = a?.fail ? { ok: false, kind: a.fail, detail: a.detail ?? '' } : { ok: true, output: a };
      writeFileSync(join(s.dir, 'fake.json'), JSON.stringify(outcome));
      return { done: Promise.resolve({ outcome, state: null }), stop() {} };
    },
    async recover(s) {
      const f = join(s.dir, 'fake.json');
      return existsSync(f) ? { outcome: JSON.parse(readFileSync(f, 'utf8')), state: null } : null;
    },
  };
  const lab: Lab = {
    status: async () => ({ ok: true, version: '1' }), imageId: async () => 'i', pullBase: async () => 'i',
    prepareDeps: async () => ({ image: 'i', cached: true }),
    async run(r) {
      const code = [...r.files].find(([f]) => f.startsWith('court_'))?.[1].toString() ?? '';
      if (!code) suites.push(r.argv.join(' '));
      return (o.shot ?? honest)(code, r, code ? ++n : 0);
    },
  };
  const request: CaseRequest = {
    repo: repo(o.files ?? {}), ref: 'main', scope: { kind: 'project' }, includeDirty: false, privatePaths: [], providers: ['claude', 'codex', 'agy'],
    mode: 'full', maxClaims: 3, allowDeps: false, onUnavailable: 'ask', ...o.req,
  };
  const go = async (...first: EventType[]) => {
    const journal = new Journal(join(dir, 'journal.jsonl'), 'c');
    for (const type of first) journal.append({ actor: 'court', type, data: { provider: 'agy' } });
    try {
      const end = await new CaseRun({ dir, request, project: 'п', journal, agents, lab }).run();
      const view = buildView(journal.events);
      const notes = journal.events.filter((e) => e.type === 'NOTE').map((e) => String(e.data.text));
      return { end, view, claim: view.claims[0]!, events: journal.events, notes };
    } finally {
      journal.close();
    }
  };
  return { dir, calls, prompts, suites, go, request };
}
const reasons = (r: { claim: { reasons: string[] } }) => r.claim.reasons.join(' ');

// ——— 1. Тесты того языка, который исправляли ———

const VITEST = { 'package.json': '{"devDependencies":{"vitest":"1"}}', 'web.test.ts': 'import {test} from "vitest"' };
test('1. смешанный проект: тесты JavaScript не одобряют исправление на Python', async () => {
  const c = open({ files: VITEST });
  const r = await c.go();
  assert.equal(r.claim.status, 'CONFIRMED', reasons(r));
  assert.match(String(r.events.find((e) => e.type === 'PATCH_VERIFIED')!.data.scope), /^Только опыт: собственных тестов на этом языке/);
  assert.ok(!r.claim.runs.some((x) => x.phase === 'suite'), 'тесты другого языка к исправлению не относятся');
});

test('1. смешанный проект: исправление на Python проверяют тесты на Python', async () => {
  const c = open({ files: { ...VITEST, 'test_calc.py': 'import unittest' },
    shot: (code, r, n) => (code ? honest(code, r, n) : /discover/.test(r.argv.join(' ')) && r.files.get('calc.py')!.toString() !== SOURCE ? report({ status: 'failed' }) : OK) });
  const r = await c.go();
  assert.ok(c.suites.some((x) => x.includes('discover')));
  assert.equal(r.claim.patch!.status, 'rejected', 'сломанные тесты на Python видны');
});

test('1. незнакомый раннер: «не умеем запускать», а не «тестов нет»', async () => {
  const files = { 'package.json': '{"scripts":{"test":"mocha"},"devDependencies":{"mocha":"10"}}', 'test/a.js': 'describe("a", () => {})' };
  assert.equal(detectToolchain(bytes(files))!.unknownSuite, 'mocha');
  assert.equal(detectToolchain(bytes({ 'a.js': '' }))!.unknownSuite, null);
  const r = await open({ files }).go();
  assert.ok(r.notes.some((x) => /запускать их суд не умеет: mocha/.test(x)), r.notes.join('\n'));
  assert.ok(!r.notes.some((x) => /тестов.*в проекте нет/.test(x)));
});

// ——— 2, 3, 8, 9. Опыт ———

const once = (first: SandboxResult, then: SandboxResult): Shot => (code) => (!code ? OK : code.includes('V1') ? first : then);
const BROKEN = report({ status: 'error', message: 'ImportError' });

test('2. починенный опыт проходит ту же проверку, что и первый', async () => {
  for (const second of [report({ status: 'passed' }, ''), report({ status: 'failed', message: 'другая проверка' }), BROKEN]) {
    const r = await open({ shot: once(BROKEN, second) }).go();
    assert.equal(r.claim.status, 'INSUFFICIENT_EVIDENCE');
    assert.match(reasons(r), /Исправленный опыт тоже не годится/);
  }
  assert.equal((await open({ shot: once(BROKEN, FAIL) }).go()).claim.status, 'CONFIRMED');
});

test('3. автор починки не рецензирует свой опыт', async () => {
  const c = open({ shot: once(BROKEN, FAIL), req: { onUnavailable: 'continue' }, script: but({ 'repro-fix': (p: ProviderId) => (p === 'agy' ? lost() : null) }) });
  const r = await c.go();
  assert.ok(c.calls.includes('repro-fix:codex'));
  assert.deepEqual(c.calls.filter((x) => x.startsWith('relevance')), ['relevance:claude']);
  assert.equal(r.claim.status, 'CONFIRMED');
});

test('3. независимого рецензента нет: это сказано в причинах вердикта', async () => {
  const r = await open({ req: { mode: 'fast', providers: ['claude'] } }).go();
  assert.match(reasons(r), /Независимого рецензента не было/);
  assert.doesNotMatch(reasons(await open().go()), /Независимого рецензента/);
});

test('8. сбой среды в пробном запуске: BLOCKED без платной починки', async () => {
  const c = open({ shot: () => DOWN });
  const r = await c.go();
  assert.equal(r.claim.status, 'BLOCKED');
  assert.match(reasons(r), /Контейнер не создан/);
  assert.ok(!c.calls.some((x) => x.startsWith('repro-fix')), c.calls.join(' '));
});

test('8. случайный сбой среды повторяется бесплатно, в проверке исправления он не тратит запрос', async () => {
  assert.equal((await open({ shot: (code, r, n) => (n === 1 ? DOWN : honest(code, r, n)) }).go()).claim.status, 'CONFIRMED');
  const c = open({ shot: (code, r) => (!code ? OK : r.files.get('calc.py')!.toString() === SOURCE ? FAIL : DOWN) });
  const r = await c.go();
  assert.ok(!c.calls.some((x) => x.startsWith('patch-fix')), c.calls.join(' '));
  assert.ok(r.notes.some((x) => /проверить не удалось: среда не запустилась/.test(x)));
});

test('9. рецензенты выбыли: причина в том, что рецензии не было', async () => {
  const r = await open({ req: { onUnavailable: 'continue' }, script: but({ relevance: (p: ProviderId) => (p === 'agy' ? null : lost()) }) }).go();
  assert.equal(r.claim.status, 'INSUFFICIENT_EVIDENCE');
  assert.match(reasons(r), /рецензии не было/);
  assert.doesNotMatch(reasons(r), /не проверяет/);
});

// ——— 4, 12. Допрос ———

const both = (p: ProviderId) => ({ summary: '', findings: p === 'agy' ? [] : [finding()] });
const refute = reply({ verdict: 'refuted', reason: 'Так задумано.', quote_file: 'calc.py', quote: 'return x + 1' });

test('4. соавтора находки не спрашивают, если есть кто-то независимый', async () => {
  const c = open({ script: but({ investigate: both, cross: { replies: [refute] } }) });
  const r = await c.go();
  assert.deepEqual(c.calls.filter((x) => x.startsWith('cross')), ['cross:agy']);
  assert.match(reasons(r), /Автор снял обвинение/);
});

test('4. поддержка соавтора не считается и не мешает снять обвинение', async () => {
  // Все трое нашли одно и то же. Спросить некого, кроме соавторов: один возражает, другой повторяет себя.
  const c = open({ script: but({ investigate: { summary: '', findings: [finding()] }, cross: (p: ProviderId) => ({ replies: [p === 'agy' ? refute : reply()] }) }) });
  const r = await c.go();
  assert.deepEqual(r.claim.alsoFoundBy, ['codex', 'agy']);
  assert.match(reasons(r), /Автор снял обвинение/);
});

const WHY = 'Ни документация, ни тесты, ни имя функции не обещают такого значения.';
test('12. ответ «ожидание ни на чём не основано» доходит до автора, решает по-прежнему опыт', async () => {
  const cross = { replies: [reply({ verdict: 'unfounded', reason: WHY })] };
  const c = open({ script: but({ cross, rebuttal: { answers: [{ claim: 'F01', stance: 'maintain', speech: 'Обещает имя.', reason: '' }] } }) });
  const r = await c.go();
  assert.ok(c.prompts.get('rebuttal:claude')!.includes(WHY));
  assert.ok(r.claim.replies.some((x) => x.verdict === 'unfounded' && x.reason === WHY));
  assert.equal(r.claim.status, 'CONFIRMED');
});

test('12. без обоснования это только сомнение, автора им не беспокоят', async () => {
  const c = open({ script: but({ cross: { replies: [reply({ verdict: 'unfounded', reason: 'Нет.' })] } }) });
  const r = await c.go();
  assert.ok(!c.calls.some((x) => x.startsWith('rebuttal')));
  assert.equal(r.claim.replies[0]!.verdict, 'not_established');
  assert.match(c.prompts.get('cross:codex')!, /не возражай ради спора/);
});

// ——— 5. Объединение находок ———

const calc = bytes({ 'calc.py': SOURCE });
const merge = (a: Finding, b: Finding) => buildDocket(new Map<ProviderId, Finding[]>([['claude', [a]], ['codex', [b]]]), calc);

test('5. разные ошибки на одной строке остаются раздельными', () => {
  const a = finding({ title: 'Скидка применяется дважды', observed: 'Функция возвращает сумму со скидкой, хотя скидка уже учтена в цене', trigger: 'товар со скидкой', expected: 'скидка один раз' });
  const b = finding({ title: 'Дробная сумма теряет копейки', observed: 'Функция возвращает сумму, округлённую вниз до рубля', trigger: 'цена 10.99', expected: 'копейки сохранятся' });
  assert.equal(merge(a, b).claims.length, 2);
});

test('5. каждое объединение видно в журнале', async () => {
  const other = finding({ title: 'Прибавляется лишняя единица', observed: 'лишняя единица, возвращается 2 вместо 1' });
  const r = await open({ script: but({ investigate: (p: ProviderId) => ({ summary: '', findings: p === 'claude' ? [finding()] : p === 'codex' ? [other] : [] }) }) }).go();
  assert.equal(r.view.claims.length, 1);
  const note = r.events.find((e) => e.key === 'merge:0')!;
  assert.match(String(note.data.text), /Прибавляется лишняя единица.*объединена с «Лишняя единица»/);
  assert.equal(note.data.claim, 'F01');
});

// ——— 6. Длинная команда ———

test('6. большой набор node:test не попадает в командную строку', async () => {
  const many = Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`packages/module-${i}/src/feature-${i}.test.js`, "import 'node:test'"]));
  assert.ok(detectToolchain(bytes({ 'package.json': '{}', ...many }))!.suite!.argv.join(' ').length < 1000);
  const sb = new Sandbox(join(tmp, 'sb'), 'long');
  const r = await sb.run({ image: 'нет-такого-образа', files: bytes({ 'a.txt': 'x' }), argv: ['x'.repeat(60_000)], timeoutSec: 5, runId: 'long' });
  assert.equal(r.trouble, 'NO_SANDBOX', 'сбой запуска описан, а не брошен исключением');
});

// ——— 7. Ответ не по схеме ———

test('7. ответ не по схеме — обычный отказ: без слепого повтора и с восстановлением', async () => {
  let bad = true;
  const c = open({ script: but({ investigate: (p: ProviderId) => (p === 'agy' && bad ? { summary: '' } : null) }) });
  const asked = () => c.calls.filter((x) => x === 'investigate:agy').length;
  const a = await c.go();
  assert.equal(a.end, 'paused');
  assert.equal(a.view.providers.agy.problem!.kind, 'INVALID_OUTPUT');
  assert.ok(!existsSync(join(c.dir, 'attempts/investigate-agy/answer.json')));
  assert.equal((await c.go('CASE_RESUMED')).end, 'paused');
  assert.equal(asked(), 1, 'без разрешения платный запрос не повторяется');
  bad = false;
  assert.equal((await c.go('RETRY_APPROVED', 'CASE_RESUMED')).end, 'done');
  assert.equal(asked(), 2);
});

test('7. оплаченный ответ, который прежняя версия не разобрала, берётся с диска без нового запроса', async () => {
  const c = open({ script: but({ investigate: (p: ProviderId) => (p === 'claude' ? { fail: 'FAILED', detail: LOST_FORM } : null) }) });
  assert.equal((await c.go()).end, 'paused');
  const asked = c.calls.length;
  assert.equal((await c.go('CASE_RESUMED')).end, 'paused', 'разобрать нечего: ждём решения');
  assert.equal(c.calls.length, asked);
  writeFileSync(join(c.dir, 'attempts/investigate-claude/1/fake.json'), JSON.stringify({ ok: true, output: { findings: [finding()] } }));
  const r = await c.go('CASE_RESUMED');
  assert.equal(r.end, 'done');
  assert.equal(c.calls.filter((x) => x === 'investigate:claude').length, 1);
  assert.equal(r.claim.file, 'calc.py');
});

test('7. дело прежней версии с сохранённым плохим ответом можно продолжить', async () => {
  const c = open();
  const base = join(c.dir, 'attempts/investigate-agy');
  let stop = true;
  const d = open({ script: but({ cross: () => (stop ? lost() : null) }) });
  await d.go();
  // Так выглядел диск: ответ сохранён, попытка записана удачной.
  const old = join(d.dir, 'attempts/investigate-agy');
  writeFileSync(join(old, 'answer.json'), '{"summary":""}');
  writeFileSync(join(old, '1/fake.json'), JSON.stringify({ ok: true, output: { summary: '' } }));
  rmSync(join(d.dir, 'docket.json'), { force: true });
  stop = false;
  assert.equal((await d.go('CASE_RESUMED')).end, 'paused');
  assert.equal((await d.go('CASE_RESUMED')).end, 'paused');
  assert.equal(d.calls.filter((x) => x === 'investigate:agy').length, 1);
  await d.go('RETRY_APPROVED', 'CASE_RESUMED');
  assert.equal(d.calls.filter((x) => x === 'investigate:agy').length, 2);
  assert.ok(!existsSync(base));
});

// ——— 10. Зависимости ———

test('10. скобки в имени пакета не обрывают список зависимостей', () => {
  const toml = '[project]\ndependencies = [\n  "fastapi>=0.1", # основа [не список]\n  "uvicorn[standard]>=0.2",\n  \'httpx\',\n]\n[tool.x]\nb = ["нет"]\n';
  const deps = detectToolchain(bytes({ 'pyproject.toml': toml, 'a.py': '' }))!.deps!;
  assert.deepEqual(deps.manifests.get('requirements.txt')!.toString().trim().split('\n'), ['fastapi>=0.1', 'uvicorn[standard]>=0.2', 'httpx']);
});

// ——— 11. Мелкие ———

test('11. плавающий опыт не пишет «подтвердилось»', async () => {
  const r = await open({ shot: (code, _r, n) => (!code || n !== 2 ? OK : FAIL) }).go();
  assert.equal(r.claim.status, 'CONTESTED');
  const said = String(r.events.find((e) => e.type === 'TEST_FINISHED' && e.data.phase === 'before')!.data.text);
  assert.equal(said, 'Повторы дали разный результат: прошли 2 из 3.');
});

test('11. цитата: одного слова мало, длинная сверяется вся', () => {
  const src = 'a = first()\nb = second()\nc = third()\nd = fourth()\nreturn a\n';
  assert.equal(locateQuote(src, 'return', 5), null);
  assert.ok(locateQuote(src, 'second()', 2));
  assert.deepEqual(locateQuote(src, 'a = first()\nb = second()\nc = third()\nd = fourth()\nreturn a', 1), { start: 1, end: 5 });
  assert.equal(locateQuote(src, 'a = first()\nb = second()\nc = third()\nd = fourth()\nreturn выдумка', 1), null);
});

test('11. настройки раннеров и app/tests.py защищены от исправления', () => {
  for (const f of ['pyproject.toml', 'setup.cfg', 'vitest.config.ts', 'web/vite.config.mts', 'jest.config.js', 'app/tests.py']) assert.ok(isProtected(f), f);
  for (const f of ['app/contests.py', 'src/config.ts', 'latest.py']) assert.ok(!isProtected(f), f);
});

test('11. ветка изменилась за время дела: исправление устарело', async () => {
  const change = (file: string, text: string) => {
    const c = open({ script: but({ review: () => {
      writeFileSync(join(c.request.repo, file), text);
      git(c.request.repo, 'add', '.');
      git(c.request.repo, 'commit', '-qm', 'y');
      return null;
    } }) });
    return c.go();
  };
  const stale = (await change('calc.py', 'def bump(x):\n    return x + 2\n')).claim.patch!;
  assert.equal(stale.status, 'rejected');
  assert.match(stale.problems.join(' '), /устарел/i);
  assert.equal((await change('readme.txt', 'другой файл')).claim.patch!.status, 'verified');
});

test('11. опыт, который не обращается к коду проекта, не доказывает ничего', async () => {
  const bare = "import unittest\nclass T(unittest.TestCase):\n    def test(self):\n        self.fail('COURT F01: calc.py')";
  const c = open({ shot: () => FAIL, script: but({ repro: draft(bare), 'repro-fix': draft("import unittest\nassert False, 'COURT F01'") }) });
  const r = await c.go();
  assert.equal(r.claim.status, 'INSUFFICIENT_EVIDENCE');
  assert.match(reasons(r), /не обращается к коду проекта/);
});

// ——— Старые дела ———

test('дело прежней версии продолжается без новых платных вопросов', async () => {
  let stop = true;
  const c = open({ script: but({ investigate: both, repro: () => (stop ? lost() : null) }) });
  assert.equal((await c.go()).end, 'paused');
  const docket = join(c.dir, 'docket.json');
  const { merged, ...old } = JSON.parse(readFileSync(docket, 'utf8'));
  assert.equal(merged.length, 1);
  writeFileSync(docket, JSON.stringify(old));
  writeFileSync(join(c.dir, 'attempts/cross-agy/question'), 'вопрос прежней версии');
  stop = false;
  const r = await c.go('RETRY_APPROVED', 'CASE_RESUMED');
  assert.equal(r.end, 'done');
  assert.equal(c.calls.filter((x) => x === 'cross:agy').length, 1);
  assert.equal(r.claim.status, 'CONFIRMED');
});

test('объявленный вердикт прежней версии не пересматривается и не стоит новых запросов', async () => {
  let stop = true;
  const c = open({ script: but({ patch: () => (stop ? lost() : null) }) });
  assert.equal((await c.go()).claim.status, 'CONFIRMED');
  // Опыт из старого дела новую проверку не прошёл бы.
  const f = join(c.dir, 'attempts/repro-agy/answer.json');
  writeFileSync(f, readFileSync(f, 'utf8').replace('from calc import bump', 'VALUE = 1'));
  stop = false;
  const before = c.calls.length;
  const r = await c.go('RETRY_APPROVED', 'CASE_RESUMED');
  assert.equal(r.claim.status, 'CONFIRMED');
  assert.ok(!c.calls.slice(before).some((x) => /repro|relevance/.test(x)), c.calls.slice(before).join(' '));
});

test('схема ответа: лишнее поле не мешает, пропавшее видно по имени', () => {
  assert.equal(P.misfit(P.REPLIES, { replies: [{ ...reply(), extra: 1 }] }), null);
  assert.match(P.misfit(P.REPLIES, { replies: [{ ...reply(), verdict: 'maybe' }] })!, /replies\[0\]\.verdict/);
  assert.match(P.misfit(P.REPLIES, {})!, /replies/);
});
