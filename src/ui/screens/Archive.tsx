import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PROVIDERS, type CourtEvent, type ProviderId } from '../../core/events.ts';
import type { CaseStatus, CaseSummary } from '../../shared/api.ts';
import { actorName } from '../../shared/view.ts';
import { api } from '../api.ts';
import { ArtBack } from '../art/ArtBack.tsx';
import { series, turn } from '../art/pick.ts';
import {
  Backdrop, Button, Cell, ChevronIcon, DemoMark, Dialog, Display, Empty, Folder, Hero, IconButton, Kin, PlayIcon, Portrait, RavenMark, Screen, Spinner, StatusMark, TrashIcon,
  type MarkTone,
} from '../kit/index.ts';
import { act, player, useApp } from '../store.ts';
import { resumeCase, useBusy } from './work/control.tsx';
import { clock, plural } from './work/facts.ts';
import { marksOf, reelMs, spread, waveOf, type Mark } from './work/reel.ts';
import './Archive.css';

const STATE: Record<CaseStatus, { tone: MarkTone; word: string }> = {
  running: { tone: 'wait', word: 'идёт сейчас' }, paused: { tone: 'warn', word: 'ждёт решения' }, stopped: { tone: 'off', word: 'остановлено' },
  interrupted: { tone: 'warn', word: 'прервано' }, done: { tone: 'ok', word: 'закрыто' },
};
/** Так главный процесс отмечает дело, чей журнал не прочитать. */
const isBroken = (c: CaseSummary) => c.project.startsWith('Журнал повреждён');
const isActor = (a: string): a is ProviderId => (PROVIDERS as readonly string[]).includes(a);

function when(c: CaseSummary): string {
  if (c.demo) return 'Записанный пример';
  if (!c.startedAt) return 'Дата не записана';
  const d = new Date(c.startedAt);
  const year = d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' as const;
  return d.toLocaleDateString('ru', { day: 'numeric', month: 'long', year });
}
const result = ({ counts: n }: CaseSummary) =>
  n.confirmed + n.refuted + n.open ? `подтверждено ${n.confirmed}, опровергнуто ${n.refuted}, без решения ${n.open}` : 'обвинений нет';

/** Журнал выбранного дела: только для ленты, открытое в приложении дело не трогаем. */
function useEvents(c: CaseSummary | undefined): readonly CourtEvent[] | null {
  const key = c && !isBroken(c) ? c.id : null;
  const [got, setGot] = useState<{ key: string; events: readonly CourtEvent[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    let stale = false;
    void act.run(() => api.openCase(key)).then((f) => !stale && f && setGot({ key, events: f.events }));
    return () => { stale = true; };
  }, [key]);
  return got && got.key === key ? got.events : null;
}

async function watch(id: string, mark?: Mark) {
  if (!mark) return act.openCase(id, 'court', 'start');
  await act.openCase(id, 'court', 'end');
  player.seek(mark.shown);
  player.play();
}

function Vinyl({ spin }: { spin: boolean }) {
  return (
    <div className="ar__deck" aria-hidden="true">
      <div className={`ar__disc ${spin ? 'is-on' : ''}`}><i className="ar__label"><RavenMark /></i></div>
      <i className="ar__shine" />
      <svg className="ar__arm" viewBox="0 0 160 400">
        <path d="M100 46 96 230 48 316" fill="none" stroke="#08090d" strokeWidth="22" strokeLinejoin="round" /><path d="M100 46 96 230 48 316" fill="none" stroke="#c9c6cc" strokeWidth="12" strokeLinejoin="round" /><path d="M97 60v166" stroke="#fff" strokeWidth="3" />
        <path d="m58 292 26 15-34 58-28-16z" fill="#2a2d38" stroke="#08090d" strokeWidth="6" /><path d="m24 350 27 15-9 16-27-15z" fill="#ff007f" stroke="#08090d" strokeWidth="5" />
        <circle cx="100" cy="48" r="42" fill="#17181f" stroke="#fff" strokeWidth="4" /><circle cx="100" cy="48" r="38" fill="none" stroke="#08090d" strokeWidth="5" /><circle cx="100" cy="48" r="23" fill="#8d8a92" stroke="#08090d" strokeWidth="5" /><circle cx="94" cy="42" r="7" fill="#e6e3e8" />
      </svg>
    </div>
  );
}

function MarkRow({ mark, onPlay }: { mark: Mark; onPlay: () => void }) {
  return (
    <li>
      <button type="button" className="ar__mark" onClick={onPlay}>
        <span className="ar__face">{isActor(mark.actor) ? <Portrait who={mark.actor} pose="idle" tone="mono" pop /> : <RavenMark />}</span>
        <b className="ar__at">{clock(mark.at)}</b>
        <span className="ar__what">{mark.label}<small>{actorName(mark.actor)}</small></span>
        <i className="ar__play" aria-hidden="true"><PlayIcon /></i>
      </button>
    </li>
  );
}

