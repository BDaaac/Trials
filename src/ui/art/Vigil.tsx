import { useEffect, useId, useState, type ReactNode } from 'react';
import { useReducedMotion } from '../kit/motion.ts';
import { Fit, Whole } from './ArtBack.tsx';
import { ART } from './manifest.ts';
import { hold, ready } from './shelf.ts';

/** После ухода картина ещё столько видна, пока гаснет. Совпадает с --m-camera. */
const LEAVE_MS = 480;

/** Ожидание: одна картина растворяется в другой. Прежняя лежит под новой, пока та не проявится, поэтому пустого кадра нет. */
export function Vigil({ path, at, fallback = null, className = '' }: { path: string | null; at?: readonly [number, number]; fallback?: ReactNode; className?: string }) {
  const owner = useId();
  const still = useReducedMotion();
  const [layers, setLayers] = useState<readonly string[]>([]);
  const [gone, setGone] = useState(false);
  const top = layers.at(-1);

  useEffect(() => {
    if (!path) {
      setGone(true);
      const t = setTimeout(() => setLayers([]), still ? 0 : LEAVE_MS);
      return () => clearTimeout(t);
    }
    let live = true;
    void ready(path).then((ok) => {
      if (!live || !ok) return;
      setGone(false);
      setLayers((old) => (old.at(-1) === path ? old : still || !old.length ? [path] : [old.at(-1)!, path]));
    });
    return () => { live = false; };
  }, [path, still]);
  useEffect(() => hold(owner, [...new Set([...layers, ...(path ? [path] : [])])]), [layers, path, owner]);
  useEffect(() => () => hold(owner, []), [owner]);

  const lost = (p: string) => setLayers(top === p ? [] : [top!]);
  return <>
    {!layers.length && fallback}
    {layers.length > 0 && (
      <div className={`artback vigil ${gone ? 'is-gone' : ''} ${className}`} aria-hidden="true">
        {layers.map((p, i) => <div key={p} className={`vigil__one ${i ? 'is-new' : ''}`} onAnimationEnd={() => setLayers((old) => (old.at(-1) === p ? [p] : old))}>{at ? <Fit path={p} at={[ART[p]?.head?.[2] ?? at[0], at[1]]} onError={() => lost(p)} /> : <Whole path={p} onError={() => lost(p)} />}</div>)}
      </div>
    )}
  </>;
}
