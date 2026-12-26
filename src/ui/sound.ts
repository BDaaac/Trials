// Звук заседания. Звучит только показанное событие журнала, перемотка и пауза молчат.
// Что звучит, решает sound/rules.ts, как звучит — sound/engine.ts, сами записи собирает tools/audio/build.py.
import type { CourtEvent } from '../core/events.ts';
import { api } from './api.ts';
import { beatMs, type PlayerState } from './player.ts';
import { Engine, type Veil } from './sound/engine.ts';
import { breathAt, moodAt, soundOf, trioAt, verdictPlan, type Mood } from './sound/rules.ts';
import { getApp, player, type Route } from './store.ts';

/** Моменты приговора, о которых сообщает сцена. */
export type SceneBeat = 'strike' | 'split';

let engine: Engine | null = null;
/** Последние события звука: их читает проверка tools/audio/probe.mjs. */
const log: { t: number; name: string; seq: number }[] = [];
const note = (name: string, seq = 0) => { log.push({ t: performance.now(), name, seq }); if (log.length > 400) log.shift(); };

const isHall = (r: Route) => r === 'court' || r === 'arena';
const systemStill = matchMedia('(prefers-reduced-motion: reduce)');
const still = () => { const { motion } = getApp().settings; return motion === 'reduced' || (motion === 'system' && systemStill.matches); };
/** Мягкий режим и снижение движения: удары без резкого верха и тише. */
const gentle = () => still() || getApp().settings.softFlash;
const audible = () => !!engine && getApp().settings.sound && !getApp().hostHidden && !document.hidden;

function strike(name: string, seq: number, gain = 1, lane: 'event' | 'gavel' | 'split' = 'event'): void {
  const soft = gentle();
  if (engine!.play(name, { gain: soft ? gain * 0.6 : gain, soft, lane })) note(name, seq);
}

// ——— Приговор ———

/** Приговор, который показан и ещё не отзвучал. */
let verdict: { e: CourtEvent; at: number; plan: ReturnType<typeof verdictPlan>; struck: boolean; split: boolean; timers: ReturnType<typeof setTimeout>[] } | null = null;
/** Сцена хотя бы раз сообщила свой момент: дальше таймеры только страхуют её. */
let wired = false;
const GRACE_MS = 900;

function dropVerdict(): void {
  verdict?.timers.forEach(clearTimeout);
  verdict = null;
}

function openVerdict(e: CourtEvent, hold: number, trio: boolean): void {
  dropVerdict();
  const plan = verdictPlan(hold, still(), trio);
  const v: NonNullable<typeof verdict> = { e, at: performance.now(), plan, struck: false, split: false, timers: [] };
  verdict = v;
  const wait = wired && !still() ? GRACE_MS : 0;
  v.timers.push(setTimeout(() => fall('strike'), plan.strike + wait));
  if (plan.split !== null) v.timers.push(setTimeout(() => fall('split'), plan.split + wait));
}

function fall(beat: SceneBeat): void {
  if (!verdict || !audible()) return;
  const { e } = verdict;
  if (beat === 'strike' && !verdict.struck) {
    verdict.struck = true;
    strike('gavel', e.seq, 1, 'gavel');
  } else if (beat === 'split' && !verdict.split && verdict.plan.split !== null && !still()) {
    verdict.split = true;
    strike('crack', e.seq, 0.8, 'split');
  }
}

/**
 * Для сцены: <Stage onBeat={soundBeat} …/>. key — ключ мизансцены (Cue.key), в конце которого номер события.
 * Удар звучит один раз: либо по сигналу сцены, либо по запасному таймеру. Чужой или перемотанный ключ молчит.
 */
export function soundBeat(beat: SceneBeat, key: string): void {
  wired = true;
  if (verdict && String(key).split(':').at(-1) === String(verdict.e.seq)) fall(beat);
}

// ——— События журнала ———

const DUCK: Record<string, [to: number, hold: number]> = { objection: [0.45, 0.7], claim: [0.7, 0.4], open: [0.6, 1.2], failed: [0.6, 0.6] };
/** Чаще этого два события не звучат: журнал в эфире приходит пачками. */
const GAP_MS = 120;
let lastAt = -GAP_MS;

