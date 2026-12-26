// Когда слово приговора выходит на экран: по въезду панелей в сцене, а без сцены по часам показа.
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import type { Line } from '../../shared/view.ts';
import type { StageProps } from '../scene/types.ts';
import { soundBeat } from '../sound.ts';
import { player, usePlayer } from '../store.ts';
import { rulingOf, WORD_WAIT_MS, type RulingWord } from './ruling.ts';

/** Мизансцена на экране и та, чьё слово уже прозвучало. Живут вне экрана: возврат с улики слово не повторяет. */
let current = '';
let said = '';
let since = 0;
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
const say = (key: string) => {
  if (key !== current || key === said) return;
  said = key;
  for (const l of listeners) l();
};

/** Функция одна на всё время работы: сцена может запомнить её при создании. */
export const onBeat: NonNullable<StageProps['onBeat']> = (beat, key) => {
  if (beat === 'split') say(key);
  soundBeat(beat, key);
};

/** Зовёт каркас зала: новая мизансцена забывает прошлое слово. */
export function useBeats(key: string): void {
  useLayoutEffect(() => {
    current = key;
    since = performance.now();
    if (said !== key) said = '';
  }, [key]);
}

/** Слово для показанной реплики или null, пока ему рано. still: слово уже стояло, выходить заново не нужно. */
export function useRuling(line: Line | null, key: string, instant: boolean): (RulingWord & { still: boolean }) | null {
  const { rate } = usePlayer();
  const spoken = useSyncExternalStore(subscribe, () => said) === key;
  const [kept, setKept] = useState(said);
  const ruling = rulingOf(line);
  const waits = !!ruling && !spoken;
  useEffect(() => {
    if (!waits) return;
    const pace = player.pace();
    const t = setTimeout(() => say(key), Math.max(0, WORD_WAIT_MS / pace - (performance.now() - since)));
    return () => clearTimeout(t);
  }, [waits, key, rate]);
  useEffect(() => { if (kept !== key) setKept(''); }, [kept, key]);
  return ruling && (spoken || instant) ? { ...ruling, still: instant || kept === key } : null;
}
