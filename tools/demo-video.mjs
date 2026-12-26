// Запись показа собранной программы вместе с её звуком: node tools/demo-video.mjs "путь\THE COURT.exe" <папка> [проба]
// Окно за краем экрана, динамики приглушены. Права на запись выданы только этому запуску, в программе их нет.
import { createWriteStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
import { away } from './away.mjs';

const [exe, dir, probe] = process.argv.slice(2);
const W = 1536, H = 792; // при масштабе Windows 125 % это 1920×990, снизу остаётся место под подпись
mkdirSync(dir, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'court-demo-'));
writeFileSync(join(data, 'settings.json'), JSON.stringify({ castSeen: true, sound: true, volume: 0.8, music: true, musicVolume: 0.6, playbackRate: 1, motion: 'full' }));
const app = await _electron.launch({ executablePath: resolve(exe), args: ['--mute-audio', '--disable-features=CalculateNativeWinOcclusion', `--data=${data}`] });
await away(app);
const page = await app.firstWindow();
const bad = [];
page.on('pageerror', (e) => bad.push(String(e)));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && bad.push(m.text()));
await page.waitForFunction(() => window.act && document.querySelector('main'));
await page.waitForTimeout(1500);
await app.evaluate(({ BrowserWindow, session }, [w, h]) => {
  const win = BrowserWindow.getAllWindows()[0];
  { const b = win.getBounds(); const [cw, ch] = win.getContentSize(); win.setBounds({ ...b, width: b.width - cw + w, height: b.height - ch + h }); }
  win.webContents.setBackgroundThrottling(false);
  const s = session.defaultSession;
  s.setPermissionRequestHandler((_w, _p, cb) => cb(true));
  s.setPermissionCheckHandler(() => true);
  s.setDisplayMediaRequestHandler((_r, cb) => cb({ video: win.webContents.mainFrame }));
}, [W, H]);
await page.waitForTimeout(800);
for (let i = 0; i < 8; i++) {
  const d = await page.evaluate(([w, h]) => [w - innerWidth, h - innerHeight], [W, H]);
  if (!d[0] && !d[1]) break;
  await app.evaluate(({ BrowserWindow }, [x, y]) => { const w = BrowserWindow.getAllWindows()[0]; const b = w.getBounds(); w.setBounds({ ...b, width: b.width + x, height: b.height + y }); }, d);
  await page.waitForTimeout(400);
}
console.log('окно', await page.evaluate(() => `${innerWidth}×${innerHeight} ×${devicePixelRatio}`), 'версия', await app.evaluate(({ app: a }) => a.getVersion()));
await page.keyboard.press('Shift');
await page.waitForFunction(() => window.soundNow?.()?.ready, null, { timeout: 20_000 });

const file = createWriteStream(join(dir, 'raw.webm'));
let bytes = 0;
await page.exposeFunction('demoChunk', (b64) => { const b = Buffer.from(b64, 'base64'); bytes += b.length; file.write(b); });
const mime = await page.evaluate(async () => {
  const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 }, width: { ideal: 1920 }, height: { ideal: 990 } }, audio: false });
  const { ctx, out } = window.soundNow();
  const to = ctx.createMediaStreamDestination();
  out.connect(to);
  const mimeType = ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(new MediaStream([...screen.getVideoTracks(), ...to.stream.getAudioTracks()]), { mimeType, videoBitsPerSecond: 18_000_000, audioBitsPerSecond: 256_000 });
  let last = Promise.resolve();
  rec.ondataavailable = (e) => {
    last = last.then(async () => {
      const url = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(e.data); });
      await window.demoChunk(url.slice(url.lastIndexOf(',') + 1));
    });
  };
  window.demoStop = () => new Promise((r) => { rec.onstop = () => last.then(r); rec.stop(); });
  await new Promise((r) => { rec.onstart = () => { window.demoT0 = performance.now(); r(); }; rec.start(1000); });
  window.demoMarks = [];
  window.mark = (name) => window.demoMarks.push([Math.round(performance.now() - window.demoT0), name]);
  let seen = 0;
  window.player.subscribe(() => {
    const { shown } = window.player.state;
    const e = window.getApp().file?.events[shown - 1];
    if (e && shown !== seen && window.getApp().route === 'court') { seen = shown; window.mark(`${shown} ${e.type} ${e.data.claim ?? e.data.id ?? ''}`); }
  });
  return `${mimeType} ${JSON.stringify(screen.getVideoTracks()[0].getSettings())}`;
});
console.log('запись', mime);
const go = async (name, js, ms) => {
  await page.evaluate((n) => window.mark(n), name);
  await page.evaluate(js);
  await page.waitForTimeout(ms);
  await page.screenshot({ path: join(dir, `кадр-${name}.png`) });
};
await go('титул', "act.go('title')", 6000);
await go('новое', "act.go('new')", 5000);
if (!probe) {
  await go('герои', "act.go('cast')", 5500);
  await go('суд', "void act.openCase('000','court','start')", 1000);
  const total = await page.evaluate(() => window.getApp().file.events.length);
  for (const end = Date.now() + 480_000; Date.now() < end;) {
    const s = await page.evaluate(() => window.player.state);
    if (s.shown >= total && !s.playing) break;
    await page.waitForTimeout(500);
  }
  await go('итог', "act.go('summary')", 5500);
  await go('улика', "act.go('evidence',{claimId:'F01'})", 5000);
  await go('патч', "act.go('patch',{claimId:'F01'})", 5000);
  await go('приговор', "act.go('verdict')", 5000);
  await go('архив', "act.go('archive')", 4000);
  await go('конец', "act.go('title')", 6000);
}
const marks = await page.evaluate(async () => { window.mark('стоп'); await window.demoStop(); return window.demoMarks; });
await new Promise((r) => file.end(r));
writeFileSync(join(dir, 'marks.json'), JSON.stringify(marks, null, 0).replaceAll('],[', '],\n['));
console.log('записано', (bytes / 1e6).toFixed(0), 'МБ,', (marks.at(-1)[0] / 1000).toFixed(1), 'с');
console.log(bad.length ? [...new Set(bad)].slice(0, 8).join('\n') : 'без ошибок');
await app.close();
rmSync(data, { recursive: true, force: true, maxRetries: 5 });
