import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from './Button.tsx';
import { Display } from './Display.tsx';
import { CheckIcon, CloseIcon, WarnIcon } from './icons.tsx';
import { IconButton } from './Button.tsx';
import { useEscape } from './keys.ts';
import { useApp } from '../store.ts';
import './Layer.css';

/** <dialog> сам держит фокус внутри и возвращает его открывшей кнопке. */
function useDialog(open: boolean, modal: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  const from = useRef<Element | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      from.current = document.activeElement;
      modal ? d.showModal() : d.show();
    }
    if (!open && d.open) {
      d.close();
      // Кнопка «Закрыть» уже убрана из панели, и браузеру некуда вернуть фокус.
      if (document.activeElement === document.body && from.current instanceof HTMLElement) from.current.focus({ preventScroll: true });
    }
  }, [open, modal]);
  return ref;
}

/**
 * Выезжающая панель: протокол, состав, подробности. modal={false} оставляет сцену живой и доступной.
 */
export function Panel({ open, onClose, title, side = 'right', modal = true, wide, children }: {
  open: boolean; onClose: () => void; title: string; side?: 'right' | 'left'; modal?: boolean; wide?: boolean; children: ReactNode;
}) {
  const ref = useDialog(open, modal);
  const id = useId();
  useEscape(open, onClose);
  return (
    <dialog ref={ref} className={`panel panel--${side} ${wide ? 'panel--wide' : ''}`} aria-labelledby={id}
      onCancel={(e) => e.preventDefault()} onClick={(e) => e.target === ref.current && modal && onClose()}>
      {open && (
        <div className="panel__in">
          <header className="panel__head">
            <Display id={id} as="h2" size="md" slab="yellow" bolt>{title}</Display>
            <IconButton label="Закрыть" tone="paper" onClick={onClose}><CloseIcon /></IconButton>
          </header>
          <div className="panel__body" tabIndex={-1}>{children}</div>
        </div>
      )}
    </dialog>
  );
}

/** Подтверждение опасного действия. Фокус сначала на безопасном ответе. */
export function Dialog({ open, title, children, confirm, cancel = 'Отмена', danger = true, busy, onConfirm, onCancel }: {
  open: boolean; title: string; children?: ReactNode; confirm: string; cancel?: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const ref = useDialog(open, true);
  const id = useId();
  useEscape(open, onCancel);
  return (
    <dialog ref={ref} role={danger ? 'alertdialog' : 'dialog'} className="ask" aria-labelledby={id} aria-describedby={`${id}t`} onCancel={(e) => e.preventDefault()}>
      {open && (
        <>
          <i className="ask__sheet" aria-hidden="true" />
          <Display id={id} as="h2" size="lg" slab={danger ? 'pink' : 'yellow'} bolt>{title}</Display>
          <div className="ask__text" id={`${id}t`}>{children}</div>
          <div className="ask__row">
            <Button tone="paper" size="md" autoFocus onClick={onCancel}>{cancel}</Button>
            <Button tone={danger ? 'pink' : 'yellow'} size="md" busy={busy} onClick={onConfirm}>{confirm}</Button>
          </div>
        </>
      )}
    </dialog>
  );
}

/** Один тост на приложение, стоит в оболочке. Показывать через act.toast. */
export function Toast() {
  const { toast } = useApp();
  return (
    <div className="toasts" role={toast?.tone === 'error' ? 'alert' : 'status'}>
      {toast && (
        <p key={toast.id} className={`toast toast--${toast.tone}`}>
          <i aria-hidden="true">{toast.tone === 'error' ? <WarnIcon /> : <CheckIcon />}</i><span>{toast.text}</span>
        </p>
      )}
    </div>
  );
}

/** Пустой список или отсутствие данных: честная фраза и, если есть, следующий шаг. */
export function Empty({ title, children, action, dark }: { title: string; children?: ReactNode; action?: ReactNode; dark?: boolean }) {
  return (
    <div className={`empty ${dark ? 'empty--dark' : ''}`}>
      <Display as="p" size="md">{title}</Display>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
