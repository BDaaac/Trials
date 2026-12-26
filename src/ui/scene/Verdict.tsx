// Слово приговора тушью: буквы разного роста, каждая со своим мазком, ложатся по одной.
// Встаёт у нижней кромки того блока, в который положено. Когда начинать, решает тот, кто его показывает.
import type { CSSProperties } from 'react';
import { INK_MS, LETTER_MS } from '../hud/ruling.ts';

const LAY = [[1.25, -9, 0], [0.92, 5, 14], [1.05, -4, -10], [0.88, 8, 12], [1.12, -6, -4], [0.9, 4, 16], [1.02, -8, -8], [1.3, 6, 4]];

interface Props {
  word: string;
  /** Цвет свечения: любой цвет CSS. */
  glow?: string;
  /** Слово уже стоит: без укладки. */
  still?: boolean;
  /** Мягкий режим: буквы проявляются на месте, без налёта и белой кромки. */
  soft?: boolean;
  /** Во сколько раз укладка быстрее обычной. */
  pace?: number;
}

export default function Verdict({ word, glow = '#ff007f', still = false, soft = false, pace = 1 }: Props) {
  return (
    <div aria-hidden="true" style={{ position: 'absolute', inset: 0, containerType: 'size', pointerEvents: 'none' }}>
      <style>{`
        @keyframes ink-in { from { opacity: 0; transform: var(--t) scale(2.6); } 60% { opacity: 1; } to { opacity: 1; transform: var(--t) scale(1); } }
        @keyframes ink-soft { from { opacity: 0; } }
        .ink-word { position: absolute; inset: 0 0 1.5cqh; display: flex; align-items: flex-end; justify-content: center; font: italic 900 min(21cqh, 170cqw / var(--n))/1 'Sofia Sans Extra Condensed Variable', 'PT Sans', sans-serif; white-space: pre; }
        .ink { color: #0b0610; -webkit-text-stroke: .055em #0b0610; paint-order: stroke; display: inline-block; transform: var(--t); filter: url(#ink-rough) drop-shadow(0 0 .025em #fff) drop-shadow(0 0 .08em var(--glow)) drop-shadow(0 0 .17em var(--glow)); }
        .ink--lay { animation: ink-in calc(${INK_MS}ms / var(--pace)) cubic-bezier(.2,.9,.3,1) calc(var(--i) * ${LETTER_MS}ms / var(--pace)) both; }
        .ink--soft { filter: url(#ink-rough) drop-shadow(0 0 .03em var(--glow)) drop-shadow(0 0 .1em var(--glow)); }
        .ink--soft.ink--lay { animation-name: ink-soft; }
      `}</style>
      <svg width="0" height="0" style={{ position: 'absolute' }}>
        <filter id="ink-rough" x="-20%" y="-20%" width="140%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency=".035 .05" numOctaves="3" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="9" result="d" />
          <feTurbulence type="fractalNoise" baseFrequency=".012 .22" numOctaves="2" seed="9" result="s" />
          <feColorMatrix in="s" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -6 0 0 0 5.2" result="dry" />
          <feComposite in="d" in2="dry" operator="in" />
        </filter>
      </svg>
      <div className="ink-word" style={{ '--n': Math.max(8, word.length), '--glow': glow, '--pace': pace } as CSSProperties}>
        <div style={{ display: 'flex', transform: 'rotate(-5deg)', transformOrigin: '50% 100%' }}>
          {[...word].map((ch, i) => {
            const [k, r, y] = LAY[i % LAY.length] as [number, number, number];
            return <span key={i} className={`ink${still ? '' : ' ink--lay'}${soft ? ' ink--soft' : ''}`} style={{ '--i': i, '--t': `translateY(${y / 200}em) rotate(${r}deg) scale(${k})`, margin: `0 ${(k - 0.95) * 0.2}em` } as CSSProperties}>{ch}</span>;
          })}
        </div>
      </div>
    </div>
  );
}
