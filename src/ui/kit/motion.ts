// Словарь движения из design/tokens.json. Все длительности интерфейса берутся отсюда.
import { useSyncExternalStore } from 'react';
import { useApp } from '../store.ts';

export const MS = { hover: 100, navigation: 220, camera: 480, objection: 720, reduced: 0 } as const;
/** Шторка между экранами: закрывается быстрее, чем открывается. */
export const WIPE = { close: 260, open: 480, ease: 'cubic-bezier(0.45, 0, 0.25, 1)' } as const;
export const EASE = { snap: 'cubic-bezier(0.16, 1, 0.3, 1)', in: 'cubic-bezier(0.7, 0, 0.84, 0)' } as const;

const query = matchMedia('(prefers-reduced-motion: reduce)');
const subscribe = (cb: () => void) => {
  query.addEventListener('change', cb);
  return () => query.removeEventListener('change', cb);
};

/** true: никаких пролётов, тряски, параллакса и печати по буквам. Состояние меняется мгновенно. */
export function useReducedMotion(): boolean {
  const { motion } = useApp().settings;
  const system = useSyncExternalStore(subscribe, () => query.matches);
  return motion === 'reduced' || (motion === 'system' && system);
}

/** Длительность с учётом настройки: в сниженном режиме всегда 0. */
export function useMs(): (kind: keyof typeof MS) => number {
  const reduced = useReducedMotion();
  return (kind) => (reduced ? 0 : MS[kind]);
}
