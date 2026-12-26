import { PROVIDERS } from '../../core/events.ts';
import { CAST } from '../../shared/view.ts';
import { CaseAction, Notice } from '../hud/CaseBar.tsx';
import { Hud, NoCase } from '../hud/Hud.tsx';
import { brief, presence, topic, useCaseClock, useMoment } from '../hud/moment.ts';
import { ArrowRightIcon, Button, CasePlate, Display, NamePlate, StatusMark } from '../kit/index.ts';
import { act, useApp } from '../store.ts';
import './Arena.css';

const HEAD = { running: 'Суд идёт', paused: 'Суд ждёт', stopped: 'Суд прерван', interrupted: 'Суд прерван', done: 'Суд идёт' } as const;

export default function Arena() {
  const { file } = useApp();
  const m = useMoment();
  const time = useCaseClock(m.open ? m.now : m.shown, file?.events[0], m.status === 'running');
  if (!file) return <NoCase label="Общий план" />;
  // В эфире участники показаны как есть сейчас, в записи на месте показа
  const view = m.open ? m.now : m.shown;
  const closed = view.status === 'done';
  return (
    <Hud label="Общий план" plan="arena" m={m}
      actions={<Button tone={closed && m.atEnd ? 'ink' : 'pink'} slashes icon={<ArrowRightIcon />} onClick={() => act.go('court')}>В зал суда</Button>}>
      <ul className="arena__cast" aria-label="Участники">
        {PROVIDERS.map((id) => {
          const p = view.providers[id];
          const s = presence(p, closed, time);
          return (
            <li key={id} className={`arena__one arena__one--${id}`} aria-label={`${CAST[id].name}, ${CAST[id].cli}: ${s.text}`}>
              <NamePlate who={id} variant="tag" />
              <p className="arena__state">
                <StatusMark tone={s.tone}>{p.state === 'working' ? brief(s.text) : s.text}</StatusMark>
                {p.filesRead > 0 && <span>Прочитано файлов: {p.filesRead}</span>}
              </p>
            </li>
          );
        })}
      </ul>
      <div className="hud__top">
        <div className="hud__left">
          <CasePlate id={file.summary.id} project={m.now.project || file.summary.project} />
          <div className="arena__head">
            <Display as="h1" size="xl" slab="ink" bolt>{closed ? 'Суд окончен' : HEAD[m.status]}</Display>
            <Display as="p" size="md" slab="yellow">{topic(m)}</Display>
          </div>
        </div>
        <div className="hud__right"><CaseAction m={m} id={file.summary.id} stop="ink" /><Notice m={m} /></div>
      </div>
    </Hud>
  );
}
