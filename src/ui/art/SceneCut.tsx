import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Line } from '../../shared/view.ts';
import { useReducedMotion } from '../kit/motion.ts';
import { player, useApp, usePlayer } from '../store.ts';
import { Fit } from './ArtBack.tsx';
import { aheadOf, SCENE_MS, scenesOf } from './moments.ts';
import { hold, ready } from './shelf.ts';
import './ArtBack.css';

const NONE: never[] = [];
/** Реплика сменилась быстрее: это прокрутка, а не показ. */
const CALM_MS = 700;
/** Рисунок не успел загрузиться: поздний показ хуже, чем никакого. */
const LATE_MS = 500;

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
  const seen = useRef({ seq, at: -Infinity });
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

/** Полнокадровый рисунок между сценой и надписями: реплика внизу остаётся поверх. */
export const SceneCut = ({ show, onEnd }: { show: Show; onEnd: () => void }) => (
  <div className="cut" aria-hidden="true" style={{ '--life': `${SCENE_MS}ms` } as CSSProperties} onAnimationEnd={(e) => e.animationName === 'cut-life' && onEnd()}>
    <Fit path={show.path} onError={onEnd} />
  </div>
);
