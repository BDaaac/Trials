import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { PROVIDERS, type ProviderId } from '../../core/events.ts';
import type { CaseView, Line, Pose } from '../../shared/view.ts';
import { Fit } from '../art/ArtBack.tsx';
import { ART } from '../art/manifest.ts';
import { eyesArt, heroArt } from '../art/pick.ts';
import { Backdrop, Hero, Splat, useReducedMotion } from '../kit/index.ts';
import { isProvider } from './moment.ts';
import './Clash.css';

/** Не чаще одной врезки в секунду, даже если шкалу тянут рукой. */
const PAUSE_MS = 1000;
let lastAt = -PAUSE_MS;

/** Возвращает реплику, пока её врезка на экране. Кричит только опровержение с найденной в коде цитатой. Врезку даёт только новое событие, а не возврат на экран. */
export function useClash(line: Line | null): [Line | null, () => void] {
  const reduced = useReducedMotion();
  const [clash, setClash] = useState<Line | null>(null);
  const seen = useRef(line?.seq ?? 0);
  useLayoutEffect(() => {
    const seq = line?.seq ?? 0;
    const forward = seq > seen.current;
    if (seq === seen.current) return;
    seen.current = seq;
    const t = performance.now();
    if (line?.kind === 'objection' && !line.weak && forward && !reduced && t - lastAt >= PAUSE_MS) {
      lastAt = t;
      setClash(line);
    } else setClash(null);
  }, [line, reduced]);
  return [clash, () => setClash(null)];
}

/** Куда смотрит рисунок. Глаза каждого листа записаны в списке рисунков: из них складывается крупный план. */
const LOOKS_RIGHT: Record<ProviderId, boolean> = { claude: false, codex: false, agy: true };

function Face({ who, art, side }: { who: ProviderId; art: string; side: 'left' | 'right' }) {
  const [x, y] = ART[`cast/${art}`]?.eyes ?? [0.55, 0.28];
  // Лица смотрят друг на друга
  const flip = (ART[`cast/${art}`]?.right ?? LOOKS_RIGHT[who]) === (side === 'right');
  return <img className="clash__face" src={`${import.meta.env.BASE_URL}cast/${art}.webp`} alt="" draggable={false} style={{ '--ex': flip ? 1 - x : x, '--ey': y, '--flip': flip ? -1 : 1 } as CSSProperties} />;
}

/**
 * Экран 09. against приходит из мизансцены: во врезке и в зале под ней один и тот же соперник.
 * Два лица клиньями и возглас по диагонали. Время жизни задаёт CSS-анимация clash-life:
 * отдельного таймера нет, и врезка не может пережить собственное движение.
 */
export function Clash({ line, against, view, onEnd }: { line: Line; against: ProviderId | null; view: CaseView; onEnd: () => void }) {
  if (!isProvider(line.actor)) return null;
  const by = line.actor;
  const art = (who: ProviderId, pose: Pose) => heroArt(view, who, pose, line.seq);
  const eyes = [against && eyesArt(view, against, line.seq), eyesArt(view, by, line.seq)] as const;
  return (
    <div className="clash" aria-hidden="true" onAnimationEnd={(e) => e.animationName === 'clash-life' && onEnd()}>
      {eyes[0] && eyes[1] ? <>
        <div className={`clash__band clash__band--top clash__wedge--${against}`}><span><i><Fit path={eyes[0]} at={[0.42, 0.36]} zoom={1.12} /></i></span></div>
        <div className={`clash__band clash__band--low clash__wedge--${by}`}><span><i><Fit path={eyes[1]} at={[0.6, 0.33]} zoom={1.2} /></i></span></div>
      </> : <>
      <div className="clash__sky">
        <Backdrop seed={9} focus={[860, 600]} splats={5} shards={8} />
        {PROVIDERS.map((id) => <Hero key={id} who={id} className={`clash__hero clash__hero--${id}`} />)}
      </div>
      {against && <div className={`clash__wedge clash__wedge--left clash__wedge--${against}`}><span><Face who={against} art={art(against, 'speak')} side="left" /></span></div>}
      <div className={`clash__wedge clash__wedge--right clash__wedge--${by}`}><span><Face who={by} art={art(by, 'object')} side="right" /></span></div>
      </>}
      <div className="clash__cry">
        <Splat seed={12} angle={-20} density={1.2} color="var(--yellow)" className="clash__splat clash__splat--a" />
        <Splat seed={31} angle={-24} density={1.3} className="clash__splat clash__splat--b" />
        <svg className="clash__slab" viewBox="0 0 900 300" preserveAspectRatio="none">
          <path d="M22 292 44 214 0 226 62 96 38 104 92 30 74 26 900 0 872 58 894 52 836 176 858 170 812 250Z" fill="var(--ink)" transform="translate(16 14)" />
          <path d="M22 292 44 214 0 226 62 96 38 104 92 30 74 26 900 0 872 58 894 52 836 176 858 170 812 250Z" fill="var(--yellow)" stroke="var(--ink)" strokeWidth="7" vectorEffect="non-scaling-stroke" />
        </svg>
        <p className="clash__word">{[...'Возражение!'].map((c, i) => <b key={i} style={{ '--i': i } as CSSProperties}>{c}</b>)}</p>
      </div>
    </div>
  );
}
