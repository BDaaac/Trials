// Герои: плоские рисунки внутри трибун. Рисунок никогда не гнётся: живут камера и смена спрайта.
import * as THREE from 'three';
import { PROVIDERS, type ProviderId } from '../../core/events.ts';
import { ART } from '../art/manifest.ts';
import { screenX } from './camera.ts';
import { at, RAVEN, RIM_Y, STATION, STATION_R } from './hall.ts';
import { spriteMaterial, type Shared } from './materials.ts';
import { Glide } from './motion.ts';
import type { Cue } from './types.ts';

const FILE: Record<ProviderId, string> = { claude: 'reina', codex: 'akira', agy: 'iris' };
/** Сколько листов держать готовыми: каждый занимает около 8 МБ видеопамяти. */
const SHEETS = 16;
const RETRY_MS = 4000;

export async function loadBitmap(path: string): Promise<ImageBitmap> {
  // Не через <img>: его раскодированная копия оставалась в памяти окна после каждого входа в зал.
  const res = await fetch(`${import.meta.env.BASE_URL}${path}`);
  if (!res.ok) throw new Error(path);
  return createImageBitmap(await res.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none' });
}

/** Кэш рисунков. Отсутствующий файл не ошибка: через несколько секунд пробуем снова. */
export class Sprites {
  #ready = new Map<string, THREE.Texture>();
  #failed = new Map<string, number>();
  #busy = new Map<string, Promise<void>>();
  /** Что просили показать: загрузка впрок не должна будить неподвижную сцену. */
  #asked = new Set<string>();
  #dead = false;
  #renderer: THREE.WebGLRenderer;
  #changed: () => void;

  constructor(renderer: THREE.WebGLRenderer, changed: () => void) {
    this.#renderer = renderer;
    this.#changed = changed;
  }

  get missing(): boolean { return [...this.#asked].some((name) => this.#failed.has(name)); }

  get(name: string): THREE.Texture | null {
    const t = this.#ready.get(name);
    if (t) return t;
    this.#asked.add(name);
    if (!this.#busy.has(name) && performance.now() - (this.#failed.get(name) ?? -RETRY_MS) >= RETRY_MS) void this.load(name);
    return null;
  }

  /** Кто просит уже идущую загрузку, ждёт её же конца. */
  load(name: string): Promise<void> {
    if (this.#ready.has(name)) return Promise.resolve();
    const job = this.#busy.get(name) ?? this.#fetch(name);
    this.#busy.set(name, job);
    return job;
  }

  async #fetch(name: string): Promise<void> {
    try {
      const bmp = await loadBitmap(`cast/${name}.webp`);
      if (this.#dead) return bmp.close();
      const t = new THREE.Texture(bmp);
      t.flipY = false;
      t.anisotropy = 4;
      t.needsUpdate = true;
      this.#renderer.initTexture(t);
      bmp.close();
      this.#ready.set(name, t);
      this.#failed.delete(name);
    } catch {
      this.#failed.set(name, performance.now());
    } finally {
      this.#busy.delete(name);
      if (!this.#dead && this.#asked.has(name)) this.#changed();
    }
  }

  loading(name: string): boolean { return this.#busy.has(name); }

  /** names: то, что видно сейчас и понадобится на ближайших репликах. Старые листы сверх запаса освобождаются. */
  near(names: readonly string[]): void {
    const keep = new Set(names);
    for (const [name, t] of this.#ready) {
      if (this.#ready.size <= SHEETS) break;
      if (keep.has(name)) continue;
      t.dispose();
      this.#ready.delete(name);
    }
    void (async () => { for (const name of keep) if (!this.#dead) await this.load(name); })();
  }

  dispose(): void {
    this.#dead = true;
    for (const t of this.#ready.values()) t.dispose();
    this.#ready.clear();
  }
}

/** Доля перелёта, на которой меняют позу те, о ком речь уже не идёт: кадр летит, подмены не видно. */
const PASSING = 0.55;

class Actor {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Рисунок, который сейчас виден, и список желаемых. */
  shown = '';
  want: string[] = [];
  present = 1;
  /** Зеркальность принадлежит рисунку: меняется вместе с ним, а не сплющиванием через ноль. */
  flip = 1;
  flipTo = 1;
  litTo = 1;
  pivot: THREE.Vector3;
  height: number;
  #presence = new Glide(0);
  #lit = new Glide(1);
  #u: Record<string, THREE.IUniform>;

  constructor(shared: Shared, geo: THREE.BufferGeometry, pivot: THREE.Vector3, w: number, h: number, below: number, cut: number, accent: number) {
    const mat = spriteMaterial(shared, accent);
    this.#u = mat.uniforms;
    this.#u.uSize!.value = new THREE.Vector3(w, h, below);
    this.#u.uCut!.value = cut;
    this.#u.uPivot!.value = pivot;
    this.pivot = pivot;
    this.height = h;
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Первое готовое имя из списка желаемых. Пока нужное грузится, остаёмся в прежней позе. */
  #pick(store: Sprites): string {
    for (const n of this.want) {
      if (store.get(n)) return n;
      if (this.shown && store.loading(n)) return this.shown;
    }
    return '';
  }

  /** Карточка всегда параллельна экрану: рисунок не сплющивается при проезде, а ось стоит в центре трибуны. */
  orient(right: THREE.Vector3, up: THREE.Vector3): void {
    (this.#u.uRight!.value as THREE.Vector3).copy(right);
    (this.#u.uUp!.value as THREE.Vector3).copy(up);
  }

  /** free: можно ли сейчас сменить позу. Смена одним кадром: две полупрозрачные позы читались бы как двоение. */
  update(dt: number, still: boolean, store: Sprites, free: boolean): void {
    const u = this.#u;
    const next = this.#pick(store);
    if (next && (still || free || !this.shown)) { this.shown = next; this.flip = this.flipTo; }
    const tex = this.shown ? store.get(this.shown) : null;
    const presence = this.#presence.to(this.present, dt, 8, still);
    this.mesh.visible = !!tex && presence > 0.01;
    u.uMap!.value = tex;
    u.uFlip!.value = this.flip;
    u.uLight!.value = this.#lit.to(this.litTo, dt, 7, still);
    u.uSink!.value = (1 - presence) * this.height;
  }
}

const SPRITE_H = 3.1;

export class Cast {
  readonly group = new THREE.Group();
  readonly raven: Actor;
  readonly people: Record<ProviderId, Actor>;
  #geo = new THREE.PlaneGeometry(1, 1);
  #cue: Cue | null = null;
  /** Секунды до удара молотка, считаются после прихода камеры; Infinity — удара нет. */
  #strike = Infinity;
  #right = new THREE.Vector3();
  #up = new THREE.Vector3();
  #v = new THREE.Vector3();
  onStrike: (() => void) | null = null;
  store: Sprites;

  constructor(shared: Shared, store: Sprites) {
    this.store = store;
    const make = (id: ProviderId) => {
      const { az, index } = STATION[id];
      const a = new Actor(shared, this.#geo, at(az, STATION_R, RIM_Y), (SPRITE_H * 2) / 3, SPRITE_H, 1.15, RIM_Y - 0.86, index);
      this.group.add(a.mesh);
      return a;
    };
    this.people = { claude: make('claude'), codex: make('codex'), agy: make('agy') };
    this.raven = new Actor(shared, this.#geo, at(0, RAVEN.r - 0.15, RAVEN.y), 3.0, 3.0, 0.2, -1, 3);
    this.group.add(this.raven.mesh);
  }

  /** Те, кто стоит на сцене сейчас: их ждёт первый кадр, поэтому грузим сразу всех. */
  async seat(): Promise<void> {
    await Promise.all([this.raven, ...Object.values(this.people)].filter((a) => a.present).map((a) => this.store.load(a.want[0]!)));
  }

  /** Спокойные позы и молоток нужны всегда; позы ближайших реплик заказывает set. */
  async preload(absent: readonly ProviderId[]): Promise<void> {
    for (const id of PROVIDERS) if (!absent.includes(id)) await this.store.load(`${FILE[id]}-idle`);
    await this.store.load('raven-gavel');
  }

  set(cue: Cue, still: boolean): void {
    const fresh = cue.key !== this.#cue?.key || cue.shot !== this.#cue.shot;
    this.#cue = cue;
    const empty = cue.shot === 'title';
    for (const id of PROVIDERS) {
      const a = this.people[id];
      const speaking = cue.speaker === id;
      a.present = empty || cue.absent.includes(id) ? 0 : 1;
      const name = FILE[id];
      const pose = cue.poses[id];
      a.want = [...new Set([cue.art?.[id] ?? `${name}-${pose}`, `${name}-${pose}`, `${name}-idle`])];
      const quiet = cue.shot === 'arena' || cue.shot === 'gavel' ? 1 : cue.shot === 'duel' ? 0.2 : 0.62;
      a.litTo = speaking || cue.speaker === null || cue.speaker === 'court' || cue.speaker === 'runner' ? 1 : quiet;
      a.flipTo = this.#side(cue, id);
    }
    this.raven.present = empty ? 0 : 1;
    const calm = [...new Set([cue.judge ?? 'raven', 'raven'])];
    if (cue.shot === 'gavel') {
      if (still) { this.raven.want = ['raven-gavel', 'raven']; this.#strike = Infinity; }
      else if (fresh) { this.raven.want = calm; this.#strike = 0.28; }
    } else {
      this.raven.want = calm;
      this.#strike = Infinity;
    }
    const all = [this.raven, ...PROVIDERS.filter((id) => !cue.absent.includes(id)).map((id) => this.people[id])];
    this.store.near([...all.map((a) => a.want[0]!), ...all.map((a) => a.shown).filter(Boolean), ...(cue.soon ?? []), 'raven', 'raven-gavel']);
  }

  /** Куда герой повёрнут в этом плане: решается по конечному кадру, поэтому в полёте никто не вертится. */
  #side(cue: Cue, id: ProviderId): number {
    const focus = cue.speaker && cue.speaker in STATION ? (cue.speaker as ProviderId) : null;
    const other = id === focus ? cue.against : focus;
    const x = screenX(cue, id);
    const toward = other && other !== id ? Math.sign(screenX(cue, other) - x) : cue.shot === 'arena' && Math.abs(x) > 0.15 ? -Math.sign(x) : 0;
    // Куда герой смотрит на рисунке: Рейна влево, Ирис вправо, Акира анфас, но указывает влево.
    const nature = (ART[`cast/${this.people[id].want[0]}`]?.right ?? id === 'agy') ? 1 : -1;
    const turns = id !== 'codex' || (cue.shot === 'duel' && id === focus);
    return toward !== 0 && turns && !(id === focus && cue.shot !== 'duel' && cue.shot !== 'arena') ? toward * nature : 1;
  }

  /** Виден ли сейчас герой, с запасом на ширину карточки. */
  #inView(cam: THREE.Camera, a: Actor): boolean {
    const v = this.#v.copy(a.pivot).applyMatrix4(cam.matrixWorldInverse);
    if (v.z > -0.5) return false;
    const reach = 1.1 * cam.projectionMatrix.elements[0]! / -v.z;
    return Math.abs(v.applyMatrix4(cam.projectionMatrix).x) < 1 + reach;
  }

  /**
   * done: доля перелёта камеры; ворон бьёт, только когда она пришла.
   * leaving: лица ещё уезжают на панелях, их позы держим; ворон в это время закрыт и меняет рисунок незаметно.
   */
  update(dt: number, still: boolean, cam: THREE.Camera, done: number, leaving: boolean): void {
    if (this.#strike !== Infinity && done >= 1) {
      this.#strike -= dt;
      if (this.#strike <= 0) {
        this.#strike = Infinity;
        this.raven.want = ['raven-gavel', 'raven'];
        this.onStrike?.();
      }
    }
    const list = PROVIDERS.map((id) => ({ id, depth: this.#v.copy(this.people[id].pivot).applyMatrix4(cam.matrixWorldInverse).z }));
    list.sort((a, b) => a.depth - b.depth).forEach(({ id }, i) => { this.people[id].mesh.renderOrder = 21 + i; });
    this.raven.mesh.renderOrder = 20;
    for (const id of PROVIDERS) {
      const a = this.people[id];
      a.update(dt, still, this.store, !leaving && (done >= PASSING || this.#cue?.speaker === id || !this.#inView(cam, a)));
    }
    this.raven.update(dt, still, this.store, leaving || done >= PASSING || !this.#inView(cam, this.raven));
    this.face(cam);
  }

  /** Развернуть карточки к камере: у каждой косой панели своя. */
  face(cam: THREE.Camera): void {
    this.#right.setFromMatrixColumn(cam.matrixWorld, 0);
    this.#right.y = 0;
    this.#right.normalize();
    // Карточка наполовину наклоняется к камере: сверху герой не сплющен и не лежит.
    this.#up.setFromMatrixColumn(cam.matrixWorld, 1).lerp(new THREE.Vector3(0, 1, 0), 0.42).normalize();
    this.#up.addScaledVector(this.#right, -this.#up.dot(this.#right)).normalize();
    for (const id of PROVIDERS) this.people[id].orient(this.#right, this.#up);
    this.raven.orient(this.#right, this.#up);
  }

  dispose(): void {
    for (const a of [...Object.values(this.people), this.raven]) a.mesh.material.dispose();
    this.#geo.dispose();
    this.store.dispose();
  }
}
