// Доступность в настоящем окне: наименьшее окно, крупный текст, фокус, клавиатура, высокая контрастность.
// node tools/a11y.mjs <папка снимков> [--exe ...]
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
import { away } from './away.mjs';

const args = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
const shots = resolve(args[0]);
const exe = args.includes('--exe') ? resolve(args[args.indexOf('--exe') + 1]) : null;
mkdirSync(shots, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'court-a11y-'));
const app = await _electron.launch(exe ? { executablePath: exe, args: ['--mute-audio', `--data=${data}`] } : { args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${data}`], cwd: root });
if (exe) await away(app);
const page = await app.firstWindow();
await page.waitForFunction(() => window.act && document.querySelector('main'));
const size = async (w, h, textScale) => {
  // Окно разворачивается при показе: размер ставим после него и правим на разницу, рамка у края экрана и за ним разная
  for (let i = 0; ; i++) {
    const now = await page.evaluate(() => [innerWidth, innerHeight]);
    if (Math.abs(now[0] - w) < 5 && Math.abs(now[1] - h) < 5) break;
    assert.ok(i < 60, `размер окна не встал: ${now}`);
    await app.evaluate(({ BrowserWindow }, [dw, dh]) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win.isVisible()) return;
      win.unmaximize();
      const b = win.getBounds();
      win.setBounds({ ...b, width: b.width + dw, height: b.height + dh });
    }, [w - now[0], h - now[1]]);
    await page.waitForTimeout(250);
  }
  await page.evaluate(async (t) => window.act.saveSettings({ ...(await window.court.getSettings()), textScale: t }), textScale);
};
const open = async (route, at) => {
  await page.evaluate(([r, n]) => window.act.openCase('001', r, 'end').then(() => { if (n) window.player.seek(n); }), [route, at]);
  await page.waitForTimeout(1500);
  // Мерить можно, когда шторка открылась и панели доехали
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
};
const ok = (what) => console.log('✔', what);

// Ничто не уходит за правый край без возможности прокрутить.
for (const [w, h, t] of [[1100, 680, 1], [1100, 680, 1.5], [1366, 768, 1], [1366, 768, 1.5]]) {
  await size(w, h, t);
  for (const route of ['reconstruction', 'progress', 'evidence', 'patch', 'summary', 'verdict', 'board']) {
    await open(route);
    const cut = await page.evaluate(() => [...document.querySelectorAll('main button, main h1, main [role=tab]')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.right > innerWidth + 24 && !e.closest('pre, [data-scroll], .cv');
    }).map((e) => `${e.innerText.slice(0, 30)} до ${Math.round(e.getBoundingClientRect().right)}`));
    if (cut.length) console.log('✘', `${w}×${h}`, `${t * 100} %`, route, cut.join('; '));
    if (w === 1100 && ['reconstruction', 'progress'].includes(route)) await page.screenshot({ path: join(shots, `${w}-${t * 100}-${route}.png`) });
    assert.equal(cut.length, 0);
  }
  await open('court', 6);
  await page.locator('.deck__protocol').click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(shots, `${w}-${t * 100}-court-protocol.png`) });
  const overlap = await page.evaluate(() => {
    const a = document.querySelector('.caseplate')?.getBoundingClientRect();
    return [...document.querySelectorAll('.hud__right > *')].filter((e) => { const b = e.getBoundingClientRect(); return a && b.width && b.left < a.right - 4 && b.top < a.bottom - 4 && b.bottom > a.top + 4; }).map((e) => e.className);
  });
  assert.deepEqual(overlap, [], `${w} ${t}: плашка дела перекрыта`);
  await page.locator('.panel [aria-label="Закрыть"]').click();
  await page.waitForTimeout(400);
  assert.match(await page.evaluate(() => document.activeElement.className), /deck__protocol/, 'фокус вернулся на «Протокол»');
}
ok('1100×680 и 1366×768, 100 и 150 %: ничего не срезано и не перекрыто, фокус возвращается');

await size(1672, 941, 1);
await open('progress');
assert.equal(await page.locator('.pr__log button[tabindex="0"]').count(), 1);
await page.locator('.pr__log button[tabindex="0"]').focus();
await page.keyboard.press('End');
assert.equal(await page.evaluate(() => { const b = [...document.querySelectorAll('.pr__log button')]; return b.indexOf(document.activeElement) === b.length - 1; }), true);
ok('журнал — одна остановка Tab, дальше стрелки и End');

await open('court', 6);
assert.equal(await page.title(), 'Зал суда · THE COURT');
assert.equal(await page.locator('h1').count(), 1);
const track = await page.locator('.track input').boundingBox();
assert.ok(track.height >= 44, `шкала ${track.height}`);
ok('у окна и зала есть заголовок, шкала не ниже 44 px');

// Удержанная стрелка: сколько раз в секунду план действительно меняется.
await page.evaluate(() => window.player.seek(2));
await page.locator('main').focus();
await page.waitForTimeout(1200);
const cuts = page.evaluate(() => new Promise((done) => {
  // Уменьшенный кадр холста: доля блоков, изменивших яркость больше чем на 10 %.
  const c = document.querySelector('.hall-stage canvas');
  const s = Object.assign(document.createElement('canvas'), { width: 32, height: 18 }).getContext('2d', { willReadFrequently: true });
  let prev = null, jumps = 0, lastJump = 0;
  const end = performance.now() + 2000;
  const tick = () => {
    s.drawImage(c, 0, 0, 32, 18);
    const d = s.getImageData(0, 0, 32, 18).data;
    const l = Array.from({ length: 576 }, (_, i) => (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255);
    // Холст читается до отрисовки кадра: браузер уже очистил его, это не изменение на экране.
    if (!l.some((v) => v > 0.02)) { if (performance.now() < end) requestAnimationFrame(tick); else done(jumps); return; }
    if (prev && l.filter((v, i) => Math.abs(v - prev[i]) > 0.1).length > 576 * 0.25) {
      // Соседние кадры одного пролёта — одна смена.
      if (performance.now() - lastJump > 100) jumps++;
      lastJump = performance.now();
    }
    prev = l;
    if (performance.now() < end) requestAnimationFrame(tick); else done(jumps);
  };
  requestAnimationFrame(tick);
}));
for (let i = 0; i < 16; i++) { await page.keyboard.press('ArrowRight'); await page.waitForTimeout(110); }
const jumps = await cuts;
assert.ok(jumps <= 6, `резких смен кадра за 2 с: ${jumps}`);
ok(`удержанная стрелка: резких смен кадра за 2 с — ${jumps}, предел 6`);

await page.emulateMedia({ forcedColors: 'active' });
for (const route of ['court', 'settings', 'progress']) {
  if (route === 'settings') await page.evaluate(() => window.act.go('settings')); else await open(route, 6);
  await page.waitForTimeout(600);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => { const e = document.activeElement; const s = getComputedStyle(e.matches('input.vh') ? e.closest('label') : e); return `${s.outlineStyle} ${s.outlineWidth}`; });
  assert.ok(outline.startsWith('solid') && parseFloat(outline.slice(6)) >= 2, `${route}: ${outline}`);
  await page.screenshot({ path: join(shots, `контраст-${route}.png`) });
}
ok('высокая контрастность: фокус обведён контуром');
await app.close();
rmSync(data, { recursive: true, force: true, maxRetries: 5 });
console.log('доступность проверена');
