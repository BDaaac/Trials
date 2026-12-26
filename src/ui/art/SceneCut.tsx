import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Line } from '../../shared/view.ts';
import type { Told } from '../hud/exhibits.ts';
import { useReducedMotion } from '../kit/motion.ts';
import { player, useApp, usePlayer } from '../store.ts';
import { Fit } from './ArtBack.tsx';
import { aheadOf, SCENE_MS, scenesOf } from './moments.ts';
import { ART } from './manifest.ts';
import { hold, ready } from './shelf.ts';
import './ArtBack.css';

const NONE: never[] = [];
/** Реплика сменилась быстрее: это прокрутка, а не показ. */
const CALM_MS = 700;
/** Рисунок не успел загрузиться: поздний показ хуже, чем никакого. */
const LATE_MS = 500;
/** Первый кадр дела: повтор только что начался, а не открыт с середины. */
const FRESH_MS = 600;

/** Рисунки ближайших реплик. Имена героев уходят в сцену, картинки ждут на полке. */
export function useAhead(): string[] {
  const events = useApp().file?.events ?? NONE;
  const { shown } = usePlayer();
  const scenes = useMemo(() => scenesOf(events), [events]);
  const next = useMemo(() => aheadOf(events, shown, scenes), [events, shown, scenes]);
  useLayoutEffect(() => hold('hall', next.pictures), [next]);
  useLayoutEffect(() => () => hold('hall', NONE), []);
  return next.cast;
}

interface Show { seq: number; path: string }

/** Рисунок события, пока он на экране. Только шаг вперёд на одну реплику при обычной скорости; возврат на экран ничего не показывает. */
export function useSceneCut(lines: readonly Line[]): [Show | null, () => void] {
  const events = useApp().file?.events ?? NONE;
  const scenes = useMemo(() => scenesOf(events), [events]);
  const reduced = useReducedMotion();
  const [show, setShow] = useState<Show | null>(null);
  const line = lines.at(-1);
  const seq = line?.seq ?? 0;
  // Открытие дела — тоже событие: если показ только начался, первая реплика ещё не видена
  const seen = useRef({ seq: lines.length === 1 && player.state.playing && performance.now() - player.state.beatAt < FRESH_MS ? 0 : seq, at: -Infinity });
  useLayoutEffect(() => {
    const was = seen.current;
    if (seq === was.seq) return;
    const now = performance.now();
    seen.current = { seq, at: now };
    setShow(null);
    const step = (lines.at(-2)?.seq ?? 0) === was.seq;
    const { rate, live, shown } = player.state;
    const hurry = rate > 1 || (live && events.length - shown > 12);
    const path = scenes.get(seq);
    if (!path || !step || hurry || reduced || now - was.at < CALM_MS) return;
    void ready(path).then((ok) => {
      if (ok && seen.current.seq === seq && performance.now() - now < LATE_MS) setShow({ seq, path });
    });
  }, [seq, reduced]);
  return [show, () => setShow(null)];
}

/** С какой стороны рисунка нет героя: туда встают цитаты спора. null: герой посередине, места нет. */
export function freeSide(path: string): 'left' | 'right' | null {
  const x = ART[path]?.focus?.[0] ?? 0.5;
  return x >= 0.62 ? 'left' : x <= 0.38 ? 'right' : null;
}

/** Номер улики в углу рисунка. */
export const EvidenceNo = ({ n }: { n: string | null }) => (n ? <p className="evno">Улика {n}</p> : null);

/**
 * Полнокадровый рисунок между сценой и надписями: реплика внизу остаётся поверх. told: исход опыта крупно, вместо реплики.
 * Пауза держит рисунок на экране; кадр, открытый шагом на паузе, играет как обычно.
 */
export function SceneCut({ show, evidence, told, onEnd }: { show: Show; evidence: string | null; told: Told | null; onEnd: () => void }) {
  const { playing } = usePlayer();
  const [ran] = useState(playing);
  return (
    <div className={`cut ${told ? `cut--told cut--${told.tone}` : ''} ${ran && !playing ? 'is-held' : ''}`} aria-hidden="true" style={{ '--life': `${SCENE_MS}ms` } as CSSProperties}
      onAnimationEnd={(e) => e.animationName === 'cut-life' && onEnd()}>
      <Fit path={show.path} at={[0.5, 0.5]} onError={onEnd} />
      <EvidenceNo n={evidence} />
      {told && <p className={`told told--${told.tone}`}><b>{told.word}</b><span>{told.detail}{told.got && <em>{told.got}</em>}</span></p>}
    </div>
  );
}
