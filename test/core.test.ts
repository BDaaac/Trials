import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ADAPTERS, LOST_FORM, settle, unfold, type AttemptState } from '../src/core/adapters.ts';
import { attemptFiles, cleanEnv, harvest, startAttempt } from '../src/core/attempt.ts';
import type { ProviderId } from '../src/core/events.ts';
import { Journal, JournalCorruptError, readJournal, unfinishedAttempts } from '../src/core/journal.ts';
import { redact } from '../src/core/redact.ts';
import { classifyRun, detectToolchain, parseJUnit, probeHint, probePlan, pythonRoots, type Files } from '../src/core/runners.ts';
import { ruleOnClaim, ruleOnPatch, type Experiment, type PatchCheck } from '../src/core/verdict.ts';

const here = dirname(fileURLToPath(import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), 'court-'));

function parseFixture(id: ProviderId, name: string): AttemptState {
  const p = ADAPTERS[id].parser('C:\\snap', ['retry.py']);
  readFileSync(join(here, 'fixtures', `${name}.jsonl`), 'utf8').split('\n').forEach((l) => p.push(l));
  return p.state;
}

test('claude: настоящий поток даёт находку, покрытие и квоту', () => {
  const s = parseFixture('claude', 'claude.ok');
  assert.deepEqual([...s.filesRead], ['retry.py']);
  assert.equal(s.quota.length, 2);
  const r = settle(s, { code: 0 });
  assert.ok(r.ok);
  assert.equal((r.output as any).findings[0].line, 7);
});

test('claude: ответ, сложенный в одно поле, не теряется, а настоящий отказ остаётся отказом', () => {
  const folded = (tail: string) => ({ summary: `Всё прочитано.</summary>\n<findings>${tail}</findings>\n</invoke>` });
  assert.deepEqual(unfold(folded('[{"line":7}]')), { summary: 'Всё прочитано.', findings: [{ line: 7 }] });
  for (const x of [folded('<finding><title>Теги вместо JSON</title></finding>'), folded('[{"line":7'), { summary: 'Обычный текст.' }, null, []]) assert.equal(unfold(x), null);

  const talk = (...inputs: unknown[]) => {
    const p = ADAPTERS.claude.parser('C:\\snap', ['a.py']);
    const say = (e: unknown) => p.push(JSON.stringify(e));
    say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'r', name: 'Read', input: { file_path: 'C:\\snap\\a.py' } }] } });
    say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r', content: 'x' }] } });
    inputs.forEach((input, i) => say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `s${i}`, name: 'StructuredOutput', input }] } }));
    say({ type: 'result', subtype: LOST_FORM, is_error: true });
    return settle(p.state, { code: 1 });
  };
  // Берём первый целый ответ: в следующих попытках его уже сокращают.
  const got = talk(folded('<finding/>'), folded('[{"line":7}]'), folded('[]'));
  assert.ok(got.ok);
  assert.deepEqual((got.output as any).findings, [{ line: 7 }]);
  const lost = talk({ summary: 'Обычный текст.' });
  assert.ok(!lost.ok && lost.kind === 'FAILED' && lost.detail.includes(LOST_FORM));
});

test('agy: настоящий поток даёт находку и покрытие', () => {
  const s = parseFixture('agy', 'agy.ok');
  assert.deepEqual([...s.filesRead], ['retry.py']);
  const r = settle(s, { code: 0 });
  assert.ok(r.ok);
  assert.equal((r.output as any).findings[0].line, 7);
});

test('codex: «ошибок нет» без прочитанных файлов — не оправдание', () => {
  const s = parseFixture('codex', 'codex.false-clean');
  assert.deepEqual(s.output, { findings: [] });
  const r = settle(s, { code: 0 });
  assert.ok(!r.ok);
  assert.equal(r.kind, 'NO_COVERAGE');
});

