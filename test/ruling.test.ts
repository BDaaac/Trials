import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CourtEvent, EventType, Actor, FactStatus } from '../src/core/events.ts';
import { buildView } from '../src/shared/view.ts';
import { INK_MS, LETTER_MS, RULING, rulingOf, STRIKE_MS, WORD_WAIT_MS } from '../src/ui/hud/ruling.ts';
import { beatMs } from '../src/ui/player.ts';

// Record заставит компилятор напомнить о новом исходе.
const WORDS: Record<FactStatus, string> = {
  CONFIRMED: 'ДОКАЗАНО', REFUTED: 'ОПРОВЕРГНУТО', INSUFFICIENT_EVIDENCE: 'МАЛО УЛИК', CONTESTED: 'СПОРНО', BLOCKED: 'НЕ ПРОВЕРЕНО',
};
const STATUSES = Object.keys(WORDS) as FactStatus[];
const log = (...add: [Actor, EventType, Record<string, unknown>][]): CourtEvent[] =>
  add.map(([actor, type, data], i) => ({ caseId: '009', seq: i + 1, tMs: i * 1000, actor, type, data }));
const lineOf = (events: CourtEvent[]) => buildView(events).lines.at(-1) ?? null;

test('у каждого исхода своё слово, «ДОКАЗАНО» и розовый только у доказанного', () => {
  assert.deepEqual(Object.keys(RULING).sort(), [...STATUSES].sort());
  for (const status of STATUSES) {
    const r = rulingOf(lineOf(log(['court', 'VERDICT', { claim: 'F01', status }])));
    assert.equal(r?.word, WORDS[status]);
    assert.equal(r?.word === 'ДОКАЗАНО', status === 'CONFIRMED');
    assert.equal(r?.glow === 'var(--reina)', status === 'CONFIRMED');
  }
  assert.equal(new Set(STATUSES.map((s) => RULING[s].glow)).size, STATUSES.length);
});

test('не вердикт и неизвестный исход слова не получают', () => {
  assert.equal(rulingOf(null), null);
  assert.equal(rulingOf(lineOf(log(['court', 'VERDICT', { claim: 'F01', status: 'GUILTY' }]))), null);
  assert.equal(rulingOf(lineOf(log(['court', 'VERDICT', { claim: 'F01' }]))), null);
  const after = log(['court', 'VERDICT', { claim: 'F01', status: 'CONFIRMED' }], ['codex', 'PATCH_CREATED', { claim: 'F01' }], ['court', 'PATCH_VERIFIED', { claim: 'F01' }]);
  assert.equal(rulingOf(lineOf(after)), null);
});

test('слово берётся из своего события, а не из последнего состояния обвинения', () => {
  const view = buildView(log(['court', 'VERDICT', { claim: 'F01', status: 'REFUTED' }], ['court', 'VERDICT', { claim: 'F01', status: 'CONFIRMED' }]));
  assert.deepEqual(view.lines.map((l) => rulingOf(l)?.word), ['ОПРОВЕРГНУТО', 'ДОКАЗАНО']);
});

test('молоток, слово и секунда на чтение помещаются в бит вердикта', () => {
  const [e] = log(['court', 'VERDICT', { claim: 'F01', status: 'BLOCKED' }]);
  const longest = Math.max(...STATUSES.map((s) => RULING[s].word.length));
  assert.ok(STRIKE_MS < WORD_WAIT_MS);
  assert.ok(WORD_WAIT_MS + (longest - 1) * LETTER_MS + INK_MS + 1000 <= beatMs(e!), `бит ${beatMs(e!)} мс`);
  const long = beatMs({ ...e!, data: { ...e!.data, reasons: ['Причина. '.repeat(12)] } });
  assert.ok(long > beatMs(e!) && long <= 9000, 'длинная причина держится дольше');
});

test('любая реплика успевает допечататься, а короткая служебная строка не тянется', () => {
  const beat = (actor: Actor, type: EventType, data: Record<string, unknown>) => beatMs(log([actor, type, data])[0]!);
  for (const n of [10, 54, 120, 300, 900]) {
    const text = 'а'.repeat(n);
    for (const [actor, type, data] of [
      ['agy', 'NOTE', { claim: 'F01', text }], ['court', 'NOTE', { text }], ['codex', 'PATCH_CREATED', { claim: 'F01', summary: text }], ['codex', 'PATCH_CREATED', { claim: 'F01', speech: text }],
      ['claude', 'CLAIM', { id: 'F01', text }], ['agy', 'PATCH_REVIEWED', { claim: 'F01', text }], ['codex', 'OBJECTION', { claim: 'F01', text }],
    ] as [Actor, EventType, Record<string, unknown>][]) {
      const line = lineOf(log([actor, type, data]))!;
      // 24 мс на знак и врезка в 720 мс перед печатью возражения
      const typed = line.text.length * 24 + (type === 'OBJECTION' ? 720 : 0);
      assert.ok(beat(actor, type, data) >= typed + 400, `${type}, ${n} знаков`);
    }
  }
  assert.equal(beat('court', 'NOTE', { text: 'Тестов нет.' }), 1300);
});
