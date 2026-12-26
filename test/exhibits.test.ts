// Плашки зала: цитаты, лампы, рейка и ставка выводятся только из показанных событий.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Actor, CourtEvent, EventType } from '../src/core/events.ts';
import { buildView } from '../src/shared/view.ts';
import { answeredTo, codeQuote, docketOf, lampsAgree, lampsOf, neverRan, quotesAt, toldOf } from '../src/ui/hud/exhibits.ts';
import { betKey, betsOf, canBet, placeBet, scoreOf, sealBet, settle, withBet, type Bets } from '../src/ui/hud/wager.ts';

const journal = (...rows: [Actor, EventType, Record<string, unknown>][]): CourtEvent[] => rows.map(([actor, type, data], i) =>
  ({ caseId: 'T', seq: i + 1, tMs: i, utc: '2026-01-01T00:00:00Z', actor, type, key: `k${i}`, prev: '', data, artifacts: [], hash: '' }) as unknown as CourtEvent);

const CLAIM = ['claude', 'CLAIM', { id: 'F01', title: 'Сумма', speech: 'Теряется копейка.', file: 'a/money.py', line: 11, end: 12, quote: '    part = total // n\n    return [part] * n' }] as [Actor, EventType, Record<string, unknown>];
const against = (extra: Record<string, unknown>) => ['codex', 'OBJECTION', { claim: 'F01', verdict: 'refuted', text: 'Копейка добавляется ниже.', reason: '', ...extra }] as [Actor, EventType, Record<string, unknown>];
const REAL = { file: 'a/billing.py', quote: '  parts[0] += rest', quoteVerified: true, line: 40 };
const at = (events: CourtEvent[], n: number) => {
  const shown = buildView(events.slice(0, n));
  const line = shown.lines.at(-1) ?? null;
  return { shown, line, claim: shown.claims.find((c) => c.id === line?.claimId) ?? null };
};
const quotes = (events: CourtEvent[], n = events.length) => { const m = at(events, n); return quotesAt(m.line, m.claim); };

test('верная цитата перечёркивает обвинение и ведёт к своей строке', () => {
  const q = quotes(journal(CLAIM, against(REAL)));
  assert.deepEqual(q?.accuse?.rows, ['part = total // n', 'return [part] * n']);
  assert.equal(q?.accuse?.where, 'money.py:11');
  assert.equal(q?.answer?.where, 'billing.py:40');
  assert.equal(q?.answer?.strikes, true);
});

test('ненайденная цитата помечена и ничего не перечёркивает', () => {
  const q = quotes(journal(CLAIM, against({ ...REAL, quoteVerified: false, line: 0 })));
  assert.equal(q?.answer?.verified, false);
  assert.equal(q?.answer?.strikes, false);
  assert.equal(q?.answer?.where, 'billing.py', 'номер строки не выдуман');
});

test('без цитаты второй плашки нет, найденная цитата без опровержения не перечёркивает', () => {
  assert.equal(quotes(journal(CLAIM, against({ quote: '', file: '' })))?.answer, null);
  assert.equal(quotes(journal(CLAIM, against({})))?.answer, null);
  assert.equal(quotes(journal(CLAIM, against({ ...REAL, verdict: 'not_established' })))?.answer?.strikes, false);
  assert.equal(codeQuote('a.py', 3, ' \n\t\n'), null);
  assert.equal(codeQuote('a.py', 1, '1\n2\n3\n4\n5')?.more, 2);
});

test('новая непроверенная цитата не наследует чужую черту', () => {
  const q = quotes(journal(CLAIM, against(REAL), ['agy', 'OBJECTION', { claim: 'F01', verdict: 'refuted', text: 'Нет.', file: 'x.py', quote: 'y', quoteVerified: false }]));
  assert.equal(q?.answer?.by, 'agy');
  assert.equal(q?.answer?.strikes, false);
});

test('перемотка назад: до возражения второй цитаты нет', () => {
  const events = journal(CLAIM, against(REAL), ['claude', 'CONCESSION', { claim: 'F01', verdict: 'concede', text: 'Согласна.' }]);
  assert.equal(quotes(events, 3)?.answer?.strikes, true, 'черта держится до конца спора');
  assert.equal(quotes(events, 1)?.answer, null);
  // Полное дело с репликой из прошлого: будущие ответы не подсматриваются
  const full = buildView(events);
  assert.equal(quotesAt(full.lines[0]!, full.claims[0]!)?.answer, null);
});

