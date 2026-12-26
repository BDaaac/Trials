import { useLayoutEffect, useState } from 'react';
import { usePlayer } from '../store.ts';

/** Мышь дрогнула от касания стола или под ней сменилась вёрстка: пульт ради этого не возвращается. */
const STIR_PX = 24;

/**
 * Пока на экране рисунок события, верхняя полоса, рейка и пульт уходят: остаются пауза, шаги и шкала (Hud.css, data-peak).
 * Всё возвращается от мыши, Tab и паузы. key: номер события рисунка, null: рисунка нет.
 */
export function usePeak(key: number | null): void {
  const { playing } = usePlayer();
  const [woke, setWoke] = useState<number | null>(null);
  const on = key !== null && playing && woke !== key;
  useLayoutEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    let from: [number, number] | null = null;
    // Свои координаты вместо movementX: тот прыгает, когда сдвинули само окно
    const move = (e: PointerEvent) => { from ??= [e.clientX, e.clientY]; if (Math.hypot(e.clientX - from[0], e.clientY - from[1]) > STIR_PX) setWoke(key); };
    const tab = (e: KeyboardEvent) => { if (e.key === 'Tab') setWoke(key); };
    root.toggleAttribute('data-peak', true);
    addEventListener('pointermove', move);
    addEventListener('keydown', tab, true);
    return () => {
      root.removeAttribute('data-peak');
      removeEventListener('pointermove', move);
      removeEventListener('keydown', tab, true);
    };
  }, [on, key]);
}
