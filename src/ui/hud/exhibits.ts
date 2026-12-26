// Что предъявлено суду к показанному месту: цитаты, исходы повторов, рейка улик, на что отвечают.
// Чистые выводы из показанных событий. Чего в журнале нет, того нет и здесь.
import type { FactStatus, ProviderId } from '../../core/events.ts';
import type { CaseView, ClaimView, Line, LineKind, RunView } from '../../shared/view.ts';
import { cueFor } from '../scene/director.ts';

// ——— Код в споре ———

const MAX_ROWS = 3;

export interface CodeQuote {
  file: string;
  /** «money.py:11», полный путь в file. */
  where: string;
  rows: string[];
  /** Сколько строк цитаты не поместилось. */
  more: number;
}

/** Цитата без общего отступа, до трёх строк. null: цитаты нет. */
export function codeQuote(file: string | null, line: number, quote: string | null): CodeQuote | null {
  const all = (quote ?? '').replace(/\r\n?/g, '\n').replaceAll('\t', '    ').split('\n').map((r) => r.trimEnd()).filter(Boolean);
  if (!all.length) return null;
  const indent = Math.min(...all.map((r) => r.length - r.trimStart().length));
  const name = file?.split('/').at(-1) ?? '';
  return {
    file: file ?? '', where: name && line > 0 ? `${name}:${line}` : name,
    rows: all.slice(0, MAX_ROWS).map((r) => r.slice(indent)), more: Math.max(0, all.length - MAX_ROWS),
  };
}

export interface CounterQuote extends CodeQuote {
  seq: number;
  by: ProviderId;
  /** Программа нашла цитату в снимке. */
  verified: boolean;
  /** Перечёркивает обвинение: участник опровергает, и его цитата настоящая. Приговором это не является. */
  strikes: boolean;
}

const DISPUTE = new Set<LineKind>(['claim', 'objection', 'doubt', 'support', 'maintain', 'concession']);

/** Цитаты на экране: строка обвинения и та, которой ему возражают. Ответы после line не учитываются. */
export function quotesAt(line: Line | null, claim: ClaimView | null): { accuse: CodeQuote | null; answer: CounterQuote | null } | null {
  if (!line || !claim || !DISPUTE.has(line.kind)) return null;
  const said = claim.replies.filter((r) => r.seq <= line.seq).flatMap((r): CounterQuote[] => {
    const q = codeQuote(r.file, r.line, r.quote);
    return q ? [{ ...q, seq: r.seq, by: r.actor, verified: r.quoteVerified, strikes: r.verdict === 'refuted' && r.quoteVerified }] : [];
  });
  const own = line.kind === 'objection' || line.kind === 'doubt' ? said.find((q) => q.seq === line.seq) : undefined;
  const answer = own ?? said.findLast((q) => q.strikes) ?? null;
  const accuse = codeQuote(claim.file, claim.line, claim.quote);
  return accuse || answer ? { accuse, answer } : null;
}

// ——— Лампы опыта ———

/** Прогон кончился сбоем: проверки не было, поэтому это не провал и не успех. */
export const neverRan = (run: Pick<RunView, 'running' | 'outcome'>): boolean =>
  !run.running && !['', 'PASSED', 'ASSERTION_FAILED'].includes(run.outcome);

export interface Lamp {
  /** held: код повёл себя как ожидалось, broken: нет, void: опыт не состоялся. */
  state: 'held' | 'broken' | 'void';
  word: string;
}

const VOID: Record<string, string> = {
  SETUP_ERROR: 'Сбой подготовки', COLLECTION_ERROR: 'Тест не загрузился', TIMEOUT: 'Истекло время', OOM: 'Не хватило памяти', NO_SANDBOX: 'Нет среды',
};

/** Лампа на каждый записанный повтор. Пока опыт идёт, исходов в журнале нет, и ламп тоже. */
export const lampsOf = (run: Pick<RunView, 'running' | 'repeats'>): Lamp[] =>
  run.running ? [] : run.repeats.map((o) => (o === 'PASSED' ? { state: 'held', word: 'Как ожидалось' }
    : o === 'ASSERTION_FAILED' ? { state: 'broken', word: 'Нарушено' } : { state: 'void', word: VOID[o] ?? 'Не состоялся' }));

