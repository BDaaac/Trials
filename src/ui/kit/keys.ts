import { useEffect, useEffectEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';

/** Длинный список кнопок: одна остановка Tab, дальше стрелки, Home и End. tabIndex 0 ставит сам список. */
export function roveKeys(e: ReactKeyboardEvent<HTMLElement>): void {
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
  const i = items.indexOf(document.activeElement as HTMLElement);
  const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
  if (i < 0 || to === undefined) return;
  e.preventDefault();
  items[Math.max(0, Math.min(items.length - 1, to))]!.focus();
}

/** Нажатие принадлежит полю или кнопке: горячие клавиши экрана его не трогают. */
export const isTyping = (e: KeyboardEvent): boolean =>
  e.target instanceof HTMLElement && !!e.target.closest('input, select, textarea, button, a, summary, [contenteditable], [role=tab], [role=slider]');

/** Горячие клавиши экрана: ключи это e.code ('Space', 'ArrowRight'). Молчат в полях, на кнопках и под диалогом. */
export function useHotkeys(map: Record<string, () => void>): void {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || isTyping(e) || document.querySelector('dialog:modal')) return;
    const run = map[e.code];
    if (!run) return;
    e.preventDefault();
    run();
  });
  useEffect(() => {
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
}

const closers: (() => void)[] = [];

/** Перехватывает Esc, пока active. Последний открытый слой закрывается первым. */
export function useEscape(active: boolean, close: () => void): void {
  const run = useEffectEvent(close);
  useEffect(() => {
    if (!active) return;
    const f = () => run();
    closers.push(f);
    return () => void closers.splice(closers.indexOf(f), 1);
  }, [active]);
}

/** Закрывает верхний слой. false: закрывать нечего, оболочка вернётся на прошлый экран. */
export function closeTop(): boolean {
  const top = closers.at(-1);
  top?.();
  return !!top;
}
