import { useEffect } from 'react';
import type { CaseView, ClaimView } from '../../shared/view.ts';
import { CheckIcon, CrossIcon, Kin, RefreshIcon } from '../kit/index.ts';
import { useApp } from '../store.ts';
import { duelSide } from './exhibits.ts';
import type { Moment } from './moment.ts';
import { Soft } from './Soft.tsx';
import { betKey, canBet, PICK_LABEL, placeBet, scoreOf, sealBet, settle, useBets, type Bets, type Pick, type Result } from './wager.ts';
import './Bet.css';

const PICKS: readonly Pick[] = ['bug', 'clean'];
const RESULT: Record<Result, { word: string; icon: typeof CheckIcon }> = {
  won: { word: 'Вы угадали', icon: CheckIcon }, lost: { word: 'Не угадали', icon: CrossIcon }, returned: { word: 'Ставка возвращается', icon: RefreshIcon },
};

/** О какой улике спрашивать. Пока речь не об улике, очередь за первой уликой без ставки. */
function targetOf({ shown, claim, line, quiet }: Moment, bets: Bets): ClaimView | null {
  if (quiet || !claim) return shown.claims.find((c) => canBet(c) && !bets[c.id]) ?? shown.claims.findLast(canBet) ?? null;
  if (canBet(claim)) return claim;
  // Исход опыта показан: приём закрыт, итог ставки появится вместе с вердиктом
  return bets[claim.id] && line?.kind === 'verdict' ? claim : null;
}

/** Ставка зрителя. Показ не останавливает, журнал не трогает. */
export function Bet({ m, wide }: { m: Moment; wide: boolean }) {
  const { settings, file } = useApp();
  const key = betKey(file?.events ?? []);
  const bets = useBets(key);
  const claim = targetOf(m, bets);
  const bet = claim ? bets[claim.id] : undefined;
  const result = claim && bet && settle(claim.status, bet.pick);
  const seal = result ? claim.id : null;
  useEffect(() => { if (seal) sealBet(key, seal); }, [key, seal]);
  const open = !!claim && canBet(claim) && !bet?.sealed;
  const side = duelSide(m.shown, m.line);
  const Icon = result && RESULT[result].icon;
  return (
    <Soft>
      {settings.bets && claim && (!side || open) && (
        <section key={result ? 'result' : claim.id} className={`bet ${result ? `bet--result bet--${result}` : wide ? 'bet--wide' : side ? `bet--duel bet--${side}` : ''}`} aria-label={`Ваша ставка, улика ${claim.evidence}`}>
          {result && Icon ? (
            <p className="bet__result" role="status"><i aria-hidden="true"><Icon /></i><b><Kin>{RESULT[result].word}</Kin></b><span>Ваша ставка: {PICK_LABEL[bet.pick].toLowerCase()}</span></p>
          ) : (
            <>
              <h2 className="bet__title"><Kin>{`Ставка, улика ${claim.evidence}`}</Kin></h2>
              <div className="bet__picks" role="group" aria-label={`Что решит суд по улике ${claim.evidence}`}>
                {PICKS.map((p) => (
                  <button key={p} type="button" className={`bet__pick bet__pick--${p}`} aria-pressed={bet?.pick === p} aria-disabled={!open || undefined}
                    onClick={() => placeBet(key, claim, bet?.pick === p ? null : p)}><span><Kin>{PICK_LABEL[p]}</Kin></span></button>
                ))}
              </div>
            </>
          )}
          <p className="bet__note">{result || open ? 'На дело не влияет' : 'Вердикт уже был, ставку не изменить'}</p>
        </section>
      )}
    </Soft>
  );
}

/** Счёт за дело, строка сводки. Без ставок строки нет. */
export function BetScore({ view }: { view: CaseView }) {
  const { settings, file } = useApp();
  const s = scoreOf(view.claims, useBets(betKey(file?.events ?? [])));
  if (!settings.bets || s.won + s.lost + s.returned + s.waiting === 0) return null;
  const parts = [`угадано ${s.won} из ${s.won + s.lost}`, s.returned && `возвращено ${s.returned}`, s.waiting && `ждёт вердикта ${s.waiting}`].filter(Boolean);
  return <p className="betscore"><b><Kin>Ваши ставки</Kin></b><span>{parts.join(', ')}</span><small>На дело не влияет</small></p>;
}