function CaseRow({ c, chosen, open, onOpen, onDelete, marks }: { c: CaseSummary; chosen: boolean; open: boolean; onOpen: () => void; onDelete: () => void; marks: readonly Mark[] | null }) {
  const s = isBroken(c) ? { tone: 'bad' as const, word: 'не читается' } : STATE[c.status];
  return (
    <li className={`ar__case ${chosen ? 'is-chosen' : ''} ${open ? 'is-open' : ''}`} aria-current={chosen || undefined}>
      <Cell className="ar__card">
        <button type="button" className="ar__pick" aria-expanded={open} onClick={(e) => { const li = e.currentTarget.closest('li'); onOpen(); requestAnimationFrame(() => li?.scrollIntoView({ block: 'nearest' })); }} title={c.project}>
          <b className="ar__id"><Kin>{c.id}</Kin></b><i aria-hidden="true">/</i>
          <span className="ar__name">{c.project}</span>
          {c.demo && <DemoMark />}
          <span className="ar__meta">{isBroken(c) ? 'Открыть это дело нельзя, его можно удалить.' : `${when(c)}. ${result(c)[0]!.toUpperCase()}${result(c).slice(1)}.`}</span>
          {c.about && <span className="ar__about" title={c.about}>{open ? c.about : c.about.split('. ').slice(0, 2).join('. ').replace(/\.?$/, '.')}</span>}
          <StatusMark tone={s.tone} className="ar__state">{s.word}</StatusMark>
          <ChevronIcon className="ar__chev" />
        </button>
        {!c.demo && c.status !== 'running' && <IconButton label={`Удалить дело ${c.id}`} className="ar__del" onClick={onDelete}><TrashIcon /></IconButton>}
      </Cell>
      {open && !isBroken(c) && (
        marks === null ? <p className="ar__wait"><Spinner /> Читаю журнал</p>
          : marks.length ? <ul className="ar__marks" aria-label="Важные моменты">{marks.slice(0, 3).map((m) => <MarkRow key={m.shown} mark={m} onPlay={() => void watch(c.id, m)} />)}</ul>
            : <p className="ar__wait">Обвинений в этом деле не было.</p>
      )}
    </li>
  );
}

/** Шкала событий: волна собрана из настоящего журнала, метки ведут в нужный момент. */
function Reel({ c, events, marks }: { c: CaseSummary; events: readonly CourtEvent[]; marks: readonly Mark[] }) {
  const tags = useRef<HTMLDivElement>(null);
  /** Шаг подписей в процентах ленты: меряем самую широкую, чтобы они не легли друг на друга. */
  const [gap, setGap] = useState(15.5);
  const total = reelMs(events);
  const wave = useMemo(() => waveOf(events), [events]);
  const pts = marks.map((m) => (m.at / Math.max(total, 1)) * 100);
  useLayoutEffect(() => {
    const el = tags.current!;
    const measure = () => setGap(Math.min(100, ((Math.max(...[...el.querySelectorAll('button')].map((b) => b.offsetWidth)) + 6) / el.clientWidth) * 100));
    const ro = new ResizeObserver(measure);
    if (marks.length) ro.observe(el);
    return () => ro.disconnect();
  }, [marks]);
  const few = marks.slice(0, Math.floor(100 / gap + 0.01));
  const left = spread(pts.slice(0, few.length), gap, 100 - gap);
  return (
    <section className="ar__reel" aria-label={`Шкала показа, ${clock(total)}`}>
      <div className="ar__band">
        <button type="button" className="ar__start" aria-label="Смотреть с начала" title="Смотреть с начала" onClick={() => void watch(c.id)}><PlayIcon /></button>
        <div className="ar__wave" aria-hidden="true">
          <svg viewBox={`0 0 ${wave.length * 6} 100`} preserveAspectRatio="none"><path d={wave.map((h, i) => `M${i * 6 + 3} ${50 - h * 46}V${50 + h * 46}`).join('')} vectorEffect="non-scaling-stroke" /></svg>
          {few.map((m, i) => <i key={m.shown} className="ar__pin" style={{ left: `${pts[i]}%` }} />)}
        </div>
        <span className="ar__total">{clock(total)}</span>
      </div>
      <div className="ar__tags" ref={tags}>
        <svg className="ar__links" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">{few.map((m, i) => <path key={m.shown} d={`M${pts[i]} 0L${left[i]! + 1.6} 10`} vectorEffect="non-scaling-stroke" />)}</svg>
        {few.map((m, i) => <button key={m.shown} type="button" className="ar__tag" style={{ left: `${left[i]}%` }} onClick={() => void watch(c.id, m)}><b>{clock(m.at)}</b><span>{m.label}</span></button>)}
      </div>
    </section>
  );
}

