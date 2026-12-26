// Сценарии приёмки в настоящем окне. CLI не запускаются, лимиты не тратятся.
// node tools/qa.mjs <папка снимков> [--exe release/win-unpacked/THE COURT.exe]
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';
import { away } from './away.mjs';

const args = process.argv.slice(2);
const shots = resolve(args[0]);
const root = resolve(import.meta.dirname, '..');
const exe = args.includes('--exe') ? resolve(args[args.indexOf('--exe') + 1]) : null;
mkdirSync(shots, { recursive: true });
const fixture = join(root, 'test/fixtures/ledger');
const recorded = readFileSync(join(fixture, 'journal.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

async function open(name, { env = process.env, prepare } = {}) {
  const data = mkdtempSync(join(tmpdir(), `court-qa-${name}-`));
  prepare?.(data);
  const flags = [`--data=${data}`];
  const app = await _electron.launch({ ...(exe ? { executablePath: exe, args: ['--mute-audio', ...flags] } : { args: ['-r', resolve(root, 'tools/audio/aside.cjs'), root, '--mute-audio', ...flags], cwd: root }), env });
  if (exe) await away(app);
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.waitForFunction(() => window.act && document.querySelector('main'));
  return {
    app, page, data,
    shot: (n) => page.screenshot({ path: join(shots, `${n}.png`) }),
    route: () => page.evaluate(() => window.getApp().route),
    /** Событие приходит тем же путём, что и от движка. */
    send: (e) => app.evaluate(({ BrowserWindow }, ev) => BrowserWindow.getAllWindows()[0].webContents.send('court:event', ev), e),
    async close() {
      assert.deepEqual(errors, [], 'ошибок страницы нет');
      await app.close();
      rmSync(data, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
const ok = (what) => console.log('✔', what);
/** Дело 002, записанное живыми CLI, но журнал обрывается после события n. */
const cut = (n) => (data) => {
  const dir = join(data, 'cases/002');
  mkdirSync(join(data, 'cases'), { recursive: true });
  cpSync(fixture, dir, { recursive: true });
  writeFileSync(join(dir, 'journal.jsonl'), recorded.slice(0, n).map((e) => `${JSON.stringify(e)}\n`).join(''));
};

{
  const home = mkdtempSync(join(tmpdir(), 'court-qa-home-'));
  const sys = process.env.SystemRoot;
  const w = await open('empty', { env: { SystemRoot: sys, SystemDrive: process.env.SystemDrive, windir: sys, ComSpec: process.env.ComSpec, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PATH: `${sys}\\System32;${sys}`, USERPROFILE: home, APPDATA: join(home, 'Roaming'), LOCALAPPDATA: join(home, 'Local'), ProgramData: join(home, 'ProgramData') } });
  await w.page.evaluate(() => window.act.go('providers'));
  await w.page.waitForFunction(() => window.getApp().providers, null, { timeout: 60_000 });
  const list = await w.page.evaluate(() => window.getApp().providers);
  assert.ok(list.every((p) => !p.installed && p.problem), JSON.stringify(list));
  await w.page.waitForTimeout(2500);
  await w.shot('no-cli-providers');
  ok(`новый ПК: у каждого участника своя причина (${list.map((p) => `${p.id}: ${p.problem}`).join(' | ')})`);
  for (const route of ['board', 'progress', 'court', 'evidence', 'reconstruction', 'summary', 'patch', 'verdict']) {
    await w.page.evaluate((r) => window.act.openCase('001', r, 'end'), route);
    await w.page.waitForTimeout(900);
    assert.match(await w.page.evaluate(() => document.body.innerText), /ДЕМО/i, `${route}: метка демо`);
  }
  ok('демонстрация открывается без CLI, Git и Docker, метка есть на каждом экране');

  await w.page.evaluate(() => window.act.openCase('001', 'court', 'end').then(() => window.player.seek(6)));
  await w.page.waitForTimeout(1200);
  await w.page.evaluate(() => window.act.go('evidence', { claimId: 'F01' }));
  await w.page.waitForTimeout(900);
  const text = await w.page.evaluate(() => document.body.innerText);
  assert.match(text, /улика 03/i);
  assert.match(text, /retry\.py/, 'на экране улики виден файл');
  await w.page.keyboard.press('Escape');
  await w.page.waitForTimeout(900);
  assert.equal(await w.route(), 'court');
  assert.equal(await w.page.evaluate(() => window.player.state.shown), 6);
  ok('улика 03, retry.py; возврат по Esc сохраняет позицию показа');
  await w.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}

{
  const claimAt = recorded.findIndex((e) => e.type === 'CLAIM') + 1;
  const w = await open('live', { prepare: cut(claimAt) });
  let seq = claimAt;
  const send = (e) => w.send({ caseId: '002', tMs: recorded[claimAt].tMs + (seq - claimAt) * 900, ...e, seq: ++seq });
  await w.page.evaluate(() => window.act.openCase('002', 'court', 'end'));
  assert.equal(await w.page.evaluate(() => window.getApp().file.summary.status), 'interrupted');
  await send({ actor: 'court', type: 'CASE_RESUMED', data: {} });
  await w.page.evaluate(() => window.player.toLive());
  await w.page.waitForTimeout(1500);
  // Первый пробел дописывает реплику, если она ещё печатается, второй ставит паузу.
  await w.page.keyboard.press('Space');
  if (await w.page.evaluate(() => window.player.state.playing)) await w.page.keyboard.press('Space');
  const frozen = await w.page.evaluate(() => window.player.state.shown);
  assert.equal(await w.page.evaluate(() => window.player.state.playing), false, 'пробел ставит паузу');
  for (const e of recorded.slice(claimAt, claimAt + 6)) await send({ actor: e.actor, type: e.type, data: e.data });
  await w.page.waitForTimeout(1200);
  assert.equal(await w.page.evaluate(() => window.player.state.shown), frozen);
  assert.equal(await w.page.evaluate(() => window.getApp().file.events.length), claimAt + 7);
  await w.shot('paused-behind-live');
  ok('на паузе показ стоит, события продолжают поступать');
  await w.page.getByRole('button', { name: /эфир/i }).first().click();
  await w.page.waitForTimeout(700);
  assert.deepEqual(await w.page.evaluate(() => [window.player.state.shown, window.player.state.live]), [claimAt + 7, true]);
  ok('«К эфиру» переносит к последнему событию');

  await send({ actor: 'agy', type: 'ATTEMPT_STARTED', attemptId: 'cross-agy-9', data: { stage: 'cross', step: 'cross' } });
  await send({ actor: 'agy', type: 'ATTEMPT_FINISHED', attemptId: 'cross-agy-9', data: { ok: false, kind: 'NO_RESULT', detail: 'Поток оборван, код выхода 1.', filesRead: 1 } });
  const claims = await w.page.evaluate(() => window.getApp().file.events.filter((e) => e.type === 'CLAIM').length);
  await send({ actor: 'court', type: 'CASE_PAUSED', data: { providers: ['agy'], kinds: ['NO_RESULT'] } });
  await w.page.waitForFunction(() => window.getApp().route === 'recovery', null, { timeout: 15_000 });
  await w.page.waitForTimeout(1200);
  assert.match(await w.page.evaluate(() => document.body.innerText), /Ирис/i);
  assert.equal(await w.page.evaluate(() => window.getApp().file.events.filter((e) => e.type === 'CLAIM').length), claims);
  await w.shot('agy-lost');
  ok('потеря agy открывает восстановление, находки остальных на месте');
  await w.close();
}

{
  const w = await open('blank', { prepare: cut(1) });
  for (const route of ['board', 'progress', 'court', 'arena', 'summary', 'verdict', 'evidence', 'patch', 'reconstruction']) {
    await w.page.evaluate((r) => window.act.openCase('002', r, 'end'), route);
    await w.page.waitForTimeout(700);
    assert.ok((await w.page.evaluate(() => document.querySelector('main')?.innerText.trim().length ?? 0)) > 0, `${route}: экран не пустой`);
  }
  await w.shot('empty-journal');
  ok('дело с одним событием открывается на всех экранах');
  await w.close();
}

{
  const w = await open('sound', { prepare: cut(recorded.length) });
  const start = await w.page.evaluate(() => performance.now());
  await w.page.evaluate(() => { window.act.openCase('002', 'court', 'start').then(() => window.player.setRate(4)); });
  const seen = await w.page.evaluate(async () => {
    const seq = [];
    while (window.player.state.shown < (window.getApp().file?.events.length ?? 1e9)) {
      const s = window.player.state.shown;
      if (seq.at(-1) !== s) seq.push(s);
      await new Promise((r) => setTimeout(r, 30));
    }
    return seq;
  });
  assert.deepEqual(seen, seen.toSorted((a, b) => a - b));
  assert.deepEqual(await w.page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /^https?:/.test(r.name)).map((r) => r.name)), []);
  ok(`повтор дела 002 на 4× идёт по порядку журнала и без сети (${Math.round(((await w.page.evaluate(() => performance.now())) - start) / 1000)} с)`);
  await w.shot('replay-end');
  await w.close();
}
console.log('матрица пройдена');
