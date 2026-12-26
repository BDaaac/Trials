import { useEffect, useMemo, useRef, useState } from 'react';
import type { CourtEvent } from '../../../core/events.ts';
import type { CaseFile, CaseStatus } from '../../../shared/api.ts';
import type { CaseView } from '../../../shared/view.ts';
import { api } from '../../api.ts';
import { act, useApp, useCaseNow, useCaseShown, usePlayer } from '../../store.ts';

export interface Here {
  file: CaseFile | null;
  view: CaseView;
  events: readonly CourtEvent[];
  /** Состояние самой проверки. Для показа закрытого дела — состояние на позиции просмотра. */
  status: CaseStatus;
  /** CLI действительно работают сейчас. */
  live: boolean;
  /** Время дела в миллисекундах: в эфире идёт само, в записи стоит на последнем событии. */
  now: number;
}

const none: readonly CourtEvent[] = [];

/**
 * Рабочие экраны показывают саму проверку, а не её постановку: незакрытое дело берётся целиком,
 * даже если показ в зале стоит на паузе. Закрытое дело это запись, там всё идёт за проигрывателем.
 */
export function useCaseHere(): Here {
  const { file } = useApp();
  const { shown } = usePlayer();
  const whole = useCaseNow(), cut = useCaseShown();
  const status = file?.summary.status ?? 'done';
  const replay = status === 'done';
  const all = file?.events ?? none;
  const events = useMemo(() => (replay ? all.slice(0, shown) : all), [all, replay, shown]);
  const live = status === 'running';
  const last = events.at(-1);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);
  const now = (last?.tMs ?? 0) + (live && last?.utc ? Math.max(0, Date.now() - Date.parse(last.utc)) : 0);
  const view = replay ? cut : whole;
  return { file, view, events, status: replay ? view.status : status, live, now };
}

/** Дело встало из-за участника, пока человек смотрел на рабочий экран: сразу показываем, что решить. */
export function useRecoveryJump(status: CaseStatus): void {
  const before = useRef(status);
  useEffect(() => {
    if (before.current === 'running' && status === 'paused') act.go('recovery');
    before.current = status;
  }, [status]);
}

const cache = new Map<string, Promise<string | null>>();

/** Исходный файл из снимка дела. null: файла нет или он ещё читается. */
export function useSource(caseId: string, path: string): string | null {
  const key = `${caseId}/${path}`;
  const [got, setGot] = useState<{ key: string; text: string | null }>({ key: '', text: null });
  useEffect(() => {
    let stale = false;
    let p = cache.get(key);
    if (!p) {
      p = path ? api.artifact(caseId, 'source', path).catch(() => null) : Promise.resolve(null);
      cache.set(key, p);
    }
    void p.then((text) => !stale && setGot({ key, text }));
    return () => { stale = true; };
  }, [key]);
  return got.key === key ? got.text : null;
}
