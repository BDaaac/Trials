// Живые проверки песочницы. Без запущенного Docker пропускаются, а не считаются пройденными.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { detectToolchain, failedAsClaimed, probePlan, runTests, type SuitePlan } from '../src/core/runners.ts';
import { BASE_IMAGES, Sandbox } from '../src/core/sandbox.ts';

const sb = new Sandbox(mkdtempSync(join(tmpdir(), 'court-docker-')), `test-${process.pid}`);
const status = await sb.status();
const py = status.ok ? await sb.imageId(BASE_IMAGES.python) : null;
const js = status.ok ? await sb.imageId(BASE_IMAGES.node) : null;
const skip = !status.ok ? status.detail : !py || !js ? 'нет базовых образов' : false;
const files = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
let n = 0;
const id = () => `t${process.pid}-${++n}`;
const shell = (cmd: string, timeoutSec = 20) =>
  sb.run({ image: py!, files: files({ 'a.txt': 'x' }), argv: ['sh', '-c', cmd], timeoutSec, runId: id() });

after(async () => {
  if (status.ok) assert.equal(await sb.sweep(true), 0, 'остались контейнеры');
});

const BUGGY = 'def send(task, post):\n    ids = iter(("A17", "B29"))\n    for attempt in range(2):\n        key = next(ids)\n        try:\n            return post(task, key)\n        except TimeoutError:\n            if attempt:\n                raise\n';
const PROBE = `import unittest
from retry import send
class T(unittest.TestCase):
    def test_one_operation(self):
        done = set()
        def post(task, key):
            first = not done
            done.add(key)
            if first: raise TimeoutError()
        send('t', post)
        self.assertEqual(len(done), 1, 'COURT F01: одна операция')
`;

test('python: ошибка воспроизводится, исправление проходит, сбой импорта отличим', { skip }, async () => {
  const plan = probePlan('python', 'court_f01.py');
  const run = (src: string, probe = PROBE) => runTests(sb, py!, plan, files({ 'retry.py': src, 'court_f01.py': probe }), id());
  const before = await run(BUGGY);
  assert.equal(before.outcome, 'ASSERTION_FAILED', before.detail + before.log);
  assert.ok(failedAsClaimed(before, 'F01') && !failedAsClaimed(before, 'F02'));
  const fixed = BUGGY.replace('        key = next(ids)\n', '').replace('    for attempt', '    key = next(ids)\n    for attempt');
  assert.equal((await run(fixed)).outcome, 'PASSED');
  assert.equal((await run(BUGGY, 'import nothing_here\n')).outcome, 'COLLECTION_ERROR');
  assert.equal((await run(BUGGY, 'x = 1\n')).outcome, 'COLLECTION_ERROR');
});

test('python: раскладка src видна опыту, дочернему процессу и тестам, стандартную библиотеку не заслоняет', { skip }, async () => {
  const f = files({ 'src/shop/__init__.py': '', 'src/shop/retry.py': BUGGY, 'src/types.py': 'x = 1\n', 'tests/test_a.py': 'import unittest, shop.retry\nclass T(unittest.TestCase):\n    def test_a(self): self.assertTrue(shop.retry.send)\n' });
  const run = (probe: string) => runTests(sb, py!, probePlan('python', 'court_f01.py', f, 'src/shop/retry.py'), new Map(f).set('court_f01.py', Buffer.from(probe)), id());
  const before = await run(PROBE.replace('from retry', 'from shop.retry'));
  assert.ok(failedAsClaimed(before, 'F01'), before.detail + before.log);
  assert.equal((await run('import unittest, subprocess, sys\nclass T(unittest.TestCase):\n    def test_a(self): subprocess.run([sys.executable, "-c", "import shop.retry, types; types.FunctionType"], check=True)\n')).outcome, 'PASSED');
  assert.equal((await run('import shop.nothing\n')).outcome, 'COLLECTION_ERROR');
  const suite = await runTests(sb, py!, detectToolchain(f)!.suite!, f, id());
  assert.deepEqual([suite.outcome, suite.cases.length], ['PASSED', 1], suite.detail);
});

