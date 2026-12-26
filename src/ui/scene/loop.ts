// Цикл рендера: собирает зал, героев, камеру и эффекты, следит за плотностью пикселей.
import * as THREE from 'three';
import { PROVIDERS } from '../../core/events.ts';
import { Cast, loadBitmap, Sprites } from './actors.ts';
import { CameraRig, panelCamera } from './camera.ts';
import { Effects } from './effects.ts';
import { buildHall, STATION } from './hall.ts';
import { INK, makeShared } from './materials.ts';
import { Glide } from './motion.ts';
import { Panels, shapeOf } from './panels.ts';
import { lookFor, PANEL_LOOK, Post, Tone, type Look, type View } from './post.ts';
import { hallArt } from '../art/pick.ts';
import type { Cue, StageProps } from './types.ts';

const MAX_DPR = 1.5;
const MIN_DPR = 0.7;
/** Больше пикселей встроенная графика не успевает закрасить за 10 мс. */
const MAX_PIXELS = 3_200_000;
/**
 * Быстрый показ и удержанная стрелка меняют реплики чаще, чем безопасно менять яркость кадра (WCAG 2.3.1).
 * Чаще CUT_MS план не меняется, чаще FLY_MS камера не летит, а встаёт на место.
 */
const CUT_MS = 400;
const FLY_MS = 1000;
/** Сколько держится удар, прежде чем въезжают лица, секунды. */
const SPLIT_AFTER = 1.05;

const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const blend = (a: Look, b: Look, k: number): Look => ({
  blur: mix(a.blur, b.blur, k), dim: mix(a.dim, b.dim, k), duo: mix(a.duo, b.duo, k), deep: mix(a.deep, b.deep, k), close: mix(a.close, b.close, k),
  tint: [mix(a.tint[0], b.tint[0], k), mix(a.tint[1], b.tint[1], k), mix(a.tint[2], b.tint[2], k)],
});

export interface FrameStats {
  frames: number;
  /** Среднее время между кадрами и время GPU, мс. gpu = null, если таймер недоступен. */
  delta: number;
  gpu: number | null;
  cpu: number;
  dpr: number;
  calls: number;
  triangles: number;
  /** Камера этого кадра: положение, направление, угол обзора. Только для замеров. */
  pose: number[];
}

export interface Scene {
  set(props: StageProps): void;
  readonly stats: FrameStats;
  dispose(): void;
}

