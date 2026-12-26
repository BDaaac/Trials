// Планы и движение камеры. Каждый перелёт продолжает текущее положение и скорость, обходит героев и мягко останавливается.
import * as THREE from 'three';
import type { ProviderId } from '../../core/events.ts';
import { at, RAVEN, STATION, STATION_R } from './hall.ts';
import { ease, quintic, settle } from './motion.ts';
import type { Cue, Shot } from './types.ts';

export interface Frame {
  az: number; r: number; y: number;
  target: THREE.Vector3;
  /** Вертикальный угол обзора в градусах для кадра 16:9. */
  fov: number;
  /** Завал горизонта, градусы. */
  roll: number;
}

const isProvider = (a: Cue['speaker']): a is ProviderId => a !== null && a in STATION;

/** Камера в середине круга и смотрит наружу: за говорящим только тёмная стена. Между репликами она проворачивается вместе с кругом. */
function insideFrame(id: ProviderId, turn: number, back: number, y: number, lookY: number, fov: number, roll: number): Frame {
  const { az } = STATION[id];
  return { az: az + Math.PI + turn, r: back, y, target: at(az, STATION_R, lookY), fov, roll };
}

/** Камера снаружи кольца: оба спорящих в одном кадре. */
function stationFrame(id: ProviderId, turn: number, dist: number, y: number, lookY: number, fov: number, roll: number): Frame {
  const { az } = STATION[id];
  const s = at(az, STATION_R);
  const p = s.clone().add(at(az + turn, dist));
  return { az: Math.atan2(p.x, -p.z), r: Math.hypot(p.x, p.z), y, target: new THREE.Vector3(s.x, lookY, s.z), fov, roll };
}

export function frameFor(cue: Cue): Frame {
  const id = isProvider(cue.speaker) ? cue.speaker : null;
  switch (cue.shot) {
    case 'speaker':
      if (id) return insideFrame(id, 0, 1.15, 1.75, 2.12, 28.5, id === 'agy' ? 3 : -3);
      break;
    case 'objection':
      if (id) return insideFrame(id, 0.18, 0.75, 1.5, 2.2, 29, -8);
      break;
    case 'duel':
      if (id && cue.against && cue.against !== id) {
        const d = STATION[cue.against].az - STATION[id].az;
        const side = Math.sign(Math.atan2(Math.sin(d), Math.cos(d)));
        const f = stationFrame(id, side * 0.52, 6.2, 1.55, 2.0, 27, side * 5);
        // Точка взгляда между лицами: оба в кадре, говорящий крупнее.
        const cam = at(f.az, f.r);
        const a = at(STATION[id].az, STATION_R).sub(cam).normalize();
        const b = at(STATION[cue.against].az, STATION_R).sub(cam).normalize();
        const mid = a.multiplyScalar(0.54).addScaledVector(b, 0.46).normalize().multiplyScalar(7.4).add(cam);
        f.target.set(mid.x, 1.98, mid.z);
        return f;
      }
      if (id) return stationFrame(id, 0, 8, 1.6, 1.95, 22.9, 0);
      break;
    case 'judge':
      return { az: 0.1, r: 7.6, y: RAVEN.y - 0.9, target: new THREE.Vector3(0, RAVEN.y + 1.35, -RAVEN.r), fov: 34, roll: -3 };
    case 'gavel':
      return { az: 0.14, r: 8.6, y: RAVEN.y + 0.35, target: new THREE.Vector3(0.3, RAVEN.y + 1.1, -RAVEN.r), fov: 40, roll: 8 };
    case 'title':
      return { az: Math.PI * 0.86, r: 9.4, y: 2.5, target: new THREE.Vector3(0, 4.4, 0), fov: 46, roll: 0 };
    default:
      break;
  }
  return { az: Math.PI, r: 8.6, y: 3.7, target: new THREE.Vector3(0, 2.1, -1), fov: 42, roll: -3 };
}

/** Поза камеры: x, y, z, рыскание, тангаж, угол обзора, завал. */
type Pose = [number, number, number, number, number, number, number];
const N = 7;
const YAW = 3;
const FOV = 5;

const turn = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const deg = THREE.MathUtils.degToRad;

/** Боковой проезд во время речи, метры: рисунок почти не ползёт относительно своей трибуны. */
const SLIDE: Record<Shot, number> = { arena: 0.5, speaker: 0.09, duel: 0.16, objection: 0.06, judge: 0.12, gavel: 0.08, title: 0 };

