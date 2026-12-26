// Договор сцены с остальным интерфейсом. Сцена получает готовую мизансцену и ничего не знает о журнале.
import type { Actor, ProviderId } from '../../core/events.ts';
import type { Pose } from '../../shared/view.ts';

export type Shot =
  | 'arena'      // общий план зала, экран 07
  | 'speaker'    // говорящий крупно, экран 08
  | 'duel'       // обвинитель и отвечающий в кадре вместе
  | 'objection'  // резкий наезд, экран 09
  | 'judge'      // ворон на возвышении
  | 'gavel'      // удар молотка: только после записанного вердикта
  | 'title';     // медленный облёт пустого зала

export interface Cue {
  /** Меняется вместе с событием журнала (seq). Новый ключ запускает переход камеры. */
  key: string;
  shot: Shot;
  speaker: Actor | null;
  /** Второй участник кадра duel. */
  against: ProviderId | null;
  poses: Record<ProviderId, Pose>;
  /** Кого нет на месте: трибуна пуста, табличка погашена. */
  absent: ProviderId[];
  /** Файл рисунка каждого героя и судьи: вариант позы выбран заранее, см. art/pick.ts. */
  art?: Record<ProviderId, string>;
  judge?: string;
  /** Рисунки ближайших реплик: их держим в памяти, остальные отпускаем. */
  soon?: readonly string[];
}

export interface StageProps {
  cue: Cue;
  /** Мгновенная камера, никакого дыхания, параллакса и тряски. */
  reducedMotion: boolean;
  /** Мягкий режим: без резких контрастных вспышек света. */
  soft: boolean;
  /** Окно скрыто: рендер останавливается полностью. */
  paused: boolean;
  /** Удар молотка и начало въезда панелей. По одному разу на показ реплики; key — это cue.key. */
  onBeat?: (beat: 'strike' | 'split', key: string) => void;
}