function sound(e: CourtEvent, index: number, s: PlayerState): void {
  const events = getApp().file!.events;
  const mood = moodAt(events, index);
  // Затишье приходит само, если ожидание затянулось (tick). Сразу только на остановке дела
  if (mood !== 'hush' || e.type === 'CASE_PAUSED' || e.type === 'CASE_STOPPED') music(mood, { cut: e.type === 'OBJECTION', restart: e.type === 'CASE_OPENED' });
  if (e.type === 'VERDICT') openVerdict(e, beatMs(e) / s.rate, getApp().route === 'court' && trioAt(events, index));
  else dropVerdict();
  engine!.veil(veilNow());
  if (e.type === 'VERDICT') return;
  const now = performance.now();
  const name = soundOf(e);
  if (!name || now - lastAt < GAP_MS) return;
  lastAt = now;
  const d = DUCK[name];
  if (d) engine!.duck(d[0], d[1] / s.rate);
  // На быстром показе звуков больше, поэтому каждый тише
  strike(name, e.seq, s.rate === 4 ? 0.6 : s.rate === 2 ? 0.8 : 1);
}

let prev: PlayerState = player.state;
/** Когда сменился экран: пауза и пуск из-за перехода не звучат. */
let routeAt = -1e9;
let route: Route = getApp().route;

function onPlayer(): void {
  const s = player.state;
  const p = prev;
  prev = s;
  const { file } = getApp();
  if (s === p || !file || !audible() || !isHall(getApp().route)) return;
  const total = file.events.length;
  // Показ дела с первого события: молоток открывает заседание
  if (s.playing && !p.playing && s.shown === 1 && total > 1 && performance.now() - s.beatAt < 60) return sound(file.events[0]!, 1, s);
  if (s.playing !== p.playing) {
    if (!s.playing) quiet(0.15);
    if (s.shown < total && performance.now() - routeAt > 900) strike(s.playing ? 'resume' : 'pause', 0);
    return;
  }
  if (s.shown === p.shown) return;
  // Само собой событие сменяется, только когда прошлое отстояло своё. Всё остальное перемотка
  const last = file.events[p.shown - 1];
  const natural = s.playing && s.shown > p.shown && s.live === p.live
    && (s.live || (performance.now() - p.beatAt) * p.rate >= (last ? beatMs(last) : 0) - 25);
  const e = file.events[s.shown - 1];
  if (natural && e) sound(e, s.shown, s);
  else quiet(0.12);
}

/** Перемотка и пауза обрывают начатое, но без щелчка. */
function quiet(fade: number): void {
  dropVerdict();
  for (const lane of ['event', 'gavel', 'split', 'voice'] as const) engine?.hush(lane, fade);
}

// ——— Музыка ———

/** Короткое ожидание тему не меняет. */
const HUSH_MS = 7000;
let wish: Mood | null = null;
let wishAt = 0;
function music(mood: Mood | null, how?: { cut?: boolean; restart?: boolean }): void {
  wish = mood;
  engine!.music.set(mood, how);
}

/** Экраны, где читают улику: музыка сцены идёт дальше, только тише. */
const PLAIN = new Set<Route>(['title', 'cast', 'new', 'archive', 'summary', 'verdict']);
/** Тишина держится на удар и раскол, потом музыка тихо возвращается под чтение приговора, а если ход встал, то целиком. */
const REST_MS = { hush: 3200, read: 12000 };

function veilNow(): Veil {
  if (PLAIN.has(route)) return 'open';
  if (!isHall(route)) return 'aside';
  const { file } = getApp();
  const { shown, playing } = player.state;
  if (!file) return 'open';
  if (!playing && shown < file.events.length) return 'pause';
  const breath = breathAt(file.events[shown - 1]);
  if (breath !== 'verdict') return breath;
  // На перемотанном приговоре удара нет, значит, и замирать не перед чем
  const since = verdict ? performance.now() - verdict.at : Infinity;
  return since < REST_MS.hush ? 'verdict' : since < REST_MS.read ? 'read' : 'open';
}

/** Музыка экрана. undefined: оставить ту, что играет. */
function moodNow(): Mood | null | undefined {
  const { file, settings } = getApp();
  if (!settings.music || settings.musicVolume <= 0) return null;
  const done = file?.summary.status === 'done';
  switch (route) {
    case 'title': return 'title';
    case 'cast': case 'new': case 'archive': return 'archive';
    case 'settings': case 'providers': return engine!.music.mood ? undefined : 'title';
    case 'court': case 'arena': return file ? moodAt(file.events, player.state.shown) : 'title';
    default: {
      if (done && (route === 'summary' || route === 'verdict')) return 'close';
      // Улика, исправление и незаконченный итог: музыка сцены остаётся
      const now = engine!.music.mood;
      return now && now !== 'title' && now !== 'archive' ? undefined : done ? 'close' : 'inquiry';
    }
  }
}

// ——— Печать реплик ———

