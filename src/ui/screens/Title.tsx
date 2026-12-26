import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { CaseStatus, CaseSummary } from '../../shared/api.ts';
import { api } from '../api.ts';
import { Brush, Button, Display, Hero, Kin, Raven, Screen, useReducedMotion, useRoster } from '../kit/index.ts';
import { series } from '../art/pick.ts';
import { act, useApp, type Route } from '../store.ts';
import './Title.css';

const STATE: Record<CaseStatus, string> = {
  running: 'идёт', paused: 'ждёт решения', stopped: 'остановлено', interrupted: 'прервано', done: 'завершено',
};
/** Куда возвращает «Продолжить»: незаконченное дело к ходу проверки, законченное к итогу. */
const RETURN_TO: Record<CaseStatus, Route> = {
  running: 'progress', paused: 'recovery', stopped: 'recovery', interrupted: 'recovery', done: 'summary',
};

/** Последнее настоящее дело. Незаконченные важнее завершённых. */
function useLastCase(): CaseSummary | null | undefined {
  const [last, setLast] = useState<CaseSummary | null>();
  useEffect(() => {
    let stale = false;
    void act.run(() => api.listCases()).then((list) => {
      if (stale) return;
      const own = (list ?? []).filter((c) => !c.demo).sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
      setLast(own.find((c) => c.status !== 'done') ?? own[0] ?? null);
    });
    return () => { stale = true; };
  }, []);
  return last;
}

/** Рисунок титула меняется с номером последнего дела. Только нарисованные: см. art/manifest.ts. */
const FIRST = 'bg/title-bg';
const SCENES = [FIRST, ...series('scene/title')];
export const sceneFor = (id: string | undefined): string => SCENES[(Number(id) || 0) % SCENES.length]!;

/** Пока список дел читается, scene пуст и стоит ровный тёмный тон: рисунок не подменяется на глазах. */
const TitleBg = ({ scene }: { scene: string | null }) => (
  <div className={`title__bg ${scene === FIRST ? 'title__bg--first' : ''}`} aria-hidden="true">
    {scene && <img key={scene} src={`${import.meta.env.BASE_URL}${scene}.webp`} alt="" draggable={false} />}
  </div>
);

/** Летящий лист дела с весами. */
const Sheet = ({ n }: { n: number }) => (
  <svg className={`title__sheet title__sheet--${n}`} viewBox="0 0 150 190" aria-hidden="true">
    <path d="M10 14C50 2 96 18 140 6c-8 58 6 116-4 172C92 190 52 172 8 184 16 128 2 70 10 14Z" fill="#fff" stroke="#fff" strokeWidth="12" strokeLinejoin="round" />
    <path d="M10 14C50 2 96 18 140 6c-8 58 6 116-4 172C92 190 52 172 8 184 16 128 2 70 10 14Z" fill="var(--paper)" stroke="var(--ink)" strokeWidth="4" strokeLinejoin="round" />
    <path d="M136 178c-14 4-28 4-42 2 16-6 30-18 40-40 3 13 4 26 2 38Z" fill="var(--paper-3)" stroke="var(--ink)" strokeWidth="2.500" />
    <g fill="none" stroke="var(--ink)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M75 34v52M58 90h34M42 46l66-6M42 46 31 68h23L42 46ZM108 40 97 62h23l-12-22Z" />
    </g>
    <path d="M30 110c26-7 60 6 90-2M31 126c26-7 54 6 78-1M30 142c28-7 60 6 86-2M31 158c18-5 34 2 50 1" fill="none" stroke="#6b6455" strokeWidth="3.500" />
  </svg>
);

const Mark = () => <i className="title__mark" />;

export default function Title() {
  const { settings, providers } = useApp();
  const roster = useRoster();
  const last = useLastCase();
  const reduced = useReducedMotion();
  const [version, setVersion] = useState('');
  const [opening, setOpening] = useState<'demo' | 'last' | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => { void api.version().then(setVersion, () => {}); }, []);

  const open = async (what: 'demo' | 'last') => {
    setOpening(what);
    if (what === 'demo') await act.openCase('000', 'court');
    else if (last) await act.openCase(last.id, RETURN_TO[last.status], 'end');
    setOpening(null);
  };
  const onMove = (e: PointerEvent) => {
    if (reduced || e.pointerType !== 'mouse') return;
    stage.current?.style.setProperty('--px', (e.clientX / innerWidth - 0.5).toFixed(3));
    stage.current?.style.setProperty('--py', (e.clientY / innerHeight - 0.5).toFixed(3));
  };
  const scene = last === undefined ? null : sceneFor(last?.id);
  const ready = roster && Object.values(roster).filter(Boolean).length;

  return (
    <Screen label="Главное меню" backdrop={<TitleBg scene={scene} />}>
      <div className="title" ref={stage} onPointerMove={onMove}>
        {/* На новых титулах герои уже нарисованы: своих поверх не ставим */}
        {scene === FIRST && <><Sheet n={1} /><Sheet n={2} /><Sheet n={3} />
        <div className="title__cast" aria-hidden="true">
          <Hero who="codex" pose="think" className="title__hero title__hero--codex" />
          <Hero who="agy" pose="speak" className="title__hero title__hero--agy" />
          <Hero who="claude" pose="object" className="title__hero title__hero--claude" />
        </div>
        <Sheet n={4} /><Sheet n={5} /></>}

        <div className="title__logo">
          <Brush seed={5} w={900} h={400} className="title__brush" />
          <Raven className="title__raven" />
          <i className="title__bolt" aria-hidden="true" />
          <Display as="h1" size="hero" tilt={9} className="title__name">The Court</Display>
          <p className="title__motto"><Kin>Автономная проверка кода</Kin></p>
        </div>

        <nav className="title__menu" aria-label="Главное меню">
          <Button tone="pink" size="xl" icon={<Mark />} className="title__item" style={{ '--n': 0 } as CSSProperties}
            onClick={() => act.go(settings.castSeen ? 'new' : 'cast')}>Начать дело</Button>
          <div className="title__line" style={{ '--n': 1 } as CSSProperties}>
            <Button tone="paper" size="lg" icon={<Mark />} className="title__item" busy={opening === 'last'}
              why={last === undefined ? 'Ищу сохранённые дела' : last ? null : 'Сохранённых дел пока нет'} onClick={() => void open('last')}>Продолжить</Button>
            {last && <p className="title__note" title={last.project}><b>№ {last.id}</b> {STATE[last.status]}</p>}
          </div>
          <Button tone="yellow" size="lg" icon={<Mark />} className="title__item" style={{ '--n': 2 } as CSSProperties} busy={opening === 'demo'} onClick={() => void open('demo')}>Демонстрация</Button>
          <Button tone="paper" size="lg" icon={<Mark />} className="title__item" style={{ '--n': 3 } as CSSProperties} onClick={() => act.go('archive')}>Архив дел</Button>
          <Button tone="paper" size="lg" icon={<Mark />} className="title__item" style={{ '--n': 4 } as CSSProperties} onClick={() => act.go('settings')}>Настройки</Button>
        </nav>

        <button type="button" className="title__roster" onClick={() => act.go('cast')}>
          <span className="title__dots" aria-hidden="true">{(['claude', 'codex', 'agy'] as const).map((id) => <i key={id} className={!roster ? 'is-wait' : roster[id] ? 'is-on' : 'is-off'} />)}</span>
          <span>{providers ? <>Состав <b>{ready}/3</b></> : 'Проверяю состав'}</span>
        </button>
        {version && <p className="title__version"><i /><i />Версия / {version}</p>}
      </div>
    </Screen>
  );
}
