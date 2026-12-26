import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import { PROVIDERS } from '../../core/events.ts';
import { CAST, STATUS_LABEL, type Line } from '../../shared/view.ts';
import { Button, DocIcon, EyeIcon, EyeOffIcon, IconButton, Kin, LiveIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, RefreshIcon, Spinner } from '../kit/index.ts';
import { act, player, useApp, usePlayer } from '../store.ts';
import { KIND_ICON } from './icons.tsx';
import { clock, seekTo, speakerName, toggleShow, topic, type Moment } from './moment.ts';
import './Deck.css';

const RATES = [1, 2, 4] as const;
const MARKS = new Set<Line['kind']>(['claim', 'objection', 'test', 'verdict']);

/** Шкала дела. Деление это реплика или факт, а не секунда: ожидание участников место не занимает. */
function Track({ m }: { m: Moment }) {
  const events = useApp().file?.events ?? [];
  const { lines, claims } = m.now;
  const at = Math.max(0, m.shown.lines.length - 1);
  const last = Math.max(1, lines.length - 1);
  const here = lines[at];
  return (
    <div className="track" style={{ '--at': at / last } as CSSProperties}>
      <i className="track__rail" aria-hidden="true" />
      <span className="track__marks" aria-hidden="true">
        {lines.map((l, i) => {
          // Запуск опыта и его исход это одна метка: важен исход
          if (!MARKS.has(l.kind) || (l.kind === 'test' && l.pose === 'think')) return null;
          const claim = claims.find((c) => c.id === l.claimId);
          const what = l.kind === 'verdict' && claim ? `Вердикт: ${STATUS_LABEL[claim.status].toLowerCase()}` : l.text;
          return <i key={l.seq} className={`track__mark track__mark--${l.kind} ${i <= at ? 'is-past' : ''}`} style={{ '--x': i / last } as CSSProperties} title={what}>{KIND_ICON[l.kind]}</i>;
        })}
      </span>
      <input type="range" min={0} max={last} step={1} value={at} disabled={lines.length < 2} aria-label="Место в деле"
        aria-valuetext={here ? `${at + 1} из ${lines.length}. ${speakerName(here.actor)}: ${here.text}` : 'Записей пока нет'}
        onChange={(e) => { const l = lines[Number(e.target.value)]; if (l) seekTo(events, l.seq); }} />
    </div>
  );
}

/** Где показ относительно дела: в эфире, отстал или это запись. */
function LiveSlot({ m }: { m: Moment }) {
  const { live } = usePlayer();
  // Кнопка исчезнет вместе с отставанием: фокус переходит на паузу.
  const toLive = () => {
    player.toLive();
    document.querySelector<HTMLElement>('.deck__play')?.focus();
  };
  if (!m.open) return <span className="deck__live deck__live--rec"><i aria-hidden="true" /><Kin>{m.now.demo ? 'Запись демо' : 'Запись'}</Kin></span>;
  if (m.status === 'paused' && m.atEnd) return <span className="deck__live"><PauseIcon /><Kin>Дело ждёт</Kin></span>;
  if (live && m.atEnd) return <span className="deck__live deck__live--on"><LiveIcon /><Kin>В эфире</Kin></span>;
  return (
    <Button size="sm" tone="yellow" icon={<LiveIcon />} className="deck__tolive" onClick={toLive}
      aria-label={m.missed ? `К эфиру. Пропущено событий: ${m.missed}` : 'К эфиру'}>
      <Kin>К эфиру</Kin>{m.missed > 0 && <b className="deck__missed">+{m.missed}</b>}
    </Button>
  );
}

/** Жёлтая плашка: в эфире занятие участника, в записи предмет разбирательства. */
function Now({ m }: { m: Moment }) {
  const busy = m.status === 'running' ? PROVIDERS.map((id) => m.now.providers[id]).findLast((p) => p.state === 'working') : undefined;
  const text = busy ? `${CAST[busy.id].cli} ${busy.activity}` : topic(m);
  return <p className="deck__now" title={text}><span>{busy && <Spinner />}<b>{text}</b></span></p>;
}

/** Пульт показа. Управляет только курсором: дело и участники от него не зависят. */
export function Deck({ m, protocol, onProtocol, text, children }: { m: Moment; protocol: boolean; onProtocol: () => void; /** Видна ли табличка с текстом. undefined: таблички на экране нет. */ text?: boolean; children?: ReactNode }) {
  const { playing, rate } = usePlayer();
  const over = m.atEnd && !playing && !m.open;
  const label = playing ? 'Пауза показа' : over ? 'Показать снова' : 'Продолжить показ';
  // Стрелки работают и тогда, когда фокус остался на кнопке пульта
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === 'ArrowLeft') player.prev();
    else if (e.key === 'ArrowRight') player.next();
    else return;
    e.preventDefault();
  };
  return (
    <section className="deck" aria-label="Пульт показа" onKeyDown={onKeyDown}>
      <Track m={m} />
      <div className="deck__row">
        <Button size="sm" className="deck__play" icon={playing ? <PauseIcon /> : over ? <RefreshIcon /> : <PlayIcon />} onClick={toggleShow}>{label}</Button>
        <span className="deck__steps">
          <IconButton label="Предыдущая реплика" onClick={() => player.prev()} aria-disabled={m.shown.lines.length <= 1 || undefined}><PrevIcon /></IconButton>
          <IconButton label="Следующая реплика" onClick={() => player.next()} aria-disabled={m.atEnd || undefined}><NextIcon /></IconButton>
        </span>
        <span className="deck__rates" role="group" aria-label="Скорость показа">
          {RATES.map((r) => <button key={r} type="button" aria-pressed={r === rate} aria-label={`Скорость ${r}×`} onClick={() => player.setRate(r)}><span>{r}×</span></button>)}
        </span>
        <LiveSlot m={m} />
        <Now m={m} />
        <span className="deck__time" title="Запись протокола и время дела"><b>{m.shown.lines.length}/{m.now.lines.length}</b><i>{clock(m.shown.tMs)}</i></span>
        {text !== undefined && <Button size="sm" tone={text ? 'ink' : 'yellow'} className="deck__text" icon={text ? <EyeOffIcon /> : <EyeIcon />} title="Клавиша H" onClick={() => act.showText(!text)}>{text ? 'Скрыть текст' : 'Показать текст'}</Button>}
        <Button size="sm" className="deck__protocol" icon={<DocIcon />} aria-expanded={protocol} onClick={onProtocol}>Протокол</Button>
        {children}
      </div>
    </section>
  );
}
