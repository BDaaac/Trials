// «Проверить, исправлено ли». Живая часть идёт в Docker и без него пропускается.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import type { Agents } from '../src/core/agents.ts';
import { Court } from '../src/core/court.ts';
import { judgeRuns, lostNames } from '../src/core/recheck.ts';
import { prepareImage, type Files, type TestRun } from '../src/core/runners.ts';
import { BASE_IMAGES, Sandbox } from '../src/core/sandbox.ts';
import { createSnapshot } from '../src/core/snapshot.ts';

const tmp = mkdtempSync(join(tmpdir(), 'court-re-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const run = (outcome: string, message = '', log = 'COURT_STEP шаг'): TestRun =>
  ({ outcome, detail: message || outcome, cases: [{ name: 't', status: outcome === 'PASSED' ? 'passed' : outcome === 'ASSERTION_FAILED' ? 'failed' : 'error', message }], log, ms: 1 }) as TestRun;
const files = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));

test('Исход по запускам: ни сбой среды, ни ошибка загрузки не становятся «исправлено»', () => {
  const says = (...r: TestRun[]) => judgeRuns(r, 'F01').outcome;
  const ok = run('PASSED'), bad = run('ASSERTION_FAILED', 'COURT F01: одна операция');
  assert.equal(says(ok, ok, ok), 'fixed');
  assert.equal(says(bad, bad, bad), 'still');
  assert.equal(says(ok, bad, ok), 'still', 'падает не всегда, но падает');
  assert.equal(says(run('ASSERTION_FAILED', 'другая проверка')), 'stale');
  assert.equal(says(run('COLLECTION_ERROR', 'ImportError')), 'stale');
  for (const o of ['TIMEOUT', 'OOM', 'SETUP_ERROR', 'NO_SANDBOX']) assert.equal(says(ok, run(o)), 'unknown', o);
  assert.equal(says(run('PASSED', '', ''), ok, ok), 'unknown', 'опыт не показал шагов');
  assert.equal(says(), 'unknown');
});

test('Пропавшее имя: переименование заметно, перенос и посторонние слова нет', () => {
  const before = files({ 'm.py': 'def send(a):\n    pass\n\nLIMIT = 3\n', 'README.md': 'def other():' });
  const t = 'from m import send\nsend(1)\nother = 1';
  assert.deepEqual(lostNames(t, before, files({ 'm.py': 'def deliver(a):\n    pass\n' }), 'm.py'), ['send']);
  assert.deepEqual(lostNames(t, before, before, 'm.py'), []);
  assert.deepEqual(lostNames(t, before, files({ 'm.py': 'from n import send', 'n.py': 'async def send(a):\n    pass' }), 'm.py'), []);
  assert.deepEqual(lostNames('new Shop().total()', files({ 'a.js': 'class Shop {\n  total(x) {\n  }\n}' }), files({ 'a.js': 'class Shop {\n  sum(x) {\n  }\n}' }), 'a.js'), ['total']);
});