/** Сколько повторов прошло как ожидалось. Старый журнал повторов не знает: там счёт тестов. */
export const heldOf = (run: Pick<RunView, 'repeats' | 'passed' | 'total'>): [number, number] =>
  run.repeats.length ? [run.repeats.filter((o) => o === 'PASSED').length, run.repeats.length] : [run.passed, run.total];

export interface Told { tone: 'broken' | 'held'; word: string; detail: string; /** Полученное вместо ожидаемого. */ got?: string }

const times = (n: number) => (n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? 'раза' : 'раз');

/** Исход опыта словами, которые не спутать: «пройден» могло значить и успех кода, и успех обвинения. null: опыта не было или он не состоялся. */
export function toldOf(run: RunView | undefined): Told | null {
  if (!run || run.running || run.phase === 'suite' || neverRan(run)) return null;
  const [held, all] = heldOf(run);
  if (run.outcome === 'PASSED') return { tone: 'held', word: 'Сбоя нет', detail: all > 1 ? `повторили ${all} ${times(all)}, ${held === all ? 'всё верно' : `верно ${held}`}` : 'всё верно' };
  return run.expected && run.actual ? { tone: 'broken', word: 'Сбой есть', detail: `ждали ${run.expected}, получили `, got: run.actual } : { tone: 'broken', word: 'Сбой есть', detail: `верно ${held} из ${all}` };
}

export const lampsAgree = (lamps: readonly Lamp[]): boolean => lamps.every((l) => l.word === lamps[0]?.word);

// ——— Рейка улик ———

export type DocketState = 'claimed' | 'disputed' | 'trial' | 'sealed';
export const DOCKET_LABEL: Record<DocketState, string> = { claimed: 'заявлена', disputed: 'спорят', trial: 'опыт', sealed: 'печать' };

export interface DocketItem {
  id: string;
  evidence: string;
  title: string;
  state: DocketState;
  /** Только после показанного вердикта. */
  verdict: FactStatus | null;
}

/** Улики в порядке появления. Исход опыта до вердикта не отличается от идущего опыта. */
export const docketOf = (shown: Pick<CaseView, 'claims'>): DocketItem[] => shown.claims.map((c) => ({
  id: c.id, evidence: c.evidence, title: c.title,
  state: c.status !== 'OPEN' ? 'sealed' : c.runs.length ? 'trial' : c.replies.length ? 'disputed' : 'claimed',
  verdict: c.status === 'OPEN' ? null : c.status,
}));

// ——— Ответ ———

export interface Answered { to: ProviderId; text: string }

/** На какую фразу отвечает реплика. Допрос слепой: участники отвечают обвинению, а не друг другу. Автор отвечает возражению. */
export function answeredTo(shown: Pick<CaseView, 'claims' | 'lines'>, line: Line | null): Answered | null {
  if (!line || !['objection', 'doubt', 'support', 'maintain', 'concession'].includes(line.kind)) return null;
  const claim = shown.claims.find((c) => c.id === line.claimId);
  if (!claim) return null;
  if (line.actor === claim.author) {
    const before = claim.replies.filter((r) => r.seq < line.seq && r.actor !== claim.author);
    // Автору передают только опровержения с найденной цитатой
    const r = before.findLast((x) => x.verdict === 'refuted' && x.quoteVerified) ?? before.findLast((x) => x.verdict === 'refuted' || x.verdict === 'not_established');
    return r?.text ? { to: r.actor, text: r.text } : null;
  }
  const said = shown.lines.find((l) => l.kind === 'claim' && l.claimId === claim.id && l.seq < line.seq);
  return said && claim.author ? { to: claim.author, text: said.text } : null;
}

/** В дуэли двое стоят по краям кадра, как трибуны по кругу. С какой стороны говорящий; null: план не дуэль. */
export function duelSide(shown: CaseView, line: Line | null): 'left' | 'right' | null {
  const { shot, speaker, against } = cueFor(shown, line, 'court');
  if (shot !== 'duel' || !against || !speaker) return null;
  return ({ agy: 'codex', claude: 'agy', codex: 'claude' } as Partial<Record<string, ProviderId>>)[speaker] === against ? 'left' : 'right';
}
