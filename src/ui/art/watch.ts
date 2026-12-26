// Чья картина сейчас на экране, пока участники молча работают. Чистая функция журнала и времени дела: запись показывает то же, что эфир.
import { PROVIDERS, type CourtEvent, type ProviderId } from '../../core/events.ts';
import { QUIET_MS } from '../../shared/view.ts';
import { ART } from './manifest.ts';
import { caseNo, family, type Gallery } from './pick.ts';

/** Раньше картина не меняется: успеть рассмотреть. Позже меняется, даже если журнал молчит. */
export const STAY_MS = 24_000;
export const TURN_MS = 60_000;

export interface Watch {
  who: ProviderId;
  path: string | null;
  /** Герой давно не открывал файлов: картина паузы, а не чтения. */
  lull: boolean;
  /** Которая это по счёту пауза в деле, с нуля. */
  pause: number;
}

const FILE = /^читает /;

export function watchOf(events: readonly CourtEvent[], now: number, art: Gallery = ART): Watch | null {
  const working = new Map<ProviderId, { file: number; text: string }>();
  const lastShown = new Map<ProviderId, number>();
  const times = new Map<string, number>();
  let cur = null as (Watch & { since: number }) | null;
  let shows = 0, pauses = 0;

  /** Дольше всех не был на экране. */
  const next = (): ProviderId | undefined =>
    PROVIDERS.filter((id) => working.has(id)).sort((a, b) => (lastShown.get(a) ?? -1) - (lastShown.get(b) ?? -1))[0];

  const pick = (who: ProviderId, lull: boolean): string | null => {
    const turned = (name: string) => {
      const list = family(`scene/${name}-${who}`, art);
      const from = list.length ? caseNo(events[0]?.caseId ?? '') % list.length : 0;
      return [...list.slice(from), ...list.slice(0, from)];
    };
    const read = turned('inv'), rest = turned('lull');
    // Спящий герой рядом с «читает файл» соврал бы, а бумаги во время раздумий правде не мешают.
    const all = lull ? [...rest, ...read] : read.length ? read : rest;
    const list = all.length > 1 ? all.filter((p) => p !== cur?.path) : all;
    const least = Math.min(...list.map((p) => times.get(p) ?? 0));
    return list.find((p) => (times.get(p) ?? 0) === least) ?? null;
  };

  const show = (t: number) => {
    const who = next();
    if (!who) { cur = null; return; }
    const lull = t - working.get(who)!.file >= QUIET_MS;
    const path = pick(who, lull);
    if (path) times.set(path, (times.get(path) ?? 0) + 1);
    lastShown.set(who, shows++);
    cur = { who, path, lull, pause: lull ? pauses++ : pauses, since: t };
  };
  const pass = (t: number) => { while (cur && t - cur.since >= TURN_MS) show(cur.since + TURN_MS); };
  const leave = (who: ProviderId, t: number) => {
    working.delete(who);
    if (cur?.who === who) show(t);
  };

  for (const e of events) {
    pass(e.tMs);
    const who = PROVIDERS.find((id) => id === e.actor);
    if (e.type === 'ATTEMPT_STARTED' && who) {
      working.set(who, { file: e.tMs, text: '' });
      if (!cur) show(e.tMs);
    } else if (e.type === 'ACTIVITY' && who && working.has(who)) {
      const w = working.get(who)!, text = String(e.data.text ?? '');
      if (!FILE.test(text) || text === w.text) continue;
      Object.assign(w, { file: e.tMs, text });
      if (cur && e.tMs - cur.since >= STAY_MS && next() === who) show(e.tMs);
    } else if (e.type === 'ATTEMPT_FINISHED' && who) leave(who, e.tMs);
    else if (e.type === 'PROVIDER_WAIVED' || e.type === 'RETRY_APPROVED') leave(e.data.provider as ProviderId, e.tMs);
    else if (e.type === 'CASE_STOPPED' || e.type === 'CASE_COMPLETED') { working.clear(); cur = null; }
  }
  pass(now);
  if (!cur) return null;
  const { who, path, lull, pause } = cur;
  return { who, path, lull, pause };
}
