// Проверка звука в настоящем окне: что звучит, когда и что обязано молчать. CLI и сеть не нужны, динамики приглушены.
// node tools/audio/probe.mjs <папка> [номера частей через запятую]
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright';

const out = resolve(process.argv[2]);
const only = process.argv[3]?.split(',').map(Number);
const root = resolve(import.meta.dirname, '../..');
mkdirSync(out, { recursive: true });
const ok = (what) => console.log('✔', what);

async function open(prepare, { ready = true } = {}) {
  const data = mkdtempSync(join(tmpdir(), 'court-sound-'));
  prepare?.(data);
  const app = await _electron.launch({ args: ['-r', join(import.meta.dirname, 'aside.cjs'), root, `--data=${data}`, '--mute-audio'], cwd: root });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => ['error', 'warning', 'info'].includes(m.type()) && errors.push(m.text()));
  await page.waitForFunction(() => window.act && document.querySelector('main'));
  const w = {
    app, page, data, errors,
    now: () => page.evaluate(() => { const s = window.soundNow(); return s && { mood: s.mood, levels: s.levels, state: s.ctx.state, out: s.out.gain.value, ready: s.ready, log: s.log }; }),
    names: async (from = 0) => (await w.now()).log.filter((l) => l.t >= from).map((l) => l.name),
    clock: () => page.evaluate(() => performance.now()),
    wait: (ms) => page.waitForTimeout(ms),
    async close() {
      assert.deepEqual(errors, [], 'в консоли чисто');
      await app.close();
      rmSync(data, { recursive: true, force: true, maxRetries: 5 });
    },
  };
  if (ready) {
    await page.keyboard.press('Shift');
    await page.waitForFunction(() => window.soundNow()?.ready && window.soundNow().ctx.state === 'running');
  }
  return w;
}
const settings = (w, patch) => w.page.evaluate((p) => window.act.saveSettings({ ...window.getApp().settings, ...p }), patch);
const play = (w) => w.page.evaluate(() => window.act.openCase('001', 'court', 'start'));
const until = (w, n) => w.page.waitForFunction((k) => window.player.state.shown >= k, n, { timeout: 60_000 });
const DEMO = ['open', 'claim', 'objection', 'trial', 'step', 'step', 'lost', 'step', 'step', 'failed', 'gavel', 'crack', 'gavel', 'crack', 'gavel', 'crack', 'patch', 'support', 'passed', 'verified', 'closing'];
const events = (names) => names.filter((n) => !['wipe', 'pause', 'resume'].includes(n));

