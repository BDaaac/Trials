// Косые панели приговора: форма, порядок въезда и уход. Работают для одного, двух и трёх участников.
import type { ProviderId } from '../../core/events.ts';
import { ease } from './motion.ts';

type Vec3 = [number, number, number];
type Vec2 = [number, number];

/** Готовая к показу панель: две границы, сдвиг от места и прямоугольник, который она занимает (доли кадра). */
export interface Shape { edges: [Vec3, Vec3]; shift: Vec2; box: [number, number, number, number] }

interface Slot {
  id: ProviderId;
  /** Середина лица в кадре, увеличение, с какой стороны стоит камера. */
  mid: Vec2; zoom: number; side: 1 | -1;
  /** Границы: точка в долях кадра и направление; панель лежит слева от него. */
  edges: { at: Vec2; dir: Vec2 }[];
  /** Откуда въезжает, в долях кадра. */
  from: Vec2;
}

const APEX: Vec2 = [0.47, 0.8];
const UP: Vec2 = [0.3, 1];
const LOW_L: Vec2 = [-0.42, -1];
const LOW_R: Vec2 = [0.62, -1];
const back = ([x, y]: Vec2): Vec2 => [-x, -y];

const TRIO: Slot[] = [
  { id: 'claude', mid: [0.2, 0.62], zoom: 1.02, side: 1, edges: [{ at: APEX, dir: UP }, { at: APEX, dir: back(LOW_L) }], from: [-0.62, -0.36] },
  { id: 'agy', mid: [0.8, 0.63], zoom: 1.02, side: -1, edges: [{ at: APEX, dir: back(UP) }, { at: APEX, dir: LOW_R }], from: [0.66, 0.34] },
  { id: 'codex', mid: [0.5, 0.52], zoom: 0.92, side: 1, edges: [{ at: APEX, dir: LOW_L }, { at: APEX, dir: back(LOW_R) }], from: [-0.1, -0.95] },
];
/** Слева направо, когда панелей две. */
const ORDER: ProviderId[] = ['claude', 'codex', 'agy'];

/** Раскладка по присутствующим: трое в трёх клиньях, двое через косую черту, один на весь кадр. */
export function slotsFor(absent: readonly ProviderId[]): Slot[] {
  const live = TRIO.filter((s) => !absent.includes(s.id));
  if (live.length === 3) return live;
  if (live.length === 1) return [{ ...live[0]!, mid: [0.5, 0.58], zoom: 1.05, edges: [{ at: [1.15, 0.5], dir: UP }], from: [-1.32, -0.3] }];
  return live.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)).map((s, i) => (i
    ? { ...s, mid: [0.76, 0.6], zoom: 1.04, side: -1, edges: [{ at: [0.5, 0.5], dir: back(UP) }], from: [0.72, 0.36] }
    : { ...s, mid: [0.25, 0.6], zoom: 1.04, side: 1, edges: [{ at: [0.5, 0.5], dir: UP }], from: [-0.72, -0.36] }));
}

const IN = 0.62;
const OUT = 0.7;
const STEP = 0.13;

/** Срез многоугольника прямой: остаётся часть, где n·p + c >= 0. */
function cut(poly: Vec2[], [nx, ny, c]: Vec3): Vec2[] {
  const out: Vec2[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    const a = nx * p[0] + ny * p[1] + c;
    const b = nx * q[0] + ny * q[1] + c;
    if (a >= 0) out.push(p);
    if ((a >= 0) !== (b >= 0)) { const k = a / (a - b); out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); }
  });
  return out;
}

/** Панель, открытая на open из 1. null — целиком за краем кадра. */
export function shapeOf(slot: Slot, open: number, aspect: number): Shape | null {
  const shift: Vec2 = [slot.from[0] * (1 - open), slot.from[1] * (1 - open)];
  const edges = slot.edges.map(({ at, dir }): Vec3 => {
    const l = Math.hypot(...dir);
    const nx = -dir[1] / l;
    const ny = dir[0] / l;
    return [nx, ny, -(nx * at[0] * aspect + ny * at[1])];
  });
  // Кадр в координатах панели: сдвиг вычтен, как в шейдере.
  const x0 = -shift[0] * aspect;
  const y0 = -shift[1];
  let poly: Vec2[] = [[x0, y0], [x0 + aspect, y0], [x0 + aspect, y0 + 1], [x0, y0 + 1]];
  for (const e of edges) poly = cut(poly, e);
  if (poly.length < 3) return null;
  const xs = poly.map((p) => p[0] / aspect + shift[0]);
  const ys = poly.map((p) => p[1] + shift[1]);
  return { edges: [edges[0]!, edges[1] ?? edges[0]!], shift, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
}

/** Часы панелей. Въезжают по одной, уходят туда же, откуда пришли. */
export class Panels {
  slots: Slot[] = [];
  #in = 0;
  #out = Infinity;
  #at: number[] = [];

  get on(): boolean { return this.slots.length > 0; }
  get leaving(): boolean { return this.on && this.#out !== Infinity; }
  /** Секунды с начала въезда: для медленного проезда внутри панели. */
  get age(): number { return this.#in; }

  start(absent: readonly ProviderId[]): void { this.slots = slotsFor(absent); this.#in = 0; this.#out = Infinity; }
  leave(): void {
    if (!this.on || this.#out !== Infinity) return;
    this.#at = this.slots.map((_, i) => this.open(i));
    this.#out = 0;
  }
  clear(): void { this.slots = []; }

  open(i: number): number {
    if (this.#out !== Infinity) return this.#at[i]! * (1 - ease((this.#out - (this.slots.length - 1 - i) * 0.07) / OUT));
    return ease((this.#in - i * STEP) / IN);
  }
  /** Панели закрыли весь кадр: зал под ними можно не рисовать. */
  get full(): boolean { return this.on && this.slots.every((_, i) => this.open(i) >= 1); }
  /** Насколько кадр занят панелями. */
  get cover(): number { return this.on ? this.slots.reduce((s, _, i) => s + this.open(i), 0) / this.slots.length : 0; }

  update(dt: number): void {
    if (!this.on) return;
    this.#in += dt;
    if (this.#out !== Infinity && (this.#out += dt) > OUT + this.slots.length * 0.07) this.clear();
  }
}
