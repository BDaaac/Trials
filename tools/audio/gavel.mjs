// Совпадает ли звук молотка с ударом на сцене: показ двух приговоров демо подряд, без ручных шагов.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
const root = resolve(import.meta.dirname, '..', '..');
const app = await _electron.launch({ args: ['-r', join(import.meta.dirname, 'aside.cjs'), root, '--mute-audio', `--data=${mkdtempSync(join(tmpdir(), 'court-gavel-'))}`], cwd: root });
const page = await app.firstWindow();
const bad = [];
page.on('pageerror', (e) => bad.push(String(e)));
await page.waitForFunction(() => window.act);
await page.mouse.click(5, 400);
await page.evaluate(() => window.act.openCase('000', 'court', 'start'));
await page.waitForTimeout(3000);
for (const n of [28, 32]) {
  const t = await page.evaluate(async (k) => {
    window.player.seek(k - 1); window.player.play?.();
    if (!window.player.state.playing) window.player.toggle?.();
    while (window.player.state.shown < k) await new Promise((r) => setTimeout(r, 10));
    const at = performance.now(); let word = 0;
    while (performance.now() - at < 5000 && window.player.state.shown === k) {
      if (!word && document.querySelector('.court [class*=word], [class*=ruling], .verdict')) word = performance.now() - at;
      await new Promise((r) => setTimeout(r, 10));
    }
    return { word: Math.round(word), log: window.soundNow().log.filter((x) => x.seq === k).map((x) => [x.name, Math.round(x.t - at)]) };
  }, n);
  console.log(n, JSON.stringify(t));
}
console.log(bad.join('\n') || 'без ошибок');
await app.close();
