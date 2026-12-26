import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { CourtEvent, EventType, Actor, FactStatus } from '../src/core/events.ts';
import { buildView, KIND } from '../src/shared/view.ts';
import { cueFor } from '../src/ui/scene/director.ts';

const journal = readFileSync(new URL('../resources/demo/journal.jsonl', import.meta.url), 'utf8')
  .trim().split('\n').map((l) => JSON.parse(l) as CourtEvent);

/** Мизансцена на событии seq: показано ровно столько событий, сколько видит зритель. */
const cueAt = (events: CourtEvent[], seq: number, base: 'arena' | 'court' | 'title' = 'court') => {
  const view = buildView(events.filter((e) => e.seq <= seq));
  return cueFor(view, view.lines.at(-1) ?? null, base);
};
const more = (from: CourtEvent[], ...add: [Actor, EventType, Record<string, unknown>][]): CourtEvent[] => {
  const out = [...from];
  for (const [actor, type, data] of add) out.push({ caseId: '001', seq: out.length + 1, tMs: out.length * 1000, actor, type, data });
  return out;
};

test('демонстрационное дело: план на каждом событии', () => {
  assert.deepEqual(journal.map((e) => cueAt(journal, e.seq).shot), [
    'arena', 'speaker', 'objection', 'speaker',
    'arena', 'arena', 'arena', 'arena', 'arena', 'arena',
    'gavel', 'gavel', 'gavel',
    'speaker', 'speaker', 'arena', 'judge', 'arena',
  ]);
});

test('возражение направлено автору обвинения, говорящий держит свою позу, остальные слушают', () => {
  const c = cueAt(journal, 3);
  assert.equal(c.speaker, 'codex');
  assert.equal(c.against, 'claude');
  assert.deepEqual(c.poses, { claude: 'think', codex: 'object', agy: 'idle' });
});

test('ответ в том же споре — дуэль, реплика по другому обвинению — нет', () => {
  const head = journal.slice(0, 3);
  const reply = more(head, ['claude', 'CONCESSION', { claim: 'F01', text: 'Согласна.' }]);
  const duel = cueAt(reply, 4);
  assert.equal(duel.shot, 'duel');
  assert.equal(duel.against, 'codex');
  assert.equal(duel.poses.claude, 'concede');

  const other = more(head, ['agy', 'CLAIM', { id: 'F02', text: 'Есть вторая находка.' }]);
  assert.equal(cueAt(other, 4).shot, 'speaker');

  const again = more(reply, ['agy', 'SUPPORT', { claim: 'F01', text: 'Подтверждаю.' }]);
  assert.equal(cueAt(again, 5).shot, 'speaker');
});

test('встречное возражение снова даёт наезд на другого участника', () => {
  const c = cueAt(more(journal.slice(0, 3), ['claude', 'OBJECTION', { claim: 'F01', text: 'Возражаю.' }]), 4);
  assert.equal(c.shot, 'objection');
  assert.equal(c.speaker, 'claude');
  assert.equal(c.against, 'codex');
});

test('выбывший участник покидает место, сорвавшийся — после своей реплики', () => {
  const failed = more(journal.slice(0, 3), ['agy', 'ATTEMPT_FINISHED', { ok: false, kind: 'TIMEOUT' }], ['codex', 'CLAIM', { id: 'F09', text: 'Продолжим.' }]);
  const now = cueAt(failed, 4);
  assert.equal(now.poses.agy, 'shock');
  assert.deepEqual(now.absent, []);
  assert.deepEqual(cueAt(failed, 5).absent, ['agy']);
  assert.deepEqual(cueAt(more(journal.slice(0, 3), ['court', 'PROVIDER_WAIVED', { provider: 'claude' }]), 4).absent, ['claude']);
});

test('экран зала и заставка держат свой план', () => {
  for (const e of journal) {
    assert.equal(cueAt(journal, e.seq, 'arena').shot, 'arena');
    const t = cueAt(journal, e.seq, 'title');
    assert.equal(t.shot, 'title');
    assert.equal(t.speaker, null);
  }
});