test('обрыв потока и чужой инструмент не превращаются в ответ', () => {
  const p = ADAPTERS.claude.parser('C:\\snap', []);
  p.push('{"type":"assistant","message":{"content":[]}}');
  p.push('{оборвано');
  assert.equal(p.state.unparsedLines, 1);
  const cut = settle(p.state, { code: 1 });
  assert.ok(!cut.ok && cut.kind === 'NO_RESULT');
  p.push('{"type":"assistant","message":{"content":[{"type":"tool_use","id":"1","name":"Bash","input":{}}]}}');
  const bad = settle(p.state, { code: 0 });
  assert.ok(!bad.ok && bad.kind === 'FORBIDDEN_TOOL');
});

test('чтение за пределами снимка не считается покрытием', () => {
  const p = ADAPTERS.agy.parser('C:\\snap', []);
  p.push(JSON.stringify({ step_update: { step_type: 'tool', state: 'DONE', tool_name: 'read_file', tool_info: { parameters: { Path: 'C:\\snapshot2\\x.py' } } } }));
  assert.equal(p.state.filesRead.size, 0);
});

test('окружение дочернего CLI не содержит ключей', () => {
  const env = cleanEnv({ Path: 'C:\\bin', ANTHROPIC_API_KEY: 'k', CLAUDECODE: '1', OPENAI_API_KEY: 'k' });
  assert.deepEqual(env, { PATH: 'C:\\bin' });
});

test('журнал: нумерация, маскировка, повторное открытие', () => {
  const path = join(tmp(), 'case.jsonl');
  const j = new Journal(path, '001');
  j.append({ actor: 'court', type: 'CASE_OPENED', data: { project: 'x' } });
  j.append({ actor: 'claude', type: 'CLAIM', data: { text: 'ключ sk-ant-abcdefghijklmnopqrstuvwx' } });
  j.close();
  assert.ok(!readFileSync(path, 'utf8').includes('sk-ant-'));
  const again = new Journal(path, '001');
  assert.equal(again.append({ actor: 'court', type: 'CASE_COMPLETED', data: {} }).seq, 3);
  again.close();
});