test('node: падение, ошибка импорта и пустой файл различаются', { skip }, async () => {
  const plan = probePlan('node', 'court_f01.test.mjs');
  const run = (src: string) => runTests(sb, js!, plan, files({ 'court_f01.test.mjs': src }), id());
  const bad = await run("import test from 'node:test'; import assert from 'node:assert/strict'; test('a', () => assert.equal(2, 1, 'COURT F01: x'));");
  assert.equal(bad.outcome, 'ASSERTION_FAILED', bad.log);
  assert.ok(failedAsClaimed(bad, 'F01'), bad.detail);
  assert.equal((await run("import './missing.mjs';")).outcome, 'COLLECTION_ERROR');
  assert.equal((await run('')).outcome, 'COLLECTION_ERROR');
  assert.equal((await run("import test from 'node:test'; test('ok', () => {});")).outcome, 'PASSED');
});

test('node: тесты в глубоких папках находятся все, node_modules пропускается', { skip }, async () => {
  const one = (name: string) => `import test from 'node:test'; test('${name}', () => {});`;
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`packages/module-with-a-long-name-${i}/src/feature-${i}.${i % 2 ? 'test' : 'spec'}.${i % 3 ? 'mjs' : 'ts'}`, one(`t${i}`)]));
  const f = files({ 'package.json': '{"type":"module"}', ...many, 'node_modules/x/a.test.js': "throw new Error('чужой тест')" });
  const r = await runTests(sb, js!, detectToolchain(f)!.suite!, f, id(), 300);
  assert.equal(r.outcome, 'PASSED', r.detail);
  assert.equal(new Set(r.cases.map((c) => c.name)).size, 40);
});

test('зависимости: pytest ставится один раз, затем тесты идут без сети', { skip, timeout: 300_000 }, async () => {
  const f = files({ 'm.py': 'x = 1\n', 'test_m.py': 'import m\ndef test_ok(): assert m.x == 1\ndef test_bad(): assert m.x == 2\n' });
  const tc = detectToolchain(f)!;
  assert.equal(tc.suite?.kind, 'pytest');
  const d = await sb.prepareDeps('python', tc.deps!.manifests, tc.deps!.argv, id());
  assert.ok('image' in d, JSON.stringify(d));
  const again = await sb.prepareDeps('python', tc.deps!.manifests, tc.deps!.argv, id());
  assert.ok('image' in again && again.cached);
  const r = await runTests(sb, d.image, tc.suite as SuitePlan, f, id());
  assert.deepEqual(r.cases.map((c) => [c.name, c.status]), [['test_m.test_ok', 'passed'], ['test_m.test_bad', 'failed']], r.log);
});

