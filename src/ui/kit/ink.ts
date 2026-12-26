// Тушь, лучи и рваные края. Всё считается от зерна: рисунок одинаков при каждом открытии экрана.

export function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const n = (v: number) => Math.round(v * 10) / 10;

/** Клинья от точки схода к краям кадра. */
export function rays(seed: number, cx: number, cy: number, count = 34, inner = 170, reach = 2000): string {
  const r = rng(seed);
  let d = '';
  for (let i = 0; i < count; i++) {
    const a = ((i + r() * 0.55) / count) * Math.PI * 2;
    const w = ((0.18 + r() * 0.42) / count) * Math.PI * 2;
    const r0 = inner * (0.7 + r() * 1.5);
    const at = (ang: number, len: number) => `${n(cx + Math.cos(ang) * len)} ${n(cy + Math.sin(ang) * len)}`;
    d += `M${at(a + w / 2, r0)}L${at(a, reach)}L${at(a + w, reach)}Z`;
  }
  return d;
}

/** Острый осколок: основание у края кадра, остриё смотрит на точку схода. */
export function shard(x: number, y: number, cx: number, cy: number, len: number, width: number): string {
  const a = Math.atan2(cy - y, cx - x);
  const px = -Math.sin(a) * width / 2, py = Math.cos(a) * width / 2;
  return `M${n(x + px)} ${n(y + py)}L${n(x + Math.cos(a) * len)} ${n(y + Math.sin(a) * len)}L${n(x - px)} ${n(y - py)}Z`;
}

const dot = (x: number, y: number, r: number) => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 1 ${n(r * 2)} 0a${n(r)} ${n(r)} 0 1 1 ${n(-r * 2)} 0Z`;

/** Круглая капля с одним-тремя потёками, на конце потёка капелька. */
function blob(r: () => number, x: number, y: number, size: number): string {
  const k = 9;
  const pts = Array.from({ length: k }, (_, i) => {
    const a = (i / k) * Math.PI * 2;
    const len = size * (0.92 + r() * 0.26);
    return [x + Math.cos(a) * len, y + Math.sin(a) * len] as const;
  });
  let d = '';
  for (let i = 0; i < k; i++) {
    const p = pts[i]!, q = pts[(i + 1) % k]!;
    const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
    d += i === 0 ? `M${n(mx)} ${n(my)}` : `Q${n(p[0])} ${n(p[1])} ${n(mx)} ${n(my)}`;
  }
  const f = pts[0]!, g = pts[1]!;
  d += `Q${n(f[0])} ${n(f[1])} ${n((f[0] + g[0]) / 2)} ${n((f[1] + g[1]) / 2)}Z`;
  for (let i = 1 + Math.floor(r() * 3); i > 0; i--) {
    const a = r() * Math.PI * 2, far = size * (1.5 + r() * 1.5), w = size * (0.16 + r() * 0.16);
    const c = Math.cos(a), s = Math.sin(a), tx = x + c * far, ty = y + s * far;
    d += `M${n(x + s * w)} ${n(y - c * w)}L${n(tx)} ${n(ty)}L${n(x - s * w)} ${n(y + c * w)}Z${dot(tx, ty, Math.max(0.6, w * 0.6))}`;
  }
  return d;
}

/** Брызги вдоль мазка: крупные кляксы в середине, пыль по краям, сухие штрихи по направлению. */
export function splat(seed: number, x: number, y: number, len: number, angle = -38, density = 1): string {
  const r = rng(seed);
  const a = (angle * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const put = (u: number, v: number) => [x + u * ca - v * sa, y + u * sa + v * ca] as const;
  let d = '';
  const dots = Math.round(46 * density);
  for (let i = 0; i < dots; i++) {
    const u = (r() + r() - 1) * len * 0.62, v = (r() + r() + r() - 1.5) * len * 0.17;
    const [px, py] = put(u, v);
    const size = len * (0.004 + Math.pow(r(), 5) * 0.034);
    d += size > len * 0.014 ? blob(r, px, py, size) : dot(px, py, Math.max(0.7, size));
  }
  for (let i = 0; i < 4 * density; i++) {
    const [px, py] = put((r() - 0.5) * len * 0.6, (r() - 0.5) * len * 0.11);
    d += blob(r, px, py, len * (0.022 + r() * 0.03));
  }
  for (let i = 0; i < 11 * density; i++) {
    const v = (r() - 0.5) * len * 0.15, u0 = (r() - 0.62) * len, l = len * (0.12 + r() * 0.4), w = len * (0.002 + r() * 0.009);
    const [ax, ay] = put(u0, v), [bx, by] = put(u0 + l * 0.6, v - w), [cx, cy] = put(u0 + l, v + w * 0.3), [ex, ey] = put(u0 + l * 0.5, v + w);
    d += `M${n(ax)} ${n(ay)}L${n(bx)} ${n(by)}L${n(cx)} ${n(cy)}L${n(ex)} ${n(ey)}Z`;
  }
  return d;
}

/** Сухая кисть: сплошная середина и рваные концы из множества штрихов. Рамка w × h. */
export function brush(seed: number, w: number, h: number, fray = 0.16): string {
  const r = rng(seed);
  const rows = Math.max(14, Math.round(h / 5));
  let d = '';
  for (let i = 0; i < rows; i++) {
    const y = (i / rows) * h, rh = (h / rows) * (0.95 + r() * 0.9);
    const edge = Math.abs(i / rows - 0.5) * 2;
    const wild = edge > 0.82 ? 2.2 : 1;
    const lean = (1 - i / rows) * h * 0.42;
    const l = lean + r() * r() * w * fray * wild + (edge > 0.9 ? w * 0.08 : 0);
    const e = w - h * 0.42 + lean - r() * r() * w * fray * wild - (edge > 0.9 ? w * 0.1 : 0);
    const tip = w * (0.012 + r() * 0.05);
    d += `M${n(l - tip)} ${n(y + rh * 0.5)}L${n(l)} ${n(y)}L${n(e)} ${n(y)}L${n(e + tip)} ${n(y + rh * 0.4)}L${n(e)} ${n(y + rh)}L${n(l)} ${n(y + rh)}Z`;
  }
  return d;
}