/** Поза плана через hold секунд после прихода камеры. */
function poseAt(shot: Shot, f: Frame, side: number, hold: number): Pose {
  let p = at(f.az, f.r, f.y);
  let look = f.target;
  if (shot === 'title') {
    // Облёт набирает ход с нуля; смотрим через центр на противоположную стену.
    const az = f.az + 0.035 * (hold > 0 ? hold - 3 * (1 - Math.exp(-hold / 3)) : 0);
    p = at(az, f.r, f.y);
    look = at(az + Math.PI + 0.12, 9, f.target.y);
  } else {
    const d = p.distanceTo(look);
    // Медленный наезд, как по рисунку: главное движение вдоль взгляда, вбок совсем чуть-чуть.
    p.lerp(look, (Math.min(0.42, d * 0.05) * settle(hold, 4)) / d);
    const s = side * SLIDE[shot] * settle(hold, 5);
    p.x += Math.cos(f.az + Math.PI) * s;
    p.z += Math.sin(f.az + Math.PI) * s;
  }
  const v = look.clone().sub(p);
  return [p.x, p.y, p.z, Math.atan2(v.x, -v.z), Math.atan2(v.y, Math.hypot(v.x, v.z)), f.fov, f.roll];
}

/** Где в кадре плана окажется трибуна, -1..1. Герой поворачивается к собеседнику один раз, а не по ходу перелёта. */
export function screenX(cue: Cue, id: ProviderId): number {
  const p = poseAt(cue.shot, frameFor(cue), 1, 0);
  const s = at(STATION[id].az, STATION_R);
  const dx = s.x - p[0];
  const dz = s.z - p[2];
  const depth = dx * Math.sin(p[YAW]) - dz * Math.cos(p[YAW]);
  return (dx * Math.cos(p[YAW]) + dz * Math.sin(p[YAW])) / Math.max(depth, 0.1) / (Math.tan(deg(p[FOV] / 2)) * (16 / 9));
}

const POSTS = Object.values(STATION).map(({ az }) => at(az, STATION_R));
/** Горб пути: ноль вместе с двумя производными на концах, единица посередине. */
const hump = (k: number) => (k <= 0 || k >= 1 ? 0 : 64 * (k * (1 - k)) ** 3);

/** На кого можно смотреть по дороге. */
const FACES = [...POSTS, at(0, RAVEN.r)];

/**
 * Куда отогнуть путь: камера не проходит сквозь героя, а в кадре всё время кто-то есть.
 * Среди подходящих выбирается самый короткий объезд или пролёт поверху.
 */
function detour(path: (k: number) => [number, number, number, number]): THREE.Vector3 {
  const steps = 24;
  const pts = Array.from({ length: steps - 1 }, (_, i) => ({ p: path((i + 1) / steps), h: hump((i + 1) / steps) }));
  const best = new THREE.Vector3();
  let low = Infinity;
  for (let size = 0; size <= 7; size++) {
    for (let i = 0; i < (size ? 16 : 1); i++) {
      for (const lift of size ? [0, 0.6] : [0]) {
        const a = (i / 16) * Math.PI * 2;
        const b = new THREE.Vector3(Math.sin(a) * size, size * lift, Math.cos(a) * size);
        let near = Infinity;
        let out = 0;
        let bare = 0;
        for (const { p, h } of pts) {
          const x = p[0] + b.x * h;
          const y = p[1] + b.y * h;
          const z = p[2] + b.z * h;
          out = Math.max(out, Math.hypot(x, z) - 11, y - 7.5);
          for (const s of POSTS) near = Math.min(near, Math.hypot(x - s.x, z - s.z, Math.max(0, y - 3.3)));
          bare += Math.max(0, Math.min(...FACES.map((s) => Math.abs(turn(p[3], Math.atan2(s.x - x, z - s.z))))) - 0.42);
        }
        const cost = size * (1 + lift * 0.3) * 0.2 + Math.max(0, 2.2 - near) * 3 + Math.max(0, out) * 4 + bare * 0.9;
        if (cost < low) { low = cost; best.copy(b); }
      }
    }
  }
  return best;
}

