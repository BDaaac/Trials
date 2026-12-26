import { useEffect, useRef } from 'react';
import { CAST, STATUS_LABEL } from '../../shared/view.ts';
import { Kin } from '../kit/index.ts';
import { act } from '../store.ts';
import { DOCKET_LABEL, docketOf, type Answered } from './exhibits.ts';
import type { Moment } from './moment.ts';
import './Docket.css';

/** Рейка улик: всё, что заявлено к показанному месту. Вердикт появляется вместе с событием вердикта. На виду только номера, ход дела в подсказке и для диктора. */
export function Docket({ m }: { m: Moment }) {
  const items = docketOf(m.shown);
  const here = m.quiet ? undefined : m.claim?.id;
  const row = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = row.current?.querySelector<HTMLElement>('[aria-current]'), box = row.current;
    if (el && box) box.scrollLeft = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
  }, [here]);
  if (!items.length) return null;
  return (
    <nav className="docket" aria-label="Улики дела">
      <ol className="docket__row" ref={row}>
        {items.map((it) => {
          const word = it.verdict ? STATUS_LABEL[it.verdict].toLowerCase() : DOCKET_LABEL[it.state];
          return (
            <li key={it.id}>
              <button type="button" className={`docket__one docket__one--${it.state} ${it.verdict ? `docket__one--${it.verdict.toLowerCase()}` : ''}`} aria-current={it.id === here || undefined}
                aria-label={`Улика ${it.evidence}, ${word}: ${it.title}`} title={`${it.title}\n${word}`} onClick={() => act.go('evidence', { claimId: it.id })}>
                <b><Kin>{it.evidence}</Kin></b>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Фраза, на которую отвечает говорящий. Стоит над его репликой. */
export const Answer = ({ to, text }: Answered) => (
  <span className={`answer answer--${to}`} title={text}><b>В ответ: {CAST[to].name}</b><q>{text}</q></span>
);
