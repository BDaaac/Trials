import { memo, useEffect, useId, useMemo, useRef, type ReactNode } from 'react';
import { brush, rays, rng, shard, splat } from './ink.ts';
import './Backdrop.css';

/** Фильтры рваного края и шершавой печати. Один раз на приложение, ставит оболочка. */
export const InkDefs = () => (
  <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
    <filter id="tc-torn" x="-4%" y="-4%" width="108%" height="108%">
      <feTurbulence type="fractalNoise" baseFrequency=".018 .03" numOctaves="4" seed="8" result="n" />
      <feDisplacementMap in="SourceGraphic" in2="n" scale="26" xChannelSelector="R" yChannelSelector="G" />
    </filter>
    <filter id="tc-rough" x="-6%" y="-10%" width="112%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency=".09" numOctaves="2" seed="5" result="n" />
      <feDisplacementMap in="SourceGraphic" in2="n" scale="4" xChannelSelector="R" yChannelSelector="G" result="d" />
      <feTurbulence type="fractalNoise" baseFrequency=".32 .5" numOctaves="3" seed="21" result="g" />
      <feColorMatrix in="g" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 -9 0 0 5.700" result="m" />
      <feComposite in="d" in2="m" operator="in" />
    </filter>
    <filter id="tc-dry" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency=".05 .16" numOctaves="3" seed="13" result="n" />
      <feDisplacementMap in="SourceGraphic" in2="n" scale="14" xChannelSelector="R" yChannelSelector="G" />
    </filter>
  </svg>
);

/** Брызги туши отдельным слоем: положить поверх бумаги или у края кадра. */
export const Splat = memo(function Splat({ seed = 1, angle = -38, density = 1, color = 'var(--ink)', className = '' }: {
  seed?: number; angle?: number; density?: number; color?: string; className?: string;
}) {
  const d = useMemo(() => splat(seed, 100, 100, 190, angle, density), [seed, angle, density]);
  return <svg className={`splat ${className}`} viewBox="0 0 200 200" aria-hidden="true"><path d={d} fill={color} /></svg>;
});

