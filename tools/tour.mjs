// Показ демо в настоящем окне программы: снимок каждой реплики и время удара молотка.
// node tools/tour.mjs <папка снимков> [номер дела] [с какой реплики] [по какую]
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
const [dir, id = '000', from = '1', to = '99'] = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
mkdirSync(dir, { recursive: true });
const app = await _electron.launch({ args: ['-r', join(import.meta.dirname, 'audio', 'aside.cjs'), root, '--mute-audio', `--data=${mkdtempSync(join(tmpdir(), 'court-tour-'))}`], cwd: root });
const page = await app.firstWindow();
const bad = [];
page.on('pageerror', (e) => bad.push(String(e)));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && bad.push(m.text()));
await page.waitForFunction(() => window.act);
await page.keyboard.press('Shift');
await page.evaluate((c) => window.act.openCase(c, 'court', 'start'), id);
await page.waitForTimeout(2500);
const total = await page.evaluate(() => window.getApp().file.events.length);
for (let n = Number(from); n <= Math.min(total, Number(to)); n++) {
  const e = await page.evaluate((k) => { const x = window.getApp().file.events[k - 1]; return { type: x.type, actor: x.actor }; }, n);
  if (!['CLAIM', 'OBJECTION', 'SUPPORT', 'CONCESSION', 'TEST_STARTED', 'TEST_FINISHED', 'VERDICT', 'PATCH_VERIFIED', 'CASE_COMPLETED', 'CASE_OPENED'].includes(e.type)) continue;
  await page.evaluate((k) => { window.player.pause?.(); window.player.seek(k - 1); }, n);
  await page.waitForTimeout(900);
  await page.evaluate(() => { window.player.seek(window.player.state.shown); window.__t = performance.now(); window.player.next(); });
  const cuts = e.type === 'OBJECTION' ? [350, 2600] : e.type === 'VERDICT' ? [1500, 3400] : [1000, 2600];
  let past = 0;
  for (const t of cuts) { await page.waitForTimeout(t - past); past = t; await page.screenshot({ path: join(dir, `${String(n).padStart(2, '0')}-${e.type}-${e.actor}-${t}.png`) }); }
}
const beats = await page.evaluate(() => window.soundNow?.()?.log?.slice(-40));
console.log('событий', total, 'звуки', JSON.stringify(beats?.map((b) => [Math.round(b.t), b.name, b.seq])));
console.log(bad.length ? [...new Set(bad)].slice(0, 12).join('\n') : 'без ошибок');
await app.close();
