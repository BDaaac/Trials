// Рисунки по событиям: список сходится с папкой, показ зависит только от журнала, участники и статус всегда верные.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { PROVIDERS, type CourtEvent, type ProviderId } from '../src/core/events.ts';
import { buildView } from '../src/shared/view.ts';
import { ART, type Art } from '../src/ui/art/manifest.ts';
import { aheadOf, SCENE_MS, scenesOf } from '../src/ui/art/moments.ts';
import { eyesArt, family, FILE, hallArt, heroArt, sceneFamily, turn, verdictArt } from '../src/ui/art/pick.ts';
import { beatMs } from '../src/ui/player.ts';
import { cueFor } from '../src/ui/scene/director.ts';

const root = resolve(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as CourtEvent);
const journals = ['resources/demo/000/journal.jsonl', 'resources/demo/journal.jsonl', 'test/fixtures/ledger/journal.jsonl']
  .filter((p) => existsSync(join(root, p))).map(read);

const a = (on: string): Art => ({ w: 1672, h: 941, on });
/** Полный набор, как задуман художниками: правила проверяются независимо от того, что уже нарисовано. */
const FULL: Record<string, Art> = {};
for (const h of Object.values(FILE)) for (const p of ['idle', 'speak', 'think', 'object', 'concede', 'shock']) for (const v of ['', '-b', '-c']) FULL[`cast/${h}-${p}${v}`] = a('pose');
for (const n of ['raven', 'raven-gavel', 'raven-speak', 'raven-wait', 'raven-tilt', 'raven-wings']) FULL[`cast/${n}`] = a('judge');
for (const n of [
  ...PROVIDERS.flatMap((p) => [`claim-${p}`, `concede-${p}`, `inv-${p}`, `eyes-${p}-a`, `eyes-${p}-b`]), 'clash-claude-codex', 'clash-claude-agy', 'clash-codex-agy',
  'lab-1', 'lab-2', 'patch-verified', 'closed', 'recess', 'lost-seat',
]) FULL[`scene/${n}`] = a('scene');
for (const n of ['hall-back', 'hall-back-2', 'hall-back-3']) FULL[`bg/${n}`] = a('hall');

/** Размер webp из заголовка. */
function sizeOf(file: string): [number, number] {
  const b = readFileSync(file);
  assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12), 'RIFFWEBP', file);
  assert.equal(b.readUInt32LE(4) + 8, b.length, `${file}: файл обрезан`);
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (kind === 'VP8L') { const n = b.readUInt32LE(21); return [(n & 0x3fff) + 1, ((n >> 14) & 0x3fff) + 1]; }
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

test('список рисунков сходится с папкой assets', () => {
  const files = ['bg', 'cast', 'scene'].flatMap((d) => (existsSync(join(root, 'assets', d)) ? readdirSync(join(root, 'assets', d)) : [])
    .filter((f) => f.endsWith('.webp')).map((f) => `${d}/${f.slice(0, -5)}`));
  assert.deepEqual(Object.keys(ART).sort(), files.sort(), 'пересоберите: python tools/art/collect.py');
  for (const [name, art] of Object.entries(ART)) {
    assert.deepEqual(sizeOf(join(root, 'assets', `${name}.webp`)), [art.w, art.h], name);
    for (const v of [...art.eyes ?? [], ...art.focus ?? [], ...(art.face ?? []).slice(0, 2)]) assert.ok(v >= 0 && v <= 1, `${name}: ${v}`);
    if (art.on === 'pose') assert.ok(art.eyes && art.face?.length === 3, `${name}: нет глаз или лица`);
    if (name.startsWith('scene/') && art.on !== 'prop') assert.ok(art.focus, `${name}: нет точки интереса`);
  }
  for (const h of Object.values(FILE)) for (const p of ['idle', 'speak', 'think', 'object', 'concede', 'shock']) assert.ok(`cast/${h}-${p}` in ART, `${h}-${p}`);
});