test('Образ с зависимостями: запрет и сбой установки честно названы', async () => {
  const lab = (made: object) => ({ imageId: async () => 'base', pullBase: async () => null, prepareDeps: async () => made }) as unknown as Sandbox;
  const project = files({ 'requirements.txt': 'six==1.17.0\n', 'a.py': 'import six\n' });
  const go = (made: object, allow: boolean) => prepareImage(lab(made), project, 'python', allow, 'x', new AbortController().signal);
  assert.deepEqual(await go({ image: 'deps' }, true), { image: 'deps', notes: [], failed: null });
  assert.match((await go({ image: 'deps' }, false)).failed!, /запрещено/);
  const bad = await go({ error: 'нет сети' }, true);
  assert.deepEqual([bad.image, bad.failed, bad.notes[0]!.key], ['base', 'Зависимости не установились: нет сети', 'deps']);

  // Одно требование без готового пакета: остальные ставятся. Так было с black в деле о schedule, теперь его пропускают раньше.
  const tried: string[][] = [];
  const picky = { imageId: async () => 'base', pullBase: async () => null, prepareDeps: async (_r: string, m: Files) => {
    tried.push(m.get('requirements.txt')!.toString('utf8').trim().split('\n'));
    return tried.length === 1 ? { error: 'ERROR: Could not find a version that satisfies the requirement orjson==2.0.1 (from versions: 22.1.0)\nERROR: No matching distribution found for orjson==2.0.1' } : { image: 'part' };
  } } as unknown as Sandbox;
  const part = await prepareImage(picky, files({ 'requirements-dev.txt': 'orjson==2.0.1\npytz\n' }), 'python', true, 'x', new AbortController().signal);
  assert.deepEqual([part.image, part.failed], ['part', null]);
  assert.deepEqual(tried.map((x) => x.includes('orjson==2.0.1')), [true, false]);
  assert.ok(tried[1]!.includes('pytz'));
  assert.match(part.notes[0]!.text, /не все.*orjson==2\.0\.1/);
});

