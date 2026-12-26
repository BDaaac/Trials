import { useLayoutEffect, useRef } from 'react';
import { PROVIDERS, type ProviderId } from '../../core/events.ts';
import { ravenWaits } from '../../shared/raven.ts';
import { CAST, type CaseView } from '../../shared/view.ts';
import type { Watch } from '../art/watch.ts';
import { Kin, StatusMark } from '../kit/index.ts';
import { brief, clock, presence } from './moment.ts';
import './Quiet.css';

/** Что делают сейчас: для одного и для нескольких. */
const DOES: Record<string, readonly [string, string]> = {
  investigate: ['читает код', 'читают код'], cross: ['проверяет чужие находки', 'проверяют чужие находки'], rebuttal: ['готовит ответ', 'готовят ответ'],
  repro: ['готовит опыт', 'готовят опыт'], relevance: ['сверяет опыт с обвинением', 'сверяют опыт с обвинением'],
  patch: ['готовит исправление', 'готовят исправление'], review: ['проверяет исправление', 'проверяют исправление'],
};

const names = (ids: readonly ProviderId[]) => ids.map((id) => CAST[id].name).join(', ').replace(/, ([^,]+)$/, ' и $1');

/** Говорить пока некому: кто чем занят и сколько файлов открыл. Только то, что записал журнал. */
export function Quiet({ view, watch, time }: { view: CaseView; watch: Watch | null; time: number }) {
  // Картина ожидания встаёт над табличкой: её верх меняется вместе с окном, размером текста и числом строк
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = box.current!, hud = el.closest<HTMLElement>('.hud'), main = el.parentElement;
    if (!hud || !main) return;
    const see = new ResizeObserver(() => hud.style.setProperty('--room', `${el.getBoundingClientRect().top - main.getBoundingClientRect().top}px`));
    see.observe(el);
    see.observe(main);
    return () => see.disconnect();
  }, []);
  const cast = PROVIDERS.filter((id) => view.providers[id].state !== 'absent');
  const busy = cast.filter((id) => view.providers[id].state === 'working');
  const [one, many] = DOES[view.stage] ?? ['работает', 'работают'];
  const title = busy.length ? `${names(busy)} ${busy.length > 1 ? many : one}` : 'Участники работают';
  return (
    <section ref={box} className="quiet" aria-label={title}>
      <h2 className="quiet__title"><Kin>{title}</Kin></h2>
      <ul className={`quiet__list quiet__list--${cast.length}`}>
        {cast.map((id) => {
          const p = view.providers[id];
          const s = presence(p, false, time);
          const working = p.state === 'working';
          return (
            <li key={id} className={`quiet__one quiet__one--${id} ${watch?.who === id ? 'is-shown' : ''}`}>
              <p className="quiet__name"><b><Kin>{CAST[id].name}</Kin></b> <span>{CAST[id].cli}</span></p>
              <StatusMark tone={s.tone} className="quiet__state"><span title={s.text}>{working ? brief(s.text) : s.text}</span></StatusMark>
              <p className="quiet__facts">
                {p.filesRead > 0 && <span>Прочитано файлов: <b>{p.filesRead}</b></span>}
                {working && <span>Работает <b>{clock(time - p.since)}</b></span>}
                {p.state === 'done' && p.stage === view.stage && <span>Работа заняла <b>{clock(p.until - p.since)}</b></span>}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="quiet__raven"><b>Ворон</b> {ravenWaits(view, watch)}</p>
      <p className="vh" aria-live="polite">{title}</p>
    </section>
  );
}
