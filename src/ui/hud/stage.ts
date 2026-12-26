// Сцена зала одна на всё дело. Её холст живёт в своём узле и переезжает между экранами 07 и 08:
// камера летит без сборки сцены заново, а возврат с улики не ждёт шейдеров.
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { StageProps } from '../scene/types.ts';

export const stageNode = document.createElement('div');
stageNode.className = 'hall-stage';

let wanted: StageProps | null = null;
const listeners = new Set<() => void>();
const put = (next: StageProps | null) => {
  wanted = next;
  for (const l of listeners) l();
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
export function useWantedStage() {
  // Дело закрыто: следующая сцена соберётся, только когда её снова попросят
  useLayoutEffect(() => () => put(null), []);
  return useSyncExternalStore(subscribe, () => wanted);
}

/** Ставит сцену на экран. Пока экрана зала нет, рендер стоит. */
export function useStageSlot(props: StageProps) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => put(props));
  useLayoutEffect(() => {
    slot.current!.append(stageNode);
    return () => {
      stageNode.remove();
      if (wanted) put({ ...wanted, paused: true });
    };
  }, []);
  return slot;
}
