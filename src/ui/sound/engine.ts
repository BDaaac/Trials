// Звуковая машина: шины, короткие звуки из общего файла и музыка, по одной записи на сцену.
import BANK from './bank.json' with { type: 'json' };
import type { Mood } from './rules.ts';

type Track = Mood;
/** Дорожка, на которой живёт звук. Новый звук сменяет прежний на той же дорожке, поэтому каши нет. */
export type Lane = 'event' | 'gavel' | 'split' | 'ui' | 'hover' | 'voice';

const FX = BANK.fx as unknown as Record<string, [at: number, length: number, gain: number]>;
/** Запись играет с нуля до end, потом повторяется с start: на этом месте хвост уже сведён с началом. Всё кратно такту bar. */
const TRACKS = BANK.tracks as unknown as Record<Track, [start: number, end: number, bar: number]>;
/** Вступление с сильной доли, секунды подъёма. Спор врывается сразу, спокойствие приходит мягко. */
const RISE: Record<Track, number> = { title: 1.2, archive: 1.2, close: 0.3, inquiry: 0.25, hearing: 0.3, dispute: 0.04, trial: 0.3, repair: 0.3, hush: 1.2 };
/** Записи, которые всякий раз начинаются сначала. Остальные продолжаются с такта, на котором умолкли. */
const FRESH = new Set<Track>(['dispute', 'trial', 'hush', 'close']);
/** Уход короче этого слышен как обрыв. */
const LEAST = 0.9;
/** Возражение: музыка смолкает, удар звучит в тишине, и только потом вступает спор. */
const CUT = { fade: 0.35, rest: 1.05 };

/** Музыка за стеной и дыхание: срез верха, громкость, секунды. */
const VEIL = { open: [19000, 1, 1.5], hold: [1500, 0.55, 0.9], verdict: [420, 0.05, 0.8], read: [1100, 0.3, 1.6], pause: [620, 0.42, 0.6], aside: [2600, 0.65, 0.9] } as const;
export type Veil = keyof typeof VEIL;

/** Отзвук зала: уходящая тема растворяется в нём, а не обрывается. */
function hall(c: BaseAudioContext, sec = 3): AudioBuffer {
  const b = c.createBuffer(2, Math.floor(sec * c.sampleRate), c.sampleRate);
  let seed = 7;
  for (let k = 0; k < 2; k++) {
    const d = b.getChannelData(k);
    let dark = 0;
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 16807) % 2147483647;
      const t = i / c.sampleRate;
      // Верх гаснет раньше низа, как в большом зале
      dark += (seed / 1073741824 - 1 - dark) * (0.05 + 0.3 * Math.exp(-t * 3));
      d[i] = dark * Math.min(1, t / 0.03) * Math.exp((-6.9 * t) / sec);
    }
  }
  return b;
}

const url = (name: string) => `${import.meta.env.BASE_URL}audio/${name}.ogg`;

/** Экспоненциальный подход к цели с любого места: ни скачка, ни щелчка. sec: время, за которое пройдено 95 %. */
function glide(p: AudioParam, to: number, at: number, sec: number): void {
  p.cancelScheduledValues(at);
  p.setTargetAtTime(to, at, Math.max(0.004, sec / 3));
}

/** Запись в памяти занимает десятки мегабайт, поэтому молчащая выгружается. Обратно она приходит за доли секунды. */
const KEEP_MS = 15_000;

/** Звучащая запись. t0: когда началась по часам машины, from: с какого места. */
interface Voice { name: Track; node: AudioBufferSourceNode; tone: BiquadFilterNode; gain: GainNode; send: GainNode; t0: number; from: number }

/** Место записи после at секунд игры: повтор свёрнут. */
function fold(name: Track, at: number): number {
  const [start, end] = TRACKS[name];
  return at < end ? at : start + ((at - start) % (end - start));
}

/** Музыка. Темы вместе не звучат: прежняя доигрывает такт и тает в отзвуке, новая вступает на этой же доле. */
class Music {
  mood: Mood | null = null;
  #ctx: AudioContext;
  #out: AudioNode;
  #hall: ConvolverNode;
  #now: Voice | null = null;
  #heard = new Set<Voice>();
  #tapes = new Map<Track, { buffer: Promise<AudioBuffer>; idle: ReturnType<typeof setTimeout> | null }>();
  /** Такт, на котором запись умолкла. */
  #spot = new Map<Track, number>();
  constructor(ctx: AudioContext, out: AudioNode) {
    this.#ctx = ctx;
    this.#out = out;
    this.#hall = ctx.createConvolver();
    this.#hall.buffer = hall(ctx);
    this.#hall.connect(out);
  }