/** Время GPU через EXT_disjoint_timer_query: только для страницы разработки. */
class GpuTimer {
  #gl: WebGL2RenderingContext;
  #ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  #open: WebGLQuery | null = null;
  #wait: WebGLQuery[] = [];
  value: number | null = null;
  constructor(gl: WebGL2RenderingContext) {
    this.#gl = gl;
    this.#ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }
  begin(): void {
    if (!this.#ext || this.#wait.length > 3) return;
    this.#open = this.#gl.createQuery();
    if (this.#open) this.#gl.beginQuery(this.#ext.TIME_ELAPSED_EXT, this.#open);
  }
  end(): void {
    if (!this.#ext) return;
    if (this.#open) {
      this.#gl.endQuery(this.#ext.TIME_ELAPSED_EXT);
      this.#wait.push(this.#open);
      this.#open = null;
    }
    const q = this.#wait[0];
    if (!q || !this.#gl.getQueryParameter(q, this.#gl.QUERY_RESULT_AVAILABLE)) return;
    const ms = Number(this.#gl.getQueryParameter(q, this.#gl.QUERY_RESULT)) / 1e6;
    if (!this.#gl.getParameter(this.#ext.GPU_DISJOINT_EXT)) this.value = this.value === null ? ms : this.value * 0.92 + ms * 0.08;
    this.#gl.deleteQuery(q);
    this.#wait.shift();
  }
}

/** Бросает исключение, если WebGL2 недоступен. */
export function createScene(box: HTMLElement, canvas: HTMLCanvasElement, first: StageProps, measure = false): Scene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
  // Шейдеры отдают готовый sRGB: повторное преобразование испортило бы рисунок.
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(INK);
  renderer.info.autoReset = true;

  const shared = makeShared();
  const scene = new THREE.Scene();
  const hall = buildHall(renderer, shared);
  const sprites = new Sprites(renderer, () => invalidate());
  const cast = new Cast(shared, sprites);
  const fx = new Effects(shared);
  const rig = new CameraRig(first.cue);
  const post = new Post(renderer);
  const tone = new Tone(lookFor(first.cue));
  const panels = new Panels();
  const lenses = PROVIDERS.map(() => new THREE.PerspectiveCamera(30, 16 / 9, 0.7, 60));
  const lit = PROVIDERS.map(() => new Glide(1));
  const talk = PROVIDERS.map(() => new Glide(0));
  const tape = new Glide(1);
  const crowd = new Glide(0);
  let struck = Infinity;
  scene.add(hall.group, fx.group, cast.group);
  const gpu = measure ? new GpuTimer(renderer.getContext() as WebGL2RenderingContext) : null;
  const stats: FrameStats = { frames: 0, delta: 0, gpu: null, cpu: 0, dpr: 1, calls: 0, triangles: 0, pose: [] };

  let props = first;
  let cue: Cue | null = null;
  /** Мизансцена, к которой уже идёт камера: от cue отстаёт не больше чем на CUT_MS. */
  let staged = first.cue;
  let told = '';
  let raf = 0;
  let last = 0;
  let time = 0;
  let dead = false;
  let ready = false;
  let scale = 1;
  let slow = 0;
  let calm = 0;
  let patience = 450;
  let stir = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let aspect = 16 / 9;
  /** Размер сменился на паузе: новый буфер был бы пустым, поэтому ждём пробуждения. */
  let stale = false;
  let sign = '';
  let moved = -FLY_MS;
  let turnover: ReturnType<typeof setTimeout> | undefined;

  cast.onStrike = () => {
    fx.strike();
    struck = 0;
    rig.shake(props.soft ? 0.003 : 0.008);
    stir = 1;
    tell('strike');
  };

  /** Каждый удар звучит один раз за показ реплики. */
  function tell(beat: 'strike' | 'split'): void {
    if (told.includes(beat)) return;
    told += beat;
    props.onBeat?.(beat, props.cue.key);
  }

  /** Стена зала зависит от номера дела: ключ мизансцены «план:дело:событие». */
  let back = '';
  async function paint(c: Cue): Promise<void> {
    const path = hallArt(c.key.split(':')[1] ?? '');
    if (path === back) return;
    back = path;
    const img = await loadBitmap(`${path}.webp`).catch(() => null);
    if (img && !dead && back === path) { hall.setWall(img); invalidate(); }
    img?.close();
  }

  function resize(): void {
    stale = props.paused && stats.frames > 0;
    if (stale) return;
    const w = Math.max(1, box.clientWidth);
    const h = Math.max(1, box.clientHeight);
    const top = Math.min(window.devicePixelRatio || 1, MAX_DPR, Math.sqrt(MAX_PIXELS / (w * h)));
    const dpr = Math.max(MIN_DPR, top * scale);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    shared.uDpr.value = dpr;
    shared.uRes.value.set(w * dpr, h * dpr);
    post.resize(w * dpr, h * dpr);
    aspect = w / h;
    stats.dpr = dpr;
    invalidate();
  }

  /** Кадры стабильно длинные — снижаем плотность. Возвращаем после долгого покоя, с каждым разом осторожнее. */
  function adapt(ms: number, quiet: boolean): void {
    const long = ms > 21 && ms < 200;
    slow = long ? slow + 1 : Math.max(0, slow - 2);
    calm = long ? 0 : calm + 1;
    if (quiet && slow > 45 && stats.dpr > MIN_DPR) {
      slow = 0;
      scale *= 0.86;
      patience *= 2;
      resize();
    } else if (quiet && calm > patience && scale < 1) {
      calm = 0;
      scale = Math.min(1, scale / 0.86);
      resize();
    }
  }

  function draw(now: number): void {
    raf = 0;
    if (dead || props.paused || !ready) return;
    const still = props.reducedMotion;
    const raw = last ? now - last : 16.7;
    last = now;
    const dt = Math.min(raw, 50) / 1000;
    if (!still) {
      time += dt;
      stats.delta = stats.delta ? stats.delta * 0.95 + raw * 0.05 : raw;
      // Смена плотности посреди перелёта сама была бы рывком.
      adapt(raw, rig.done >= 1 && (!panels.on || panels.full));
    }
    const t0 = performance.now();
    shared.uTime.value = still ? 0 : time;
    shared.uMotion.value = still ? 0 : 1;
    shared.uSoft.value = props.soft ? 1 : 0;
    const rate = rig.rate;
    for (const [i, id] of PROVIDERS.entries()) {
      const { index } = STATION[id];
      shared.uLit.value[index] = lit[i]!.to(props.cue.absent.includes(id) ? 0 : 1, dt, 7, still);
      shared.uTalk.value[index] = talk[i]!.to(props.cue.speaker === id ? 1 : 0, dt, rate, still);
    }
    stir *= Math.exp(-dt * 1.6);
    hall.stir(still ? 0 : crowd.to(stir, dt, 14));
    rig.update(dt, time, aspect, still);
    if (measure) { const m = rig.camera.matrixWorld.elements; stats.pose = [m[12]!, m[13]!, m[14]!, -m[8]!, -m[9]!, -m[10]!, rig.camera.fov]; }
    cast.update(dt, still, rig.camera, staged === cue && !panels.leaving ? rig.done : 0, panels.leaving);
    fx.update(dt, still, rig.camera, rig.done);
    const look = tone.to(lookFor(staged), dt, rate, still);
    const band = tape.to(staged.shot === 'objection' || fx.amount > 0 ? 0 : 1, dt, staged.shot === 'objection' ? 22 : rate, still);

    struck += dt;
    panels.update(dt);
    if (props.cue.shot === 'gavel') {
      // Без движения удар уже нарисован: слово приговора не ждёт.
      if (still) { panels.clear(); tell('strike'); tell('split'); }
      else if (struck !== Infinity && struck >= SPLIT_AFTER) {
        struck = Infinity;
        panels.start(props.cue.absent);
        tell('split');
      }
    }
    const views: View[] = [];
    if (!panels.full) views.push({ camera: rig.camera, focus: Math.max(2, rig.depth + look.deep), look, before: () => { fx.show(true); hall.ribbon(band); } });
    for (const [i, slot] of panels.slots.entries()) {
      const open = panels.open(i);
      const shape = open > 0 ? shapeOf(slot, open, aspect) : null;
      const cam = lenses[i]!;
      if (shape) views.push({ camera: cam, focus: 4.3, look: PANEL_LOOK, panel: shape, before: () => {
        // Лицо едет вместе со своей панелью, а не под ней.
        panelCamera(cam, slot.id, [slot.mid[0] + shape.shift[0], slot.mid[1] + shape.shift[1]], slot.zoom, panels.age, aspect, slot.side);
        cast.face(cam);
        fx.show(false);
        hall.ribbon(1);
      } });
    }
    const cover = panels.cover;
    gpu?.begin();
    post.render(scene, views, { look: blend(look, PANEL_LOOK, cover), sweep: rig.sweep.multiplyScalar(1 - Math.min(1, cover * 2)), time, still, soft: props.soft });
    gpu?.end();
    stats.gpu = gpu?.value ?? null;
    stats.frames++;
    stats.calls = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
    stats.cpu = stats.cpu * 0.95 + (performance.now() - t0) * 0.05;
    if (still) {
      last = 0;
      clearTimeout(retry);
      if (sprites.missing) retry = setTimeout(invalidate, 4200);
    } else invalidate();
  }

  function invalidate(): void {
    if (!dead && !raf && !props.paused && ready) raf = requestAnimationFrame(draw);
  }

  function follow(): void {
    clearTimeout(turnover);
    if (dead || !cue) return;
    const since = performance.now() - moved;
    if (since < CUT_MS) {
      turnover = setTimeout(follow, CUT_MS - since);
      return;
    }
    moved += since;
    const cut = props.reducedMotion || since < FLY_MS;
    rig.go(cue, cut);
    if (cut) panels.clear();
    staged = cue;
    fx.set(cue, true);
    if (cue.shot === 'objection') stir = 0.7;
    invalidate();
  }

  function set(next: StageProps): void {
    // Обработчик может быть новым на каждый рендер: он не мизансцена, но нужен самый свежий.
    props = { ...props, onBeat: next.onBeat };
    // Родитель перерисовывается чаще, чем меняется мизансцена: тот же смысл не должен стоить кадра.
    const now = JSON.stringify([next.cue, next.reducedMotion, next.soft, next.paused]);
    if (now === sign) return;
    sign = now;
    const woke = props.paused && !next.paused;
    const still = next.reducedMotion;
    props = next;
    if (next.paused) {
      cancelAnimationFrame(raf);
      raf = 0;
    } else {
      if (woke) last = 0;
      if (stale) resize();
      const c = next.cue;
      const fresh = !cue || c.key !== cue.key || c.shot !== cue.shot;
      const turned = fresh && cue !== null;
      if (fresh) { struck = Infinity; told = ''; panels.leave(); }
      cast.set(c, still);
      const waiting = cue !== null && staged !== cue;
      cue = c;
      if (turned) { follow(); void paint(c); }
      else if (!waiting) { staged = c; fx.set(c, fresh); }
      invalidate();
    }
  }

  const onAim = (e: PointerEvent) => rig.aim((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
  window.addEventListener('pointermove', onAim, { passive: true });
  const watch = new ResizeObserver(resize);
  watch.observe(box);
  set(first);
  resize();

  // Первый кадр — только когда шейдеры собраны, стена нарисована и герои на местах: ни рывков, ни пустых трибун.
  // Застрявший рисунок зал не держит.
  const wall = paint(first.cue);
  void Promise.all([renderer.compileAsync(scene, rig.camera), wall, Promise.race([cast.seat(), new Promise((r) => setTimeout(r, 1500))])]).then(async () => {
    if (dead) return;
    ready = true;
    // До этого кадра стояла плоская картинка с теми же героями: они уже здесь, вставать заново им незачем.
    cast.update(0, true, rig.camera, 1, false);
    invalidate();
    await cast.preload(first.cue.absent);
  });

  return {
    set,
    stats,
    dispose() {
      dead = true;
      cancelAnimationFrame(raf);
      clearTimeout(retry);
      clearTimeout(turnover);
      watch.disconnect();
      window.removeEventListener('pointermove', onAim);
      cast.dispose();
      fx.dispose();
      hall.dispose();
      post.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