test('журнал: оборванный хвост отбрасывается, дыра в середине — ошибка', () => {
  const path = join(tmp(), 'case.jsonl');
  const j = new Journal(path, '001');
  j.append({ actor: 'court', type: 'CASE_OPENED', data: {} });
  j.close();
  appendFileSync(path, '{"caseId":"001","seq":2,"tM');
  const r = new Journal(path, '001');
  assert.equal(r.recoveredTornTail, true);
  assert.equal(r.append({ actor: 'court', type: 'CASE_STOPPED', data: {} }).seq, 2);
  r.close();
  const lines = readFileSync(path, 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  writeFileSync(path, lines[0] + '\n' + lines[1]!.replace('"seq":2', '"seq":5') + '\n');
  assert.throws(() => readJournal(path), JournalCorruptError);
});

test('журнал демонстрации из кита читается без изменений', () => {
  const { events, tornTail } = readJournal(join(here, 'fixtures', 'demo-case.jsonl'));
  assert.equal(events.length, 18);
  assert.equal(tornTail, false);
  assert.ok(events.every((e) => e.demo));
});

test('незавершённая попытка видна после перезапуска', () => {
  const j = new Journal(join(tmp(), 'case.jsonl'), '001');
  j.append({ actor: 'agy', type: 'ATTEMPT_STARTED', attemptId: 'a1', data: { stage: 'investigate' } });
  j.append({ actor: 'codex', type: 'ATTEMPT_STARTED', attemptId: 'a2', data: { stage: 'investigate' } });
  j.append({ actor: 'codex', type: 'ATTEMPT_FINISHED', attemptId: 'a2', data: { ok: true } });
  assert.deepEqual(unfinishedAttempts(j.events).map((a) => a.attemptId), ['a1']);
  j.close();
});

test('процесс: вывод остаётся на диске, повторный запуск той же попытки запрещён', async () => {
  const dir = join(tmp(), 'a1');
  const fixture = join(here, 'fixtures', 'claude.ok.jsonl');
  const o = {
    exe: { file: process.execPath, prefixArgs: [] },
    invocation: { args: ['-e', `process.stdin.resume();process.stdin.on('end',()=>process.stdout.write(require('fs').readFileSync(${JSON.stringify(fixture)})))`], stdin: 'x' },
    parser: ADAPTERS.claude.parser('C:\\snap', []),
    cwd: here, dir, timeoutMs: 20_000,
  };
  const exit = await startAttempt(o).done;
  assert.equal(exit.code, 0);
  assert.ok(settle(o.parser.state, exit).ok);
  const h = harvest(ADAPTERS.claude, dir, 'C:\\snap', []);
  assert.ok(h && settle(h.parser.state, { code: null }).ok);
  assert.throws(() => startAttempt(o), /уже запускалась/);
});

test('CLI закончил, пока мы разбирали его вывод: ответ не теряется', () => {
  const dir = tmp();
  const { stdout, exit } = attemptFiles(dir);
  writeFileSync(stdout, '{"type":"system"}\n');
  const adapter = {
    ...ADAPTERS.claude,
    parser(root: string, files: readonly string[]) {
      const p = ADAPTERS.claude.parser(root, files);
      return {
        state: p.state,
        push(line: string) {
          p.push(line);
          if (!line.includes('system')) return;
          appendFileSync(stdout, '{"type":"result","subtype":"success","structured_output":{"findings":[]}}\n');
          writeFileSync(exit, JSON.stringify({ code: 0, timedOut: false, stopped: false, ms: 1 }));
        },
      };
    },
  };
  const h = harvest(adapter, dir, 'C:\\snap', [])!;
  assert.ok(settle(h.parser.state, h.exit ?? { code: null }, false).ok);
});

test('процесс: стоп завершает и внука, тайм-аут отличим от остановки', async () => {
  const dir = join(tmp(), 'a2');
  const code = `const c=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e3)'],{stdio:'ignore'});console.log(JSON.stringify({pid:c.pid}));setInterval(()=>{},1e3)`;
  const parser = ADAPTERS.claude.parser('C:\\snap', []);
  const run = startAttempt({
    exe: { file: process.execPath, prefixArgs: [] }, invocation: { args: ['-e', code], stdin: null },
    parser, cwd: here, dir, timeoutMs: 20_000,
  });
  let text = '';
  while (!text.includes('\n')) {
    await new Promise((r) => setTimeout(r, 50));
    text = readFileSync(attemptFiles(dir).stdout, 'utf8');
  }
  const { pid } = JSON.parse(text);
  run.stop();
  const exit = await run.done;
  assert.equal(exit.stopped, true);
  const r = settle(parser.state, exit);
  assert.ok(!r.ok && r.kind === 'STOPPED');
  await new Promise((r2) => setTimeout(r2, 300));
  assert.throws(() => process.kill(pid, 0), 'внук должен быть завершён');
});

const exp = (o: Partial<Experiment>): Experiment => ({
  id: 'E1', outcomes: ['ASSERTION_FAILED', 'ASSERTION_FAILED'], relevanceApproved: true, failedForClaimedReason: true, ...o,
});

test('вердикт по факту', () => {
  const status = (...e: Experiment[]) => ruleOnClaim(e).status;
  assert.equal(status(), 'INSUFFICIENT_EVIDENCE');
  assert.equal(status(exp({})), 'CONFIRMED');
  assert.equal(status(exp({ outcomes: ['PASSED', 'PASSED'] })), 'REFUTED');
  assert.equal(status(exp({ outcomes: ['PASSED'], relevanceApproved: false })), 'INSUFFICIENT_EVIDENCE');
  assert.equal(status(exp({ failedForClaimedReason: false })), 'INSUFFICIENT_EVIDENCE');
  assert.equal(status(exp({ outcomes: ['PASSED', 'ASSERTION_FAILED'] })), 'CONTESTED');
  assert.equal(status(exp({}), exp({ id: 'E2', outcomes: ['PASSED'] })), 'CONTESTED');
  assert.equal(status(exp({ outcomes: ['NO_SANDBOX'] })), 'BLOCKED');
  assert.equal(status(exp({ outcomes: ['SETUP_ERROR'] })), 'BLOCKED');
  assert.equal(status(exp({ outcomes: ['PASSED', 'TIMEOUT', 'TIMEOUT'] })), 'CONTESTED');
});

test('патч: каждая причина отказа срабатывает отдельно', () => {
  const good: PatchCheck = {
    caseBaseSha: 'a', currentBaseSha: 'a', before: 'ASSERTION_FAILED', beforeFailedForClaimedReason: true,
    after: 'PASSED', baselinePassed: ['t1'], afterPassed: ['t1', 't2'], patchedFiles: ['retry.py'],
    protectedTestFiles: ['tests/test_retry.py'], reviewerApproved: true,
  };
  assert.equal(ruleOnPatch(good).verified, true);
  const alone = ruleOnPatch({ ...good, reviewerApproved: null });
  assert.deepEqual([alone.verified, alone.pending], [false, true]);
  assert.equal(ruleOnPatch({ ...good, reviewerApproved: null, after: 'ASSERTION_FAILED' }).pending, false);
  const bad: Partial<PatchCheck>[] = [
    { currentBaseSha: 'b' }, { before: 'PASSED' }, { beforeFailedForClaimedReason: false }, { after: 'TIMEOUT' },
    { afterPassed: ['t2'] }, { patchedFiles: ['.\\Tests\\test_retry.py'] }, { reviewerApproved: false },
    { baselinePassed: ['t1', 't1'] }, { suiteTrouble: 'TIMEOUT', afterPassed: [] },
  ];
  for (const b of bad) assert.equal(ruleOnPatch({ ...good, ...b }).problems.length, 1, JSON.stringify(b));
});

test('маскировка секретов', () => {
  assert.equal(redact('password = "hunter22"'), 'password = "[СКРЫТО]"');
  assert.equal(redact('key = task.id'), 'key = task.id');
  assert.equal(redact('DB_PASSWORD=hunter22 x'), 'DB_PASSWORD=[СКРЫТО] x');
  assert.equal(redact('aws_secret_access_key = "abc/def+1"'), 'aws_secret_access_key = "[СКРЫТО]"');
  assert.equal(redact('postgres://admin:p4ss@db/prod'), 'postgres://admin:[СКРЫТО]@db/prod');
  for (const code of ['password: string', 'password=read_password()', 'def f(password=None, x=1)', 'https://site.ru:8080/a@b']) assert.equal(redact(code), code);
});

test('зависимости: параметры pip, адреса и пути из проекта не доходят до шага с сетью', () => {
  const files = new Map(Object.entries({
    'app.py': 'x', 'test_app.py': 'import pytest', 'requirements.txt':
      '--index-url http://host.docker.internal/simple\n--no-binary :all:\nrequests[socks]>=2,<3 # http\n-r extra/more.txt\n./local\ngit+https://x/y\nattrs==23.1; python_version > "3.8"\n',
    'extra/more.txt': 'six==1.16.0 --hash=sha256:aa\n',
  }).map(([k, v]) => [k, Buffer.from(v)]));
  files.set('requirements/x.txt', Buffer.from('evil @ http://x'));
  const tc = detectToolchain(files)!;
  assert.equal(tc.deps!.manifests.get('requirements.txt')!.toString(), 'requests[socks]>=2,<3\nsix==1.16.0\nattrs==23.1; python_version > "3.8"\npytest\n');
  assert.equal(tc.deps!.manifests.size, 1);
  assert.match(tc.depsNote!, /пропущено строк: 4/);

  // Служебные программы пропускаются, но только если проект их не импортирует и не включает в настройках тестов.
  const dev = (more: Record<string, string>) => detectToolchain(new Map(Object.entries({ 'test_a.py': 'import pytest', 'requirements-dev.txt': 'black==20.8b1\nSphinx\npytest-flake8\npytz\n', ...more }).map(([k, v]) => [k, Buffer.from(v)])))!;
  const listed = (t: ReturnType<typeof dev>) => t.deps!.manifests.get('requirements.txt')!.toString();
  assert.equal(listed(dev({})), 'pytz\npytest\n');
  assert.match(dev({}).depsNote!, /не нужны: black, Sphinx, pytest-flake8/);
  assert.equal(listed(dev({ 'conf.py': 'from sphinx.util import x', 'setup.cfg': 'addopts = --flake8' })), 'Sphinx\npytest-flake8\npytz\npytest\n');

  const pkg = (p: object, lock?: object) => detectToolchain(new Map([['package.json', Buffer.from(JSON.stringify(p))], ...(lock ? [['package-lock.json', Buffer.from(JSON.stringify(lock))] as const] : [])]))!;
  assert.ok(pkg({ dependencies: { a: '^1.0.0', b: 'npm:@x/y@2' } }).deps);
  for (const v of ['user/repo', 'git+https://x/y', 'http://127.0.0.1/a.tgz', 'file:../a']) assert.equal(pkg({ dependencies: { a: v } }).deps, null, v);
  assert.equal(pkg({ dependencies: { a: '1' } }, { packages: { 'node_modules/a': { resolved: 'http://host.docker.internal/a.tgz' } } }).deps, null);
});

const project = (o: Record<string, string>): Files => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));

