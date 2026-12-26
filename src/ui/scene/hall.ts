// Геометрия круглого зала. Азимут 0 — дальняя стена общего плана, растёт вправо.
import * as THREE from 'three';
import type { ProviderId } from '../../core/events.ts';
import {
  bake, crowdMaterial, FLOOR_FRAG, floorMaterial, HATCH_FRAG, inkMaterial, WALL_FRAG, wallMaterial, type Shared,
} from './materials.ts';

export const STATION: Record<ProviderId, { index: number; az: number }> = {
  claude: { index: 0, az: (-2 * Math.PI) / 3 },
  codex: { index: 1, az: 0 },
  agy: { index: 2, az: (2 * Math.PI) / 3 },
};
export const STATION_R = 3.4;
export const RIM_Y = 1.36;
export const RAVEN = { r: 13.1, y: 3 };
const WALL_R = 16;
const WALL_H = 11.2;

export const at = (az: number, r: number, y = 0): THREE.Vector3 => new THREE.Vector3(Math.sin(az) * r, y, -Math.cos(az) * r);

const WOOD: V3 = [0.2, 0.165, 0.2];
type V3 = [number, number, number];
interface Face { kind: number; col?: V3; edge?: number; station?: number; seed?: number }

/** Накопитель граней: каждая грань знает свой размер, поэтому шейдер сам рисует ей контур и узор. */
class Ink {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; size: number[] = []; col: number[] = []; par: number[] = []; idx: number[] = [];
  #seed = 0;

  /** Вершины по кругу: низ-лево, низ-право, верх-право, верх-лево. */
  quad(v: [V3, V3, V3, V3], f: Face, normals?: [V3, V3, V3, V3], uvs?: { uv: [number, number][]; size: [number, number] }): void {
    const [a, b, c, d] = v;
    const base = this.pos.length / 3;
    const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w: V3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = new THREE.Vector3(...u).cross(new THREE.Vector3(...w)).normalize();
    const width = (Math.hypot(...u) + Math.hypot(c[0] - d[0], c[1] - d[1], c[2] - d[2])) / 2;
    const height = (Math.hypot(...w) + Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2])) / 2;
    const size = uvs?.size ?? [width, height];
    const uv = uvs?.uv ?? [[0, 0], [width, 0], [width, height], [0, height]];
    const seed = f.seed ?? (this.#seed = (this.#seed * 1.618 + 0.137) % 1);
    v.forEach((p, i) => {
      this.pos.push(...p);
      this.nor.push(...(normals ? normals[i]! : [n.x, n.y, n.z]));
      this.uv.push(...uv[i]!);
      this.size.push(...size);
      this.col.push(...(f.col ?? WOOD));
      this.par.push(f.kind, f.edge ?? 1.5, f.station ?? -1, seed);
    });
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Боковые грани призмы. Грань обращена серединой к азимуту face. */
  prism(cx: number, cz: number, n: number, face: number, r0: number, r1: number, y0: number, y1: number, f: Face, inward = false): void {
    const k = 1 / Math.cos(Math.PI / n);
    for (let i = 0; i < n; i++) {
      const a = face + ((i - 0.5) / n) * Math.PI * 2;
      const b = face + ((i + 0.5) / n) * Math.PI * 2;
      const pt = (az: number, r: number, y: number): V3 => [cx + Math.sin(az) * r * k, y, cz - Math.cos(az) * r * k];
      // Снаружи правая сторона грани — меньший азимут.
      const [l, r] = inward ? [a, b] : [b, a];
      this.quad([pt(l, r0, y0), pt(r, r0, y0), pt(r, r1, y1), pt(l, r1, y1)], f);
    }
  }

  /** Горизонтальное кольцо, видимое сверху. */
  ring(cx: number, cz: number, n: number, face: number, rIn: number, rOut: number, y: number, f: Face): void {
    const k = 1 / Math.cos(Math.PI / n);
    for (let i = 0; i < n; i++) {
      const a = face + ((i - 0.5) / n) * Math.PI * 2;
      const b = face + ((i + 0.5) / n) * Math.PI * 2;
      const pt = (az: number, r: number): V3 => [cx + Math.sin(az) * r * k, y, cz - Math.cos(az) * r * k];
      this.quad([pt(b, rOut), pt(a, rOut), pt(a, rIn), pt(b, rIn)], f);
    }
  }

  /** Гладкий цилиндр колонны: общие координаты по окружности для каннелюр. */
  column(cx: number, cz: number, r: number, y0: number, y1: number, f: Face, n = 18): void {
    const len = Math.PI * 2 * r;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const b = ((i + 1) / n) * Math.PI * 2;
      const pt = (az: number, y: number): V3 => [cx + Math.sin(az) * r, y, cz - Math.cos(az) * r];
      const nn = (az: number): V3 => [Math.sin(az), 0, -Math.cos(az)];
      const u0 = (i / n) * len;
      const u1 = ((i + 1) / n) * len;
      this.quad([pt(b, y0), pt(a, y0), pt(a, y1), pt(b, y1)], f, [nn(b), nn(a), nn(a), nn(b)],
        { uv: [[u1, 0], [u0, 0], [u0, y1 - y0], [u1, y1 - y0]], size: [len, y1 - y0] });
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(this.size, 2));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aPar', new THREE.Float32BufferAttribute(this.par, 4));
    g.setIndex(this.idx);
    return g;
  }
}

