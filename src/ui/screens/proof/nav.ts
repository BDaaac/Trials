// Переходы между экранами доказательств: какая вкладка и какой шаг открыты.
import { useEffect, useRef } from 'react';
import type { CourtEvent } from '../../../core/events.ts';
import { act, player, useApp } from '../../store.ts';

export type EvidenceTab = 'code' | 'test' | 'log' | 'dispute';

/** Последняя открытая вкладка и шаг. Возврат на экран показывает то же место. */
export const memory: { claim: string | null; tab: EvidenceTab | null; step: number } = { claim: null, tab: null, step: 0 };

export function openEvidence(claimId: string, tab: EvidenceTab): void {
  Object.assign(memory, { claim: claimId, tab });
  act.go('evidence', { claimId });
}

export function openSteps(claimId: string, step = 0): void {
  memory.step = step;
  act.go('reconstruction', { claimId });
}

/** Ставит показ суда ровно на событие журнала и открывает зал. */
export function showMoment(events: readonly CourtEvent[], seq: number): void {
  const i = events.findIndex((e) => e.seq === seq);
  if (i < 0) return;
  if (player.state.playing) player.pause();
  player.seek(i + 1);
  act.go('court');
}

/** Пока человек читает улику, показ суда стоит. После возврата продолжается с того же места. */
export function useHoldPlayback(): void {
  const total = useRef(0);
  total.current = useApp().file?.events.length ?? 0;
  useEffect(() => {
    if (!player.state.playing) return;
    const { live } = player.state;
    player.pause();
    const at = player.state.shown;
    return () => {
      if (player.state.playing || player.state.shown !== at) return;
      // Новых событий не было: play() начал бы запись с начала, поэтому возвращаемся в эфир.
      if (at < total.current) player.play();
      else if (live) player.toLive();
    };
  }, []);
}