test('python: папки src и вложенные проекты в путях, плоский проект запускается как раньше', () => {
  const flat = project({ 'app.py': '', 'test_app.py': 'import unittest', 'pkg/__init__.py': '' });
  assert.deepEqual(pythonRoots(flat), []);
  assert.deepEqual(probePlan('python', 'court_f01.py', flat, 'app.py').argv, probePlan('python', 'court_f01.py').argv);
  assert.equal(probeHint(flat, 'app.py'), '');

  const mono = project({
    'packages/a/pyproject.toml': '', 'packages/a/src/a/__init__.py': '', 'packages/b/src/b/x.py': '', 'tools/c/setup.py': '', 'tools/c/c/__init__.py': '',
    'tests/src/no.py': '', 'examples/src/no.py': '', 'web/src/main.ts': '', 'src/__init__.py': '', 'src/own.py': '',
  });
  assert.deepEqual(pythonRoots(mono), ['packages/a/src', 'packages/b/src', 'tools/c'], 'src с __init__.py сам пакет');
  assert.equal(pythonRoots(mono, 'packages/b/src/b/x.py')[0], 'packages/b/src', 'свой пакет раньше соседнего');
  assert.ok(probePlan('python', 'court_f01.py', mono, 'tools/c/c/__init__.py').argv.includes('/work/tools/c:/work/packages/a/src:/work/packages/b/src'));
  assert.match(probeHint(mono, 'packages/b/src/b/x.py'), /packages\/b\/src, packages\/a\/src/);

  // Обход от корня не видит папок без __init__.py: их называем сами, а внутрь пакета второй раз не заходим.
  const t = 'import unittest';
  const argv = detectToolchain(project({ 'tests/test_a.py': t, 'tests/unit/__init__.py': '', 'tests/unit/test_b.py': t, 'pkg/__init__.py': '', 'pkg/test_c.py': t }))!.suite!.argv;
  assert.deepEqual(argv.slice(argv.indexOf('discover')), ['discover', '.', 'tests']);
});