/** Мазок сухой кистью под логотипом или возгласом. */
export const Brush = memo(function Brush({ seed = 1, w = 600, h = 260, color = 'var(--ink)', className = '' }: {
  seed?: number; w?: number; h?: number; color?: string; className?: string;
}) {
  const d = useMemo(() => brush(seed, w, h), [seed, w, h]);
  return <svg className={`brush ${className}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true"><path d={d} fill={color} filter="url(#tc-dry)" /></svg>;
});

export type BackdropTone = 'blue' | 'yellow' | 'pink' | 'cyan' | 'mono' | 'ink';
/** ray тёмные лучи, glow светлые между ними, lamp свет за героями, ink брызги: на тёмном фоне чёрных не видно. */
const TONES: Record<BackdropTone, { base: string; ray: string; glow: string; grid: string; lamp: string; ink: string }> = {
  blue: { base: '#1e1040', ray: '#110a26', glow: '#2f1c63', grid: '#6a4bd0', lamp: '#523db4', ink: '#3f2e92' },
  yellow: { base: '#5c3d06', ray: '#3a2504', glow: '#7d560a', grid: '#d99a1c', lamp: '#c98a12', ink: '#a8730e' },
  pink: { base: '#5a0c38', ray: '#380622', glow: '#7d124e', grid: '#d8448f', lamp: '#c4216f', ink: '#a81a60' },
  cyan: { base: '#073f54', ray: '#042836', glow: '#0c5a74', grid: '#2aa6c4', lamp: '#1590b2', ink: '#107a98' },
  mono: { base: '#35323f', ray: '#1d1b25', glow: '#4a4657', grid: '#8a8498', lamp: '#77718a', ink: '#5f5a70' },
  ink: { base: '#0f0a20', ray: '#090614', glow: '#1a1138', grid: '#4a35a0', lamp: '#3a2a86', ink: '#34267a' },
};

/** Витраж-роза из зала: кольца и спицы вокруг точки схода. */
function rose(cx: number, cy: number, r: number): string {
  const ring = (k: number) => `M${cx - r * k} ${cy}a${r * k} ${r * k} 0 1 1 ${r * k * 2} 0a${r * k} ${r * k} 0 1 1 ${-r * k * 2} 0Z`;
  const at = (a: number, k: number) => `${(cx + Math.cos(a) * r * k).toFixed(1)} ${(cy + Math.sin(a) * r * k).toFixed(1)}`;
  let d = ring(1) + ring(0.94) + ring(0.62) + ring(0.3);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2, w = Math.PI / 16;
    d += `M${at(a, 0.3)}L${at(a, 0.94)}M${at(a, 0.62)}Q${at(a + w, 1.14)} ${at(a + w * 2, 0.62)}`;
  }
  return d;
}

interface Props {
  tone?: BackdropTone;
  seed?: number;
  /** Точка схода лучей в координатах эталона 1672 × 941. */
  focus?: [number, number];
  /** Где сгущаются точки: тёмный угол под бумагой. */
  dark?: 'right' | 'left' | 'bottom' | 'none';
  splats?: number;
  shards?: number;
  children?: ReactNode;
}

/** Фон кита: свет за героями, витраж, лучи, сетка, осколки, брызги. Рисуется вектором, резкий в любом окне. */
export const Backdrop = memo(function Backdrop({ tone = 'blue', seed = 1, focus = [836, 470], dark = 'none', splats = 6, shards = 9, children }: Props) {
  const id = useId();
  const c = TONES[tone];
  const [fx, fy] = focus;
  const art = useMemo(() => {
    const r = rng(seed * 97);
    const edge = () => {
      const t = r();
      return t < 0.36 ? [r() * 1672, -10] : t < 0.58 ? [r() * 1672, 951] : t < 0.8 ? [1682, r() * 941] : [-10, r() * 941];
    };
    return {
      rose: rose(fx, fy, 400),
      rays: rays(seed, fx, fy, 30, 150),
      glow: rays(seed + 50, fx, fy, 24, 230),
      shards: Array.from({ length: shards }, (_, i) => {
        const [x, y] = edge() as [number, number];
        return { d: shard(x, y, fx, fy, 130 + r() * 230, 14 + r() * 34), c: i % 3 === 2 ? 'var(--pink)' : 'var(--yellow)' };
      }),
      splats: Array.from({ length: splats }, () => {
        const [x, y] = edge() as [number, number];
        return splat(Math.floor(r() * 1e6), x + (fx - x) * 0.1, y + (fy - y) * 0.12, 260 + r() * 260, -35 - r() * 20, 1.1);
      }).join(''),
    };
  }, [seed, fx, fy, shards, splats]);
  const grad = { right: [0.45, 0, 1, 0], left: [0.55, 0, 0, 0], bottom: [0, 0.6, 0, 1], none: [0, 0, 0, 0] }[dark] as [number, number, number, number];
  return (
    <div className="backdrop" aria-hidden="true">
      <svg viewBox="0 0 1672 941" preserveAspectRatio="xMidYMid slice">
        <defs>
          <pattern id={`${id}g`} width="9" height="9" patternUnits="userSpaceOnUse"><path d="M0 .5h9M.5 0v9" stroke={c.grid} strokeWidth="1" opacity=".34" /></pattern>
          <pattern id={`${id}G`} width="72" height="72" patternUnits="userSpaceOnUse"><path d="M0 .5h72M.5 0v72" stroke={c.grid} strokeWidth="1.500" opacity=".4" /></pattern>
          <pattern id={`${id}d`} width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="4.500" cy="4.500" r="2.100" fill={c.glow} /></pattern>
          <linearGradient id={`${id}l`} x1={grad[0]} y1={grad[1]} x2={grad[2]} y2={grad[3]}><stop offset="0" stopColor="#000" /><stop offset=".55" stopColor="#fff" /></linearGradient>
          <radialGradient id={`${id}s`} gradientUnits="userSpaceOnUse" cx={fx} cy={fy} r="620"><stop offset="0" stopColor={c.lamp} stopOpacity=".8" /><stop offset=".45" stopColor={c.lamp} stopOpacity=".36" /><stop offset="1" stopColor={c.lamp} stopOpacity="0" /></radialGradient>
          <mask id={`${id}m`}><rect width="1672" height="941" fill={`url(#${id}l)`} /></mask>
        </defs>
        <rect width="1672" height="941" fill={c.base} />
        <path className="backdrop__rays" d={art.glow} fill={c.glow} />
        <rect width="1672" height="941" fill={`url(#${id}s)`} />
        <path className="backdrop__rays" d={art.rays} fill={c.ray} />
        <path d={art.rose} fill="none" stroke={c.grid} strokeWidth="5" opacity=".4" />
        <rect width="1672" height="941" fill={`url(#${id}g)`} /><rect width="1672" height="941" fill={`url(#${id}G)`} />
        {(dark !== 'none') && <g mask={`url(#${id}m)`}><rect width="1672" height="941" fill={c.ray} /><rect width="1672" height="941" fill={`url(#${id}d)`} opacity=".8" /></g>}
        {art.shards.map((s) => <path key={s.d} d={s.d} fill={s.c} />)}
        <path d={art.splats} fill={c.ink} />
        {children}
      </svg>
    </div>
  );
});

/**
 * Каркас экрана: <main> с фоном и фокусом при входе. Каждый экран начинается с него.
 * scroll: содержимое длиннее окна при крупном тексте прокручивается по вертикали.
 */
export function Screen({ label, backdrop, className = '', scroll, children }: {
  label: string; backdrop?: ReactNode; className?: string; scroll?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  useEffect(() => { document.title = `${label} · THE COURT`; }, [label]);
  return (
    <main ref={ref} tabIndex={-1} aria-label={label} className="screen">
      {backdrop}
      <div className={`screen__in ${scroll ? 'screen__in--scroll' : ''} ${className}`}>{children}</div>
    </main>
  );
}