const never: Agents = {
  start() { throw new Error('Модель не должна запускаться'); },
  recover() { throw new Error('Модель не должна запускаться'); },
};
const git = (dir: string, ...a: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: dir }).toString();
const write = (dir: string, all: Record<string, string>) => {
  for (const [f, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
};

const sandbox = new Sandbox(join(tmp, 'docker'), `re-${process.pid}`);
let n = 0;
/** Закрытое дело с одной подтверждённой ошибкой, как его оставляет суд. */
function closed(project: Record<string, string>, file: string, probe: string, box: Sandbox = sandbox, allowDeps = false) {
  const repo = join(tmp, `repo${++n}`), root = join(tmp, `root${n}`), dir = join(root, 'cases/002');
  write(repo, project);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'x');
  mkdirSync(dir, { recursive: true });
  const snap = createSnapshot({ repo, ref: 'main', dest: join(dir, 'snapshot') });
  const request = {
    repo, ref: 'main', scope: { kind: 'project' }, includeDirty: false, privatePaths: [], providers: ['claude'], mode: 'fast', maxClaims: 1, allowDeps, onUnavailable: 'ask',
  };
  const line = (seq: number, actor: string, type: string, data: object) => JSON.stringify({ caseId: '002', seq, tMs: seq, actor, type, data });
  write(dir, {
    'case.json': JSON.stringify({ id: '002', project: 'проба', branch: 'main', createdAt: null, request }),
    'snapshot.json': JSON.stringify(snap),
    [`tests/F01${file.endsWith('.py') ? '.py' : '.mjs'}`]: probe,
    'journal.jsonl': `${[
      line(1, 'court', 'CASE_OPENED', { project: 'проба', branch: 'main' }),
      line(2, 'claude', 'CLAIM', { id: 'F01', evidence: '01', title: 'Ошибка', alsoFoundBy: [], file, line: 1, endLine: 1 }),
      line(3, 'court', 'VERDICT', { claim: 'F01', status: 'CONFIRMED', reasons: [] }),
      line(4, 'court', 'CASE_COMPLETED', {}),
    ].join('\n')}\n`,
  });
  const court = new Court({ root, demoDir: resolve(import.meta.dirname, '../resources/demo'), onEvent: () => {}, agents: never, sandbox: box });
  return { repo, dir, court, check: async () => (await court.recheck('002'))!.items[0]! };
}

const PY = 'def half(x):\n    return x / 3\n';
const PROBE = `import unittest
class T(unittest.TestCase):
    def test_half(self):
        import calc
        print('COURT_STEP делю 4 пополам')
        self.assertEqual(calc.half(4), 2, 'COURT F01: половина')
`;
/** Такой опыт прошёл бы и на сломанном файле: он ждёт любую ошибку. */
const LOOSE = `import unittest
class T(unittest.TestCase):
    def test_zero(self):
        print('COURT_STEP делю на ноль')
        try:
            import calc
            calc.ratio(1, 0)
        except Exception:
            return
        self.fail('COURT F01: нужна ошибка')
`;

test('Без Docker ответ «не удалось проверить», демо и чужое состояние отклоняются', async () => {
  const off = { status: async () => ({ ok: false, reason: 'DAEMON_OFF', detail: 'Docker установлен, но не запущен.' }), sweep: async () => 0 } as unknown as Sandbox;
  const c = closed({ 'calc.py': PY }, 'calc.py', PROBE, off);
  const journal = readFileSync(join(c.dir, 'journal.jsonl'), 'utf8');
  assert.equal(c.court.openCase('002').recheck, null, 'старое дело открывается без записей');
  const p = c.court.recheck('002');
  await assert.rejects(c.court.recheck('002'), /повторная проверка/);
  await assert.rejects(c.court.deleteCase('002'), /остановите/);
  assert.deepEqual((await p)!.items, [{ claim: 'F01', outcome: 'unknown', reason: 'Docker установлен, но не запущен.' }]);
  assert.equal(readFileSync(join(c.dir, 'journal.jsonl'), 'utf8'), journal, 'журнал не изменился');
  assert.equal(c.court.openCase('002').recheck!.items[0]!.outcome, 'unknown');
  writeFileSync(join(c.dir, 'rechecks/0002.json'), '{обрыв');
  assert.equal(c.court.openCase('002').recheck!.items[0]!.outcome, 'unknown', 'повреждённая запись не мешает');
  await assert.rejects(c.court.recheck('001'), /запись/);
  assert.match(c.court.brief('002', 'F01'), /court_f01\.py/);
});

test('Остановка не оставляет записи', async () => {
  let release = () => {};
  const slow = { status: () => new Promise((r) => { release = () => r({ ok: false, reason: 'x', detail: 'x' }); }), sweep: async () => 0 } as unknown as Sandbox;
  const c = closed({ 'calc.py': PY }, 'calc.py', PROBE, slow);
  const p = c.court.recheck('002');
  await new Promise((r) => setTimeout(r, 20));
  const stopped = c.court.stopCase('002');
  release();
  await stopped;
  assert.equal(await p, null);
  assert.ok(!existsSync(join(c.dir, 'rechecks')));
});

const status = await sandbox.status();
const has = status.ok && (await sandbox.imageId(BASE_IMAGES.python)) && (await sandbox.imageId(BASE_IMAGES.node));
const skip = !status.ok ? status.detail : has ? false : 'нет базовых образов';
after(async () => { if (status.ok) assert.equal(await sandbox.sweep(true), 0, 'остались контейнеры'); });

test('Docker, Python: падает, исправлено, переименовано, сломано, удалено', { skip }, async () => {
  const c = closed({ 'calc.py': PY, 'other.py': 'x = 1\n' }, 'calc.py', PROBE);
  const file = join(c.repo, 'calc.py');
  assert.equal((await c.check()).outcome, 'still');
  writeFileSync(file, PY.replace('/ 3', '/ 2'));
  const fixed = (await c.court.recheck('002'))!;
  assert.equal(fixed.items[0]!.outcome, 'fixed', JSON.stringify(fixed));
  assert.deepEqual([fixed.dirty, fixed.elsewhere], [1, null], 'несохранённая правка учтена');
  writeFileSync(file, 'def middle(x):\n    return x / 2\n');
  assert.notEqual((await c.check()).outcome, 'fixed');
  writeFileSync(file, 'def half(x:\n');
  assert.equal((await c.check()).outcome, 'stale');
  renameSync(file, join(c.repo, 'calc2.py'));
  assert.equal((await c.check()).outcome, 'stale');
  assert.equal(git(c.repo, 'stash', 'list'), '', 'репозиторий не тронут');
});

test('Docker, Python: опыт, который ждёт любую ошибку, не выдаёт поломку за исправление', { skip }, async () => {
  const src = 'def ratio(a, b):\n    return a / b if b else 0\n';
  const c = closed({ 'calc.py': src }, 'calc.py', LOOSE);
  const file = join(c.repo, 'calc.py');
  assert.equal((await c.check()).outcome, 'still');
  writeFileSync(file, src.replace('ratio', 'share'));
  assert.equal((await c.check()).outcome, 'stale', 'переименование');
  writeFileSync(file, `${src}def broken(:\n`);
  assert.equal((await c.check()).outcome, 'stale', 'файл не собирается');
  writeFileSync(file, 'def ratio(a, b):\n    return a / b\n');
  assert.equal((await c.check()).outcome, 'fixed');
});

test('Docker, Node: JavaScript и TypeScript', { skip }, async () => {
  const probe = (f: string) => `import test from 'node:test';
import assert from 'node:assert/strict';
import { half } from './${f}';
test('half', () => { console.log('COURT_STEP делю 4'); assert.equal(half(4), 2, 'COURT F01: половина'); });
`;
  for (const [f, src] of [['calc.mjs', 'export const half = (x) => x / 3;\n'], ['calc.ts', 'export const half = (x: number): number => x / 3;\n']] as const) {
    const c = closed({ [f]: src }, f, probe(f));
    assert.equal((await c.check()).outcome, 'still', f);
    writeFileSync(join(c.repo, f), src.replace('/ 3', '/ 2'));
    const r = await c.check();
    assert.equal(r.outcome, 'fixed', `${f}: ${r.reason}`);
    writeFileSync(join(c.repo, f), src.replace('half', 'middle'));
    assert.equal((await c.check()).outcome, 'stale', f);
  }
});

test('Docker, TSX: без компилятора проекта ответа нет, с ним падение, исправление и поломка различаются', { skip, timeout: 600_000 }, async () => {
  const file = 'src/Tag.tsx';
  const code = `import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
test('half', async () => {
  let html = 'не собрался';
  try { html = renderToStaticMarkup(createElement((await import('./src/Tag.tsx')).Tag, { x: 4 })); } catch {}
  console.log('COURT_STEP', html);
  assert.notEqual(html, '<b>3</b>', 'COURT F01: половина');
});
`;
  const tsx = 'export const Tag = ({ x }: { x: number }) => <b>{x - 1}</b>;\n';
  const project = { 'package.json': JSON.stringify({ dependencies: { react: '19.2.0', 'react-dom': '19.2.0' }, devDependencies: { typescript: '5.9.3' } }), [file]: tsx };
  assert.deepEqual(await closed(project, file, code).check(), { claim: 'F01', outcome: 'unknown', reason: 'Зависимости проекта не устанавливались: это запрещено в настройках дела.' });
  const c = closed(project, file, code, sandbox, true);
  assert.equal((await c.check()).outcome, 'still');
  writeFileSync(join(c.repo, file), tsx.replace('x - 1', 'x / 2'));
  const fixed = await c.check();
  assert.equal(fixed.outcome, 'fixed', fixed.reason);
  writeFileSync(join(c.repo, file), tsx.replace('</b>', ''));
  assert.deepEqual(await c.check(), { claim: 'F01', outcome: 'stale', reason: `Файл ${file} не собирается.` });
});

test('Docker: открыта другая ветка — её правки не выдаются за проверенные', { skip }, async () => {
  const c = closed({ 'calc.py': PY }, 'calc.py', PROBE);
  git(c.repo, 'checkout', '-qb', 'fix');
  writeFileSync(join(c.repo, 'calc.py'), PY.replace('/ 3', '/ 2'));
  const r = (await c.court.recheck('002'))!;
  assert.deepEqual([r.elsewhere, r.dirty, r.items[0]!.outcome], ['fix', 0, 'still']);
});
