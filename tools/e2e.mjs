// Проверка настоящего приложения Electron: мост, границы окна, демо без CLI, снимки экранов.
// node tools/e2e.mjs <папка снимков> [--exe release/win-unpacked/THE COURT.exe] [--size 1672x941]
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
import { away } from './away.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const shots = resolve(args[0]);
const root = resolve(import.meta.dirname, '..');
const exe = opt('exe');
const [width, height] = opt('size', '1672x941').split('x').map(Number);
mkdirSync(shots, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'court-e2e-'));

const launch = () => _electron.launch(exe ? { executablePath: resolve(exe), args: ['--mute-audio', `--data=${data}`] } : { args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${data}`], cwd: root });
const t0 = Date.now();
const app = await launch();
if (exe) await away(app);
const page = await app.firstWindow();
const problems = [];
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(m.text() + ' ' + (m.location().url ?? '')));
page.on('pageerror', (e) => problems.push(String(e.stack ?? e)));
await page.waitForFunction(() => document.querySelector('main'));
console.log(`окно готово за ${Date.now() - t0} мс`);
// Окно разворачивается при показе: размер ставим после него и проверяем (масштаб Windows округляет)
for (let i = 0; ; i++) {
  const now = await page.evaluate(() => [innerWidth, innerHeight]);
  if (Math.abs(now[0] - width) < 5 && Math.abs(now[1] - height) < 5) break;
  assert.ok(i < 60, `размер окна не встал: ${now}`);
  // Рамка окна у края и за краем экрана разная, поэтому правим на разницу, а не считаем её
  await app.evaluate(({ BrowserWindow }, [dw, dh]) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win.isVisible()) return;
    win.unmaximize();
    const b = win.getBounds();
    win.setBounds({ ...b, width: b.width + dw, height: b.height + dh });
  }, [width - now[0], height - now[1]]);
  await page.waitForTimeout(250);
}

// Границы: окно не видит Node, не ходит в сеть и не открывает чужие страницы.
assert.deepEqual(await page.evaluate(() => [typeof window.require, typeof window.process, typeof window.court]), ['undefined', 'undefined', 'object']);
assert.equal(await page.evaluate(() => fetch('https://example.com').then(() => 'сеть открыта', () => 'закрыто')), 'закрыто');
assert.equal(await page.evaluate(() => fetch('app://court/../../package.json').then((r) => r.status, () => 404)), 404);
await page.evaluate(() => { window.location.href = 'https://example.com'; }).catch(() => {});
await page.waitForTimeout(300);
assert.ok(page.url().startsWith('app://court/'));
assert.equal(await page.evaluate(() => window.open('https://example.com')), null);

// Мост: демо открывается без CLI, ошибки приходят словами.
const [demo] = (await page.evaluate(() => window.court.listCases())).slice(-1);
assert.equal(demo.id, '001');
const file = await page.evaluate(() => window.court.openCase('001'));
assert.equal(file.events.length, 18);
assert.match(await page.evaluate(() => window.court.openCase('../../x').catch((e) => e.message)), /Неверный номер/);
assert.match(await page.evaluate(() => window.court.artifact('001', 'patch', 'F01')), /task\.id/);
const settings = await page.evaluate(async () => {
  await window.court.setSettings({ ...(await window.court.getSettings()), playbackRate: 2, чужое: 1 });
  return window.court.getSettings();
});
assert.equal(settings.playbackRate, 2);
assert.ok(!('чужое' in settings));

const go = async (name, js, wait = 1800) => {
  await page.evaluate(js);
  await page.waitForTimeout(wait);
  await page.screenshot({ path: join(shots, `${name}.png`) });
};
if (await page.evaluate(() => !!window.act)) {
  const c = (route, at) => `act.openCase('001','${route}','end').then(()=>${at === undefined ? '0' : `player.seek(${at})`})`;
  await go('01-title', "act.go('title')");
  await go('02-providers', "act.go('providers')", 9000);
  await go('03-cast', "act.go('cast')");
  await go('04-newcase', "act.go('new')");
  await go('05-board', c('board'));
  await go('06-progress', c('progress'));
  await go('07-arena', c('arena', 4), 3000);
  await go('08-court', c('court', 6), 4000);
  await go('09-objection', c('court', 8), 400);
  await go('10-evidence', c('evidence'));
  await go('11-reconstruction', c('reconstruction'));
  await go('13-summary', c('summary'));
  await go('14-patch', c('patch'));
  await go('15-verdict', c('verdict'));
  await go('16-archive', "act.go('archive')");
  await go('17-settings', "act.go('settings')");

  // Плавность зала на живом показе: шесть секунд с репликами, вспышками и пролётами камеры.
  await go('зал-в-движении', "act.openCase('001','court','start').then(()=>{player.seek(3);player.setRate?.(2);player.play?.()})", 3500);
  const f = await page.evaluate(() => new Promise((done) => {
    const gaps = [];
    let last = performance.now();
    const end = last + 6000;
    const tick = (t) => {
      gaps.push(t - last);
      last = t;
      if (t < end) requestAnimationFrame(tick);
      else done({ gaps: gaps.slice(2).sort((a, b) => a - b), px: `${Math.round(innerWidth * devicePixelRatio)}×${Math.round(innerHeight * devicePixelRatio)}`, canvas: [...document.querySelectorAll('canvas')].map((c) => `${c.width}×${c.height}`).join(', ') });
    };
    requestAnimationFrame(tick);
  }));
  const at = (q) => f.gaps[Math.floor((f.gaps.length - 1) * q)].toFixed(1);
  console.log(`зал ${f.px}, холст ${f.canvas}: ${Math.round(f.gaps.length / 6)} кадр/с, кадр ${at(0.5)} мс, 95 % ${at(0.95)} мс, худший ${at(1)} мс, пропусков дольше 50 мс: ${f.gaps.filter((g) => g > 50).length}`);
}
const memory = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => `${m.type} ${Math.round(m.memory.workingSetSize / 1024)} МБ`));
console.log('память:', memory.join(', '));
console.log(problems.length ? [...new Set(problems)].join('\n') : 'в консоли чисто');
await app.close();
rmSync(data, { recursive: true, force: true, maxRetries: 5 });
console.log('проверка пройдена');
