// Полный суд над настоящим проектом в настоящем окне, со снимками ключевых сцен. Расходует лимиты трёх подписок.
// node tools/trial.mjs <репозиторий> <папка данных> <папка снимков> [--claims 4] [--resume 002] [--waive] [--exe ...]
// --waive: если участник выбыл, нажать в окне «Продолжить, … выбывает» и идти дальше. Без ключа прогон на паузе заканчивается.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const root = resolve(import.meta.dirname, '..');
const [repo, data, shots] = args.slice(0, 3).map((p) => resolve(p));
const exe = opt('exe');
mkdirSync(shots, { recursive: true });
mkdirSync(data, { recursive: true });
const app = await _electron.launch(exe ? { executablePath: resolve(exe), args: [`--data=${data}`] } : { args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${data}`], cwd: root });
const page = await app.firstWindow();
page.on('pageerror', (e) => console.log('ОШИБКА СТРАНИЦЫ', String(e)));
await page.waitForFunction(() => window.act);
let id = opt('resume');
if (id) await page.evaluate((x) => window.court.resumeCase(x), id);
else id = await page.evaluate(async ([p, maxClaims]) => {
  const r = await window.court.inspectRepo(p);
  return window.court.startCase({ repo: r.root, ref: r.branch, scope: { kind: 'project' }, includeDirty: false, privatePaths: [], providers: ['claude', 'codex', 'agy'], mode: 'full', maxClaims, allowDeps: true, onUnavailable: 'ask' });
}, [repo, Number(opt('claims', '4'))]);
console.log('дело', id, new Date().toLocaleTimeString('ru'));
await page.evaluate((x) => window.act.openCase(x, 'court', 'end'), id);
const file = join(data, 'cases', id, 'journal.jsonl');
const events = () => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
const KEY = ['CLAIM', 'OBJECTION', 'SUPPORT', 'DOUBT', 'CONCESSION', 'MAINTAIN', 'VERDICT', 'PATCH_VERIFIED', 'CASE_PAUSED', 'CASE_COMPLETED', 'ATTEMPT_FINISHED', 'TEST_FINISHED', 'CLAIM_DROPPED'];
let seen = opt('resume') ? events().length : 0;
let paused = 0;
for (const end = Date.now() + 50 * 60_000; Date.now() < end;) {
  const list = events();
  for (const e of list.slice(seen)) {
    if (!KEY.includes(e.type)) continue;
    console.log(String(e.seq).padStart(3), (e.tMs / 1000).toFixed(0).padStart(5), e.actor, e.type, JSON.stringify(e.data).slice(0, 420));
  }
  if (list.length > seen) {
    const e = list.at(-1);
    seen = list.length;
    await page.waitForTimeout(1500);
    if (KEY.includes(e.type)) await page.screenshot({ path: join(shots, `${String(e.seq).padStart(3, '0')}-${e.type}-${e.actor}.png`) }).catch((x) => console.log('снимок не удался', String(x).slice(0, 80)));
    if (['CASE_COMPLETED', 'CASE_STOPPED'].includes(e.type)) break;
    if (e.type === 'CASE_PAUSED') {
      await page.waitForTimeout(2500);
      await page.screenshot({ path: join(shots, `пауза-${++paused}.png`) });
      console.log('ПАУЗА', JSON.stringify(e.data));
      if (!args.includes('--waive') || paused > 3) break;
      await page.evaluate((x) => window.act.openCase(x, 'recovery', 'end'), id);
      await page.waitForTimeout(2000);
      await page.screenshot({ path: join(shots, `пауза-${paused}-решение.png`) });
      await page.getByRole('button', { name: /^Продолжить, .+ выбывает$/ }).click();
      await page.waitForTimeout(900);
      await page.screenshot({ path: join(shots, `пауза-${paused}-вопрос.png`) });
      await page.getByRole('button', { name: 'Продолжить дело' }).click();
      await page.waitForTimeout(2500);
      await page.screenshot({ path: join(shots, `пауза-${paused}-дальше.png`) });
      await page.evaluate((x) => window.act.openCase(x, 'court', 'end'), id);
    }
  }
  await page.waitForTimeout(400);
}
for (const r of ['summary', 'verdict', 'evidence', 'patch']) {
  if (events().at(-1)?.type !== 'CASE_COMPLETED') break;
  await page.evaluate(([x, y]) => window.act.openCase(x, y, 'end'), [id, r]);
  await page.waitForTimeout(2600);
  await page.screenshot({ path: join(shots, `итог-${r}.png`) });
}
await app.close();
console.log('КОНЕЦ', new Date().toLocaleTimeString('ru'));