test('tsx и jsx: собираем компилятором проекта, а без него честно отказываемся', () => {
  const react = { react: '^19.0.0', 'react-dom': '^19.0.0' };
  const pkg = (devDependencies: object, dependencies: object = react) => project({ 'package.json': JSON.stringify({ dependencies, devDependencies }) });
  const no = (f: Files) => detectToolchain(f, 'node')!.noJsx;
  for (const dev of [{ esbuild: '1' }, { tsx: '4' }, { vite: '^8.0.0' }, { vitest: '^3.0.0' }, { typescript: '~5.4.2' }]) assert.equal(no(pkg(dev)), null, JSON.stringify(dev));
  for (const dev of [{}, { typescript: '^7.0.0' }, { typescript: 'latest' }]) assert.match(no(pkg(dev))!, /нечем собрать/, JSON.stringify(dev));
  assert.match(no(pkg({ vite: '8' }, { 'solid-js': '1' }))!, /React или Preact/);
  assert.match(no(pkg({ vite: '8', x: 'git+https://x/y' }))!, /не устанавливались/);

  const f = pkg({ vite: '8' });
  const plan = probePlan('node', 'court_f01.test.mjs', f, 'src/Cart.tsx');
  assert.equal(plan.argv[1], '--import');
  assert.ok(plan.argv.join(' ').length < 20_000, 'команда должна влезать в предел Windows');
  // Обычному коду зависимости проекта по-прежнему не нужны.
  assert.deepEqual(probePlan('node', 'court_f01.test.mjs', f, 'src/cart.ts'), probePlan('node', 'court_f01.test.mjs'));
  assert.equal(probeHint(f, 'src/cart.ts'), '');
  assert.match(probeHint(f, 'src/Cart.tsx'), /renderToStaticMarkup из react-dom\/server/);
  assert.match(probeHint(pkg({ vite: '8' }, { react: '19' }), 'src/Cart.tsx'), /Отрисовать компонент нечем/);
});