test('лампы: одинаковые, разные и пустые итоги', () => {
  const run = (...repeats: string[]) => ({ running: false, repeats }) as Parameters<typeof lampsOf>[0];
  const same = lampsOf(run('ASSERTION_FAILED', 'ASSERTION_FAILED', 'ASSERTION_FAILED'));
  assert.deepEqual(same.map((l) => l.state), ['broken', 'broken', 'broken']);
  assert.equal(lampsAgree(same), true);
  const mixed = lampsOf(run('ASSERTION_FAILED', 'PASSED', 'TIMEOUT'));
  assert.deepEqual(mixed.map((l) => l.state), ['broken', 'held', 'void']);
  assert.equal(lampsAgree(mixed), false);
  assert.equal(lampsAgree(lampsOf(run('OOM', 'TIMEOUT'))), false, 'разные сбои тоже расходятся');
  assert.deepEqual(lampsOf(run()), []);
  assert.deepEqual(lampsOf({ running: true, repeats: ['PASSED'] }), []);
});

test('сбой среды не считается ни провалом, ни успехом', () => {
  for (const o of ['COLLECTION_ERROR', 'SETUP_ERROR', 'TIMEOUT', 'OOM', 'NO_SANDBOX']) {
    assert.equal(neverRan({ running: false, outcome: o }), true, o);
    assert.equal(lampsOf({ running: false, repeats: [o] } as Parameters<typeof lampsOf>[0])[0]!.state, 'void', o);
  }
  for (const o of ['PASSED', 'ASSERTION_FAILED', '']) assert.equal(neverRan({ running: false, outcome: o }), false, o);
  assert.equal(neverRan({ running: true, outcome: '' }), false);
});

const TRIAL = journal(CLAIM, ['agy', 'CLAIM', { id: 'F02', title: 'Срез', speech: 'Срез врёт.', file: 'b.py', line: 1, quote: 'x' }], against(REAL),
  ['runner', 'TEST_STARTED', { claim: 'F01', runId: 'r1', phase: 'before' }],
  ['runner', 'TEST_FINISHED', { claim: 'F01', runId: 'r1', phase: 'before', passed: 0, total: 1, outcome: 'ASSERTION_FAILED', repeats: ['ASSERTION_FAILED'] }],
  ['court', 'VERDICT', { claim: 'F01', status: 'CONFIRMED', text: 'Доказано.' }]);

test('исход опыта назван однозначно и только по записанному', () => {
  const told = (data: Record<string, unknown>) => {
    const m = at(journal(CLAIM, ['runner', 'TEST_FINISHED', { claim: 'F01', runId: 'r', phase: 'before', passed: 0, total: 1, ...data }]), 2);
    return toldOf(m.claim?.runs.at(-1));
  };
  const thrice = (o: string) => [o, o, o];
  assert.deepEqual(told({ outcome: 'ASSERTION_FAILED', repeats: thrice('ASSERTION_FAILED'), expected: '500 рублей', actual: '1000 рублей' }),
    { tone: 'broken', word: 'Сбой есть', detail: 'ждали 500 рублей, получили ', got: '1000 рублей' });
  assert.equal(told({ outcome: 'ASSERTION_FAILED', repeats: thrice('ASSERTION_FAILED') })?.detail, 'верно 0 из 3', 'без чисел в журнале чисел нет');
  assert.deepEqual(told({ passed: 1, outcome: 'PASSED', repeats: thrice('PASSED') }), { tone: 'held', word: 'Сбоя нет', detail: 'повторили 3 раза, всё верно' });
  assert.equal(told({ passed: 1, outcome: 'PASSED', repeats: Array(11).fill('PASSED') })?.detail, 'повторили 11 раз, всё верно');
  assert.equal(told({ outcome: 'TIMEOUT', repeats: thrice('TIMEOUT') }), null, 'не состоявшийся опыт ничего не доказал');
  assert.equal(toldOf(undefined), null);
});

