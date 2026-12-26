// Воздух зала и удары: лучи, пыль, плакатный фон возражения, осколки, звезда у молотка.
import * as THREE from 'three';
import { at, RAVEN, STATION, STATION_R } from './hall.ts';
import { beamMaterial, burstMaterial, dustMaterial, impactMaterial, shardMaterial, type Shared } from './materials.ts';
import { ease } from './motion.ts';
import type { Cue } from './types.ts';

function beams(): THREE.BufferGeometry {
  const from: number[] = []; const to: number[] = []; const corner: number[] = []; const idx: number[] = [];
  for (let i = 0; i < 6; i++) {
    const az = ((i + 0.5) * Math.PI) / 3;
    const a = at(az - 0.12, 12.6, 9.6);
    const b = at(az + 0.24, 7.6, 0);
    const base = i * 4;
    for (const [x, y] of [[-1, 0], [1, 0], [1, 1], [-1, 1]] as const) {
      from.push(a.x, a.y, a.z);
      to.push(b.x, b.y, b.z);
      corner.push(x, y, i / 6);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(from, 3));
  g.setAttribute('aFrom', new THREE.Float32BufferAttribute(from, 3));
  g.setAttribute('aTo', new THREE.Float32BufferAttribute(to, 3));
  g.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 3));
  g.setIndex(idx);
  return g;
}

const spread = (i: number, k: number) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };

function dust(count: number): THREE.BufferGeometry {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = at(spread(i, 1) * Math.PI * 2, Math.sqrt(spread(i, 2)) * 11, spread(i, 3) * 8);
    pos.set([p.x, p.y, p.z], i * 3);
    seed[i] = spread(i, 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  return g;
}

function shards(count: number): THREE.BufferGeometry {
  const pos: number[] = []; const bary: number[] = []; const seed: number[] = [];
  for (let i = 0; i < count; i++) {
    const s = (i + 0.5) / count;
    pos.push(-1, -0.7 + 0.5 * spread(i, 1), 0, 1, -0.4 * spread(i, 2), 0, -0.3 + 0.8 * spread(i, 3), 1, 0);
    bary.push(1, 0, 0, 0, 1, 0, 0, 0, 1);
    seed.push(s, s, s);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBary', new THREE.Float32BufferAttribute(bary, 3));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  return g;
}

export class Effects {
  readonly group = new THREE.Group();
  #burst: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  #shards: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  #impact: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  #age = 9;
  #hit = 9;
  #on = false;
  /** Ход полосы туши, 0..1. */
  #amount = 0;
  #index = 1;
  #next = 1;
  #spot = new THREE.Vector3();
  #focus = new THREE.Vector3();
  #v = new THREE.Vector3();

  constructor(shared: Shared) {
    const quad = new THREE.PlaneGeometry(2, 2);
    const add = <T extends THREE.Object3D>(o: T, order: number): T => {
      o.renderOrder = order;
      o.frustumCulled = false;
      this.group.add(o);
      return o;
    };
    add(new THREE.Mesh(beams(), beamMaterial(shared)), 10);
    add(new THREE.Points(dust(130), dustMaterial(shared)), 11);
    this.#burst = add(new THREE.Mesh(quad, burstMaterial(shared)), 12);
    this.#shards = add(new THREE.Mesh(shards(38), shardMaterial(shared)), 40);
    this.#impact = add(new THREE.Mesh(quad.clone(), impactMaterial(shared)), 41);
    this.#burst.visible = this.#shards.visible = this.#impact.visible = false;
  }

  set(cue: Cue, fresh: boolean): void {
    this.#on = cue.shot === 'objection' && cue.speaker !== null && cue.speaker in STATION;
    if (this.#on && fresh) this.#age = 0;
    if (cue.shot !== 'gavel') this.#hit = 9;
    if (this.#on) {
      const s = STATION[cue.speaker as keyof typeof STATION];
      this.#next = s.index;
      this.#spot.copy(at(s.az, STATION_R, 2.4));
    }
  }

  strike(): void { this.#hit = 0; }
  /** Сколько кадра закрыла полоса: лента зала возвращается, только когда она ушла. */
  get amount(): number { return this.#amount; }

  /** В косых панелях врезки нет. */
  show(v: boolean): void {
    this.#burst.visible = v && this.#amount > 0.001;
    this.#impact.visible = v && this.#hit < 0.7;
  }

  /** done — доля перелёта: полоса ложится, когда камера уже почти навелась. */
  update(dt: number, still: boolean, cam: THREE.PerspectiveCamera, done: number): void {
    this.#age += dt;
    this.#hit += dt;
    // Полоса другого героя сначала уходит, потом ложится заново: цвет не перескакивает.
    const ours = this.#index === this.#next;
    const to = this.#on && (ours ? this.#amount > 0 || done > 0.4 : false) ? 1 : 0;
    this.#amount = still ? (this.#on ? 1 : 0) : THREE.MathUtils.clamp(this.#amount + (to ? dt / 0.44 : -dt / 0.3), 0, 1);
    if (this.#on && !ours && (still || this.#amount === 0)) this.#index = this.#next;
    if (this.#on && this.#index === this.#next) this.#focus.copy(this.#spot);
    this.#burst.visible = this.#amount > 0.001;
    if (this.#burst.visible) {
      const u = this.#burst.material.uniforms;
      u.uAccent!.value = this.#index;
      u.uAmount!.value = ease(this.#amount);
      // Плоскость позади всех трибун: герои со своими местами остаются перед линиями.
      const depth = this.#v.copy(this.#focus).applyMatrix4(cam.matrixWorldInverse).z - STATION_R * 1.5 - 1.15;
      const seen = depth < -7;
      this.#v.set(0, 0, Math.min(depth, -7)).applyMatrix4(cam.projectionMatrix);
      u.uDepth!.value = this.#v.z;
      // Герой ушёл за спину камеры — середина полосы остаётся там, где была.
      if (seen) { this.#v.copy(this.#focus).project(cam); (u.uCenter!.value as THREE.Vector2).set(this.#v.x, this.#v.y); }
    }
    this.#shards.visible = false;
    this.#shards.material.uniforms.uAge!.value = this.#age;
    this.#impact.visible = this.#hit < 0.7;
    if (this.#impact.visible) {
      const u = this.#impact.material.uniforms;
      u.uAge!.value = this.#hit;
      // Боёк на рисунке raven-gavel: 0.69 ширины, 0.08 высоты карточки 3×3.
      const right = this.#v.setFromMatrixColumn(cam.matrixWorld, 0);
      (u.uAt!.value as THREE.Vector3).copy(at(0, RAVEN.r - 0.15, RAVEN.y + 0.1)).addScaledVector(right, 0.6);
      u.uScale!.value = 1.25;
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        (o.geometry as THREE.BufferGeometry).dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }
}
