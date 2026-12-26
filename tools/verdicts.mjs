// Экран вердикта для каждой улики дела одним запуском, окно за краем экрана. node tools/verdicts.mjs <папка> <дело> [--data папка] [--size 1672x941]
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
const args = process.argv.slice(2);
const own = args.indexOf('--data');
const data = own < 0 ? mkdtempSync(join(tmpdir(), 'court-verdicts-')) : resolve(args.splice(own, 2)[1]);
const [dir, id] = args;
const root = resolve(import.meta.dirname, '..');
mkdirSync(dir, { recursive: true });
const app = await _electron.launch({ args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${data}`], cwd: root });
const page = await app.firstWindow();
const bad = [];
page.on('pageerror', (e) => bad.push(String(e)));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && bad.push(m.text()));
await page.waitForFunction(() => window.act);
await page.evaluate((c) => window.act.openCase(c, 'verdict', 'end'), id);
const claims = await page.evaluate(() => window.getApp().file.events.filter((e) => e.type === 'CLAIM').map((e) => e.data.id));
for (const claimId of claims) {
  await page.evaluate((c) => window.act.go('verdict', { claimId: c }), claimId);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(dir, `${id}-verdict-${claimId}.png`) });
}
console.log(claims.join(' '), bad.length ? [...new Set(bad)].join('\n') : 'без ошибок');
await app.close();