test('рейка идёт за показом и не подсказывает исход', () => {
  const states = (n: number) => docketOf(at(TRIAL, n).shown).map((i) => i.state).join();
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(states), ['claimed', 'claimed,claimed', 'disputed,claimed', 'trial,claimed', 'trial,claimed', 'sealed,claimed']);
  assert.deepEqual(docketOf(at(TRIAL, 5).shown), docketOf(at(TRIAL, 4).shown), 'провал опыта до вердикта не виден');
  assert.equal(docketOf(at(TRIAL, 5).shown)[0]!.verdict, null);
  assert.equal(docketOf(at(TRIAL, 6).shown)[0]!.verdict, 'CONFIRMED');
});

test('ответ: участник отвечает обвинению, автор отвечает возражению', () => {
  const events = journal(CLAIM, against(REAL), ['agy', 'OBJECTION', { claim: 'F01', verdict: 'not_established', text: 'Неясно.' }], ['claude', 'SUPPORT', { claim: 'F01', verdict: 'maintain', text: 'Настаиваю.' }]);
  const to = (n: number) => { const m = at(events, n); return answeredTo(m.shown, m.line); };
  assert.equal(to(1), null);
  assert.deepEqual(to(2), { to: 'claude', text: 'Теряется копейка.' });
  assert.deepEqual(to(3), { to: 'claude', text: 'Теряется копейка.' });
  assert.deepEqual(to(4), { to: 'codex', text: 'Копейка добавляется ниже.' });
});

test('ставка: приём до исхода опыта, расчёт и счёт', () => {
  const claim = (n: number) => at(TRIAL, n).shown.claims[0]!;
  assert.deepEqual([1, 3, 4, 5, 6].map((n) => canBet(claim(n))), [true, true, true, false, false]);
  const bets = withBet({}, claim(4), 'bug');
  assert.equal(withBet(bets, claim(5), 'clean'), bets, 'после исхода не меняется');
  assert.deepEqual(withBet(bets, claim(4), null), {}, 'до исхода можно снять');
  const sealed: Bets = { F01: { pick: 'bug', sealed: true } };
  assert.equal(withBet(sealed, claim(1), 'clean'), sealed, 'перемотка назад не даёт переделать');
  assert.equal(settle('OPEN', 'bug'), null);
  assert.deepEqual([settle('CONFIRMED', 'bug'), settle('CONFIRMED', 'clean'), settle('REFUTED', 'bug'), settle('REFUTED', 'clean')], ['won', 'lost', 'lost', 'won']);
  for (const s of ['CONTESTED', 'INSUFFICIENT_EVIDENCE', 'BLOCKED'] as const) assert.equal(settle(s, 'bug'), 'returned');
  const view = at(TRIAL, 6).shown;
  assert.deepEqual(scoreOf(view.claims, { F01: { pick: 'bug', sealed: true }, F02: { pick: 'clean', sealed: false } }), { won: 1, lost: 0, returned: 0, waiting: 1 });
});

test('журнал и вид дела со ставкой и без неё одинаковы', () => {
  const box = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) } });
  const before = JSON.stringify(TRIAL), view = JSON.stringify(buildView(TRIAL)), key = betKey(TRIAL);
  placeBet(key, at(TRIAL, 1).shown.claims[0]!, 'bug');
  sealBet(key, 'F01');
  assert.deepEqual(betsOf(key), { F01: { pick: 'bug', sealed: true } });
  assert.equal(box.size, 1);
  assert.equal(JSON.stringify(TRIAL), before);
  assert.equal(JSON.stringify(buildView(TRIAL)), view);
  assert.deepEqual(betsOf('другое дело'), {});
});

test('ядро, оболочка и общий код о ставках не знают', () => {
  for (const dir of ['core', 'main', 'shared']) {
    const root = new URL(`../src/${dir}`, import.meta.url);
    for (const f of readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((x) => /\.[cm]?tsx?$/.test(x))) {
      assert.doesNotMatch(readFileSync(new URL(`${root.href}/${f.replaceAll('\\', '/')}`), 'utf8'), /wager|court\.bets/, join(dir, f));
    }
  }
});
