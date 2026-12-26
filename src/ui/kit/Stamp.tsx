import type { ReactNode } from 'react';
import type { FactStatus } from '../../core/events.ts';
import { STATUS_LABEL, type ClaimView } from '../../shared/view.ts';
import { CheckIcon, CrossIcon, DotsIcon, MinusIcon, QuestionIcon, ScaleIcon, WarnIcon } from './icons.tsx';
import { Kin } from './Display.tsx';
import './Stamp.css';

export type StampKind = FactStatus | 'OPEN' | 'FIXED';

const ICON: Record<StampKind, ReactNode> = {
  CONFIRMED: <WarnIcon />, FIXED: <CheckIcon />, REFUTED: <CrossIcon />, INSUFFICIENT_EVIDENCE: <QuestionIcon />,
  CONTESTED: <ScaleIcon />, BLOCKED: <MinusIcon />, OPEN: <DotsIcon />,
};
export const stampLabel = (kind: StampKind) => (kind === 'FIXED' ? 'Исправлено в копии' : STATUS_LABEL[kind]);

/** Проверенный патч важнее факта ошибки: на списках такое дело помечено «Исправлено в копии». */
export const claimStamp = (c: Pick<ClaimView, 'status' | 'patch'>): StampKind =>
  c.status === 'CONFIRMED' && c.patch?.status === 'verified' ? 'FIXED' : c.status;

/** Печать вердикта. Каждому исходу своя форма рамки, значок и слово: читается и без цвета. */
export function Stamp({ kind, label, size = 'md', className = '' }: { kind: StampKind; label?: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  return (
    <span className={`stamp stamp--${kind.toLowerCase()} stamp--${size} ${className}`}>
      <i className="stamp__ink" aria-hidden="true" />
      <span className="stamp__icon" aria-hidden="true">{ICON[kind]}</span>
      <span className="stamp__word"><Kin>{label ?? stampLabel(kind)}</Kin></span>
    </span>
  );
}

export type MarkTone = 'ok' | 'warn' | 'bad' | 'off' | 'wait';
const MARK: Record<MarkTone, ReactNode> = { ok: <CheckIcon />, warn: <WarnIcon />, bad: <CrossIcon />, off: <MinusIcon />, wait: <DotsIcon /> };

/** Строчный статус: значок в кружке и слово. */
export function StatusMark({ tone, children, className = '' }: { tone: MarkTone; children: ReactNode; className?: string }) {
  return <span className={`mark mark--${tone} ${className}`}><i aria-hidden="true">{MARK[tone]}</i><span>{children}</span></span>;
}

/** Сегментная шкала. Только при известном числе операций: value и total настоящие. */
export function Meter({ value, total, label, tone = 'pink' }: { value: number; total: number; label: string; tone?: 'pink' | 'cyan' | 'yellow' }) {
  const share = total > 0 ? Math.min(1, Math.max(0, value / total)) : 0;
  return (
    <span className={`meter meter--${tone}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={value}>
      <i style={{ width: `${share * 100}%` }} />
    </span>
  );
}

export const DemoMark = ({ className = '' }: { className?: string }) => (
  <span className={`demo ${className}`} title="Демонстрационное дело: записанный пример, ИИ не запускались"><Kin>Демо</Kin></span>
);
