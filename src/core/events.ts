// Публичный журнал дела. Формат совместим с kit/THE_COURT/demo/case.jsonl.
// Сцена, архив и отчёт строятся только из этих событий.

export type ProviderId = 'claude' | 'codex' | 'agy';
export type Actor = ProviderId | 'court' | 'runner';

export const PROVIDERS: readonly ProviderId[] = ['claude', 'codex', 'agy'];

export type FactStatus =
  | 'CONFIRMED'
  | 'REFUTED'
  | 'INSUFFICIENT_EVIDENCE'
  | 'CONTESTED'
  | 'BLOCKED';

export type EventType =
  | 'CASE_OPENED'
  | 'SNAPSHOT_READY'
  | 'PROVIDER_STATUS'
  | 'QUOTA'
  | 'ATTEMPT_STARTED'
  | 'ACTIVITY'
  | 'ATTEMPT_FINISHED'
  | 'CLAIM'
  | 'OBJECTION'
  | 'CONCESSION'
  | 'TEST_STARTED'
  | 'REQUEST'
  | 'ACCEPTED'
  | 'TIMEOUT'
  | 'TEST_FINISHED'
  | 'VERDICT'
  | 'PATCH_CREATED'
  | 'PATCH_REVIEWED'
  | 'PATCH_VERIFIED'
  | 'PATCH_REJECTED'
  | 'CASE_COMPLETED'
  | 'CASE_STOPPED'
  // Ниже — события настоящего дела, которых нет в демонстрации кита.
  | 'STAGE'
  | 'SUPPORT'
  | 'STEP'
  | 'CLAIM_DROPPED'
  | 'NOTE'
  | 'CASE_PAUSED'
  | 'CASE_RESUMED'
  | 'RETRY_APPROVED'
  | 'PROVIDER_WAIVED';

/** Причины, по которым находку не допустили из-за неточной ссылки на код. */
export const MISQUOTE = { file: 'Файла нет в снимке.', quote: 'Процитированного кода нет в файле.' } as const;
export const isMisquote = (e: CourtEvent): boolean => e.type === 'CLAIM_DROPPED' && (e.data.reason === MISQUOTE.file || e.data.reason === MISQUOTE.quote);

export interface CourtEvent {
  caseId: string;
  seq: number;
  /** Миллисекунды от открытия дела. */
  tMs: number;
  actor: Actor;
  type: EventType;
  data: Record<string, unknown>;
  demo?: boolean;
  utc?: string;
  attemptId?: string;
  baseSha?: string;
  /** Ключ шага. После восстановления шаг с тем же ключом не пишется второй раз. */
  key?: string;
}

/** То, что передаёт автор события. Номер и время ставит журнал. */
export type EventDraft = Pick<CourtEvent, 'actor' | 'type' | 'data'> &
  Partial<Pick<CourtEvent, 'attemptId' | 'baseSha' | 'demo' | 'key'>>;

export function isCourtEvent(v: unknown): v is CourtEvent {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.caseId === 'string' &&
    Number.isInteger(e.seq) &&
    typeof e.tMs === 'number' &&
    typeof e.actor === 'string' &&
    typeof e.type === 'string' &&
    typeof e.data === 'object' &&
    e.data !== null
  );
}