function MainAction({ c, first }: { c: CaseSummary; first: boolean }) {
  const { busy, run } = useBusy();
  if (isBroken(c)) return null;
  if (c.status === 'running') return <Button tone="yellow" size="lg" icon={<PlayIcon />} onClick={() => act.openCase(c.id, 'progress', 'end')}>Ход проверки</Button>;
  if (c.status === 'done') return <><Button tone="yellow" size="lg" onClick={() => void watch(c.id)}>Смотреть повтор</Button>{first && <Button tone="ink" size="md" onClick={() => act.go('new')}>Новое дело</Button>}</>;
  const resume = () => run('resume', async () => {
    if (c.status === 'paused') return act.openCase(c.id, 'recovery', 'end');
    if (!await resumeCase(c.id)) return;
    await act.openCase(c.id, 'progress', 'end');
    player.toLive();
  });
  return (
    <>
      <Button tone="yellow" size="lg" busy={!!busy} onClick={resume}>{c.status === 'paused' ? 'Решить сбой' : 'Продолжить'}</Button>
      <Button tone="ink" size="md" onClick={() => void watch(c.id)}>Смотреть запись</Button>
    </>
  );
}

export default function Archive() {
  const { file } = useApp();
  const [list, setList] = useState<CaseSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(file?.summary.id ?? null);
  /** Моменты дела раскрыты сразу, только если список короткий: иначе он не виден. */
  const [wide, setWide] = useState<boolean | null>(null);
  const [doomed, setDoomed] = useState<CaseSummary | null>(null);
  const { busy, run } = useBusy();
  const load = async () => {
    setFailed(false);
    const got = await act.run(() => api.listCases());
    if (got) setList(got);
    else setFailed(true);
  };
  useEffect(() => void load(), []);

  const chosen = list?.find((c) => c.id === openId) ?? list?.[0];
  const events = useEvents(chosen);
  const marks = useMemo(() => events && marksOf(events), [events]);
  const isWide = wide ?? (list?.length ?? 0) <= 3;
  const onlyDemo = !!list?.length && list.every((c) => c.demo);
  const remove = () => run('delete', async () => {
    const c = doomed!;
    const ok = await act.run(async () => { await api.deleteCase(c.id); return true; });
    setDoomed(null);
    if (!ok) return;
    act.toast(`Дело ${c.id} удалено.`);
    await load();
  });

  return (
    <Screen label="Архив дел" className="ar" backdrop={<ArtBack path={turn(series('scene/archive'), 'archive', Number(file?.summary.id ?? 0) || 0)} fallback={<Backdrop seed={31} focus={[640, 330]} splats={11} dark="bottom" />} />}>
      <div className="ar__cast" aria-hidden="true">
        <Hero who="codex" pose="think" className="ar__hero ar__hero--codex" /><Hero who="claude" pose="idle" className="ar__hero ar__hero--claude" /><Hero who="agy" pose="speak" className="ar__hero ar__hero--agy" />
      </div>
      <Vinyl spin={!!marks?.length} />
      <Display as="h1" size="xl" slab="ink" tilt={7} className="ar__title">Архив дел</Display>

      <Folder className="ar__folder">
        {failed ? <Empty title="Архив не открылся" action={<Button tone="ink" onClick={load}>Попробовать ещё раз</Button>}>Файлы дел остались на месте.</Empty>
          : !list ? <p className="ar__wait"><Spinner /> Читаю архив</p>
            : !list.length ? <Empty title="Архив пуст" action={<Button tone="pink" onClick={() => act.go('new')}>Новое дело</Button>}>Здесь появятся ваши проверки.</Empty>
              : (
                <div className="ar__page">
                  <p className="ar__sum"><b>{plural(list.length, 'дело', 'дела', 'дел')}</b>{onlyDemo ? <span>Своих дел пока нет, это пример.</span> : chosen && !isBroken(chosen) && <span>Дело {chosen.id}: проверка шла {clock(chosen.durationMs)}</span>}</p>
                  <ul className="ar__list" data-scroll>
                    {list.map((c) => <CaseRow key={c.id} c={c} chosen={c.id === chosen?.id} open={c.id === chosen?.id && isWide} marks={c.id === chosen?.id ? marks : null} onOpen={() => { setWide(c.id !== chosen?.id || !isWide); setOpenId(c.id); }} onDelete={() => setDoomed(c)} />)}
                  </ul>
                </div>
              )}
      </Folder>

      <footer className="ar__foot">
        {chosen && events && marks && <Reel c={chosen} events={events} marks={marks} />}
        <div className="ar__main">{chosen && <MainAction key={chosen.id} c={chosen} first={onlyDemo} />}</div>
      </footer>

      <Dialog open={!!doomed} title={`Удалить дело ${doomed?.id ?? ''}?`} confirm="Удалить навсегда" cancel="Оставить" busy={!!busy} onConfirm={remove} onCancel={() => setDoomed(null)}>
        <p>Журнал, улики, опыты и исправления этого дела сотрутся с диска. Вернуть их нельзя.</p>
        <p>Сам проект{doomed && !isBroken(doomed) ? ` ${doomed.project}` : ''} не изменится.</p>
      </Dialog>
    </Screen>
  );
}
