import { useEffect, useRef, type ReactNode } from 'react';
import { CAST, STATUS_LABEL } from '../../shared/view.ts';
import { FlaskIcon, GavelIcon, Kin, SpeechIcon, WarnIcon } from '../kit/index.ts';
import { act } from '../store.ts';
import { DOCKET_LABEL, docketOf, type Answered, type DocketState } from './exhibits.ts';
import type { Moment } from './moment.ts';
import './Docket.css';

const ICON: Record<DocketState, ReactNode> = { claimed: <WarnIcon />, disputed: <SpeechIcon />, trial: <FlaskIcon />, sealed: <GavelIcon /> };

/** Рейка улик: всё, что заявлено к показанному месту. Вердикт появляется вместе с событием вердикта. */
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
                <span className="docket__state" key={it.state} aria-hidden="true">{ICON[it.state]}<span>{DOCKET_LABEL[it.state]}</span></span>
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
