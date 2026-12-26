// Картины ожидания: зависят только от журнала и времени дела, показывают только работающего и не мелькают.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROVIDERS, type CourtEvent, type ProviderId } from '../src/core/events.ts';
import { ravenWaits, RAVEN_WAIT } from '../src/shared/raven.ts';
import { activityOf, buildView, QUIET_MS } from '../src/shared/view.ts';
import type { Art } from '../src/ui/art/manifest.ts';
import { family } from '../src/ui/art/pick.ts';
import { STAY_MS, TURN_MS, watchOf } from '../src/ui/art/watch.ts';

const art: Record<string, Art> = {};
for (const id of PROVIDERS) for (const set of ['inv', 'lull']) for (const v of ['', '-b', '-c', '-d', '-e', '-m']) art[`scene/${set}-${id}${v}`] = { w: 1920, h: 1080, on: 'wait' };

let seq = 0;
const e = (sec: number, actor: CourtEvent['actor'], type: CourtEvent['type'], data: Record<string, unknown> = {}): CourtEvent => ({ caseId: '002', seq: ++seq, tMs: sec * 1000, actor, type, data });
const read = (sec: number, who: ProviderId, n: number) => e(sec, who, 'ACTIVITY', { text: `читает src/${who}${n}.py`, filesRead: n });

/** Двое читают, Ирис сдаёт работу в 2:30, Рейна потом подолгу молчит. */
const events: CourtEvent[] = [
  e(0, 'court', 'CASE_OPENED', { project: 'p', providers: ['claude', 'agy'] }), e(1, 'court', 'STAGE', { stage: 'investigate' }),
  e(1, 'claude', 'ATTEMPT_STARTED', { stage: 'investigate' }), e(1, 'agy', 'ATTEMPT_STARTED', { stage: 'investigate' }),
  ...Array.from({ length: 28 }, (_, i) => read(5 + i * 5, i % 2 ? 'agy' : 'claude', i)),
  e(150, 'agy', 'ATTEMPT_FINISHED', { ok: true, filesRead: 14 }), read(185, 'claude', 40), read(290, 'claude', 41), read(520, 'claude', 42),
];
const END = 760;
const at = (sec: number) => watchOf(events.filter((x) => x.tMs <= sec * 1000), sec * 1000, art);
const track = Array.from({ length: END }, (_, sec) => at(sec));

test('рост журнала не меняет прошлых кадров, а кадр не мелькает', () => {
  let since = 0;
  for (let s = 2; s < END; s++) {
    if (track[s]!.path === track[s - 1]!.path) continue;
    const early = s - since < STAY_MS / 1000;
    assert.ok(!early || s === 150 || since === 0, `${s}: кадр стоял ${s - since} с`);
    since = s;
  }
  let stood = 0;
  for (let s = 2; s < END; s++) { stood = track[s]!.path === track[s - 1]!.path ? stood + 1 : 0; assert.ok(stood <= TURN_MS / 1000, `${s}`); }
});

test('на экране только тот, кто работает', () => {
  assert.equal(at(0), null);
  assert.ok(track.slice(2, 150).some((w) => w!.who === 'agy') && track.slice(2, 150).some((w) => w!.who === 'claude'));
  for (const w of track.slice(150)) assert.equal(w!.who, 'claude');
  assert.equal(watchOf([...events, e(END, 'claude', 'ATTEMPT_FINISHED', { ok: false, kind: 'FAILED' })], END * 1000, art), null);
  assert.equal(watchOf([...events, e(END, 'court', 'CASE_STOPPED')], END * 1000, art), null);
});

test('картина паузы только после долгого молчания, повтор не раньше полного круга', () => {
  const shown = track.slice(1).filter((w, i, all) => w!.path !== all[i - 1]?.path).map((w) => w!);
  for (const w of shown) if (!w.lull) assert.match(w.path!, /inv-/);
  assert.ok(shown.some((w) => /lull-/.test(w.path!)));
  const first = shown.filter((w) => w.who === 'claude' && w.lull).map((w) => w.path);
  assert.equal(new Set(first.slice(0, 6)).size, Math.min(6, first.length));
  shown.forEach((w, i) => assert.notEqual(w.path, shown[i - 1]?.path));
});

test('нет части рисунков или всех: показ не ломается', () => {
  const only = Object.fromEntries(Object.entries(art).filter(([k]) => k.includes('inv-')));
  for (const s of [30, 200, 500, 700]) {
    assert.match(watchOf(events.filter((x) => x.tMs <= s * 1000), s * 1000, only)!.path!, /inv-/);
    assert.equal(watchOf(events.filter((x) => x.tMs <= s * 1000), s * 1000, {})!.path, null);
  }
  for (const id of PROVIDERS) assert.ok(family(`scene/inv-${id}`).length + family(`scene/lull-${id}`).length >= 5, id);
});

test('слова в тишине: ни прошлого файла, ни догадок', () => {
  const v = buildView(events);
  const p = v.providers.claude;
  assert.equal(activityOf(p, 520_000 + QUIET_MS - 1), 'читает src/claude42.py');
  assert.equal(activityOf(p, 520_000 + 96_000), 'новых файлов нет 1:36');
  assert.equal(v.providers.agy.until - v.providers.agy.since, 149_000);
  assert.equal(ravenWaits(v, { lull: false, pause: 0 }), RAVEN_WAIT.first);
  assert.equal(ravenWaits(v, { lull: true, pause: 8 }), RAVEN_WAIT.lull[0]);
  const early = buildView([...events.slice(0, 6), e(20, 'runner', 'TEST_FINISHED', { runId: 'suite-before', phase: 'suite', passed: 87, total: 87, outcome: 'PASSED' })]);
  assert.equal(ravenWaits(early, null), 'Тесты проекта: 87 из 87. Это ещё не оправдание.');
});
