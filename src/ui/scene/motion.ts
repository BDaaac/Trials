// Плавность: всё, что движется в сцене, продолжает с текущего значения и текущей скорости.

/** Разгон и торможение с нулевой скоростью и ускорением на концах. */
export const ease = (k: number): number => { const x = Math.min(1, Math.max(0, k)); return x * x * x * (x * (x * 6 - 15) + 10); };

/** Проезд после прихода камеры: начинается с нулевой скорости и затухает к единице. */
export const settle = (t: number, tau: number): number => (t <= 0 ? 0 : 1 - (1 + t / tau) * Math.exp(-t / tau));

/** Пятая степень: из (p, v, a) в точку to с остановкой за время T. Прерванный перелёт продолжается без рывка. */
export function quintic(p: number, v: number, a: number, to: number, T: number, t: number): number {
  if (t >= T) return to;
  const d = to - p - v * T - (a * T * T) / 2;
  const e = -v * T - a * T * T;
  const f = -a * T * T;
  const k = t / T;
  return p + v * t + (a * t * t) / 2 + k * k * k * (10 * d - 4 * e + f / 2 + k * (-15 * d + 7 * e - f + k * (6 * d - 3 * e + f / 2)));
}

/** Число, которое догоняет цель без рывка и без перелёта. rate: за 5 / rate секунд доходит почти целиком. */
export class Glide {
  v = 0;
  x: number;
  constructor(x: number) { this.x = x; }
  to(target: number, dt: number, rate: number, still = false): number {
    if (still) { this.v = 0; return (this.x = target); }
    const e = Math.exp(-rate * dt);
    const d = this.x - target;
    const j = (this.v + rate * d) * dt;
    this.v = (this.v - rate * j) * e;
    this.x = target + (d + j) * e;
    return this.x;
  }
}