test('зависимости: Vitest со своей настройкой запускается, компонент .tsx исполняется, пакеты остаются только для чтения', { skip, timeout: 600_000 }, async () => {
  const good = files({
    'package.json': JSON.stringify({ type: 'module', dependencies: { react: '19.2.0', 'react-dom': '19.2.0' }, devDependencies: { vitest: '4.0.18' } }),
    'vite.config.ts': "import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['src/**/*.test.ts'] } });\n",
    'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } } // пути',
    'src/price.ts': 'export enum Cur { Rub = "₽" }\nexport const price = (x: number) => `${x}${Cur.Rub}`;\n',
    'src/price.test.ts': "import { expect, test } from 'vitest';\nimport { price } from './price';\ntest('price', () => expect(price(1)).toBe('1₽'));\n",
    'src/Tag.tsx': "import { price } from '@/price';\nimport './tag.css';\nexport const Tag = ({ x }: { x: number }) => <b>{price(x)}</b>;\n", 'src/tag.css': 'b { color: red }',
  });
  const bad = new Map(good).set('src/price.ts', Buffer.from(good.get('src/price.ts')!.toString().replace('${x}', '${x + 1}')));
  const tc = detectToolchain(good)!;
  const d = await sb.prepareDeps('node', tc.deps!.manifests, tc.deps!.argv, id());
  assert.ok('image' in d, JSON.stringify(d));
  const suite = (f: typeof good) => runTests(sb, d.image, tc.suite!, f, id());
  const ok = await suite(good);
  assert.equal(ok.outcome, 'PASSED', ok.detail + ok.log);
  assert.equal((await suite(bad)).outcome, 'ASSERTION_FAILED');
  assert.equal((await suite(new Map(good).set('vite.config.ts', Buffer.from("import 'no-such-plugin';")))).outcome, 'SETUP_ERROR');

  const code = `import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tag } from './src/Tag.tsx';
test('tag', () => assert.equal(renderToStaticMarkup(createElement(Tag, { x: 1 })), '<b>1₽</b>', 'COURT F01: цена'));
`;
  const probe = (f: typeof good) => runTests(sb, d.image, probePlan('node', 'court_f01.test.mjs', f, 'src/Tag.tsx'), new Map(f).set('court_f01.test.mjs', Buffer.from(code)), id());
  const drawn = await probe(good);
  assert.equal(drawn.outcome, 'PASSED', drawn.detail + drawn.log);
  assert.ok(failedAsClaimed(await probe(bad), 'F01'));
  assert.equal((await probe(new Map(good).set('src/Tag.tsx', Buffer.from('export const Tag = () => <b>;')))).outcome, 'COLLECTION_ERROR');

  const w = await sb.run({ image: d.image, files: good, argv: ['sh', '-c', 'touch node_modules/own && echo можно; touch node_modules/react/x; touch node_modules/.bin/x'], timeoutSec: 20, runId: id() });
  assert.match(w.log, /^можно\n/);
  assert.equal(w.log.match(/Read-only file system/g)?.length, 2, w.log);
});

test('изоляция: нет сети, прав root, записи в корень и папок компьютера', { skip }, async () => {
  const r = await shell('id -u; touch /etc/x 2>&1; ls /mnt /host_mnt 2>&1; python -c "import socket; socket.create_connection((\'1.1.1.1\', 80), 3)" 2>&1 | tail -1; env | grep -iE "proxy|token|key" ; echo end');
  assert.match(r.log, /^10001\n/);
  assert.match(r.log, /Read-only file system/);
  assert.match(r.log, /Network is unreachable/);
  assert.doesNotMatch(r.log, /Users|proxy/i);
});

test('слишком длинная команда — сбой опыта, а не всего дела', { skip }, async () => {
  const r = await sb.run({ image: py!, files: files({ 'a.txt': 'x' }), argv: ['echo', 'x'.repeat(40_000)], timeoutSec: 5, runId: id() });
  assert.equal(r.trouble, 'NO_SANDBOX');
});

test('враждебный код: зависание, память, вывод и размножение процессов', { skip, timeout: 120_000 }, async () => {
  assert.equal((await shell("trap '' TERM; while :; do sleep 1; done", 2)).trouble, 'TIMEOUT');
  const oom = await shell('python -c "b=[bytearray(100000000) for _ in range(60)]"', 30);
  assert.ok(oom.trouble === 'OOM' || (oom.trouble === 'TIMEOUT' && oom.code === 137), JSON.stringify(oom.trouble));
  assert.equal((await shell('yes', 30)).trouble, 'OUTPUT_LIMIT');
  const fork = await shell('python -c "\nimport os\nn=0\ntry:\n  while True:\n    if os.fork()==0:\n      import time; time.sleep(5); os._exit(0)\n    n+=1\nexcept OSError: print(\'limit\', n)"', 30);
  assert.match(fork.log, /limit \d{2,3}\b/);
});