test('нет браузера — сбой среды, даже если его поймал doesNotThrow с меткой', () => {
  const xml = (why: string) => Buffer.from(`<testcase name="a" classname="test"><failure message="Got unwanted exception: COURT F01: x">AssertionError [ERR_ASSERTION]: Got unwanted exception: COURT F01: x Actual message: ${why}</failure></testcase>`);
  const run = (about: string, why: string) => classifyRun(probePlan('node', 'court_f01.test.mjs', new Map(), about),
    { trouble: null, detail: '', code: 1, log: '', ms: 1, out: new Map([['report.xml', xml(why)]]) }).outcome;
  assert.equal(run('a.tsx', 'window is not defined'), 'COLLECTION_ERROR');
  assert.equal(run('a.tsx', 'Cannot read properties of undefined'), 'ASSERTION_FAILED');
  assert.equal(run('a.ts', 'window is not defined'), 'ASSERTION_FAILED');
});

test('node:test: сотни тестовых файлов не удлиняют команду', () => {
  const src = Buffer.from("import test from 'node:test'");
  const many = new Map(Array.from({ length: 1000 }, (_, i) => [`packages/service/src/component-${i}/a.test.mjs`, src]));
  many.set('.github/scripts/b.test.mjs', src);
  const { argv } = detectToolchain(many)!.suite!;
  assert.ok(argv.join(' ').length < 1000);
  assert.ok(argv.includes('.github/scripts/b.test.mjs'), 'папку с точкой шаблон не увидит');
});

test('отчёт node: «>» в имени и одинаковые имена в разных файлах не теряются', () => {
  const xml = '<testcase name="a => b" classname="test" file="/work/a.test.mjs"/><testcase name="works" classname="test" file="/work/b.test.mjs"><failure type="x" message="1 > 0">AssertionError</failure></testcase>';
  assert.deepEqual(parseJUnit(xml, 'node').map((c) => [c.name, c.status]), [['a.test.mjs › a => b', 'passed'], ['b.test.mjs › works', 'failed']]);
});

test('временная ошибка потока не отменяет полученный ответ', () => {
  const p = ADAPTERS.codex.parser('C:\\snap', []);
  p.push('{"type":"error","message":"Reconnecting... 1/5"}');
  p.push('{"type":"item.completed","item":{"type":"agent_message","text":"{\\"findings\\":[]}"}}');
  p.push('{"type":"turn.completed","usage":{}}');
  assert.ok(settle(p.state, { code: 0 }, false).ok);
});
