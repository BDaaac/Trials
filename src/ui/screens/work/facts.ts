// Факты о работе участников, которые экраны 05, 06, 12 и 13 считают прямо по журналу.
import { PROVIDERS, type CourtEvent, type ProviderId } from '../../../core/events.ts';
import type { CaseStatus } from '../../../shared/api.ts';
import { activityOf, failureLabel, STAGE_LABEL, type CaseView, type Line, type ProviderView } from '../../../shared/view.ts';
import type { MarkTone } from '../../kit/index.ts';

/** 0:46, 12:05, 1:02:33 */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** plural(3, 'файл', 'файла', 'файлов') → «3 файла» */
export function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10, h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many}`;
}

export interface Attempt {
  id: string;
  who: ProviderId;
  stage: string;
  start: number;
  /** null: ответа ещё нет. */
  end: number | null;
  ok: boolean;
  files: number;
}

const isProvider = (a: string): a is ProviderId => (PROVIDERS as readonly string[]).includes(a);

export function attemptsOf(events: readonly CourtEvent[]): Attempt[] {
  const all: Attempt[] = [];
  for (const e of events) {
    if (!isProvider(e.actor)) continue;
    if (e.type === 'ATTEMPT_STARTED') {
      all.push({ id: e.attemptId ?? '', who: e.actor, stage: String(e.data.stage ?? ''), start: e.tMs, end: null, ok: false, files: 0 });
      continue;
    }
    if (e.type !== 'ACTIVITY' && e.type !== 'ATTEMPT_FINISHED') continue;
    const a = all.findLast((x) => x.who === e.actor && x.end === null && (!e.attemptId || x.id === e.attemptId));
    if (!a) continue;
    if (typeof e.data.filesRead === 'number') a.files = e.data.filesRead;
    if (e.type === 'ATTEMPT_FINISHED') Object.assign(a, { end: e.tMs, ok: e.data.ok === true });
  }
  return all;
}

export interface FileRead {
  path: string;
  readers: ProviderId[];
  /** Кто читает прямо сейчас. */
  now: ProviderId[];
}

/** Файлы, которые участники открывали, в порядке последнего обращения. */
export function readingOf(events: readonly CourtEvent[], view: CaseView): FileRead[] {
  const files = new Map<string, FileRead>();
  for (const e of events) {
    if (e.type !== 'ACTIVITY' || !isProvider(e.actor)) continue;
    const path = /^читает (.+)$/.exec(String(e.data.text ?? ''))?.[1];
    if (!path) continue;
    const f = files.get(path) ?? { path, readers: [], now: [] };
    files.delete(path);
    if (!f.readers.includes(e.actor)) f.readers.push(e.actor);
    files.set(path, f);
  }
  for (const f of files.values()) f.now = PROVIDERS.filter((id) => view.providers[id].state === 'working' && view.providers[id].activity === `читает ${f.path}`);
  return [...files.values()].reverse();
}

export interface Dropped {
  title: string;
  reason: string;
  who: ProviderId | null;
}

export const droppedOf = (events: readonly CourtEvent[]): Dropped[] =>
  events.filter((e) => e.type === 'CLAIM_DROPPED')
    .map((e) => ({ title: String(e.data.title ?? 'Без названия'), reason: String(e.data.reason ?? ''), who: isProvider(e.actor) ? e.actor : null }));

export interface Contribution {
  who: ProviderId;
  /** Допущенные обвинения, которые он нашёл сам: первым или независимо от других. */
  found: number;
  /** Из них нашёл и кто-то ещё. */
  matched: number;
  /** Свои обвинения, которые он снял после возражений. */
  withdrawn: number;
  /** Находки, которые суд не допустил к рассмотрению. */
  dropped: number;
  /** Токены по счёту его программы. null: в журнале их нет. */
  tokens: { input: number; cached: number; output: number } | null;
  /** Ответы, расход которых программа не назвала. */
  untold: number;
}

/** Кто что дал: только записи журнала. Счета разных поставщиков не складываются. */
export function contributionsOf(events: readonly CourtEvent[]): Contribution[] {
  const claims = events.filter((e) => e.type === 'CLAIM').map((e) => {
    const also = Array.isArray(e.data.alsoFoundBy) ? e.data.alsoFoundBy : [];
    return { id: String(e.data.id ?? ''), author: e.actor, finders: new Set<unknown>([e.actor, ...also]) };
  });
  const by = (who: ProviderId, type: CourtEvent['type']) => events.filter((e) => e.actor === who && e.type === type);
  // Обвинение снято, только если автор отступил и никто другой его не поддержал: так же решает суд.
  const gone = (c: (typeof claims)[number]) => events.some((e) => e.type === 'CONCESSION' && e.actor === c.author && e.data.claim === c.id)
    && !events.some((e) => e.type === 'SUPPORT' && e.actor !== c.author && e.data.claim === c.id);
  return PROVIDERS.filter((who) => events.some((e) => e.actor === who)).map((who) => {
    const mine = claims.filter((c) => c.finders.has(who));
    const ends = by(who, 'ATTEMPT_FINISHED');
    const usage = ends.map((e) => e.data.usage as Record<string, unknown> | undefined).filter((u) => !!u);
    const sum = (key: string) => usage.reduce((n, u) => n + (Number(u[key]) || 0), 0);
    return {
      who, found: mine.length, matched: mine.filter((c) => c.finders.size > 1).length,
      withdrawn: claims.filter((c) => c.author === who && gone(c)).length, dropped: by(who, 'CLAIM_DROPPED').length,
      tokens: usage.length ? { input: sum('inputTokens'), cached: sum('cachedTokens'), output: sum('outputTokens') } : null,
      untold: ends.length - usage.length,
    };
  });
}

/** Ближайшее известное обновление лимита участника по журналу дела. */
export function quotaResetOf(events: readonly CourtEvent[], who: ProviderId): string | null {
  const q = events.findLast((e) => e.type === 'QUOTA' && e.actor === who)?.data.quota;
  return resetOf(Array.isArray(q) ? q : []);
}

/** Обновится то окно, которое исчерпано сильнее всех. Прошедшее время не показываем. */
export function resetOf(quota: readonly { usedFraction: number; resetsAt: string | null }[]): string | null {
  const open = quota.filter((q) => q.resetsAt && Date.parse(q.resetsAt) > Date.now());
  return open.sort((a, b) => b.usedFraction - a.usedFraction)[0]?.resetsAt ?? null;
}

// ——— Этапы дела ———

export const STEPS = ['Расследование', 'Допрос', 'Опыт', 'Вердикт', 'Исправление', 'Итог'] as const;
const STEP_OF_STAGE: Record<string, number> = { investigate: 0, cross: 1, rebuttal: 1, repro: 2, relevance: 2, test: 2, patch: 4, review: 4, done: 5 };

/** Этап события. В записи из кита этапов нет, поэтому смотрим и на сам факт. */
function stepOf(e: CourtEvent): number | null {
  switch (e.type) {
    case 'STAGE': return STEP_OF_STAGE[String(e.data.stage)] ?? null;
    case 'CASE_OPENED': case 'SNAPSHOT_READY': case 'CLAIM': return 0;
    case 'OBJECTION': case 'SUPPORT': case 'CONCESSION': return 1;
    case 'TEST_STARTED': case 'TEST_FINISHED': case 'STEP': case 'REQUEST': return e.data.phase === 'suite' ? null : 2;
    case 'VERDICT': return 3;
    case 'PATCH_CREATED': case 'PATCH_REVIEWED': case 'PATCH_VERIFIED': case 'PATCH_REJECTED': return 4;
    case 'CASE_COMPLETED': return 5;
    default: return null;
  }
}

export type StepState = 'done' | 'now' | 'skipped' | 'ahead';

export function stepsOf(events: readonly CourtEvent[]): StepState[] {
  const seen = new Set<number>();
  for (const e of events) {
    const s = stepOf(e);
    if (s !== null) seen.add(s);
  }
  const last = Math.max(-1, ...seen);
  const closed = events.some((e) => e.type === 'CASE_COMPLETED');
  return STEPS.map((_, i) => (i > last ? 'ahead' : i === last && !closed ? 'now' : seen.has(i) ? 'done' : 'skipped'));
}

// ——— Состояние участника словами ———

export interface Doing {
  tone: MarkTone;
  word: string;
  text: string;
}

const SAID: Partial<Record<Line['kind'], string>> = {
  claim: 'обвинение', objection: 'возражение', doubt: 'сомнение', support: 'поддержка обвинения', maintain: 'ответ на возражение', concession: 'снятие обвинения', test: 'опыт', patch: 'исправление',
};

/** Последнее, что участник сделал на виду: нужно для записей без данных о процессах. */
export function lastSaid(view: CaseView, who: ProviderId): string | null {
  const l = view.lines.findLast((x) => x.actor === who && SAID[x.kind]);
  if (!l) return null;
  const c = view.claims.find((x) => x.id === l.claimId);
  return `${SAID[l.kind]}${c ? `, улика ${c.evidence}` : ''}`;
}

export function doingOf(p: ProviderView, view: CaseView, status: CaseStatus, now: number): Doing {
  switch (p.state) {
    case 'working':
      return status === 'running' || status === 'done' ? { tone: 'wait', word: 'в работе', text: activityOf(p, now) } : { tone: 'warn', word: 'прервано', text: 'ответ не получен' };
    case 'done': return { tone: 'ok', word: 'готово', text: 'работа сдана' };
    case 'failed': return p.problem?.kind === 'STOPPED' ? { tone: 'warn', word: 'прервано', text: 'остановлено вами' } : { tone: 'bad', word: 'ошибка', text: failureLabel(p.problem?.kind ?? '') };
    case 'waived': return { tone: 'off', word: 'вне дела', text: 'дело идёт без участника' };
    case 'absent': return { tone: 'off', word: 'вне дела', text: 'не участвует' };
    default: {
      const said = lastSaid(view, p.id);
      return { tone: view.status === 'done' ? 'ok' : 'wait', word: view.status === 'done' ? 'готово' : 'ждёт', text: said ?? (p.waits || 'ждёт своей очереди') };
    }
  }
}

export const stageLabel = (view: CaseView): string => STAGE_LABEL[view.stage] ?? 'Этап не назван';

/** Настоящий счётчик операций есть только у вердиктов: сколько обвинений решено из всех. */
export const settled = (view: CaseView): number => view.claims.filter((c) => c.status !== 'OPEN').length;
