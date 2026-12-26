// Музыка экранов вокруг дела: node tools/audio/menu.mjs. Окно за краем экрана, динамики приглушены.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';

const root = resolve(import.meta.dirname, '../..');
const data = mkdtempSync(join(tmpdir(), 'court-menu-'));
const app = await _electron.launch({ args: ['-r', join(import.meta.dirname, 'aside.cjs'), root, `--data=${data}`, '--mute-audio'], cwd: root });
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => ['error', 'warning', 'info'].includes(m.type()) && errors.push(m.text()));
await page.waitForFunction(() => window.act && document.querySelector('main'));
await page.keyboard.press('Shift');
const at = async (route, mood) => {
  await page.evaluate((r) => window.act.go(r), route);
  await page.waitForFunction((m) => { const s = window.soundNow(); return s?.mood === m && s.levels[m] > 0.5; }, mood, { timeout: 20_000 });
  console.log('✔', route, '→', mood);
};
await at('title', 'title');
for (const r of ['cast', 'archive', 'new']) await at(r, 'archive');
await at('settings', 'archive');
await at('title', 'title');
await at('settings', 'title');
assert.deepEqual(errors, []);
await app.close();
rmSync(data, { recursive: true, force: true, maxRetries: 5 });
console.log('в консоли чисто');
