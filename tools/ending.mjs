// Снимок полнокадрового рисунка в живом показе. node tools/ending.mjs <папка> <дело> <шаг:мс> ... [--data папка]
// Показ идёт сам, без ручных шагов: так виден и последний кадр дела, после которого показ останавливается.
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
const args = process.argv.slice(2);
const own = args.indexOf('--data');
const data = own < 0 ? mkdtempSync(join(tmpdir(), 'court-ending-')) : resolve(args.splice(own, 2)[1]);
const [dir, id, ...marks] = args;
const root = resolve(import.meta.dirname, '..');
mkdirSync(dir, { recursive: true });
const app = await _electron.launch({ args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${data}`], cwd: root });
const page = await app.firstWindow();
const bad = [];
page.on('pageerror', (e) => bad.push(String(e)));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && bad.push(m.text()));
await page.waitForFunction(() => window.act);
await page.evaluate((c) => window.act.openCase(c, 'court', 'end'), id);
for (const mark of marks) {
  const [n, ms] = mark.split(':').map(Number);
  await page.evaluate((k) => window.player.seek(k - 1), n);
  await page.waitForTimeout(2000);
  await page.evaluate(() => window.player.play());
  await page.waitForFunction((k) => window.player.state.shown >= k, n, { timeout: 60_000 });
  await page.waitForTimeout(ms);
  await page.screenshot({ path: join(dir, `${id}-live-${n}.png`) });
}
console.log(bad.length ? [...new Set(bad)].join('\n') : 'без ошибок');
await app.close();