  /** cut: возражение, прежняя тема уходит сразу. restart: дело открыто заново, музыка начинается сначала. */
  set(mood: Mood | null, { cut = false, restart = false } = {}): void {
    if (mood === this.mood && !restart) return;
    this.mood = mood;
    const at = this.#leave(cut);
    if (restart) this.#spot.clear();
    for (const [name, tape] of this.#tapes) {
      if (name === mood) { if (tape.idle) clearTimeout(tape.idle); tape.idle = null; }
      else tape.idle ??= setTimeout(() => this.#tapes.delete(name), KEEP_MS);
    }
    if (mood) void this.#enter(mood, at);
  }

  async #enter(name: Track, at: number): Promise<void> {
    const c = this.#ctx;
    let tape = this.#tapes.get(name);
    if (!tape) this.#tapes.set(name, tape = { buffer: fetch(url(name)).then((r) => r.arrayBuffer()).then((raw) => c.decodeAudioData(raw)), idle: null });
    const buffer = await tape.buffer.catch((e: unknown) => { this.#tapes.delete(name); console.info('Музыка не загрузилась, заседание идёт без неё.', e); });
    // Пока запись грузилась, сцена могла смениться
    if (!buffer || this.mood !== name || this.#now) return;
    const [start, end] = TRACKS[name];
    const t0 = Math.max(at, c.currentTime + 0.04);
    const from = FRESH.has(name) ? 0 : this.#spot.get(name) ?? 0;
    const node = c.createBufferSource();
    node.buffer = buffer;
    node.loop = true;
    node.loopStart = start;
    node.loopEnd = end;
    const tone = c.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 19000;
    tone.Q.value = 0.5;
    const gain = c.createGain();
    gain.gain.setValueAtTime(0, c.currentTime);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(1, t0 + RISE[name]);
    const send = c.createGain();
    send.gain.value = 0;
    node.connect(tone).connect(gain);
    gain.connect(this.#out);
    gain.connect(send).connect(this.#hall);
    node.start(t0, from);
    const voice = this.#now = { name, node, tone, gain, send, t0, from };
    this.#heard.add(voice);
    node.onended = () => { gain.disconnect(); send.disconnect(); this.#heard.delete(voice); };
  }

  /** Уводит тему и отвечает, когда вступать следующей. */
  #leave(cut: boolean): number {
    const v = this.#now;
    const t = this.#ctx.currentTime;
    if (!v) return t;
    this.#now = null;
    // Новая тема ещё не успела начаться: её просто нет, а место вступления остаётся
    if (v.t0 > t) { v.node.stop(); return cut ? t + CUT.rest : v.t0; }
    const bar = TRACKS[v.name][2];
    const at = fold(v.name, v.from + t - v.t0);
    let left = bar - (at % bar);
    if (left < LEAST) left += bar / 2;
    if (left < LEAST) left += bar / 2;
    const end = t + (cut ? CUT.fade : left);
    this.#spot.set(v.name, fold(v.name, Math.round((at + end - t) / bar) * bar));
    v.gain.gain.cancelAndHoldAtTime(t);
    // Спад по косинусу: до самого конца такта тема слышна, а не проваливается раньше новой
    const from = v.gain.gain.value;
    for (let k = 1; k <= 12; k++) v.gain.gain.linearRampToValueAtTime(k === 12 ? 0 : from * Math.cos((k / 12) * (Math.PI / 2)), t + ((end - t) * k) / 12);
    v.tone.frequency.setValueAtTime(12000, t);
    v.tone.frequency.exponentialRampToValueAtTime(cut ? 1200 : 1600, end);
    v.send.gain.setTargetAtTime(0.9, t, 0.1);
    v.node.stop(end + 0.05);
    return cut ? t + CUT.rest : end;
  }

  /** Что слышно прямо сейчас и насколько громко. */
  levels(): Partial<Record<Track, number>> {
    const out: Partial<Record<Track, number>> = {};
    for (const v of this.#heard) out[v.name] = Math.max(out[v.name] ?? 0, v.gain.gain.value);
    return out;
  }
}

export interface PlayOptions { gain?: number; rate?: number; pan?: number; at?: number; lane?: Lane; soft?: boolean }

export class Engine {
  readonly ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
  readonly music: Music;
  /** Последний узел перед устройством: отсюда берут запись проверки. */
  readonly out: GainNode;
  #fx: GainNode;
  #musicVolume: GainNode;
  #veil: BiquadFilterNode;
  #veiled: Veil = 'open';
  #veilGain: GainNode;
  #duck: GainNode;
  #softer: BiquadFilterNode;
  #bank: AudioBuffer | null = null;
  #lanes = new Map<Lane, { node: AudioBufferSourceNode; gain: GainNode }>();
  #awake = false;
  #sleep: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const c = this.ctx;
    this.out = c.createGain();
    this.out.gain.value = 0;
    // Предохранитель на случай совпавших ударов. Подъём, который компрессор добавляет сам, снят следующим узлом
    const guard = c.createDynamicsCompressor();
    guard.threshold.value = -4;
    guard.knee.value = 3;
    guard.ratio.value = 20;
    guard.attack.value = 0.002;
    guard.release.value = 0.12;
    const trim = c.createGain();
    trim.gain.value = 0.76;
    guard.connect(trim).connect(this.out).connect(c.destination);
    this.#fx = c.createGain();
    this.#fx.connect(guard);
    this.#softer = c.createBiquadFilter();
    this.#softer.type = 'lowpass';
    this.#softer.frequency.value = 3200;
    this.#softer.connect(this.#fx);
    this.#musicVolume = c.createGain();
    this.#musicVolume.connect(guard);
    this.#duck = c.createGain();
    this.#duck.connect(this.#musicVolume);
    this.#veilGain = c.createGain();
    this.#veilGain.connect(this.#duck);
    this.#veil = c.createBiquadFilter();
    this.#veil.type = 'lowpass';
    this.#veil.frequency.value = 19000;
    this.#veil.Q.value = 0.5;
    this.#veil.connect(this.#veilGain);
    this.music = new Music(c, this.#veil);
    void fetch(url('fx')).then((r) => r.arrayBuffer()).then((b) => c.decodeAudioData(b)).then((b) => { this.#bank = b; })
      .catch((e: unknown) => console.info('Звуки не загрузились, показ идёт без них.', e));
  }

  volumes(fx: number, music: number): void {
    const t = this.ctx.currentTime;
    glide(this.#fx.gain, fx, t, 0.08);
    glide(this.#musicVolume.gain, music, t, 0.3);
  }

  /** Скрытое окно и выключенный звук: быстро затихнуть и остановить весь расчёт. */
  wake(on: boolean): void {
    if (on === this.#awake) return;
    this.#awake = on;
    if (this.#sleep) clearTimeout(this.#sleep);
    this.#sleep = null;
    if (on) {
      void this.ctx.resume();
      glide(this.out.gain, 1, this.ctx.currentTime, 0.25);
    } else {
      glide(this.out.gain, 0, this.ctx.currentTime, 0.1);
      this.#sleep = setTimeout(() => void this.ctx.suspend(), 220);
    }
  }

  /** Музыка отступает: пауза, чтение улики, итог опыта, приговор. Сама тема при этом идёт дальше. */
  veil(to: Veil): void {
    if (to === this.#veiled) return;
    this.#veiled = to;
    const t = this.ctx.currentTime;
    const [cut, gain, sec] = VEIL[to];
    glide(this.#veil.frequency, cut, t, sec);
    glide(this.#veilGain.gain, gain, t, sec);
  }

  /** Музыка уступает удару: to во столько раз тише, hold секунд. Возвращается не спеша, чтобы не качало. */
  duck(to: number, hold: number): void {
    const t = this.ctx.currentTime;
    const g = this.#duck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(to, t, 0.06);
    g.setTargetAtTime(1, t + hold, 0.6);
  }

  get ready(): boolean {
    return !!this.#bank;
  }

  play(name: string, { gain = 1, rate = 1, pan = 0, at = 0, lane = 'event', soft = false }: PlayOptions = {}): boolean {
    const place = FX[name];
    if (!this.#bank || !place) return false;
    const c = this.ctx;
    const t = c.currentTime + at;
    this.hush(lane, 0.05);
    const node = c.createBufferSource();
    node.buffer = this.#bank;
    node.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = place[2] * gain;
    let tail: AudioNode = g;
    if (pan) {
      const p = c.createStereoPanner();
      p.pan.value = pan;
      tail = g.connect(p);
    }
    node.connect(g);
    tail.connect(soft ? this.#softer : this.#fx);
    node.start(t, place[0], place[1]);
    const voice = { node, gain: g };
    this.#lanes.set(lane, voice);
    node.onended = () => {
      tail.disconnect();
      if (this.#lanes.get(lane) === voice) this.#lanes.delete(lane);
    };
    return true;
  }

  /** Гасит звук дорожки без щелчка. */
  hush(lane: Lane, sec: number): void {
    const v = this.#lanes.get(lane);
    if (!v) return;
    this.#lanes.delete(lane);
    const t = this.ctx.currentTime;
    glide(v.gain.gain, 0, t, sec);
    v.node.stop(t + sec * 2.2);
  }
}