/** Замкнутая оболочка для светлой кромки: профиль вращения с усреднёнными нормалями. */
class Hull {
  pos: number[] = []; smooth: number[] = []; idx: number[] = [];
  lathe(cx: number, cz: number, n: number, face: number, profile: [number, number][]): void {
    const k = 1 / Math.cos(Math.PI / n);
    const base = this.pos.length / 3;
    const m = profile.length;
    for (let j = 0; j < m; j++) {
      const [r, y] = profile[j]!;
      const up = j === m - 1 ? 0.8 : j === 0 ? -0.8 : 0;
      for (let i = 0; i < n; i++) {
        const az = face + ((i + 0.5) / n) * Math.PI * 2;
        this.pos.push(cx + Math.sin(az) * r * k, y, cz - Math.cos(az) * r * k);
        this.smooth.push(Math.sin(az), up, -Math.cos(az));
      }
    }
    for (let j = 0; j < m - 1; j++) {
      for (let i = 0; i < n; i++) {
        const a = base + j * n + i;
        const b = base + j * n + ((i + 1) % n);
        this.idx.push(b, a, a + n, b, a + n, b + n);
      }
    }
    for (let i = 1; i < n - 1; i++) {
      this.idx.push(base, base + i, base + i + 1);
      const t = base + (m - 1) * n;
      this.idx.push(t, t + i + 1, t + i);
    }
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aSmooth', new THREE.Float32BufferAttribute(this.smooth, 3));
    g.setIndex(this.idx);
    return g;
  }
}

const BRASS: Face = { kind: 1 };

/** Светящаяся лента с ходом заседания: медленно плывёт вокруг круга трибун. */
function ribbon(shared: Shared, r: number, y: number, h: number, speed: number, alpha: number, lap: number): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 160;
  const g = c.getContext('2d')!;
  const paint = () => {
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff';
    g.font = "italic 900 142px 'Sofia Sans Extra Condensed Variable', 'PT Sans', sans-serif";
    g.textBaseline = 'middle';
    const word = 'ЗАСЕДАНИЕ ИДЁТ';
    g.save(); g.translate(30, 86); g.scale(1.55, 1); g.fillText(word, 0, 0); g.restore();
    g.fillRect(1290, 70, 520, 10); g.fillRect(1290, 92, 250, 5); g.fillRect(1850, 62, 26, 26); g.fillRect(1900, 62, 26, 26);
  };
  paint();
  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping; map.anisotropy = 8;
  void document.fonts.load("italic 900 40px 'Sofia Sans Extra Condensed Variable'", 'ЗАСЕДАНИЕ').then(() => { paint(); map.needsUpdate = true; }, () => {});
  const m = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: true,
    uniforms: { uTime: shared.uTime, uMap: { value: map }, uSpeed: { value: speed }, uAlpha: { value: alpha }, uShow: { value: 1 }, uN: { value: Math.round((r * 6.2832) / (h * 12.8)) } },
    vertexShader: 'varying vec2 vUv; varying float vD; void main(){ vUv=uv; vec4 m=modelViewMatrix*vec4(position,1.); vD=-m.z; gl_Position=projectionMatrix*m; }',
    fragmentShader: `varying vec2 vUv; varying float vD; uniform sampler2D uMap; uniform float uTime,uSpeed,uAlpha,uShow,uN;
      void main(){ vec2 q=vec2(-vUv.x*uN+uTime*uSpeed,vUv.y); float t=texture2D(uMap,q).a; if(t<.25) discard;
        float near=smoothstep(2.5,6.5,vD); if(near<.01) discard;                       // пролёт сквозь ленту не бьёт в глаза
        float scan=.78+.22*step(.5,fract(vUv.y*22.)); gl_FragColor=vec4(vec3(.36,.92,1.)*scan*1.05,t*uAlpha*uShow*near); }`,
  });
  const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 96, 1, true), m);
  o.position.y = y; o.renderOrder = 5 + lap;
  return o;
}

