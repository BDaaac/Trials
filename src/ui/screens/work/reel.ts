// Лента показа: сколько длится каждое событие в повторе и где в нём важные моменты.
import type { Actor, CourtEvent } from '../../../core/events.ts';
import { beatMs } from '../../player.ts';

export interface Mark {
  /** Сколько событий показать, чтобы увидеть этот момент. */
  shown: number;
  /** Время от начала показа, мс. */
  at: number;
  actor: Actor;
  label: string;
}

const LABEL: Partial<Record<CourtEvent['type'], string>> = {
  CLAIM: 'Обвинение', OBJECTION: 'Возражение', SUPPORT: 'Поддержка', CONCESSION: 'Снятие', TEST_FINISHED: 'Опыт', VERDICT: 'Вердикт', PATCH_VERIFIED: 'Исправление',
};

/** Первое событие каждого вида в порядке показа. */
export function marksOf(events: readonly CourtEvent[]): Mark[] {
  const seen = new Set<string>();
  const out: Mark[] = [];
  let at = 0;
  events.forEach((e, i) => {
    const label = e.type === 'TEST_FINISHED' && e.data.phase === 'suite' ? undefined : LABEL[e.type];
    if (label && !seen.has(label)) {
      seen.add(label);
      out.push({ shown: i + 1, at, actor: e.actor, label });
    }
    at += beatMs(e);
  });
  return out;
}

export const reelMs = (events: readonly CourtEvent[]): number => events.reduce((s, e) => s + beatMs(e), 0);

/** Волна: ширина куска равна времени события на экране, высота растёт с длиной сказанного. */
export function waveOf(events: readonly CourtEvent[], bars = 190): number[] {
  const total = reelMs(events);
  if (!total) return [];
  const out: number[] = [];
  let i = 0, end = beatMs(events[0]!);
  for (let b = 0; b < bars; b++) {
    const t = ((b + 0.5) / bars) * total;
    while (t > end && i < events.length - 1) end += beatMs(events[++i]!);
    const e = events[i]!;
    const words = String(e.data.speech ?? e.data.text ?? '').length;
    const loud = 0.16 + Math.min(1, words / 170) * 0.62 + (e.type === 'VERDICT' || e.type === 'OBJECTION' ? 0.2 : 0);
    // Огибающая внутри реплики: к краям тише, как у голоса.
    const p = 1 - Math.abs(((end - t) / Math.max(beatMs(e), 1)) * 2 - 1);
    out.push(Math.min(1, loud * (0.35 + 0.65 * p) * (0.62 + 0.38 * Math.abs(Math.sin(b * 2.4) * Math.cos(b * 1.1)))));
  }
  return out;
}

/** Подписи под лентой не наезжают друг на друга: раздвигаем с шагом не меньше gap (в процентах). */
export function spread(points: readonly number[], gap: number, max: number): number[] {
  const out: number[] = [];
  points.forEach((p, i) => out.push(Math.max(p, i ? out[i - 1]! + gap : 0)));
  for (let i = out.length - 1, lim = max; i >= 0; i--, lim -= gap) out[i] = Math.min(out[i]!, lim);
  return out;
}