test('один вход — один выход, ключ меняется с каждым событием', () => {
  const all = journal.map((e) => cueAt(journal, e.seq));
  assert.deepEqual(all, journal.map((e) => cueAt(journal, e.seq)));
  assert.equal(new Set(all.map((c) => c.key)).size, journal.length);
  // Повтор строит вид до события, эфир может знать больше: мизансцена реплики не должна измениться.
  const full = buildView(journal);
  for (const line of full.lines) assert.equal(cueFor(full, line, 'court').shot, cueAt(journal, line.seq).shot);
});

test('пустое дело не роняет режиссёра', () => {
  const c = cueFor(buildView([]), null, 'court');
  assert.equal(c.shot, 'arena');
  assert.equal(c.speaker, null);
});

/** Обвинение Рейны, возражение Акиры, поддержка Ирис и вердикт. */
const REFUTES = { claim: 'F01', verdict: 'refuted', quoteVerified: true, text: 'Код это уже делает.' };
const trial = (status: string, ...mid: [Actor, EventType, Record<string, unknown>][]) => more([],
  ['court', 'CASE_OPENED', { project: 'x' }], ['claude', 'CLAIM', { id: 'F01', text: 'Есть ошибка.' }], ...mid, ['court', 'VERDICT', { claim: 'F01', status }]);
const DEBATE: [Actor, EventType, Record<string, unknown>][] = [['codex', 'OBJECTION', REFUTES], ['agy', 'SUPPORT', { claim: 'F01', verdict: 'confirmed', text: 'Подтверждаю.' }]];
const last = (events: CourtEvent[]) => cueAt(events, events.length);

test('лица на вердикте отвечают исходу', () => {
  const think = { claude: 'think', codex: 'think', agy: 'think' };
  const want: Record<FactStatus, object> = {
    CONFIRMED: { claude: 'object', codex: 'shock', agy: 'speak' },
    REFUTED: { claude: 'shock', codex: 'object', agy: 'concede' },
    INSUFFICIENT_EVIDENCE: think, CONTESTED: think, BLOCKED: think,
  };
  for (const [status, poses] of Object.entries(want)) assert.deepEqual(last(trial(status, ...DEBATE)).poses, poses, status);
});

test('снявший обвинение на вердикте признаёт, промолчавший просто слушает', () => {
  const withdrew: [Actor, EventType, Record<string, unknown>][] = [['codex', 'OBJECTION', REFUTES], ['claude', 'CONCESSION', { claim: 'F01', text: 'Согласна.' }]];
  assert.deepEqual(last(trial('REFUTED', ...withdrew)).poses, { claude: 'concede', codex: 'object', agy: 'idle' });
  assert.deepEqual(last(trial('CONFIRMED', ...withdrew)).poses, { claude: 'shock', codex: 'shock', agy: 'idle' });
});

test('вердикт без обвинения в журнале никого не делает автором', () => {
  assert.equal(journal[11]!.data.claim, 'F02');
  assert.deepEqual(cueAt(journal, 12).poses, { claude: 'idle', codex: 'idle', agy: 'idle' });
});

test('на вердикте опровергавшим считается только опровергавший', () => {
  const doubt = { claim: 'F01', verdict: 'not_established', text: 'Не вижу причины.' };
  assert.equal(last(trial('CONFIRMED', ['codex', 'OBJECTION', doubt])).poses.codex, 'think');
  assert.equal(last(trial('REFUTED', ['codex', 'OBJECTION', { ...REFUTES, quoteVerified: false }])).poses.codex, 'think');
  assert.equal(last(trial('CONFIRMED', ['codex', 'OBJECTION', { claim: 'F01', text: 'Старый журнал.' }])).poses.codex, 'shock');
});

test('события после вердикта его кадр не меняют, отсутствующий остаётся отсутствующим', () => {
  const head = trial('CONFIRMED', ['codex', 'OBJECTION', REFUTES], ['court', 'PROVIDER_WAIVED', { provider: 'agy' }]);
  const now = last(head);
  assert.deepEqual(now.absent, ['agy']);
  const full = buildView(more(head, ['codex', 'SUPPORT', { claim: 'F01', text: 'Передумал.' }], ['claude', 'CONCESSION', { claim: 'F01', text: 'Снимаю.' }],
    ['court', 'VERDICT', { claim: 'F01', status: 'REFUTED' }], ['codex', 'ATTEMPT_STARTED', { stage: 'patch' }]));
  assert.deepEqual(cueFor(full, full.lines.find((l) => l.seq === head.length)!, 'court'), now);
});