let typed = 0;
let blipAt = 0;
/** Голос идёт за настоящей печатью: сколько букв на экране, столько и озвучено. Дописали сразу — тихо. */
function onType(now: number): void {
  const line = document.querySelector('.speech__rest')?.parentElement?.firstChild;
  const n = line?.nodeType === Node.TEXT_NODE ? line.textContent!.length : 0;
  const fresh = n > typed;
  typed = n;
  if (!fresh || now - blipAt < 84 || !player.state.playing) return;
  const ch = line!.textContent![n - 1]!;
  if (!/[\p{L}\p{N}]/u.test(ch)) return;
  const e = getApp().file?.events[player.state.shown - 1];
  if (!e) return;
  blipAt = now;
  // Высота зависит от буквы: одна реплика всегда звучит одинаково
  const code = ch.toLowerCase().codePointAt(0)!;
  engine!.play(`voice-${e.actor}-${code % 3}`, { lane: 'voice', pan: { claude: -0.25, codex: 0.25, agy: 0.1 }[e.actor as string] ?? 0 });
}

// ——— Общий такт ———

function tick(): void {
  if (!engine) return;
  const { settings } = getApp();
  const on = audible();
  engine.wake(on);
  if (route !== getApp().route) {
    const from = route;
    route = getApp().route;
    routeAt = performance.now();
    if (on && !still() && !(isHall(from) && isHall(route)) && engine.play('wipe', { lane: 'ui' })) note('wipe');
    if (!isHall(route)) quiet(0.3);
  }
  if (!on) return;
  engine.volumes(settings.volume, settings.musicVolume);
  const now = performance.now();
  const mood = moodNow();
  if (mood !== undefined && mood !== wish) { wish = mood; wishAt = now; }
  // Удержанная стрелка меняет сцену десять раз в секунду: ждём, пока место устоится
  if (wish !== engine.music.mood && now - wishAt > (wish === 'hush' ? HUSH_MS : 450)) music(wish);
  engine.veil(veilNow());
}

let typing = 0;
function watchTyping(): void {
  cancelAnimationFrame(typing);
  const step = (now: number) => {
    if (route === 'court' && audible()) onType(now);
    typing = requestAnimationFrame(step);
  };
  typing = requestAnimationFrame(step);
}

// ——— Кнопки ———

const PRESS = 'button, [role=tab], a[href], summary';
function onClick(ev: MouseEvent): void {
  const el = (ev.target as Element).closest?.(PRESS);
  queueMicrotask(tick);
  // Пауза и пуск звучат сами
  if (!el || !audible() || el.matches('.deck__play')) return;
  const off = el.getAttribute('aria-disabled') === 'true';
  engine!.play(off ? 'dull' : el.matches('.btn--lg, .btn--xl') ? 'main' : 'press', { lane: 'ui', soft: gentle() });
}
function onChange(ev: Event): void {
  if (audible() && (ev.target as Element).matches?.('[type=checkbox], [type=radio], select')) engine!.play('switch', { lane: 'ui' });
}
let over: Element | null = null;
let overAt = 0;
function onOver(ev: PointerEvent): void {
  const el = (ev.target as Element).closest?.('button, [role=tab], a[href], .toggle, .radio__opt, .check') ?? null;
  if (el === over) return;
  over = el;
  const now = performance.now();
  if (!el || ev.pointerType !== 'mouse' || now - overAt < 70 || !audible() || el.matches(':disabled, [aria-disabled=true]')) return;
  overAt = now;
  engine!.play('hover', { lane: 'hover' });
}

export function startSound(): void {
  // Браузер разрешает звук только после первого действия человека, до него машины просто нет.
  const begin = () => {
    if (!engine) {
      engine = new Engine();
      watchTyping();
      setInterval(tick, 80);
    }
    if (engine.ctx.state === 'suspended' && audible()) void engine.ctx.resume();
    tick();
    if (engine.ctx.state === 'running') for (const t of ['pointerdown', 'keydown'] as const) removeEventListener(t, begin, true);
  };
  for (const t of ['pointerdown', 'keydown'] as const) addEventListener(t, begin, true);
  addEventListener('click', onClick);
  addEventListener('change', onChange);
  addEventListener('pointerover', onOver);
  document.addEventListener('visibilitychange', tick);
  api.onHostHidden(() => queueMicrotask(tick));
  player.subscribe(onPlayer);
  Object.assign(window, {
    soundBeat,
    soundNow: () => engine && { mood: engine.music.mood, levels: engine.music.levels(), ctx: engine.ctx, out: engine.out, ready: engine.ready, log: [...log] },
  });
}