test('поза: одинаковый показ одного журнала и никаких повторов подряд', () => {
  for (const events of journals) {
    const end = buildView(events);
    const last = new Map<ProviderId, string>();
    events.forEach((_, i) => {
      const v = buildView(events.slice(0, i + 1));
      const line = v.lines.at(-1);
      if (!line || line.seq !== events[i]!.seq) return;
      for (const id of PROVIDERS) for (const pose of ['speak', 'think', 'object', 'idle'] as const) {
        assert.equal(heroArt(v, id, pose, line.seq, FULL), heroArt(end, id, pose, line.seq, FULL), 'будущее не меняет прошлое');
      }
      const who = PROVIDERS.find((p) => p === line.actor);
      if (!who) return;
      const name = heroArt(v, who, line.pose, line.seq, FULL);
      assert.ok(name.startsWith(`${FILE[who]}-${line.pose}`), 'вариант той же позы того же героя');
      const same = v.lines.filter((l) => l.actor === who).slice(-2);
      if (same.length === 2 && same[0]!.pose === same[1]!.pose) assert.notEqual(name, last.get(who), `${v.caseId}:${line.seq}`);
      last.set(who, name);
    });
  }
  for (let n = 0; n < 9; n++) assert.notEqual(turn(['a', 'b'], 'дело', n), turn(['a', 'b'], 'дело', n + 1));
  assert.ok(new Set(['001', '002', '003', '004', '005', '006'].map((c) => heroArt({ caseId: c, lines: [] }, 'claude', 'idle', 0, FULL))).size > 1, 'дела отличаются');
});

test('зал: соседние дела освещены по-разному', () => {
  assert.equal(hallArt('001', FULL), 'bg/hall-back');
  for (let n = 0; n < 12; n++) assert.notEqual(hallArt(String(n).padStart(3, '0'), FULL), hallArt(String(n + 1).padStart(3, '0'), FULL));
  assert.equal(hallArt('', FULL), 'bg/hall-back');
  assert.equal(hallArt('002', { 'bg/hall-back': a('hall') }), 'bg/hall-back');
});

test('сцена: только своё событие, верная пара, не чаще раза и не слишком часто', () => {
  for (const events of journals) {
    const show = scenesOf(events, FULL);
    assert.deepEqual([...scenesOf(events, FULL)], [...show]);
    assert.ok(show.size > 0);
    const names = [...show.values()];
    assert.equal(new Set(names).size, names.length, 'рисунок не повторяется');
    let at = 0, prev = -Infinity;
    events.forEach((e, i) => {
      // Рост журнала в эфире ничего не переигрывает
      assert.deepEqual([...scenesOf(events.slice(0, i + 1), FULL)], [...show].filter(([seq]) => seq <= e.seq));
      const name = show.get(e.seq)?.slice(6);
      if (name) {
        assert.ok(at - prev >= SCENE_MS, `${name}: слишком рано`);
        assert.ok(i === events.length - 1 || beatMs(e) >= SCENE_MS, `${name}: реплика короче рисунка`);
        prev = at;
        const v = buildView(events.slice(0, i + 1));
        const cue = cueFor(v, v.lines.at(-1)!, 'court');
        const [kind, ...who] = name.split('-');
        if (kind === 'claim') assert.deepEqual([e.type, who[0]], ['CLAIM', e.actor]);
        else if (kind === 'concede') assert.deepEqual([e.type, who[0]], ['CONCESSION', e.actor]);
        else if (kind === 'clash') assert.deepEqual([e.type, [...who].sort()], ['OBJECTION', [cue.speaker!, cue.against!].sort()]);
        else if (name === 'lab-1') assert.equal(e.actor, 'agy');
        else assert.equal({ 'lab-2': 'TEST_STARTED', 'patch-verified': 'PATCH_VERIFIED', closed: 'CASE_COMPLETED', recess: 'CASE_PAUSED', 'lost-seat': 'PROVIDER_WAIVED' }[name], e.type, name);
        assert.ok(!cue.absent.some((id) => who.includes(id)), 'выбывшего на рисунке нет');
      }
      at += beatMs(e);
    });
    assert.ok(!events.some((e) => e.type === 'VERDICT' && show.has(e.seq)), 'на вердикте главный показ другой');
    const types = new Set([...show.keys()].map((seq) => events.find((e) => e.seq === seq)!.type));
    if (events.some((e) => e.type === 'CASE_COMPLETED')) assert.ok(types.has('CASE_COMPLETED'));
  }
});

test('новое демо-дело показывает споры трёх пар, признание, опыт, исправление и закрытие', { skip: journals.length < 3 }, () => {
  const names = [...scenesOf(journals[0]!, FULL).values()].map((n) => n.slice(6));
  for (const n of ['claim-claude', 'claim-codex', 'claim-agy', 'clash-claude-codex', 'clash-codex-agy', 'clash-claude-agy', 'concede-claude', 'lab-1', 'patch-verified', 'closed']) {
    assert.ok(names.includes(n), `${n} нет среди ${names.join(', ')}`);
  }
});