/** Восьмигранная трибуна: герой стоит внутри, поэтому она одинаково честна с любой стороны. */
function podium(k: Ink, h: Hull, cx: number, cz: number, face: number, station: number, s: number, y0: number, rim: number): void {
  const H = rim - y0;
  const p = (r0: number, r1: number, a: number, b: number, f: Face) => k.prism(cx, cz, 8, face, r0 * s, r1 * s, a, b, f);
  p(1.06, 1.06, y0, y0 + 0.1 * s, { kind: 0, station });
  k.ring(cx, cz, 8, face, 0.9 * s, 1.06 * s, y0 + 0.1 * s, BRASS);
  p(0.94, 0.94, y0 + 0.1 * s, y0 + 0.2 * s, BRASS);
  p(0.84, 0.95, y0 + 0.2 * s, rim - 0.24 * s, { kind: 3, station });
  p(1.0, 1.04, rim - 0.24 * s, rim - 0.185 * s, BRASS);
  p(1.04, 1.1, rim - 0.185 * s, rim, { kind: 5, station });
  k.ring(cx, cz, 8, face, 0.9 * s, 1.1 * s, rim, BRASS);
  k.prism(cx, cz, 8, face, 0.9 * s, 0.9 * s, rim - Math.min(0.9, H) * 1, rim, { kind: 4, edge: 0 }, true);
  k.ring(cx, cz, 8, face, 0, 0.9 * s, rim - Math.min(0.9, H), { kind: 4, edge: 0 });
  h.lathe(cx, cz, 8, face, [
    [1.06, y0], [1.06, y0 + 0.1 * s], [0.94, y0 + 0.1 * s], [0.94, y0 + 0.2 * s], [0.84, y0 + 0.2 * s],
    [0.95, rim - 0.24 * s], [1, rim - 0.24 * s], [1.04, rim - 0.185 * s], [1.1, rim],
  ].map(([r, y]) => [r! * s, y!]));
}

const RAVEN_GAP = 0.2;
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function gallery(k: Ink): THREE.Matrix4[] {
  const N = 78;
  const R = 13.2;
  const seg = (Math.PI * 2) / N;
  const crowd: THREE.Matrix4[] = [];
  const pt = (az: number, r: number, y: number): V3 => [Math.sin(az) * r, y, -Math.cos(az) * r];
  for (let i = 0; i < N; i++) {
    const a = i * seg;
    const b = a + seg;
    const mid = angle(a + seg / 2);
    if (Math.abs(mid) < RAVEN_GAP) continue;
    // Стена смотрит внутрь: левая сторона кадра — меньший азимут.
    const wall = (r0: number, y0: number, r1: number, y1: number, f: Face) => k.quad([pt(a, r0, y0), pt(b, r0, y0), pt(b, r1, y1), pt(a, r1, y1)], f);
    const top = (r0: number, r1: number, y: number, f: Face) => k.quad([pt(a, r0, y), pt(b, r0, y), pt(b, r1, y), pt(a, r1, y)], f);
    wall(R - 0.12, 0, R - 0.12, 0.22, { kind: 0 });
    top(R - 0.12, R, 0.22, BRASS);
    const m = i % 6;
    if (m === 2) {
      const c = 0.5 * (a + b);
      wall(R, 0.22, R, 1.6, { kind: 1 });
      const w = seg * 0.24;
      k.quad([pt(c - w, R - 0.1, 0.36), pt(c + w, R - 0.1, 0.36), pt(c + w, R - 0.1, 1.5), pt(c - w, R - 0.1, 1.5)], { kind: 2 });
    } else wall(R, 0.22, R, 1.6, { kind: m === 5 ? 6 : 0 });
    wall(R - 0.1, 1.6, R - 0.14, 1.78, BRASS);
    top(R - 0.14, R + 1.4, 1.78, { kind: 4, edge: 0 });
    wall(R, 1.78, R, 2.32, { kind: 7, edge: 0 });
    wall(R - 0.07, 2.32, R - 0.09, 2.44, BRASS);
    top(R - 0.09, R + 0.12, 2.44, BRASS);
    wall(R + 1.4, 1.78, R + 1.4, 2.75, { kind: 0 });
    top(R + 1.4, WALL_R, 2.75, { kind: 4, edge: 0 });
  }
  // Публика в два ряда. Разброс из целочисленного хэша: зал всегда одинаков.
  const rnd = (n: number) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const [row, r, y, count] of [[0, 14.7, 2.6, 118], [1, 13.6, 1.72, 108]] as const) {
    for (let i = 0; i < count; i++) {
      const id = row * 200 + i;
      const az = angle(((i + 0.35 * (rnd(id) - 0.5)) / count) * Math.PI * 2);
      if (rnd(id + 500) < 0.14 || Math.abs(az) < RAVEN_GAP + 0.03) continue;
      const s = 1.12 + 0.2 * rnd(id + 900);
      q.setFromAxisAngle(up, -az);
      crowd.push(new THREE.Matrix4().compose(at(az, r + 0.2 * rnd(id + 300), y - 0.05), q, new THREE.Vector3(s * (rnd(id + 40) > 0.5 ? 1 : -1), s, s)));
    }
  }
  return crowd;
}

