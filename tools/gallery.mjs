// Снимки для README и просмотра рисунков: титул, сцены показа, улика и вердикт каждого исхода. Окно за краем экрана.
// node tools/gallery.mjs <папка> [номера событий демонстрационного дела 000 через запятую]
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
const [dir, list = ''] = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
mkdirSync(dir, { recursive: true });
const app = await _electron.launch({ args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${mkdtempSync(join(tmpdir(), 'court-gallery-'))}`], cwd: root });
const page = await app.firstWindow();
const bad = [];
page.on('pageerror', (e) => bad.push(String(e)));
await page.waitForFunction(() => window.act);
await page.waitForTimeout(2500);
const shot = (name) => page.screenshot({ path: join(dir, `${name}.png`) });
await shot('title');
for (const n of list.split(',').filter(Boolean).map(Number)) {
  await page.evaluate(() => window.act.openCase('000', 'court', 'end'));
  await page.evaluate((k) => window.player.seek(k - 1), n);
  await page.waitForTimeout(2200);
  await page.evaluate(() => { window.player.next(); window.player.play(); });
  await page.waitForTimeout(1500);
  await shot(`court-${n}-a`);
  await page.waitForTimeout(2500);
  await shot(`court-${n}-b`);
}
for (const route of ['evidence', 'verdict']) {
  await page.evaluate((r) => window.act.openCase('000', r, 'end'), route);
  await page.waitForTimeout(2500);
  const tabs = page.locator('.ctab');
  const count = route === 'verdict' ? await tabs.count() : 1;
  for (let i = 0; i < Math.max(1, count); i++) {
    if (count > 1) { await tabs.nth(i).click(); await page.waitForTimeout(1800); }
    await shot(`${route}-${i + 1}`);
  }
}
console.log(bad.length ? bad.join('\n') : 'без ошибок');
await app.close();
