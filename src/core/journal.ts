import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, truncateSync, writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { isCourtEvent, type CourtEvent, type EventDraft } from './events.ts';
import { redactDeep } from './redact.ts';

export class JournalCorruptError extends Error {}

export interface ReadResult {
  events: CourtEvent[];
  /** Длина корректной части файла в байтах. */
  validBytes: number;
  /** Последняя запись оборвана на полуслове: такое бывает при потере питания. */
  tornTail: boolean;
}

/**
 * Читает журнал. Оборванный хвост допустим и отбрасывается, повреждение
 * в середине файла — нет: молча терять улики нельзя.
 */
export function readJournal(path: string): ReadResult {
  const raw = readFileSync(path);
  const events: CourtEvent[] = [];
  let offset = 0;
  while (offset < raw.length) {
    const nl = raw.indexOf(0x0a, offset);
    if (nl === -1) return { events, validBytes: offset, tornTail: true };
    const line = raw.subarray(offset, nl).toString('utf8').trim();
    if (line) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        parsed = undefined;
      }
      if (!isCourtEvent(parsed)) {
        if (nl === raw.length - 1) return { events, validBytes: offset, tornTail: true };
        throw new JournalCorruptError(`${path}: повреждена запись после seq ${events.at(-1)?.seq ?? 0}`);
      }
      const prev = events.at(-1);
      if (prev && parsed.seq === prev.seq && parsed.caseId === prev.caseId) {
        // Повторная доставка того же события безопасна.
      } else if (prev && (parsed.seq !== prev.seq + 1 || parsed.caseId !== prev.caseId)) {
        throw new JournalCorruptError(`${path}: после seq ${prev.seq} идёт ${parsed.seq}`);
      } else {
        events.push(parsed);
      }
    }
    offset = nl + 1;
  }
  return { events, validBytes: offset, tornTail: false };
}

export class Journal {
  readonly path: string;
  readonly caseId: string;
  readonly events: CourtEvent[];
  readonly recoveredTornTail: boolean;
  #fd: number;
  #closed = false;
  #startedAt: number;
  #now: () => number;
  #listeners = new Set<(e: CourtEvent) => void>();

  constructor(path: string, caseId: string, now: () => number = Date.now) {
    this.path = path;
    this.caseId = caseId;
    this.#now = now;
    mkdirSync(dirname(path), { recursive: true });
    const existing = existsSync(path) ? readJournal(path) : null;
    if (existing?.tornTail) truncateSync(path, existing.validBytes);
    this.events = existing?.events ?? [];
    this.recoveredTornTail = existing?.tornTail ?? false;
    const first = this.events[0];
    if (first && first.caseId !== caseId) {
      throw new JournalCorruptError(`${path}: журнал принадлежит делу ${first.caseId}`);
    }
    this.#startedAt = first?.utc ? Date.parse(first.utc) - first.tMs : now();
    this.#fd = openSync(path, 'a');
  }

  /** Событие видно подписчикам только после записи на диск. */
  append(draft: EventDraft): CourtEvent {
    // Номер дескриптора после закрытия достаётся другому файлу: запись испортила бы чужой журнал.
    if (this.#closed) throw new Error('Журнал закрыт.');
    const now = this.#now();
    const last = this.events.at(-1);
    const event: CourtEvent = {
      caseId: this.caseId,
      seq: (last?.seq ?? 0) + 1,
      // Системные часы могли перевести назад, порядок времени в деле сохраняем.
      tMs: Math.max(last?.tMs ?? 0, now - this.#startedAt),
      utc: new Date(now).toISOString(),
      ...draft,
      data: redactDeep(draft.data) as Record<string, unknown>,
    };
    writeSync(this.#fd, JSON.stringify(event) + '\n');
    fsyncSync(this.#fd);
    this.events.push(event);
    for (const l of this.#listeners) l(event);
    return event;
  }

  subscribe(listener: (e: CourtEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    closeSync(this.#fd);
  }
}

export interface OpenAttempt {
  attemptId: string;
  provider: string;
  stage: string;
}

/** Попытки, которые начались, но не завершились в журнале. Их нельзя слепо повторять. */
export function unfinishedAttempts(events: readonly CourtEvent[]): OpenAttempt[] {
  const open = new Map<string, OpenAttempt>();
  for (const e of events) {
    if (!e.attemptId) continue;
    if (e.type === 'ATTEMPT_STARTED') {
      open.set(e.attemptId, {
        attemptId: e.attemptId,
        provider: String(e.actor),
        stage: String(e.data.stage ?? ''),
      });
    } else if (e.type === 'ATTEMPT_FINISHED') {
      open.delete(e.attemptId);
    }
  }
  return [...open.values()];
}