function columns(k: Ink): void {
  for (let i = 0; i < 6; i++) {
    const az = ((i + 0.5) * Math.PI) / 3;
    const c = at(az, 12.95);
    k.prism(c.x, c.z, 8, az, 0.82, 0.82, 0, 0.3, { kind: 0 });
    k.prism(c.x, c.z, 8, az, 0.72, 0.62, 0.3, 0.62, BRASS);
    k.column(c.x, c.z, 0.5, 0.62, 9.3, { kind: 8, edge: 0 });
    for (const y of [2.55, 5.05]) k.prism(c.x, c.z, 8, az, 0.6, 0.6, y, y + 0.16, BRASS);
    k.prism(c.x, c.z, 8, az, 0.55, 0.85, 9.3, 10.1, BRASS);
    k.prism(c.x, c.z, 8, az, 0.95, 0.95, 10.1, 11.4, { kind: 0 });
    // Ар-деко светильник: три вертикальные трубки в латунной раме, лицом к центру.
    const f = at(az, 12.95 - 0.62);
    const rx = Math.cos(az);
    const rz = Math.sin(az);
    const panel = (x0: number, x1: number, y0: number, y1: number, out: number, face: Face) => {
      const o = at(az, -out);
      const v = (x: number, y: number): V3 => [f.x + rx * x + o.x, y, f.z + rz * x + o.z];
      k.quad([v(x0, y0), v(x1, y0), v(x1, y1), v(x0, y1)], face);
    };
    panel(-0.4, 0.4, 2.78, 4.86, 0, BRASS);
    panel(-0.31, -0.13, 2.95, 4.5, 0.03, { kind: 2 });
    panel(-0.09, 0.09, 2.95, 4.72, 0.05, { kind: 2 });
    panel(0.13, 0.31, 2.95, 4.5, 0.03, { kind: 2 });
  }
}

function judgeBench(k: Ink, h: Hull): void {
  const c = at(0, RAVEN.r);
  for (const x of [-2.15, 2.15]) podium(k, h, c.x + x, c.z - 0.25, Math.PI, 3, 1.05, 0, 2.4);
  podium(k, h, c.x, c.z, Math.PI, 3, 1.5, 1.3, RAVEN.y);
  k.prism(c.x, c.z, 8, Math.PI, 1.75, 1.6, 0, 1.3, { kind: 0 });
  // Плита под молоток.
  k.ring(c.x, c.z, 8, Math.PI, 0, 1.36, RAVEN.y - 0.02, { kind: 4, edge: 0 });
}

/** Кессонный купол со стеклянным глазом: виден на облёте и на низких ракурсах. */
function dome(k: Ink): void {
  const N = 48;
  const seg = (Math.PI * 2) / N;
  const pt = (az: number, r: number, y: number): V3 => [Math.sin(az) * r, y, -Math.cos(az) * r];
  const profile: [number, number, number][] = [
    [15.95, 11, 1], [15.8, 11.35, 0], [13.6, 13.4, 1], [13.3, 13.6, 0], [10, 15.2, 1], [9.7, 15.3, 0], [5.6, 16.4, 1], [5.3, 16.45, 9], [0.01, 16.7, 0],
  ];
  for (let i = 0; i < N; i++) {
    const a = i * seg;
    const b = a + seg;
    for (let j = 0; j < profile.length - 1; j++) {
      const [r0, y0, kind] = profile[j]!;
      const [r1, y1] = profile[j + 1]!;
      k.quad([pt(a, r0, y0), pt(b, r0, y0), pt(b, r1, y1), pt(a, r1, y1)], { kind: kind === 0 && i % 8 === 4 ? 1 : kind });
    }
  }
}

