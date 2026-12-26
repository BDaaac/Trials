import { useEffect, useRef, useState } from 'react';
import type { Actor } from '../../core/events.ts';
import type { Line } from '../../shared/view.ts';
import { Empty, Panel, roveKeys, Tabs } from '../kit/index.ts';
import { useApp } from '../store.ts';
import { KIND_ICON } from './icons.tsx';
import { clock, KIND, seekTo, speakerName, type Moment } from './moment.ts';
import './Protocol.css';

type Who = 'all' | 'claude' | 'codex' | 'agy' | 'court';
const WHO: { value: Who; label: string }[] = [
  { value: 'all', label: 'Все' }, { value: 'claude', label: 'Рейна' }, { value: 'codex', label: 'Акира' }, { value: 'agy', label: 'Ирис' }, { value: 'court', label: 'Суд' },
];
/** Опыт ведёт программа суда, поэтому его записи лежат в «Суд». */
const belongs = (a: Actor, who: Who) => who === 'all' || a === who || (who === 'court' && a === 'runner');

function Rows({ m, who }: { m: Moment; who: Who }) {
  const events = useApp().file?.events ?? [];
  const list = useRef<HTMLOListElement>(null);
  const here = m.line?.seq ?? 0;
  const lines = m.now.lines.filter((l) => belongs(l.actor, who));
  const current = lines.findLast((l) => l.seq <= here)?.seq;
  // Список следует за показом, но не вырывается из-под руки
  useEffect(() => {
    // Кадр ожидания нужен при открытии: панель показывается после первого рендера списка
    const raf = requestAnimationFrame(() => {
      const ol = list.current;
      const box = ol?.parentElement;
      const row = ol?.querySelector<HTMLElement>('[aria-current]');
      if (!box || !row || ol.matches(':hover, :focus-within')) return;
      box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - row.offsetHeight) / 2;
    });
    return () => cancelAnimationFrame(raf);
  }, [current, who]);
  if (!lines.length) return <Empty title="Записей нет">{who === 'all' ? 'Протокол начнётся с открытия дела.' : 'Этот участник ещё не выступал.'}</Empty>;
  const stop = current ?? lines[0]!.seq;
  const row = (l: Line) => {
    const claim = m.now.claims.find((c) => c.id === l.claimId);
    return (
      <li key={l.seq}>
        <button type="button" tabIndex={l.seq === stop ? 0 : -1} className={`prow prow--${l.actor} ${l.seq > here ? 'is-ahead' : ''}`} aria-current={l.seq === current ? 'step' : undefined} onClick={() => seekTo(events, l.seq)}>
          <span className="prow__icon" aria-hidden="true">{KIND_ICON[l.kind]}</span>
          <span className="prow__head"><b>{speakerName(l.actor)}</b><span>{KIND[l.kind]}{claim ? ` · улика ${claim.evidence}` : ''}</span><time>{clock(l.tMs)}</time></span>
          <span className="prow__text">{l.text}</span>
        </button>
      </li>
    );
  };
  return <ol className="protocol__list" ref={list} onKeyDown={roveKeys}>{lines.map(row)}</ol>;
}

/** Протокол: все реплики и факты дела. Открыт рядом со сценой и показ не останавливает. */
export function Protocol({ m, open, onClose }: { m: Moment; open: boolean; onClose: () => void }) {
  const [who, setWho] = useState<Who>('all');
  return (
    <Panel open={open} onClose={onClose} title="Протокол" modal={false}>
      <div className="protocol">
        <Tabs id="protocol" label="Чьи записи показать" value={who} options={WHO} onChange={setWho} />
        <div className="protocol__body" role="tabpanel" id="protocol-panel" aria-labelledby={`protocol-${who}`}>{open && <Rows m={m} who={who} />}</div>
      </div>
    </Panel>
  );
}
