// Раскладка доски: где висят листы и фото. Все числа в процентах доски.
export interface Slot { x: number; y: number; w: number; h: number; r: number;
  /** Куда привязана нить. */
  pin: readonly [number, number];
  /** Нить уходит из левого нижнего угла: печать встаёт справа. */
  left: boolean }
export interface Shot { x: number; y: number; w: number; r: number }
export interface Pins { sheets: Slot[]; photos: Shot[] }

const slot = (x: number, y: number, w: number, h: number, r: number, low: 'left' | 'right' | null = null): Slot =>
  ({ x, y, w, h, r, left: low === 'left', pin: [x + w * (low === 'left' ? 0.12 : low ? 0.86 : 0.5), low ? y + h - 2.5 : y + 1.2] });

/** Фото стоят в проходе между рядами: нити расходятся вверх и вниз и не ложатся на текст. */
const HAND: Record<number, Pins> = {
  0: { sheets: [], photos: [{ x: 8, y: 58, w: 21, r: -5 }, { x: 40, y: 64, w: 21, r: 3 }, { x: 71, y: 57, w: 21, r: 6 }] },
  1: { sheets: [slot(20, 3, 68, 47, -1.5, 'right')], photos: [{ x: 5, y: 53, w: 20, r: -6 }, { x: 40, y: 66, w: 20, r: 3 }, { x: 73, y: 61, w: 20, r: 7 }] },
  2: { sheets: [slot(1, 2, 53, 42, -2, 'right'), slot(44, 55, 54, 42, 1.5)], photos: [{ x: 6, y: 58, w: 18, r: -6 }, { x: 60, y: 5, w: 18, r: 4 }, { x: 80, y: 27, w: 17, r: 7 }] },
  3: { sheets: [slot(1, 2, 47, 40, -1.6, 'right'), slot(51, 9, 48, 40, 1.8, 'left'), slot(23, 60, 50, 38, -0.8)], photos: [{ x: 2, y: 53, w: 17, r: -5 }, { x: 79, y: 64, w: 17, r: 6 }, { x: 31, y: 39.5, w: 15, r: 3 }] },
};

export function pinsFor(n: number): Pins {
  if (HAND[n]) return HAND[n];
  const top = Math.ceil(n / 2);
  const row = (count: number, y: number, low: boolean) => {
    const step = 98 / count, w = Math.min(47, step - 1.6);
    // Широкие нижние листы приколоты сбоку: посередине над ними висит фото, кнопка закрыла бы имя.
    const side = (s: Slot): Slot => (low || count > 3 ? s : { ...s, pin: [s.x + s.w * 0.86, s.pin[1]] });
    return Array.from({ length: count }, (_, i) => side(slot(1 + i * step + (step - w) / 2, y + (i % 2 ? 1.6 : 0), w, 38, [-1.4, 1.2, -0.8, 1.6][(i + (low ? 0 : 1)) % 4]!, low ? 'right' : null)));
  };
  return {
    sheets: [...row(top, 1, true), ...row(n - top, 60, false)],
    photos: [{ x: 14, y: 40.5, w: 11, r: -5 }, { x: 44, y: 40.5, w: 11, r: 3 }, { x: 74, y: 40.5, w: 11, r: 5 }],
  };
}

const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] as const;

/** Кто из троих на каком месте: выбираем расстановку с самыми короткими нитями. links: [номер участника, номер листа]. */
export function seatPhotos(pins: Pins, links: readonly (readonly [number, number])[]): Shot[] {
  const cost = (order: readonly number[]) => links.reduce((sum, [who, sheet]) => {
    const p = pins.photos[order[who]!]!, [x, y] = pins.sheets[sheet]!.pin;
    return sum + Math.hypot(p.x + p.w / 2 - x, p.y + 1.5 - y);
  }, 0);
  const best = ORDERS.reduce((a, b) => (cost(b) < cost(a) - 0.01 ? b : a));
  return best.map((i) => pins.photos[i]!);
}

type Point = readonly [number, number];
/** Где на нитях висят знаки возражения: идём от фото к листу до первого места, где не закрыты ни лица, ни другие знаки. */
export function alarmsOn(threads: readonly { from: Point; to: Point }[], photos: readonly Shot[], tall: number): Point[] {
  const out: Point[] = [];
  for (const { from, to } of threads) {
    const at = (t: number): Point => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    const free = ([x, y]: Point) => photos.every((p) => x < p.x - 2.5 || x > p.x + p.w + 2.5 || y < p.y - 3.5 || y > p.y + p.w * tall + 3.5)
      && out.every(([a, b]) => Math.abs(a - x) > 5.5 || Math.abs(b - y) > 7.5);
    const t = Array.from({ length: 17 }, (_, i) => 0.1 + i * 0.05).find((k) => free(at(k)));
    // Вся нить под фото: знак встаёт сбоку от кнопки листа.
    const beside: Point[] = [[to[0] + 4.2, to[1] - 1.5], [to[0] - 4.2, to[1] - 1.5]];
    out.push(t !== undefined ? at(t) : beside.find(free) ?? beside[1]!);
  }
  return out;
}

/** Нить провисает под своим весом. */
export function sag(a: readonly [number, number], b: readonly [number, number]): string {
  const len = Math.hypot(a[0] - b[0], a[1] - b[1]);
  return `M${a[0]} ${a[1]}Q${(a[0] + b[0]) / 2} ${(a[1] + b[1]) / 2 + len * 0.06} ${b[0]} ${b[1]}`;
}
