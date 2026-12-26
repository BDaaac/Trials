import type { ReactNode } from 'react';
import type { ProviderId } from '../../core/events.ts';
import { CAST } from '../../shared/view.ts';
import { Kin } from './Display.tsx';
import './Plate.css';

export type Tone = 'ink' | 'paper' | 'yellow' | 'pink' | 'cyan';
const ROLE_TONE: Record<ProviderId, Tone> = { claude: 'pink', codex: 'cyan', agy: 'yellow' };

/** Наклонная плашка для короткой подписи. Не кнопка. */
export function Plate({ tone = 'ink', size = 'md', slashes, children, className = '' }: {
  tone?: Tone; size?: 'sm' | 'md' | 'lg'; slashes?: 'start' | 'end'; children: ReactNode; className?: string;
}) {
  return (
    <span className={`plate plate--${tone} plate--${size} ${slashes ? `plate--slash-${slashes}` : ''} ${className}`}>
      <span className="plate__in">{children}</span>
    </span>
  );
}

/**
 * Имя героя. tiers: три яруса, экран 03. line: цветная плашка над репликой, экраны 08 и 09.
 * tag: имя и программа, экраны 05 и 10.
 */
export function NamePlate({ who, variant = 'line', className = '' }: { who: ProviderId; variant?: 'tiers' | 'line' | 'tag'; className?: string }) {
  const c = CAST[who];
  const tone = ROLE_TONE[who];
  if (variant === 'line') {
    return (
      <Plate tone={tone} slashes="start" size="lg" className={className}>
        <b className="nameline"><Kin>{c.name}</Kin></b><i className="nameline__cli"> / {c.cli}</i>
      </Plate>
    );
  }
  return (
    <div className={`nameplate nameplate--${variant} nameplate--${tone} ${className}`}>
      <p className="nameplate__name"><Kin>{c.name}</Kin></p>
      <p className="nameplate__cli"><span>{c.cli}</span></p>
      {variant === 'tiers' && <p className="nameplate__role"><span>{c.role}</span></p>}
    </div>
  );
}

/** «001 / DaoTranslate» */
export function CasePlate({ id, project, tone = 'paper', className = '' }: { id: string; project: string; tone?: Tone; className?: string }) {
  return (
    <Plate tone={tone} size="lg" className={`caseplate ${className}`}>
      <b className="caseplate__id"><Kin>{id}</Kin></b><i className="caseplate__sep" aria-hidden="true">/</i><span className="caseplate__name">{project}</span>
    </Plate>
  );
}