function floorGeometry(): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(14, 72);
  const p = g.attributes.position!;
  const uv = g.attributes.uv!;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    uv.setXY(i, x / 28 + 0.5, y / 28 + 0.5);
    p.setXYZ(i, x, 0, -y);
  }
  return g;
}

function wallGeometry(): THREE.BufferGeometry {
  const n = 120;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const az = (i / n) * Math.PI * 2 - Math.PI / 6;
    for (const v of [0, 1]) {
      pos.push(Math.sin(az) * WALL_R, v * WALL_H, -Math.cos(az) * WALL_R);
      uv.push(i / n, v);
    }
    if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

export interface Hall {
  group: THREE.Group;
  /** Нарисованная стена приходит позже: зал живёт и без неё. */
  setWall(image: ImageBitmap): void;
  /** Лента вокруг зала, 0..1: на врезке возражения её закрывает полоса. */
  ribbon(v: number): void;
  stir(v: number): void;
  dispose(): void;
}

export function buildHall(renderer: THREE.WebGLRenderer, shared: Shared): Hall {
  const group = new THREE.Group();
  const targets: THREE.WebGLRenderTarget[] = [];
  const keep = (rt: THREE.WebGLRenderTarget) => (targets.push(rt), rt.texture);

  shared.uHatch.value = keep(bake(renderer, 512, 512, HATCH_FRAG, {}, true));
  const size = Math.min(3072, renderer.capabilities.maxTextureSize);
  const floorMap = keep(bake(renderer, size, size, FLOOR_FRAG, { uHatch: shared.uHatch, uSize: { value: size } }));

  const k = new Ink();
  const h = new Hull();
  for (const { index, az } of Object.values(STATION)) {
    const c = at(az, STATION_R);
    podium(k, h, c.x, c.z, az, index, 1, 0, RIM_Y);
  }
  judgeBench(k, h);
  const seats = gallery(k);
  columns(k);
  dome(k);
  const floorMat = floorMaterial(shared, floorMap);
  const wallMat = wallMaterial(shared, null);
  const crowdMat = crowdMaterial(shared);
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, order: number) => {
    const o = new THREE.Mesh(g, m);
    o.renderOrder = order;
    o.matrixAutoUpdate = false;
    group.add(o);
    return o;
  };
  // Ближнее рисуется первым: дальняя стена не тратит пиксели под ним.
  mesh(k.build(), inkMaterial(shared), 0);
  mesh(floorGeometry(), floorMat, 2);
  mesh(wallGeometry(), wallMat, 3);

  const card = new THREE.PlaneGeometry(1, 1.25);
  card.translate(0, 0.625, 0);
  card.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(seats.map((_, i) => (i * 0.61803) % 1)), 1));
  const crowd = new THREE.InstancedMesh(card, crowdMat, seats.length);
  seats.forEach((m, i) => crowd.setMatrixAt(i, m));
  crowd.renderOrder = 4;
  crowd.frustumCulled = false;
  group.add(crowd);

  const ribbons = [ribbon(shared, 8.6, 3.62, 0.62, 0.05, 0.95, 1), ribbon(shared, 9.6, 5.1, 0.34, -0.08, 0.5, 2)];
  group.add(...ribbons);

  return {
    group,
    ribbon(v) { for (const o of ribbons) { o.visible = v > 0.01; (o.material as THREE.ShaderMaterial).uniforms.uShow!.value = v; } },
    setWall(image) {
      const src = new THREE.Texture(image);
      src.generateMipmaps = false;
      src.minFilter = THREE.LinearFilter;
      src.flipY = false;
      src.needsUpdate = true;
      const map = keep(bake(renderer, image.width, image.height, WALL_FRAG, {
        uSrc: { value: src }, uTexel: { value: new THREE.Vector2(1 / image.width, 1 / image.height) },
      }));
      src.dispose();
      // Зал другого дела: прежняя стена больше не нужна
      const old = targets.findIndex((t) => t.texture === wallMat.uniforms.uMap!.value);
      if (old >= 0) targets.splice(old, 1)[0]!.dispose();
      wallMat.uniforms.uMap!.value = map;
      wallMat.uniforms.uHas!.value = 1;
      floorMat.uniforms.uWall!.value = map;
      floorMat.uniforms.uHas!.value = 1;
    },
    stir(v) { crowdMat.uniforms.uStir!.value = v; },
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      crowd.dispose();
      for (const t of targets) t.dispose();
    },
  };
}
