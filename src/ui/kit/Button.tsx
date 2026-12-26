import { useId, type ComponentPropsWithRef, type ReactNode } from 'react';
import { Kin } from './Display.tsx';
import './Button.css';

export type ButtonTone = 'pink' | 'ink' | 'paper' | 'yellow';

interface Props extends Omit<ComponentPropsWithRef<'button'>, 'children'> {
  children: ReactNode;
  tone?: ButtonTone;
  /** xl: единственное главное действие экрана. */
  size?: 'sm' | 'md' | 'lg' | 'xl';
  icon?: ReactNode;
  /** Действие выполняется: кнопка не нажимается, подпись остаётся. */
  busy?: boolean;
  /** Почему нельзя нажать. Кнопка остаётся в фокусе и объясняет причину. */
  why?: string | null;
  /** Две косые черты у правого края, как на главных кнопках кита. */
  slashes?: boolean;
  wide?: boolean;
}

export function Button({ children, tone = 'ink', size = 'md', icon, busy, why, slashes, wide, disabled, onClick, className = '', ...rest }: Props) {
  const hint = useId();
  const off = disabled || !!why;
  return (
    <button
      type="button" {...rest}
      className={['btn', `btn--${tone}`, `btn--${size}`, slashes && 'btn--slashes', wide && 'btn--wide', className].filter(Boolean).join(' ')}
      aria-disabled={off || busy || undefined}
      aria-busy={busy || undefined}
      aria-describedby={why ? hint : rest['aria-describedby']}
      title={why ?? rest.title}
      onClick={(e) => (off || busy ? e.preventDefault() : onClick?.(e))}
    >
      {icon && <span className="btn__icon" aria-hidden="true">{icon}</span>}
      <span className="btn__label">{typeof children === 'string' ? <Kin>{children}</Kin> : children}</span>
      {why && <span className="vh" id={hint} aria-hidden="true">{why}</span>}
    </button>
  );
}

/** Квадратная кнопка со значком. label обязателен: его прочитает экранный диктор. */
export function IconButton({ label, children, tone = 'plain', className = '', ...rest }: Omit<ComponentPropsWithRef<'button'>, 'children'> & {
  label: string; children: ReactNode; tone?: 'plain' | 'ink' | 'paper' | 'pink';
}) {
  return <button type="button" {...rest} className={`ibtn ibtn--${tone} ${className}`} aria-label={label} title={label}>{children}</button>;
}

/** Жёлтый ярлык улики, экран 08: «УЛИКА 03 ↗» и файл со строкой. */
export function EvidenceTag({ number, where, onClick, className = '' }: { number: string; where?: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" className={`etag ${className}`} onClick={onClick}>
      <span className="etag__top"><Kin>{`Улика ${number}`}</Kin><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 18 6M8 5h11v11" fill="none" stroke="currentColor" strokeWidth="3" /></svg></span>
      {where && <span className="etag__where">{where}</span>}
    </button>
  );
}
