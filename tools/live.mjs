// Настоящее дело в настоящем окне: падение движка посреди платного запроса, продолжение без повтора, работа в фоне.
// Расходует лимит Claude Code: 2–4 коротких запроса. node tools/live.mjs <репозиторий> [--provider claude] [--exe ...]
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const root = resolve(import.meta.dirname, '..');
const provider = opt('provider', 'claude');
const exe = opt('exe');
const data = mkdtempSync(join(tmpdir(), 'court-live-'));
const app = await _electron.launch(exe ? { executablePath: resolve(exe), args: [`--data=${data}`] } : { args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${data}`], cwd: root });
const page = await app.firstWindow();
await page.waitForFunction(() => window.act);
const dir = join(data, 'cases', '002');
const events = () => readFileSync(join(dir, 'journal.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const until = async (what, test, ms = 300_000) => {
  const end = Date.now() + ms;
  for (;;) {
    let ok = false;
    try { ok = await test(); } catch { /* файла ещё нет */ }
    if (ok) return console.log('✔', what);
    if (Date.now() > end) throw new Error(`Не дождались: ${what}`);
    await new Promise((r) => setTimeout(r, 300));
  }
};

const id = await page.evaluate(async ([repo, p]) => {
  const r = await window.court.inspectRepo(repo);
  return window.court.startCase({
    repo: r.root, ref: r.branch, scope: { kind: 'project' }, includeDirty: false, privatePaths: [], providers: [p], mode: 'fast', maxClaims: 2, allowDeps: true, onUnavailable: 'ask',
  });
}, [resolve(args[0]), provider]);
assert.equal(id, '002');
await page.evaluate(() => window.act.openCase('002', 'progress', 'end'));
await until('запрос отправлен', () => events().some((e) => e.type === 'ATTEMPT_STARTED'));
await new Promise((r) => setTimeout(r, 2500));

const pid = await app.evaluate(({ app: a }) => a.getAppMetrics().find((m) => m.serviceName === 'THE COURT engine' || m.name === 'THE COURT engine')?.pid);
assert.ok(pid, 'процесс движка найден');
process.kill(pid);
console.log('✔ движок убит посреди запроса');
await until('движок поднялся, дело помечено прерванным', () => page.evaluate(async () => (await window.court.listCases()).find((c) => c.id === '002')?.status === 'interrupted'));
await page.evaluate(() => window.court.resumeCase('002'));

// Закрываем окно: дело обязано продолжаться в фоне.
await page.evaluate(async () => window.court.setSettings({ ...(await window.court.getSettings()), onClose: 'background' }));
await until('дело снова идёт', () => events().at(-1).type !== 'CASE_RESUMED');
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
await until('окно спрятано, приложение живо', () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() === false));
await until('дело закончено в фоне', () => ['CASE_COMPLETED', 'CASE_PAUSED', 'CASE_STOPPED'].includes(events().at(-1).type), 600_000);

const list = events();
assert.equal(list.at(-1).type, 'CASE_COMPLETED', JSON.stringify(list.at(-1).data));
console.log('последнее событие:', list.at(-1).type, '| вердикты:', list.filter((e) => e.type === 'VERDICT').map((e) => `${e.data.claim} ${e.data.status}`).join(', ') || 'обвинений нет');
const tries = readdirSync(join(dir, 'attempts')).map((s) => [s, readdirSync(join(dir, 'attempts', s)).filter((n) => /^\d+$/.test(n)).length]);
console.log('запросов на шаг:', JSON.stringify(tries));
assert.ok(tries.every(([, n]) => n === 1), 'ни один платный запрос не повторён');
assert.deepEqual(list.map((e) => e.seq), list.map((_, i) => i + 1), 'номера событий идут подряд');
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
await until('окно получило все события', () => page.evaluate(async (n) => (await window.court.openCase('002')).events.length === n, list.length), 10_000);
await app.close();
console.log('папка дела:', dir);
