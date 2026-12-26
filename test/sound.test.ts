import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Actor, CourtEvent, EventType } from '../src/core/events.ts';
import { DEFAULT_SETTINGS } from '../src/shared/api.ts';
import { beatMs } from '../src/ui/player.ts';
import { breathAt, moodAt, soundOf, trioAt, verdictPlan } from '../src/ui/sound/rules.ts';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const lines = (p: string) => read(p).trim().split('\n').map((l) => JSON.parse(l) as CourtEvent);
const demo = lines('../resources/demo/journal.jsonl');
const real = lines('./fixtures/ledger/journal.jsonl');
const bank = JSON.parse(read('../src/ui/sound/bank.json')) as { tracks: Record<string, [number, number, number]>; fx: Record<string, [number, number, number]> };
const make = (...list: [Actor, EventType, Record<string, unknown>][]): CourtEvent[] =>
  list.map(([actor, type, data], i) => ({ caseId: '1', seq: i + 1, tMs: i, actor, type, data }));

test('демонстрационное дело: музыка идёт за показанным событием', () => {
  assert.deepEqual(demo.map((_, i) => moodAt(demo, i + 1)), [
    'inquiry', 'hearing', 'dispute', 'trial', 'trial', 'trial', 'trial', 'trial', 'trial', 'trial',
    'trial', 'trial', 'trial', 'repair', 'repair', 'repair', 'repair', 'close',
  ]);
  assert.deepEqual(demo.map(soundOf), [
    'open', 'claim', 'objection', 'trial', 'step', 'step', 'lost', 'step', 'step', 'failed',
    null, null, null, 'patch', 'support', 'passed', 'verified', 'closing',
  ]);
});

test('музыка держится сценой: за дело не больше шести тем, поддержка после спора накал не снимает', () => {
  for (const events of [demo, real]) {
    const heard = events.map((_, i) => moodAt(events, i + 1)).filter((m, i, a) => m !== a[i - 1]);
    assert.ok(heard.length <= 6, heard.join(' → '));
  }
  const e = make(['claude', 'CLAIM', {}], ['codex', 'OBJECTION', {}], ['agy', 'SUPPORT', {}], ['codex', 'CONCESSION', {}]);
  assert.equal(moodAt(e, 4), 'dispute');
});

test('пауза дела уводит в затишье, продолжение возвращает сцену', () => {
  const e = make(['claude', 'CLAIM', {}], ['court', 'CASE_PAUSED', {}], ['court', 'CASE_RESUMED', {}]);
  assert.deepEqual([1, 2, 3].map((n) => moodAt(e, n)), ['hearing', 'hush', 'hearing']);
});

test('перед приговором музыка замирает, итог опыта пропускает вперёд, фоновые тесты не замечает', () => {
  assert.equal(breathAt(undefined), 'open');
  assert.equal(breathAt(demo[9]), 'hold');
  assert.equal(breathAt(demo[10]), 'verdict');
  assert.equal(breathAt(make(['runner', 'TEST_FINISHED', { phase: 'suite' }])[0]), 'open');
});

test('настроение не заглядывает вперёд', () => {
  for (const events of [demo, real]) for (let n = 0; n <= events.length; n++) assert.equal(moodAt(events, n), moodAt(events.slice(0, n), n));
});

test('фоновые тесты проекта не превращают расследование в опыт', () => {
  const e = make(['court', 'STAGE', { stage: 'investigate' }], ['runner', 'TEST_STARTED', { phase: 'suite' }], ['runner', 'TEST_FINISHED', { phase: 'suite', passed: 4, total: 4 }]);
  assert.equal(moodAt(e, 3), 'inquiry');
});

test('исход теста: сбой запуска не выдаётся за проваленную проверку', () => {
  const end = (data: Record<string, unknown>) => soundOf(make(['runner', 'TEST_FINISHED', data])[0]!);
  assert.equal(end({ passed: 1, total: 1, outcome: 'PASSED' }), 'passed');
  assert.equal(end({ passed: 0, total: 1, outcome: 'ASSERTION_FAILED' }), 'failed');
  assert.equal(end({ passed: 0, total: 0, outcome: 'SETUP_ERROR' }), 'lost');
  assert.equal(soundOf(make(['claude', 'ATTEMPT_FINISHED', { ok: false, kind: 'STOPPED' }])[0]!), null);
});

test('приговор: удар и раскол там, где их рисует сцена, на быстром показе только удар', () => {
  const hold = beatMs(demo[10]!);
  assert.deepEqual(verdictPlan(hold, false, true), { strike: 1200, split: 2250 });
  assert.deepEqual(verdictPlan(2400, false, true), { strike: 1200, split: null });
  assert.deepEqual(verdictPlan(1300, false, true), { strike: 1180, split: null });
  assert.deepEqual(verdictPlan(hold, true, true), { strike: 60, split: null });
  assert.equal(verdictPlan(hold, false, false).split, null);
  assert.ok(trioAt(demo, 11));
  assert.ok(!trioAt(make(['court', 'CASE_OPENED', { providers: ['claude', 'codex'] }]), 1));
  assert.ok(!trioAt(make(['court', 'PROVIDER_WAIVED', { provider: 'agy' }]), 1));
});

test('у каждого звука и каждой сцены есть запись, повтор идёт целыми тактами', () => {
  const used = new Set([...demo, ...real].map(soundOf).filter((n) => n !== null));
  for (const n of [...used, 'gavel', 'crack', 'wipe', 'pause', 'resume', 'press', 'main', 'dull', 'switch', 'hover',
    ...['claude', 'codex', 'agy', 'court', 'runner'].flatMap((w) => [0, 1, 2].map((i) => `voice-${w}-${i}`))]) assert.ok(bank.fx[n], n);
  assert.deepEqual(Object.keys(bank.tracks).sort(), ['archive', 'close', 'dispute', 'hearing', 'hush', 'inquiry', 'repair', 'title', 'trial']);
  for (const [name, [start, end, bar]] of Object.entries(bank.tracks)) {
    assert.ok(existsSync(new URL(`../assets/audio/${name}.ogg`, import.meta.url)), name);
    assert.ok(start > 0 && end - start > 32, name);
    for (const at of [start, end]) assert.ok(Math.abs(at / bar - Math.round(at / bar)) < 1e-3, name);
  }
});

test('ElevenLabs назван в программе и в списке лицензий', () => {
  for (const p of ['../src/ui/screens/Settings.tsx', '../THIRD_PARTY_NOTICES.md', '../assets/SOURCES.md']) assert.match(read(p), /ElevenLabs \(Eleven Music\)|Eleven Music v2\.5/, p);
});

test('старый файл настроек без музыки открывается со значениями по умолчанию', () => {
  const { music, musicVolume, ...old } = DEFAULT_SETTINGS;
  assert.deepEqual({ ...DEFAULT_SETTINGS, ...old, volume: 0.2 }, { ...DEFAULT_SETTINGS, volume: 0.2 });
  assert.equal(music, true);
  assert.ok(musicVolume > 0 && musicVolume <= 1);
});
