// Всё дело руками пользователя, только кнопками: начать, остановить, продолжить, сохранить патч и отчёт, удалить.
// Расходует лимит Claude Code: около пяти коротких запросов. node tools/hands.mjs <репозиторий> <папка снимков> [--exe ...]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
import { away } from './away.mjs';

const args = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
const repo = resolve(args[0]);
const shots = resolve(args[1]);
const exe = args.includes('--exe') ? resolve(args[args.indexOf('--exe') + 1]) : null;
mkdirSync(shots, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'court-hands-'));
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' });
const before = git(repo, 'status', '--porcelain') + git(repo, 'rev-parse', 'HEAD') + git(repo, 'branch', '-a') + git(repo, 'worktree', 'list');

const app = await _electron.launch(exe ? { executablePath: exe, args: ['--mute-audio', `--data=${data}`] } : { args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${data}`], cwd: root });
if (exe) await away(app);
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text() + ' ' + (m.location().url ?? '')));
await page.waitForFunction(() => window.act);
// Системные окна выбора подменены: их проверяет Windows, а не мы.
await app.evaluate(({ dialog }, [folder, out]) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: `${out}\\${o.defaultPath.split(/[\\/]/).pop()}` });
}, [repo, data]);

const button = (name) => page.getByRole('button', { name }).first();
const route = () => page.evaluate(() => window.getApp().route);
const status = () => page.evaluate(() => window.getApp().file?.summary.status);
const has = (type) => page.evaluate((t) => window.getApp().file?.events.some((e) => e.type === t), type);
let n = 0;
const shot = (name) => page.screenshot({ path: join(shots, `${String(++n).padStart(2, '0')}-${name}.png`) });
const step = async (what, run) => {
  try { await run(); } catch (e) {
    await shot('сбой');
    console.log('на экране', await route(), await page.getByRole('button').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label') || x.innerText.replaceAll('\n', ' '))));
    throw e;
  }
  console.log('✔', what);
};
const until = async (test, ms = 60_000) => {
  const end = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() > end) throw new Error(`Не дождались: ${test}`);
    await new Promise((r) => setTimeout(r, 300));
  }
};

await step('с титула открывается новое дело', async () => {
  await button(/начать дело/i).click();
  await until(async () => (await route()) !== 'title');
  if ((await route()) !== 'new') await page.evaluate(() => window.act.go('new'));
  await until(() => page.evaluate(() => !!window.getApp().providers), 90_000);
});
await step('папка выбрана, режим быстрый, кнопка ожила', async () => {
  await button(/выбрать папку проекта/i).click();
  await page.getByRole('tab', { name: 'Правила' }).click();
  await page.getByText('Быстрый', { exact: true }).click();
  await until(() => button(/начать суд/i).isEnabled());
  assert.equal(await page.getByRole('radio', { name: 'Быстрый' }).isChecked(), true);
  await until(async () => (await button(/начать суд/i).getAttribute('aria-disabled')) !== 'true');
  await shot('новое-дело');
});
await step('дело началось и открыт ход проверки', async () => {
  await button(/начать суд/i).click();
  await until(async () => (await route()) === 'progress');
  await until(() => has('ATTEMPT_STARTED'));
  await page.waitForTimeout(2500);
  await shot('идёт');
});
await step('остановка с подтверждением', async () => {
  await button(/остановить/i).click();
  await page.getByRole('alertdialog').getByRole('button', { name: /^остановить/i }).click();
  await until(async () => (await status()) === 'stopped');
  await page.waitForTimeout(1200);
  await shot('остановлено');
});
await step('продолжение кнопкой', async () => {
  await button(/продолжить/i).click();
  await until(async () => (await status()) === 'running');
});
await step('дело доведено до конца', async () => {
  await until(async () => (await status()) !== 'running', 600_000);
  assert.equal(await status(), 'done');
  const v = await page.evaluate(() => window.getApp().file.events.filter((e) => e.type === 'VERDICT').map((e) => e.data.status));
  assert.ok(v.includes('CONFIRMED'), v.join());
  await page.waitForTimeout(1500);
  await shot('закончено');
});
await step('патч сохранён и ложится на чистую копию', async () => {
  await page.evaluate(() => window.act.go('patch', { claimId: 'F01' }));
  await page.waitForTimeout(1500);
  await shot('патч');
  await button(/^сохранить/i).click();
  let file;
  await until(async () => (file = await page.evaluate(() => document.body.innerText.match(/[^\s«»]+\.patch/)?.[0])));
  await shot('патч-сохранён');
  const clone = join(data, 'clone');
  git(data, 'clone', '-q', repo, clone);
  const patch = execFileSync('cmd', ['/c', 'dir', '/b', '*.patch'], { cwd: data, encoding: 'utf8' }).trim().split(/\r?\n/)[0];
  git(clone, 'apply', '--check', join(data, patch));
  console.log('  файл', patch, file);
});
await step('отчёт сохранён', async () => {
  await page.evaluate(() => window.act.go('summary'));
  await page.waitForTimeout(1200);
  await button(/скачать отчёт/i).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Выбрать место' }).click();
  await page.waitForTimeout(1500);
  const name = execFileSync('cmd', ['/c', 'dir', '/b', '*.md'], { cwd: data, encoding: 'utf8' }).trim().split(/\r?\n/)[0];
  assert.match(readFileSync(join(data, name), 'utf8'), /ledger/);
});
await step('дело удалено из архива после вопроса', async () => {
  await page.evaluate(() => window.act.go('archive'));
  await page.waitForTimeout(1200);
  await button(/удалить/i).click();
  await page.getByRole('alertdialog').getByRole('button', { name: /удалить/i }).click();
  await until(async () => !(await page.evaluate(async () => (await window.court.listCases()).some((c) => c.id === '002'))));
  await page.waitForTimeout(600);
  await shot('архив');
});
assert.equal(git(repo, 'status', '--porcelain') + git(repo, 'rev-parse', 'HEAD') + git(repo, 'branch', '-a') + git(repo, 'worktree', 'list'), before, 'репозиторий не изменился');
console.log('✔ проверяемый репозиторий не изменился');
console.log(errors.length ? [...new Set(errors)] : 'в консоли чисто');
await app.close();
