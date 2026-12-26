// Проигрыватель: курсор по событиям журнала. Не знает ни о сцене, ни о том, идёт ли дело вживую.
import { isMisquote, type CourtEvent } from '../core/events.ts';
import { buildView } from '../shared/view.ts';

export interface PlayerState {
  /** Сколько событий уже показано. Экран строится из events.slice(0, shown). */
  shown: number;
  playing: boolean;
  rate: 1 | 2 | 4;
  /** Показ следует за эфиром: новые события включаются сами. */
  live: boolean;
  /** performance.now() начала текущего бита. */
  beatAt: number;
}

const QUICK = new Set(['ACTIVITY', 'ATTEMPT_STARTED', 'QUOTA', 'PROVIDER_STATUS', 'BASELINE']);
/** Печать идёт 24 мс на знак (hud/Speech.tsx): даже очень длинный текст обязан допечататься. */
const typed = (n: number) => 900 + n * 24;
/** События с полнокадровым рисунком: он идёт 1,9 с и не должен обрываться следующей репликой. */
const STAGED = new Set(['CASE_OPENED', 'TEST_STARTED', 'PATCH_VERIFIED', 'CASE_PAUSED', 'PROVIDER_WAIVED']);
const isStaged = (e: CourtEvent) => (STAGED.has(e.type) && e.data.phase !== 'suite' && e.data.phase !== 'after') || !!e.key?.startsWith('note:probe:') || isMisquote(e);
const SPOKEN = new Set(['CLAIM', 'OBJECTION', 'SUPPORT', 'CONCESSION', 'PATCH_REVIEWED']);

const beats = new WeakMap<CourtEvent, number>();

/** Сколько держать событие на экране. Зависит только от события, поэтому повтор всегда одинаков и считается один раз. */
export function beatMs(e: CourtEvent): number {
  let ms = beats.get(e);
  if (ms === undefined) beats.set(e, (ms = measure(e)));
  return ms;
}

function measure(e: CourtEvent): number {
  if (QUICK.has(e.type)) return 0;
  const line = buildView([e]).lines.at(-1);
  const n = line?.text.length ?? 0;
  const clash = line?.kind === 'objection' && !line.weak ? 720 : 0;
  if (SPOKEN.has(e.type)) return Math.max(typed(n) + clash, Math.min(9000, 1800 + clash + n * 42));
  // Молоток, панели, слово по буквам и чтение причины: слово самое позднее на 2,8 с, см. hud/ruling.ts.
  if (e.type === 'VERDICT') return Math.max(5400, Math.min(9000, 3400 + (Array.isArray(e.data.reasons) ? e.data.reasons.join(' ').length : 0) * 42));
  // Короткая служебная строка держится недолго, рассказ участника — по длине.
  return Math.max(isStaged(e) ? 2400 : e.type === 'TEST_FINISHED' ? 2600 : 1300, typed(n) - 400, Math.min(9000, 500 + n * 36));
}

export class Player {
  state: PlayerState = { shown: 0, playing: false, rate: 1, live: false, beatAt: 0 };
  #events: readonly CourtEvent[] = [];
  #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setTimeout> | null = null;
  #rest = 0;

  subscribe = (cb: () => void) => {
    this.#listeners.add(cb);
    return () => void this.#listeners.delete(cb);
  };
  get = () => this.state;

  /** Загружает дело. from: сколько событий показать сразу. */
  load(events: readonly CourtEvent[], from: number, live: boolean): void {
    this.#events = events;
    this.#stopTimer();
    this.#set({ shown: Math.min(from, events.length), live, playing: live, beatAt: performance.now() });
    this.#rest = this.#beat();
    this.#schedule();
  }

  /** Журнал вырос. На паузе курсор не двигается. */
  grow(events: readonly CourtEvent[]): void {
    this.#events = events;
    // Последняя реплика уже могла отзвучать, пока эфир молчал.
    if (this.state.playing && !this.#timer) this.#schedule(this.#left());
  }

  play(): void {
    if (this.state.shown >= this.#events.length && !this.state.live) {
      this.#set({ shown: Math.min(1, this.#events.length) });
      this.#rest = this.#beat();
    }
    this.#set({ playing: true, beatAt: performance.now() - (this.#beat() - this.#rest) / this.state.rate });
    this.#schedule(this.#rest);
  }

  pause(): void {
    if (this.state.playing) this.#rest = this.#left();
    this.#stopTimer();
    this.#set({ playing: false, live: false });
  }

  toggle = (): void => (this.state.playing ? this.pause() : this.play());

  /** К эфиру: показать последнее событие и следовать за журналом. */
  toLive(): void {
    this.#set({ shown: this.#events.length, live: true, playing: true, beatAt: performance.now() });
    this.#schedule();
  }

  next(): void {
    this.seek(this.#nextVisible(this.state.shown));
  }

  prev(): void {
    let i = this.state.shown - 1;
    while (i > 1 && beatMs(this.#events[i - 1]!) === 0) i--;
    this.seek(Math.max(1, i));
  }

  /** Показать дело ровно до события номер shown. */
  seek(shown: number): void {
    this.#set({ shown: Math.max(0, Math.min(shown, this.#events.length)), live: false, beatAt: performance.now() });
    this.#rest = this.#beat();
    if (this.state.playing) this.#schedule();
  }

  setRate(rate: 1 | 2 | 4): void {
    const left = this.#left();
    this.#set({ rate, ...(this.state.playing ? { beatAt: performance.now() - (this.#beat() - left) / rate } : {}) });
    if (this.state.playing) this.#schedule(left);
  }

  /** Во сколько раз показ сейчас быстрее обычного. Эфир ушёл далеко вперёд: догоняем, но реплики не пропускаем. */
  pace(): number {
    return this.state.rate * (this.state.live && this.#events.length - this.state.shown > 12 ? 3 : 1);
  }

  dispose(): void {
    this.#stopTimer();
  }

  /** Сколько осталось показывать текущее событие при обычной скорости. */
  #left(): number {
    return Math.max(0, this.#beat() - (performance.now() - this.state.beatAt) * this.state.rate);
  }

  #beat(): number {
    const e = this.#events[this.state.shown - 1];
    return e ? beatMs(e) : 0;
  }

  #nextVisible(from: number): number {
    let i = from + 1;
    while (i < this.#events.length && beatMs(this.#events[i - 1]!) === 0) i++;
    return i;
  }

  #schedule(left = this.#beat()): void {
    this.#stopTimer();
    if (!this.state.playing) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (this.state.shown >= this.#events.length) {
        if (!this.state.live) this.#set({ playing: false });
        return;
      }
      this.#set({ shown: this.#nextVisible(this.state.shown), beatAt: performance.now() });
      this.#schedule();
    }, left / this.pace());
  }

  #stopTimer(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #set(p: Partial<PlayerState>): void {
    this.state = { ...this.state, ...p };
    for (const l of this.#listeners) l();
  }
}
