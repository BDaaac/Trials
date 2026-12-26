import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MS, useReducedMotion } from '../kit/index.ts';
import './Soft.css';

/** Плашка уходит так же плавно, как пришла: прежнее содержимое живёт ещё один шаг перехода. */
export function Soft({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const on = !!children;
  const last = useRef<ReactNode>(null);
  const [, redraw] = useState(0);
  if (on) last.current = children;
  useEffect(() => {
    if (on) return;
    const t = setTimeout(() => { last.current = null; redraw((n) => n + 1); }, MS.navigation);
    return () => clearTimeout(t);
  }, [on]);
  if (!last.current || (!on && reduced)) return null;
  return <div className={`soft ${on ? '' : 'is-leaving'}`} inert={!on}>{last.current}</div>;
}
