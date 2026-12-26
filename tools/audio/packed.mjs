// Музыка и звуки в собранной программе: node tools/audio/packed.mjs "путь\THE COURT.exe" снимок.png
// Окно сразу уходит за край экрана, динамики приглушены.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';

const data = mkdtempSync(join(tmpdir(), 'court-packed-'));
const app = await _electron.launch({ executablePath: resolve(process.argv[2]), args: ['--mute-audio', `--data=${data}`] });
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setBounds({ x: -6000, y: 0, width: 1672, height: 941 }); w.webContents.setBackgroundThrottling(false); });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => ['error', 'warning', 'info'].includes(m.type()) && errors.push(m.text()));
await page.waitForFunction(() => window.act && document.querySelector('main'));
await page.keyboard.press('Shift');
await page.waitForFunction(() => window.soundNow()?.ready && window.soundNow().levels.title > 0.8, null, { timeout: 20_000 });
await page.evaluate(() => window.act.openCase('001', 'court', 'start'));
const heard = [];
for (const end = Date.now() + 60_000; Date.now() < end;) {
  const { mood, shown, total } = await page.evaluate(() => ({ mood: window.soundNow().mood, shown: window.player.state.shown, total: window.getApp().file?.events.length }));
  if (mood && heard.at(-1) !== mood) heard.push(mood);
  if (total && shown === total && mood === 'close') break;
  await page.waitForTimeout(150);
}
console.log('музыка:', heard.join(' → '));
assert.deepEqual(heard.filter((m) => m !== 'title'), ['inquiry', 'hearing', 'dispute', 'trial', 'repair', 'close']);
await page.evaluate(() => window.act.go('settings'));
await page.waitForTimeout(700);
await page.getByRole('tab', { name: 'Показ' }).click();
await page.waitForTimeout(600);
await page.screenshot({ path: process.argv[3] });
console.log('версия', await app.evaluate(({ app: a }) => a.getVersion()));
assert.deepEqual(errors, []);
await app.close();
rmSync(data, { recursive: true, force: true, maxRetries: 5 });
console.log('собранная программа звучит');
