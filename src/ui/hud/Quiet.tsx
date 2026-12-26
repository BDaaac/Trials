import { useEffect, useState } from 'react';
import { PROVIDERS, type CourtEvent } from '../../core/events.ts';
import { CAST, type CaseView } from '../../shared/view.ts';
import { Kin, StatusMark } from '../kit/index.ts';
import { clock, presence } from './moment.ts';
import './Quiet.css';

const TITLE: Record<string, string> = {
  investigate: 'Участники читают код', cross: 'Участники проверяют чужие находки', rebuttal: 'Обвинение готовит ответ', repro: 'Готовится опыт',
  relevance: 'Опыт сверяют с обвинением', patch: 'Готовится исправление', review: 'Исправление проверяют',
};

/** Часы дела: в эфире настоящее время, в записи время показанного события. */
function useCaseClock(view: CaseView, first: CourtEvent | undefined, live: boolean): number {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  return live && first?.utc ? Math.max(view.tMs, tick - Date.parse(first.utc) + first.tMs) : view.tMs;
}

/** Говорить пока некому: кто чем занят и сколько файлов открыл. Только то, что записал журнал. */
export function Quiet({ view, first, live }: { view: CaseView; first: CourtEvent | undefined; live: boolean }) {
  const time = useCaseClock(view, first, live);
  const title = view.finder && view.stage === 'investigate' ? `${CAST[view.finder].name} ищет ошибки` : TITLE[view.stage] ?? 'Участники работают';
  return (
    <section className="quiet" aria-label={title}>
      <h2 className="quiet__title"><Kin>{title}</Kin></h2>
      <ul className="quiet__list">
        {PROVIDERS.map((id) => {
          const p = view.providers[id];
          const s = presence(p, false);
          return (
            <li key={id} className={`quiet__one quiet__one--${id}`}>
              <p className="quiet__name"><b><Kin>{CAST[id].name}</Kin></b> <span>{CAST[id].cli}</span></p>
              <StatusMark tone={s.tone} className="quiet__state">{s.text}</StatusMark>
              <p className="quiet__facts">
                {p.filesRead > 0 && <span>Прочитано файлов: <b>{p.filesRead}</b></span>}
                {p.state === 'working' && <span>Работает <b>{clock(time - p.since)}</b></span>}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="vh" aria-live="polite">{title}</p>
    </section>
  );
}
