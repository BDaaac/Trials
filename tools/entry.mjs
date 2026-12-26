// Первый вход в зал: снимки каждые 300 мс, видно, когда появляются зал и герои. node tools/entry.mjs <папка> [событие]
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
const [dir, at = '20'] = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
mkdirSync(dir, { recursive: true });
const app = await _electron.launch({ args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${mkdtempSync(join(tmpdir(), 'court-entry-'))}`], cwd: root });
const page = await app.firstWindow();
await page.waitForFunction(() => window.act);
await page.waitForTimeout(1500);
const t0 = Date.now();
await page.evaluate((n) => { void window.act.openCase('000', 'court', 'end').then(() => window.player.seek(Number(n))); }, at);
for (let i = 0; i < 9; i++) {
  const t = Date.now() - t0;
  await page.screenshot({ path: join(dir, `${String(t).padStart(5, '0')}.png`) });
  await page.waitForTimeout(200);
}
await app.close();
