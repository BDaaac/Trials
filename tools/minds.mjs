// Снимки вкладки «Модели» нового дела и строк героев в «Ходе проверки». Окно за краем экрана, дела не начинаются.
// node tools/minds.mjs <папка> <репозиторий>
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
const [dir, repo] = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
const data = mkdtempSync(join(tmpdir(), 'court-minds-'));
mkdirSync(dir, { recursive: true });
// Своё дело из записи 000, в журнал вписаны модели: так его оставила бы настоящая проверка.
const own = join(data, 'cases/002');
mkdirSync(own, { recursive: true });
const models = { claude: 'opus', codex: 'gpt-6.3-astra', agy: 'gemini-helium-xhigh' };
const lines = readFileSync(join(root, 'resources/demo/000/journal.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
writeFileSync(join(own, 'journal.jsonl'), lines.map((e) => JSON.stringify({ ...e, caseId: '002', demo: false, data: { ...e.data, ...(e.type === 'CASE_OPENED' ? { models } : {}), ...(e.type === 'ATTEMPT_FINISHED' && e.actor === 'claude' ? { model: 'claude-opus-5-6' } : {}) } })).join('\n') + '\n');
writeFileSync(join(own, 'case.json'), JSON.stringify({ id: '002', project: 'kassa', branch: 'main', createdAt: '2026-12-26T09:00:00.000Z' }));
const app = await _electron.launch({ args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', `--data=${data}`], cwd: root });
const page = await app.firstWindow();
const bad = [];
page.on('pageerror', (e) => bad.push(String(e)));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && bad.push(m.text()));
await page.waitForFunction(() => window.act);
await page.evaluate(async (path) => {
  const r = await window.court.inspectRepo(path);
  window.act.setDraft({ repo: r, request: { repo: r.root, ref: r.branch ?? r.head, scope: { kind: 'project' }, includeDirty: false, privatePaths: [], providers: ['claude', 'codex', 'agy'], mode: 'full', maxClaims: 3, allowDeps: true, onUnavailable: 'ask' } });
  window.act.go('new');
}, resolve(repo));
await page.click('[data-tab="models"]');
await page.waitForFunction(() => document.querySelectorAll('.nc__minds option').length > 12, null, { timeout: 40000 });
await page.waitForTimeout(1500);
const shot = (name) => page.screenshot({ path: join(dir, `${name}.png`) });
await shot('1-default');
await page.selectOption('.nc__minds li:nth-child(1) select', 'opus');
await page.selectOption('.nc__minds li:nth-child(3) select', 'gemini-helium-high');
await shot('2-chosen');
await page.click('.nc__minds li:nth-child(3) select');
await page.waitForTimeout(500);
await shot('3-open');
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
if (!(await page.$('.nc__minds'))) bad.push('Esc в открытом списке увёл с экрана');
for (const textScale of [1.25, 1.5]) {
  await page.evaluate(async (s) => window.act.saveSettings({ ...(await window.court.getSettings()), textScale: s }), textScale);
  await page.waitForTimeout(700);
  await shot(`4-text-${textScale}`);
}
await page.evaluate(async () => {
  await window.act.saveSettings({ ...(await window.court.getSettings()), textScale: 1 });
  await window.act.openCase('002', 'progress', 'end');
});
await page.waitForTimeout(1800);
await shot('5-progress');
await page.evaluate(async () => window.act.saveSettings({ ...(await window.court.getSettings()), textScale: 1.5 }));
await page.waitForTimeout(700);
await shot('6-progress-1.5');
await page.setViewportSize({ width: 1100, height: 700 });
await page.waitForTimeout(700);
await shot('7-progress-small');
console.log('в настройках:', JSON.stringify(JSON.parse(readFileSync(join(data, 'settings.json'), 'utf8')).models));
console.log(bad.length ? [...new Set(bad)].join('\n') : 'без ошибок');
await app.close();
