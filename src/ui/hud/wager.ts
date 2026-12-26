// Ставка зрителя. Игра для того, кто смотрит: живёт в памяти этого окна, в журнал и к участникам не попадает.
import { useSyncExternalStore } from 'react';
import type { CourtEvent } from '../../core/events.ts';
import type { ClaimView } from '../../shared/view.ts';

export type Pick = 'bug' | 'clean';
/** sealed: вердикт уже показан, после перемотки назад ставку не переделать. */
export interface Bet { pick: Pick; sealed: boolean }
/** По номеру обвинения. */
export type Bets = Readonly<Record<string, Bet>>;
export type Result = 'won' | 'lost' | 'returned';

export const PICK_LABEL: Record<Pick, string> = { bug: 'Ошибка есть', clean: 'Ошибки нет' };

/** Номер удалённого дела может достаться новому, поэтому в ключе есть время открытия. */
export const betKey = (events: readonly CourtEvent[]): string => `${events[0]?.caseId ?? ''}@${events[0]?.utc ?? ''}`;

interface BetClaim { status: ClaimView['status']; runs: readonly { phase: 'before' | 'after' | 'suite'; running: boolean }[] }

/** Ставки принимают, пока показ не дошёл до исхода опыта. */
export const canBet = (c: BetClaim): boolean => c.status === 'OPEN' && !c.runs.some((r) => r.phase === 'before' && !r.running);

/** Исход ставки. null: вердикт ещё не показан. Без ясного ответа ставка возвращается. */
export function settle(status: ClaimView['status'], pick: Pick): Result | null {
  if (status === 'OPEN') return null;
  if (status !== 'CONFIRMED' && status !== 'REFUTED') return 'returned';
  return (status === 'CONFIRMED') === (pick === 'bug') ? 'won' : 'lost';
}

export interface Score { won: number; lost: number; returned: number; waiting: number }

export function scoreOf(claims: readonly { id: string; status: ClaimView['status'] }[], bets: Bets): Score {
  const s: Score = { won: 0, lost: 0, returned: 0, waiting: 0 };
  for (const c of claims) {
    const bet = bets[c.id];
    if (bet) s[settle(c.status, bet.pick) ?? 'waiting']++;
  }
  return s;
}

/** Новая ставка, снятая ставка (pick: null) или прежний список, если ставить поздно. */
export function withBet(bets: Bets, claim: { id: string } & BetClaim, pick: Pick | null): Bets {
  if (!canBet(claim) || bets[claim.id]?.sealed) return bets;
  const { [claim.id]: _, ...rest } = bets;
  return pick ? { ...rest, [claim.id]: { pick, sealed: false } } : rest;
}

// ——— Хранение: localStorage окна, отдельно от дел и настроек ———

const STORE = 'court.bets';
const NONE: Bets = {};
const listeners = new Set<() => void>();
let all: Record<string, Bets> | null = null;

function load(): Record<string, Bets> {
  if (all) return all;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    all = saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, Bets>) : {};
  } catch {
    all = {};
  }
  return all;
}

export const betsOf = (key: string): Bets => load()[key] ?? NONE;

function save(key: string, bets: Bets): void {
  if (bets === betsOf(key)) return;
  all = { ...load(), [key]: bets };
  try {
    localStorage.setItem(STORE, JSON.stringify(all));
  } catch { /* Хранилище закрыто: ставка проживёт до закрытия окна */ }
  for (const l of listeners) l();
}

export const placeBet = (key: string, claim: ClaimView, pick: Pick | null): void => save(key, withBet(betsOf(key), claim, pick));

export function sealBet(key: string, id: string): void {
  const bets = betsOf(key), bet = bets[id];
  if (bet && !bet.sealed) save(key, { ...bets, [id]: { ...bet, sealed: true } });
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
export const useBets = (key: string): Bets => useSyncExternalStore(subscribe, () => betsOf(key));