test('события ожидания и потери: перерыв и пустое место', () => {
  const e = (seq: number, type: string, data = {}, actor = 'court') => ({ caseId: '009', seq, tMs: seq * 9000, actor, type, data }) as CourtEvent;
  const list = [e(1, 'CASE_OPENED', { project: 'x' }), e(2, 'CASE_PAUSED', { providers: ['agy'] }), e(3, 'NOTE', { text: 'a' }), e(4, 'NOTE', { text: 'b' }), e(5, 'NOTE', { text: 'c' }), e(6, 'PROVIDER_WAIVED', { provider: 'agy' })];
  assert.deepEqual([...scenesOf(list, FULL)], [[2, 'scene/recess'], [6, 'scene/lost-seat']]);
  assert.equal(scenesOf([e(1, 'CASE_OPENED'), e(2, 'NOTE', { text: 'Обвинений нет.' })], FULL).size, 0, 'нет события — нет показа');
});

test('варианты сцен: в соседних делах разные, внутри дела не повторяются, повод остаётся верным', () => {
  const MANY: Record<string, Art> = { ...FULL };
  for (const n of Object.keys(FULL)) if (n.startsWith('scene/') && !n.includes('eyes')) for (const v of 'bcd') MANY[`${n}-${v}`] = a('scene');
  assert.equal(new Set([1, 2, 3, 4].map((n) => sceneFamily('closed', n, MANY)[0])).size, 4);
  for (const events of journals) {
    const base = [...scenesOf(events, FULL)];
    const as = (id: string) => scenesOf(events.map((e) => ({ ...e, caseId: id })), MANY);
    const one = as('011'), two = as('012');
    assert.equal(new Set(one.values()).size, one.size);
    assert.ok(one.size >= base.length, 'вариантов больше, показов не меньше');
    for (const [seq, name] of base.slice(0, 1)) {
      assert.ok(one.get(seq)!.startsWith(name));
      assert.notEqual(one.get(seq), two.get(seq));
    }
    events.forEach((e, i) => assert.deepEqual([...scenesOf(events.slice(0, i + 1), MANY)], [...scenesOf(events, MANY)].filter(([seq]) => seq <= e.seq)));
  }
});

test('пропажа любого файла безопасна', () => {
  const events = journals[0]!;
  const whole = [...scenesOf(events, FULL).values()];
  for (const gone of [...whole, 'cast/reina-speak', 'cast/reina-speak-b', 'cast/raven-speak', 'bg/hall-back-2']) {
    const art = Object.fromEntries(Object.entries(FULL).filter(([k]) => k !== gone));
    for (const n of scenesOf(events, art).values()) assert.ok(n in art, n);
    for (const id of PROVIDERS) assert.ok(`cast/${heroArt(buildView(events), id, 'speak', 5, art)}` in art);
    assert.ok(hallArt('002', art) in art);
  }
  assert.equal(scenesOf(events, {}).size, 0);
  assert.equal(heroArt(buildView(events), 'claude', 'speak', 5, {}), 'reina-speak');
  assert.equal(eyesArt(buildView(events), 'claude', 5, {}), null);
  assert.deepEqual(family('cast/нет'), []);
  // Настоящий список сейчас, каким бы он ни был
  for (const j of journals) for (const n of scenesOf(j).values()) assert.ok(n in ART);
});

test('вердикт: рисунок точно этого статуса или никакого', () => {
  const name = { CONFIRMED: 'confirmed', REFUTED: 'refuted', INSUFFICIENT_EVIDENCE: 'insufficient', CONTESTED: 'contested', BLOCKED: 'blocked' };
  for (const [status, file] of Object.entries(name)) for (const n of [0, 1, 2, 7]) {
    const got = verdictArt(status, n), own = family(`scene/verdict-${file}`);
    assert.ok(own.length ? own.includes(got!) : got === null, `${status}: ${got}`);
  }
  for (const s of ['OPEN', undefined, 'НЕТ']) assert.equal(verdictArt(s), null);
});

test('в памяти только ближайшее: следующая сцена и позы заказаны заранее, список короткий', () => {
  for (const events of journals) {
    const show = scenesOf(events, FULL);
    events.forEach((e, i) => {
      const v = buildView(events.slice(0, i + 1));
      const line = v.lines.at(-1);
      if (line?.seq !== e.seq || i === 0) return;
      const { cast, pictures } = aheadOf(events, i, show, FULL);
      const cue = cueFor(v, line, 'court');
      if (show.has(e.seq)) assert.ok(pictures.includes(show.get(e.seq)!), show.get(e.seq));
      if (cue.speaker && cue.art && cue.speaker in cue.art) assert.ok(cast.some((n) => n.startsWith(FILE[cue.speaker as ProviderId])));
      assert.ok(cast.length <= 14 && pictures.length <= 9, `${cast.length} и ${pictures.length}`);
    });
  }
});
