// Слово приговора и его время. Чистые данные: ни React, ни сцены, поэтому таблицу проверяют тесты.
import type { FactStatus } from '../../core/events.ts';
import type { Line } from '../../shared/view.ts';

export interface RulingWord { word: string; /** Цвет свечения из палитры base.css. */ glow: string }

/** Розовый только у доказанного: издалека исход читается и цветом, и словом. */
export const RULING: Record<FactStatus, RulingWord> = {
  CONFIRMED: { word: 'ДОКАЗАНО', glow: 'var(--reina)' },
  REFUTED: { word: 'ОПРОВЕРГНУТО', glow: 'var(--akira)' },
  INSUFFICIENT_EVIDENCE: { word: 'МАЛО УЛИК', glow: 'var(--iris)' },
  CONTESTED: { word: 'СПОРНО', glow: 'var(--raven)' },
  BLOCKED: { word: 'НЕ ПРОВЕРЕНО', glow: 'var(--muted-ink)' },
};

/** Слово для реплики. null: это не вердикт или исход журналу неизвестен, тогда суд молчит. */
export const rulingOf = (line: Line | null): RulingWord | null =>
  (line?.kind === 'verdict' && line.status && RULING[line.status]) || null;

/** Реплика судьи ждёт удара молотка. */
export const STRIKE_MS = 600;
/** Сцена не сообщила о панелях за это время: слово выходит без неё. */
export const WORD_WAIT_MS = 2800;
/** Шаг между буквами и время укладки одной буквы. */
export const LETTER_MS = 70;
export const INK_MS = 200;