/** Последняя запись и её план. */
const said = (...add: [Actor, EventType, Record<string, unknown>][]) => {
  const view = buildView(more(journal.slice(0, 2), ...add));
  const line = view.lines.at(-1)!;
  return { line, label: KIND[line.kind], cue: cueFor(view, line, 'court') };
};

test('опровержение с найденной цитатой — «Возражение» с врезкой', () => {
  const { line, label, cue } = said(['codex', 'OBJECTION', REFUTES]);
  assert.equal(label, 'Возражение');
  assert.equal(line.weak, undefined);
  assert.equal(cue.shot, 'objection');
});

test('опровержение без найденной цитаты врезки не получает', () => {
  for (const d of [{ ...REFUTES, quoteVerified: false }, { claim: 'F01', verdict: 'refuted', text: 'Нет.' }]) {
    const { line, cue } = said(['codex', 'OBJECTION', d]);
    assert.equal(line.weak, true);
    assert.equal(cue.shot, 'speaker');
  }
});

test('«не доказано» — это «Сомневаюсь», без врезки и без наезда', () => {
  const { line, label, cue } = said(['codex', 'OBJECTION', { claim: 'F01', verdict: 'not_established', quoteVerified: true, text: 'Не вижу.' }]);
  assert.equal(line.kind, 'doubt');
  assert.equal(label, 'Сомневаюсь');
  assert.equal(cue.shot, 'speaker');
  assert.equal(cue.poses.codex, 'think');
});

test('возражение без поля verdict кричит, как раньше', () => {
  const { line, cue } = said(['codex', 'OBJECTION', { claim: 'F01', text: 'А если?' }]);
  assert.equal(line.kind, 'objection');
  assert.equal(line.weak, undefined);
  assert.equal(cue.shot, 'objection');
});

test('автор «Настаиваю» и отвечает тому, кто опровергал, а не последнему в очереди', () => {
  const { label, cue } = said(['codex', 'OBJECTION', REFUTES], ['agy', 'OBJECTION', { claim: 'F01', verdict: 'not_established', text: 'Не уверена.' }],
    ['claude', 'SUPPORT', { claim: 'F01', verdict: 'maintain', text: 'Ошибка есть.' }]);
  assert.equal(label, 'Настаиваю');
  assert.equal(cue.shot, 'duel');
  assert.equal(cue.against, 'codex');
  assert.equal(KIND[said(['agy', 'SUPPORT', { claim: 'F01', verdict: 'confirmed', text: 'Да.' }]).line.kind], 'Подтверждает');
});

test('возражают автору, а не тому, кто его поддержал', () => {
  assert.equal(said(['codex', 'SUPPORT', { claim: 'F01', verdict: 'confirmed', text: 'Да.' }], ['agy', 'OBJECTION', REFUTES]).cue.against, 'claude');
});

test('рассказ участника об опыте не подписан судом', () => {
  assert.equal(said(['agy', 'NOTE', { claim: 'F01', text: 'Проверю на трёх.' }]).label, 'Об опыте');
  assert.equal(said(['court', 'NOTE', { text: 'Тестов нет.' }]).label, 'Суд');
});

test('совпавшая находка: нашедший независимо откликается, на вердикте он среди обвинявших', () => {
  const found = more([], ['claude', 'CLAIM', { id: 'F01', text: 'Есть ошибка.', alsoFoundBy: ['agy'] }]);
  assert.deepEqual(last(found).poses, { claude: 'speak', codex: 'idle', agy: 'speak' });
  assert.equal(last(more(found, ['court', 'VERDICT', { claim: 'F01', status: 'REFUTED' }])).poses.agy, 'concede');
});

test('соперник для врезки и сцены один: автор обвинения, а не последний спорщик и не сам говорящий', () => {
  const chain: [Actor, EventType, Record<string, unknown>][] = [['agy', 'OBJECTION', REFUTES], ['codex', 'OBJECTION', REFUTES]];
  assert.equal(said(...chain).cue.against, 'claude');
  // Автор возражает сам: отвечает последнему, а не себе
  assert.equal(said(...chain, ['claude', 'OBJECTION', REFUTES]).cue.against, 'codex');
});