export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.7, 60);
  #shot: Shot;
  #frame: Frame;
  /** Состояние в начале перелёта: положение, скорость, ускорение каждого канала. */
  #p: Pose;
  #v: number[] = Array(N).fill(0);
  #a: number[] = Array(N).fill(0);
  #to: Pose;
  #bend = new THREE.Vector3();
  /** Насколько раскрыть угол посреди перелёта: оба соседа видны, пустой стены между ними нет. */
  #open = 0;
  #T = 0;
  /** Секунды с начала перелёта. */
  #t = 99;
  /** Счётчик планов: проезд чередует сторону. */
  #legs = 0;
  #hit = 9;
  #force = 0;
  #aim = new THREE.Vector2();
  #parallax = new THREE.Vector2();
  #sway = 1;
  #prev = new THREE.Vector3();
  #seen = false;
  /** Сдвиг кадра за секунду в долях экрана: для смаза в движении. */
  readonly sweep = new THREE.Vector2();
  /** Расстояние до героя плана: резкость ловит его ещё на подлёте. */
  depth: number;
  #held: number;
  /** Плечо покачивания: меняется медленно, поэтому взгляд не дёргается вслед за резкостью. */
  #arm: number;
  #spot = new THREE.Vector3();

  constructor(cue: Cue) {
    this.#shot = cue.shot;
    this.#frame = frameFor(cue);
    this.#to = poseAt(cue.shot, this.#frame, 1, 0);
    this.#p = this.#to;
    this.#sway = this.#wide;
    this.depth = this.#held = this.#arm = at(this.#frame.az, this.#frame.r, this.#frame.y).distanceTo(this.#frame.target);
  }

  get #wide(): number { return this.#shot === 'arena' ? 0.12 : 0.02; }

  #pose(t: number): Pose {
    if (t >= this.#T) {
      const hold = poseAt(this.#shot, this.#frame, this.#legs % 2 ? 1 : -1, t - this.#T);
      // Рыскание копится без разрыва через ±180°.
      hold[YAW] = this.#to[YAW] + turn(this.#to[YAW], hold[YAW]);
      return hold;
    }
    const p = this.#to.map((to, i) => quintic(this.#p[i]!, this.#v[i]!, this.#a[i]!, to, this.#T, t)) as Pose;
    const h = hump(t / this.#T);
    p[0] += this.#bend.x * h; p[1] += this.#bend.y * h; p[2] += this.#bend.z * h;
    p[FOV] += this.#open * h;
    return p;
  }

  go(cue: Cue, instant: boolean): void {
    const frame = frameFor(cue);
    const same = cue.shot === this.#shot && frame.target.distanceTo(this.#frame.target) < 0.01 && Math.abs(turn(frame.az, this.#frame.az)) < 0.01;
    // Тот же план для той же реплики: камера не дёргается, проезд продолжается.
    if (same) return;
    // Скорость и ускорение берём у самого движения, а не у кадров: частота экрана не влияет.
    const h = 1e-3;
    const now = this.#pose(this.#t);
    const a = this.#t > h ? this.#pose(this.#t - h) : now;
    const b = this.#pose(this.#t + h);
    this.#v = now.map((_, i) => (b[i]! - a[i]!) / (2 * h));
    this.#a = now.map((x, i) => (this.#t < this.#T ? (b[i]! - 2 * x + a[i]!) / (h * h) : 0));
    this.#p = now;
    const title = cue.shot === 'title' || this.#shot === 'title';
    this.#legs++;
    this.#shot = cue.shot;
    this.#frame = frame;
    const to = poseAt(cue.shot, frame, 1, 0);
    const swing = turn(now[YAW], to[YAW]);
    to[YAW] = now[YAW] + swing;
    this.#to = to;
    this.#t = 0;
    this.#held = this.depth;
    this.#bend.set(0, 0, 0);
    this.#open = 0;
    if (instant) {
      this.#T = 0;
      this.#seen = false;
      return;
    }
    const dist = Math.hypot(to[0] - now[0], to[1] - now[1], to[2] - now[2]);
    const T = 0.6 + 0.16 * Math.min(Math.abs(swing), 2.2) + 0.024 * dist;
    this.#T = title ? 1.4 : cue.shot === 'objection' ? Math.min(0.8, Math.max(0.55, T * 0.78)) : Math.min(dist > 12 ? 1.25 : 1.1, Math.max(0.7, T));
    const wide = Math.min(1, Math.max(0, (Math.abs(swing) - 0.6) / 1.2));
    this.#open = 13 * wide;
    const mid = now[YAW] + swing / 2;
    if (title && Math.hypot(to[0], to[2]) > 7 && Math.hypot(now[0], now[2]) > 7) {
      // Два плана от стены: летим вокруг зала, а не через него.
      const from = Math.atan2(now[0], -now[2]);
      const az = from + turn(from, Math.atan2(to[0], -to[2])) / 2;
      const c = at(az, 9);
      this.#bend.set(c.x - (now[0] + to[0]) / 2, 0, c.z - (now[2] + to[2]) / 2);
    } else if (Math.hypot(to[0], to[2]) < 2.2 && Math.hypot(now[0], now[2]) < 2.2) {
      // Поворот внутри круга: отступаем от стены, чтобы в кадре остались оба героя.
      this.#bend.set(-Math.sin(mid), 0.12, Math.cos(mid)).multiplyScalar(1.3 * wide);
    } else this.#bend.copy(detour((k) => [0, 1, 2, YAW].map((i) => quintic(now[i]!, this.#v[i]!, this.#a[i]!, to[i]!, this.#T, k * this.#T)) as [number, number, number, number]));
  }

  /** Указатель в -1..1: лёгкий параллакс. */
  aim(x: number, y: number): void { this.#aim.set(x, y); }
  /** Толчок от удара: одно короткое движение, без дрожи. */
  shake(v: number): void { this.#hit = 0; this.#force = v; }

  /** 0..1 — какая часть перелёта пройдена. */
  get done(): number { return this.#T ? Math.min(1, this.#t / this.#T) : 1; }
  /** Темп для цвета, резкости и света: приходят вместе с камерой. */
  get rate(): number { return this.#T ? 5.6 / this.#T : 9; }

  update(dt: number, time: number, aspect: number, still: boolean): void {
    this.#t += dt;
    this.#hit += dt;
    if (still) { this.#t = Math.max(this.#t, this.#T); this.#seen = false; }
    let [x, y, z, yaw, pitch, fov, roll] = still ? poseAt(this.#shot, this.#frame, 1, 0) : this.#pose(this.#t);
    let nod = 0;
    if (!still) {
      this.#parallax.lerp(this.#aim, 1 - Math.exp(-dt * 3));
      this.#sway += (this.#wide - this.#sway) * (1 - Math.exp(-dt * 3));
      this.#arm += (this.depth - this.#arm) * (1 - Math.exp(-dt * 2));
      // Камера в руках: точка взгляда остаётся на месте, сдвигается только сама камера.
      const sx = (Math.sin(time * 0.23) + this.#parallax.x) * this.#sway;
      const sy = (Math.sin(time * 0.31 + 1) - this.#parallax.y) * this.#sway * 0.8;
      x += Math.cos(yaw) * sx; z += Math.sin(yaw) * sx; y += sy;
      yaw -= sx / this.#arm; pitch -= sy / this.#arm;
      roll += Math.sin(time * 0.17) * 0.25;
      nod = this.#hit < 0.6 ? -this.#force * Math.sin(this.#hit * 21) * Math.exp(-this.#hit * 10) : 0;
    }
    const cam = this.camera;
    cam.position.set(x, y, z);
    const c = Math.cos(pitch);
    cam.lookAt(x + Math.sin(yaw) * c, y + Math.sin(pitch), z - Math.cos(yaw) * c);
    cam.rotateZ(deg(roll));
    if (nod) cam.rotateX(nod);
    // Уже 16:9 — сохраняем ширину кадра, шире — высоту.
    const half = Math.tan(deg(fov / 2)) * Math.max(1, 16 / 9 / aspect);
    cam.fov = THREE.MathUtils.radToDeg(Math.atan(half)) * 2;
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    // На облёте резок центр зала, а не дальняя стена.
    const spot = this.#spot.copy(this.#frame.target);
    if (this.#shot === 'title') spot.set(0, 2, 0);
    const aim = Math.max(4, -spot.applyMatrix4(cam.matrixWorldInverse).z);
    this.depth = this.#held + (aim - this.#held) * (still ? 1 : ease(this.done * 1.5));
    // Куда за кадр уехала точка, на которую камера смотрела только что.
    this.sweep.set(0, 0);
    if (this.#seen && dt > 0) {
      const was = this.#prev.applyMatrix4(cam.matrixWorldInverse);
      if (was.z < -0.5) this.sweep.set(was.x / -was.z / (half * aspect), was.y / -was.z / half).multiplyScalar(0.5 / dt);
    }
    this.#prev.set(0, 0, -this.depth).applyMatrix4(cam.matrixWorld);
    this.#seen = !still;
  }
}

/** Кадр одной косой панели: герой сдвинут в середину своей панели через проекцию, а не поворотом камеры. */
export function panelCamera(cam: THREE.PerspectiveCamera, id: ProviderId, at01: readonly [number, number], zoom: number, time: number, aspect: number, side: number): void {
  const f = insideFrame(id, side * (0.13 - 0.05 * settle(time, 2.5)), 0.9, 1.7, 2.62, 30 / zoom, side * 4);
  cam.position.copy(at(f.az, f.r, f.y));
  cam.lookAt(f.target);
  cam.rotateZ(deg(f.roll));
  cam.fov = f.fov; cam.aspect = aspect;
  cam.updateProjectionMatrix();
  cam.projectionMatrix.elements[8]! -= at01[0] * 2 - 1;
  cam.projectionMatrix.elements[9]! -= at01[1] * 2 - 1;
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  cam.updateMatrixWorld();
}
