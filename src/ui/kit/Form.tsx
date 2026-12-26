import { useId, useRef, type ComponentPropsWithRef, type KeyboardEvent, type ReactNode } from 'react';
import { CheckIcon } from './icons.tsx';
import { Kin } from './Display.tsx';
import './Form.css';

export interface Option<T extends string | number> {
  value: T;
  label: string;
  disabled?: boolean;
}

/** Заголовок группы на бумаге: розовая черта и слово. */
export const Legend = ({ children, as: Tag = 'h3', id, className = '' }: { children: string; as?: 'h2' | 'h3' | 'legend' | 'p'; id?: string; className?: string }) => (
  <Tag className={`legend ${className}`} id={id}><Kin>{children}</Kin></Tag>
);

/** Поле ввода со значком слева и действием справа. */
export function Field({ label, hideLabel, icon, action, hint, error, className = '', ...rest }: ComponentPropsWithRef<'input'> & {
  label: string; hideLabel?: boolean; icon?: ReactNode; action?: ReactNode; hint?: ReactNode; error?: string | null;
}) {
  const id = useId();
  return (
    <div className={`field ${error ? 'field--error' : ''} ${className}`}>
      <label className={hideLabel ? 'vh' : 'field__label'} htmlFor={id}>{label}</label>
      <div className="field__row">
        <div className="field__box">
          {icon && <span className="field__icon" aria-hidden="true">{icon}</span>}
          <input id={id} autoComplete="off" spellCheck={false} {...rest} aria-invalid={!!error || undefined} aria-describedby={hint || error ? `${id}h` : undefined} />
        </div>
        {action}
      </div>
      {(error || hint) && <p className="field__hint" id={`${id}h`}>{error ?? hint}</p>}
    </div>
  );
}

export function Select<T extends string>({ label, hideLabel, icon, value, options, onChange, disabled, className = '' }: {
  label: string; hideLabel?: boolean; icon?: ReactNode; value: T; options: Option<T>[]; onChange: (v: T) => void; disabled?: boolean; className?: string;
}) {
  const id = useId();
  return (
    <div className={`field ${className}`}>
      <label className={hideLabel ? 'vh' : 'field__label'} htmlFor={id}>{label}</label>
      <div className="field__box">
        {icon && <span className="field__icon" aria-hidden="true">{icon}</span>}
        <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
          {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
        </select>
      </div>
    </div>
  );
}

/** Выбор одного из двух–четырёх вариантов. Настоящие радиокнопки: стрелки работают сами. */
export function Radio<T extends string | number>({ label, hideLabel = true, value, options, onChange, size = 'md', className = '' }: {
  label: string; hideLabel?: boolean; value: T; options: Option<T>[]; onChange: (v: T) => void; size?: 'sm' | 'md'; className?: string;
}) {
  const name = useId();
  return (
    <fieldset className={`radio radio--${size} ${className}`}>
      <legend className={hideLabel ? 'vh' : 'field__label'}>{label}</legend>
      <div className="radio__row">
        {options.map((o) => (
          <label key={o.value} className="radio__opt">
            <input type="radio" className="vh" name={name} checked={o.value === value} disabled={o.disabled} onChange={() => onChange(o.value)} />
            <span className="radio__face"><Kin>{o.label}</Kin></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Рубильник. Состояние подписано словом, а не только цветом. */
export function Toggle({ label, checked, onChange, disabled, on = 'Вкл', off = 'Выкл' }: {
  label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; on?: string; off?: string;
}) {
  return (
    <label className="toggle">
      <input type="checkbox" role="switch" className="vh" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span className="toggle__track" aria-hidden="true"><span className="toggle__word"><Kin>{checked ? on : off}</Kin></span><i /></span>
    </label>
  );
}

export function Checkbox({ checked, onChange, disabled, children, hint }: {
  checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode; hint?: ReactNode;
}) {
  return (
    <label className="check">
      <input type="checkbox" className="vh" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="check__box" aria-hidden="true"><CheckIcon /></span>
      <span className="check__text">{children}{hint && <small>{hint}</small>}</span>
    </label>
  );
}

export function Range({ label, value, min = 0, max = 1, step = 0.1, onChange, format, disabled }: {
  label: string; value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; format: (v: number) => string; disabled?: boolean;
}) {
  return (
    <span className="range">
      <input type="range" aria-label={label} aria-valuetext={format(value)} min={min} max={max} step={step} value={value} disabled={disabled}
        style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />
      <output className="range__out">{format(value)}</output>
    </span>
  );
}

/** Вкладки папки. Панель рисует вызывающий и даёт ей id `${id}-panel` и role="tabpanel". */
export function Tabs<T extends string>({ id, label, value, options, onChange, className = '' }: {
  id: string; label: string; value: T; options: (Option<T> & { badge?: ReactNode })[]; onChange: (v: T) => void; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const open = options.filter((o) => !o.disabled);
    const i = open.findIndex((o) => o.value === value);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: open.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = open[(to + open.length) % open.length];
    if (!next) return;
    onChange(next.value);
    ref.current?.querySelector<HTMLElement>(`[data-tab="${next.value}"]`)?.focus();
  };
  return (
    <div className={`tabs ${className}`} role="tablist" aria-label={label} ref={ref} onKeyDown={onKeyDown}>
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" data-tab={o.value} id={`${id}-${o.value}`} aria-controls={`${id}-panel`}
          aria-selected={o.value === value} tabIndex={o.value === value ? 0 : -1} disabled={o.disabled} className="tab" onClick={() => onChange(o.value)}>
          <span className="tab__in"><Kin>{o.label}</Kin>{o.badge}</span>
        </button>
      ))}
    </div>
  );
}
