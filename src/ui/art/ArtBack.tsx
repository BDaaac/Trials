import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react';
import { ART } from './manifest.ts';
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

/** Картина, где голова видна целиком: от верха кадра до --room. Лист шире кадра, лишний фон уходит за края. */
export function Whole({ path, onError }: { path: string; onError?: () => void }) {
  const a = ART[path];
  if (!a?.head) return <Fit path={path} onError={onError} />;
  const [top, chin, x] = a.head;
  const style = { '--ar': a.w / a.h, '--top': top, '--face': chin - top, '--fx': a.focus![0], '--ax': x } as CSSProperties;
  return <img className="whole" style={style} src={artUrl(path)} onError={onError} alt="" draggable={false} />;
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
