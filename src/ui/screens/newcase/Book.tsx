import { PROVIDERS, type ProviderId } from '../../../core/events.ts';
import type { ProviderInfo } from '../../../shared/api.ts';
import { CAST } from '../../../shared/view.ts';
import { CheckIcon, Hero, Kin, Raven, WarnIcon } from '../../kit/index.ts';
import { isBlocked } from './model.ts';
import './Book.css';

/** Раскрытый том дела: тушевые корешки, бумажный обрез, закладки. */
const BookArt = () => (
  <svg className="book__art" viewBox="0 0 960 330" preserveAspectRatio="none" aria-hidden="true">
    <g stroke="#fff" strokeWidth="13" strokeLinejoin="round" fill="#fff">
      <path d="M8 72 352 62 430 24 652 66 952 78 926 340 -10 340Z" />
    </g>
    <g fill="var(--paper)" stroke="var(--ink)" strokeWidth="5" strokeLinejoin="round">
      <path d="M22 74C130 40 262 34 354 66l2 40L14 110Z" /><path d="M652 70c96-40 210-40 290-2l-6 42-286 2Z" />
      <path d="M356 70C440 6 580 8 656 72l-4 46H358Z" />
    </g>
    <path d="M40 84c100-28 220-32 306-8M44 95c100-24 220-26 304-6M372 74c80-46 190-46 268 4M374 88c80-44 186-42 264 4M664 80c90-28 180-28 268-4M664 92c90-24 180-24 266-4" fill="none" stroke="#6b6455" strokeWidth="2.500" />
    <g stroke="var(--ink)" strokeWidth="4"><path d="M748 26h46l-6 52h-48Z" fill="var(--yellow)" /><path d="M806 12h50l-6 62h-52Z" fill="var(--pink)" /></g>
    <path d="M12 98 350 106 372 340H-14Z" fill="#14151c" stroke="var(--ink)" strokeWidth="6" strokeLinejoin="round" />
    <path d="M944 100 654 108 632 340h286Z" fill="#14151c" stroke="var(--ink)" strokeWidth="6" strokeLinejoin="round" />
    <path d="M350 106C440 58 570 58 654 108l-22 232H372Z" fill="#1b1d26" stroke="var(--ink)" strokeWidth="6" strokeLinejoin="round" />
    <path d="m350 106 22 234h26L372 98ZM654 108l-22 232h-26l26-242Z" fill="var(--pink)" stroke="var(--ink)" strokeWidth="4" />
    <path d="M30 118 330 124M34 130l298 6M926 120l-250 6M922 132l-246 6" stroke="#4a4d5c" strokeWidth="3" />
  </svg>
);

/**
 * Трое над томом дела. Ярлыки программ на обложке это выключатели участников:
 * в полном режиме и когда ищет один, их можно снимать, в быстром выбран ровно один.
 */
export function Book({ providers, chosen, single, onChange }: {
  providers: ProviderInfo[] | null; chosen: readonly ProviderId[]; single: boolean; onChange: (ids: ProviderId[]) => void;
}) {
  const toggle = (id: ProviderId) => {
    if (single) onChange([id]);
    else onChange(PROVIDERS.filter((p) => (p === id ? !chosen.includes(p) : chosen.includes(p))));
  };
  return (
    <div className="book">
      <div className="book__cast" aria-hidden="true">
        <Hero who="codex" pose="think" className={`book__hero book__hero--codex ${chosen.includes('codex') ? '' : 'book__hero--off'}`} />
        <Hero who="claude" pose="speak" flip className={`book__hero book__hero--claude ${chosen.includes('claude') ? '' : 'book__hero--off'}`} />
        <Hero who="agy" pose="idle" className={`book__hero book__hero--agy ${chosen.includes('agy') ? '' : 'book__hero--off'}`} />
      </div>
      <div className="book__tome">
        <BookArt />
        <Raven className="book__raven" />
        <fieldset className="book__tags">
          <legend className="vh">{single ? 'Кто проверяет в быстром режиме' : 'Участники дела'}</legend>
          {PROVIDERS.map((id) => {
            const info = providers?.find((p) => p.id === id);
            const on = chosen.includes(id), bad = !!info && isBlocked(info);
            return (
              <button key={id} type="button" className={`book__tag book__tag--${id} ${on ? 'is-on' : ''} ${bad ? 'is-bad' : ''}`} aria-pressed={on} onClick={() => toggle(id)}
                aria-label={`${CAST[id].name}, ${CAST[id].cli}${bad ? `. ${info.problem}` : ''}`}
                title={`${CAST[id].name}: ${on ? 'участвует, нажмите, чтобы снять' : 'не участвует, нажмите, чтобы взять'}${bad ? `. ${info.problem}` : ''}`}>
                <i aria-hidden="true">{on ? bad ? <WarnIcon /> : <CheckIcon /> : null}</i><Kin>{CAST[id].cli}</Kin>
              </button>
            );
          })}
        </fieldset>
      </div>
    </div>
  );
}
