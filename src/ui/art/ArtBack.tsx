import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react';
import { PROVIDERS } from '../../core/events.ts';
import type { CaseView } from '../../shared/view.ts';
import { useReducedMotion } from '../kit/motion.ts';
import { ART } from './manifest.ts';
import { sceneArt } from './pick.ts';
import { artUrl, hold, ready } from './shelf.ts';
import './ArtBack.css';

/** Картинка во весь кадр без искажений: точка интереса встаёт в at (доли кадра), пустых краёв не бывает. */
export function Fit({ path, at = [0.5, 0.42], zoom = 1, className = '', onError }: {
  path: string; at?: readonly [number, number]; zoom?: number; className?: string; onError?: () => void;
}) {
  const a = ART[path];
  const [fx, fy] = a?.focus ?? [0.5, 0.4];
  const style = { '--ar': a ? a.w / a.h : 16 / 9, '--fx': fx, '--fy': fy, '--ax': at[0], '--ay': at[1], '--zoom': zoom } as CSSProperties;
  return <img className={`fit ${className}`} style={style} src={artUrl(path)} onError={onError} alt="" draggable={false} />;
}

/** Рисунок вместо фона экрана. Обычный фон лежит под ним, пока рисунок не готов, и остаётся, если файла нет. */
export function ArtBack({ path, at, zoom, fallback, className = '' }: {
  path: string | null; at?: readonly [number, number]; zoom?: number; fallback: ReactNode; className?: string;
}) {
  const owner = useId();
  // Прошлый рисунок остаётся на экране, пока следующий не раскодирован
  const [now, setNow] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    hold(owner, path ? [path] : []);
    if (!path) setNow(null);
    else void ready(path).then((ok) => { if (live) setNow(ok ? path : null); });
    return () => { live = false; };
  }, [path]);
  useEffect(() => () => hold(owner, []), [owner]);
  return <>
    {(!path || !now) && fallback}
    {path && now && <div className={`artback ${className}`} aria-hidden="true"><Fit key={now} path={now} at={at} zoom={zoom} onError={() => setNow(null)} /></div>}
  </>;
}

const TURN_MS = 9000;

/** Ожидание: те, кто сейчас действительно работает, по очереди. Никто не работает или рисунков нет — fallback. */
export function Waiting({ view, at, fallback = null, className = '' }: { view: CaseView; at?: readonly [number, number]; fallback?: ReactNode; className?: string }) {
  const still = useReducedMotion();
  const list = PROVIDERS.filter((id) => view.providers[id].state === 'working').map((id) => sceneArt(view.caseId, `inv-${id}`)).filter((p) => p !== null);
  const [n, setN] = useState(0);
  const many = list.length > 1 && !still;
  useEffect(() => {
    if (!many) return;
    const t = setInterval(() => setN((x) => x + 1), TURN_MS);
    return () => clearInterval(t);
  }, [many]);
  return <ArtBack path={list[n % Math.max(list.length, 1)] ?? null} at={at} fallback={fallback} className={`artback--slow ${className}`} />;
}
