// Снимки выбранных экранов дела одним запуском, окно за краем экрана.
// node tools/screens.mjs <папка> <дело> <экран[@событие[+мс]]> ... [--data папка]   Событие @K — номер показа, +мс — задержка снимка.
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
const args = process.argv.slice(2);
const own = args.indexOf('--data');
const data = own < 0 ? mkdtempSync(join(tmpdir(), 'court-screens-')) : resolve(args.splice(own, 2)[1]);
const [dir, id, ...routes] = args;
const root = resolve(import.meta.dirname, '..');
mkdirSync(dir, { recursive: true });
const app = await _electron.launch({ args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${data}`], cwd: root });
const page = await app.firstWindow();
const bad = [];
page.on('pageerror', (e) => bad.push(String(e)));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && bad.push(m.text()));
await page.waitForFunction(() => window.act);
for (const r of routes) {
  const [route, at = ''] = r.split('@');
  const [n, ms] = at.split('+').map(Number);
  await page.evaluate(([c, x]) => window.act.openCase(c, x, 'end'), [id, route]);
  if (ms) {
    // Рисунок появляется в ходе показа: встаём на шаг раньше и включаем.
    await page.evaluate((k) => window.player.seek(k - 1), n);
    await page.waitForTimeout(2200);
    await page.evaluate(() => { window.player.next(); window.player.play(); });
  } else if (n) await page.evaluate((k) => window.player.seek(k), n);
  await page.waitForTimeout(ms || 2600);
  await page.screenshot({ path: join(dir, `${id}-${route}${at ? `-${at}` : ''}.png`) });
}
console.log(bad.length ? [...new Set(bad)].join('\n') : 'без ошибок');
await app.close();
