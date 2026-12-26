// Снимок экрана приложения из сервера разработки (npx vite, порт 5183).
// node tools/shot.mjs <файл.png> [--route court] [--case start|end|N] [--size 1672x941] [--wait 1500] [--reduced] [--scale 1.5] [--page /путь] [--eval "js"]
import { chromium } from 'playwright';

const [out, ...rest] = process.argv.slice(2);
const opt = (n, d) => (rest.includes(`--${n}`) ? rest[rest.indexOf(`--${n}`) + 1] : d);
const [width, height] = opt('size', '1672x941').split('x').map(Number);
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width, height }, reducedMotion: rest.includes('--reduced') ? 'reduce' : 'no-preference' });
const problems = [];
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(m.text()));
page.on('pageerror', (e) => problems.push(String(e.stack ?? e)));
await page.goto(`http://localhost:5183${opt('page', '/')}`);
const route = opt('route');
const at = opt('case');
if (route || at) await page.waitForFunction(() => window.act);
if (at) {
  await page.evaluate(async ([r, a]) => {
    await window.act.openCase('001', r, a === 'start' ? 'start' : 'end');
    if (/^\d+$/.test(a)) window.player.seek(Number(a));
  }, [route ?? 'court', at]);
} else if (route) await page.evaluate((r) => window.act.go(r), route);
const js = opt('eval');
if (js) await page.evaluate(js);
await page.waitForTimeout(Number(opt('wait', '1500')));
if (out !== '-') await page.screenshot({ path: out });
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
if (overflow > 0) problems.push(`горизонтальная прокрутка ${overflow}px`);
console.log(problems.length ? problems.join('\n') : 'без ошибок');
await browser.close();