const parts = [
  async () => {
    const w = await open((d) => writeFileSync(join(d, 'settings.json'), JSON.stringify({ textScale: 1, sound: true, volume: 0.35, castSeen: true })), { ready: false });
    await w.wait(1500);
    assert.equal(await w.now(), null);
    ok('до первого действия человека звука нет');
    const s = await w.page.evaluate(() => window.getApp().settings);
    assert.deepEqual([s.volume, s.music, s.musicVolume], [0.35, true, 0.5]);
    ok('старый файл настроек открыт, музыка по умолчанию');
    await w.page.keyboard.press('Shift');
    await w.page.waitForFunction(() => window.soundNow()?.levels.title > 0.8, null, { timeout: 15_000 });
    ok('после нажатия заиграл титул');
    await settings(w, { music: false });
    await w.wait(900);
    assert.equal((await w.now()).mood, null);
    await settings(w, { music: true, musicVolume: 0.25 });
    await w.wait(900);
    assert.equal((await w.now()).mood, 'title');
    assert.equal(JSON.parse(readFileSync(join(w.data, 'settings.json'), 'utf8')).musicVolume, 0.25);
    await settings(w, { sound: false });
    await w.wait(600);
    assert.equal((await w.now()).state, 'suspended');
    ok('«Музыка» гасит только музыку, «Звук» гасит всё, громкость записана на диск');
    await w.page.evaluate(() => window.act.go('settings'));
    await w.wait(700);
    await w.page.getByRole('tab', { name: 'Показ' }).click();
    await w.wait(500);
    await w.page.screenshot({ path: join(out, 'настройки-без-звука.png') });
    await settings(w, { sound: true });
    await w.wait(500);
    await w.page.screenshot({ path: join(out, 'настройки.png') });
    await w.close();
  },
  async () => {
    const w = await open();
    // Выход программы пишется в файл при обоих ползунках на максимуме: здесь пик выше всего
    await settings(w, { volume: 1, musicVolume: 1 });
    await w.page.evaluate(() => {
      const { ctx, out: node } = window.soundNow();
      const to = ctx.createMediaStreamDestination();
      node.connect(to);
      const rec = new MediaRecorder(to.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 256000 });
      const parts = [];
      rec.ondataavailable = (e) => parts.push(e.data);
      window.stopRec = () => new Promise((done) => {
        rec.onstop = async () => { let s = ''; for (const b of new Uint8Array(await new Blob(parts).arrayBuffer())) s += String.fromCharCode(b); done(btoa(s)); };
        rec.stop();
      });
      rec.start();
    });
    // Настроения пишет сама страница: опрос снаружи на занятой машине пропускает короткие
    await w.page.evaluate(() => {
      window.moods = [];
      setInterval(() => { const { mood, levels } = window.soundNow(); if (window.moods.at(-1)?.mood !== mood) window.moods.push({ mood, shown: window.player.state.shown, t: performance.now() }); window.moods.at(-1).levels = levels; }, 40);
    });
    const t0 = await w.clock();
    await play(w);
    await until(w, 18);
    await w.wait(4500);
    const moods = await w.page.evaluate(() => window.moods);
    const { log } = await w.now();
    const said = log.filter((l) => l.t >= t0);
    writeFileSync(join(out, 'показ-1x.webm'), Buffer.from(await w.page.evaluate(() => window.stopRec()), 'base64'));
    writeFileSync(join(out, 'показ-1x.json'), JSON.stringify({ said, moods }, null, 1));
    assert.deepEqual(events(said.map((l) => l.name)), DEMO);
    assert.deepEqual(moods.map((m) => m.mood).filter((m, i, a) => m !== a[i - 1] && m !== 'title'), ['inquiry', 'hearing', 'dispute', 'trial', 'repair', 'close']);
    ok(`показ 1x: ${DEMO.length} звуков по порядку журнала, музыка: ${moods.map((m) => m.mood).join(' → ')}`);
    // К концу каждого состояния, которое длилось хотя бы четыре секунды, слышна только его запись
    for (const [i, m] of moods.entries()) {
      if ((moods[i + 1]?.t ?? performance.now()) - m.t < 4000) continue;
      const loud = Object.keys(m.levels).filter((k) => m.levels[k] > 0.05);
      assert.deepEqual(loud, [m.mood], JSON.stringify(m));
    }
    ok('темы не накладываются');
    const at = (n) => said.find((l) => l.name === n).t;
    ok(`от удара до раскола ${Math.round(at('crack') - at('gavel'))} мс, дело показано за ${((said.at(-1).t - t0) / 1000).toFixed(1)} с`);
    await w.close();
  },
  async () => {
    const w = await open();
    await play(w);
    await until(w, 3);
    await w.wait(300);
    await w.page.evaluate(() => document.activeElement?.blur?.());
    await w.page.evaluate(() => window.player.pause());
    const t = await w.clock();
    await w.wait(2500);
    assert.deepEqual(await w.names(t + 50), []);
    ok('на паузе новых звуков нет');
    // Удержанная стрелка: сорок шагов туда и обратно на паузе и сорок на ходу
    for (const go of [0, 1]) {
      const from = await w.clock();
      await w.page.evaluate(async (run) => {
        if (run) window.player.play();
        await new Promise((r) => setTimeout(r, 60));
        for (let i = 0; i < 40; i++) { window.player[i < 14 ? 'next' : i < 27 ? 'prev' : 'next'](); await new Promise((r) => setTimeout(r, 33)); }
      }, go);
      const heard = events(await w.names(from));
      assert.deepEqual(heard, [], `удержанная стрелка звучит: ${heard}`);
      await w.page.evaluate(() => window.player.pause());
    }
    ok('удержанная стрелка молчит и на паузе, и на ходу');
    await w.page.evaluate(() => window.player.seek(11));
    const j = await w.clock();
    await w.wait(2600);
    assert.deepEqual(await w.names(j), []);
    ok('перемотка на приговор не бьёт молотком');
    await w.close();
  },
  async () => {
    const w = await open();
    await play(w);
    await until(w, 2);
    await w.wait(400);
    await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
    await w.wait(900);
    const t = await w.clock();
    assert.equal((await w.now()).state, 'suspended');
    await until(w, 6);
    assert.deepEqual(await w.names(t), []);
    ok('свёрнутое окно молчит, хотя показ идёт');
    await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore());
    await w.wait(900);
    const s = await w.now();
    assert.equal(s.state, 'running');
    assert.ok(s.out > 0.8);
    ok('окно вернулось, звук тоже');
    await w.close();
  },
  async () => {
    const w = await open();
    const runs = [];
    for (let i = 0; i < 2; i++) {
      const t = await w.clock();
      await settings(w, { playbackRate: 4 });
      await play(w);
      await until(w, 18);
      await w.wait(900);
      runs.push(events((await w.names(t))));
    }
    assert.deepEqual(runs[0], DEMO.filter((n) => n !== 'crack'));
    assert.deepEqual(runs[1], runs[0]);
    ok('4x: от приговора остаётся удар, повтор звучит так же');
    await settings(w, { playbackRate: 1, motion: 'reduced', softFlash: true });
    const t = await w.clock();
    await play(w);
    await w.page.evaluate(() => window.player.setRate(2));
    await until(w, 12);
    await w.wait(700);
    const calm = await w.names(t);
    assert.ok(calm.includes('gavel') && !calm.includes('crack') && !calm.includes('wipe'), calm.join(', '));
    ok('сниженное движение: удар есть, раскола и шторки нет');
    await w.close();
  },
  async () => {
    const w = await open();
    await play(w);
    await w.page.evaluate(() => {
      window.player.subscribe(() => {
        const { shown } = window.player.state;
        if (window.told === shown || (shown !== 11 && shown !== 12)) return;
        window.told = shown;
        // Чужой ключ молчит, свой бьёт раньше запасного таймера
        setTimeout(() => window.soundBeat('strike', 'court:001:3'), 100);
        setTimeout(() => window.soundBeat('strike', `court:001:${shown}`), 300);
        setTimeout(() => window.soundBeat('split', `court:001:${shown}`), 900);
      });
      window.player.seek(9);
    });
    const t = await w.clock();
    await until(w, 13);
    const { log } = await w.now();
    const v = log.filter((l) => l.t >= t && l.seq === 11);
    assert.deepEqual(v.map((l) => l.name), ['gavel', 'crack']);
    ok(`сигналы сцены: один удар и один раскол, между ними ${Math.round(v[1].t - v[0].t)} мс`);
    await w.close();
  },
  async () => {
    // Живое дело: журнал приходит пачкой
    const fixture = join(root, 'test/fixtures/ledger');
    const all = readFileSync(join(fixture, 'journal.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const w = await open((d) => {
      mkdirSync(join(d, 'cases'), { recursive: true });
      cpSync(fixture, join(d, 'cases/002'), { recursive: true });
      writeFileSync(join(d, 'cases/002/journal.jsonl'), all.slice(0, 19).map((e) => `${JSON.stringify(e)}\n`).join(''));
    });
    const send = (e) => w.app.evaluate(({ BrowserWindow }, ev) => BrowserWindow.getAllWindows()[0].webContents.send('court:event', ev), e);
    await w.page.evaluate(() => window.act.openCase('002', 'court', 'end'));
    await send({ caseId: '002', seq: 20, tMs: 46507, actor: 'court', type: 'CASE_RESUMED', data: {} });
    await w.wait(300);
    await w.page.evaluate(() => window.player.toLive());
    const t = await w.clock();
    for (const [i, e] of all.slice(19, 45).entries()) await send({ ...e, seq: 21 + i });
    await w.wait(9000);
    const { log, mood } = await w.now();
    const heard = log.filter((l) => l.t >= t && l.seq > 20);
    assert.ok(heard.length > 1 && heard.every((l, i) => !i || l.t - heard[i - 1].t >= 110), JSON.stringify(heard));
    assert.equal(mood, 'hearing');
    ok(`эфир пачкой из 26 событий: ${heard.map((l) => l.name).join(', ')}, реже одного на 110 мс`);
    const m = await w.app.evaluate(({ app }) => app.getAppMetrics().map((x) => `${x.type} ${Math.round(x.memory.workingSetSize / 1024)} МБ`));
    console.log('память:', m.join(', '));
    await w.close();
  },
];
for (const [i, part] of parts.entries()) if (!only || only.includes(i)) await part();
console.log('проверка звука пройдена');
