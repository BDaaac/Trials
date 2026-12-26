// Характеры в собранной программе: быстрое дело с одним участником. Расходует 1 запрос Claude.
// node tools/mood.mjs "путь\THE COURT.exe" <репозиторий>. Окно за краем экрана, звук выключен.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { _electron } from 'playwright';

const exe = resolve(process.argv[2]);
const data = mkdtempSync(join(tmpdir(), 'court-mood-'));
const app = await _electron.launch({ executablePath: exe, args: ['--mute-audio', `--data=${data}`] });
try {
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setBounds({ x: -6000, y: 0, width: 1366, height: 768 }); });
  await page.waitForFunction(() => window.act);
  const id = await page.evaluate(async (repo) => {
    const r = await window.court.inspectRepo(repo);
    return window.court.startCase({
      repo: r.root, ref: r.branch, scope: { kind: 'project' }, includeDirty: false, privatePaths: [], providers: ['claude'], mode: 'fast', maxClaims: 2, allowDeps: false, onUnavailable: 'ask',
    });
  }, resolve(process.argv[3]));
  const dir = join(data, 'cases', id);
  const events = () => readFileSync(join(dir, 'journal.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const ended = () => ['CASE_COMPLETED', 'CASE_PAUSED', 'CASE_STOPPED'].includes(events().at(-1)?.type);
  for (const end = Date.now() + 300_000; ;) {
    try { if (ended()) break; } catch { /* файла ещё нет */ }
    assert.ok(Date.now() < end, 'дело не закончилось за пять минут');
    await new Promise((r) => setTimeout(r, 500));
  }
  const character = readFileSync(join(dirname(exe), 'resources/characters/reina.md'), 'utf8').trim();
  assert.ok(readFileSync(join(dir, 'attempts/investigate-claude/1/prompt.md'), 'utf8').includes(character), 'характер дошёл до запроса');
  assert.equal(events().at(-1).type, 'CASE_COMPLETED');
  for (const e of events()) if (e.type === 'CLAIM') console.log('Рейна:', e.data.speech);
  console.log('характер работает в собранной программе');
} finally {
  await app.close();
}
rmSync(data, { recursive: true, force: true, maxRetries: 5 });
