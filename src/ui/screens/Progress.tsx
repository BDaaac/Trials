import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { PROVIDERS, type CourtEvent, type ProviderId } from '../../core/events.ts';
import { actorName, CAST, modelName, type CaseView, type Line, type LineKind, type Pose } from '../../shared/view.ts';
import { api } from '../api.ts';
import { Vigil } from '../art/Vigil.tsx';
import { useWatch } from '../hud/moment.ts';
import { heroArt } from '../art/pick.ts';
import {
  Backdrop, Button, CheckIcon, Dialog, Display, DocIcon, FileIcon, FlaskIcon, Folder, FolderIcon, GavelIcon, Kin, LayersIcon, MinusIcon, PlayIcon,
  Portrait, PulseIcon, roveKeys, ScaleIcon, Screen, SearchIcon, SpeechIcon, Spinner, StatusMark, StopIcon, TimerIcon, WarnIcon,
} from '../kit/index.ts';
import { act, player } from '../store.ts';
import { NoCase, resumeCase, useBusy } from './work/control.tsx';
import { attemptsOf, clock, doingOf, plural, STEPS, stageLabel, stepsOf, type Attempt, type StepState } from './work/facts.ts';
import { useCaseHere, useRecoveryJump } from './work/useCaseHere.ts';
import './Progress.css';

const STEP_WORD: Record<StepState, string> = { done: 'пройден', now: 'идёт сейчас', skipped: 'не понадобился', ahead: 'впереди' };
const LINE_ICON: Record<LineKind, ReactNode> = {
  info: <FolderIcon />, claim: <SearchIcon />, objection: <WarnIcon />, doubt: <SpeechIcon />, support: <CheckIcon />, maintain: <SpeechIcon />, note: <FlaskIcon />, concession: <SpeechIcon />, test: <FlaskIcon />,
  step: <LayersIcon />, verdict: <GavelIcon />, patch: <DocIcon />, problem: <WarnIcon />,
};
/** Факты участника на виду у всех: засечки на его шкале. */
const PUBLIC = new Set(['CLAIM', 'OBJECTION', 'SUPPORT', 'CONCESSION', 'PATCH_CREATED', 'PATCH_REVIEWED']);
const POSE: Partial<Record<CaseView['providers'][ProviderId]['state'], Pose>> = { working: 'think', done: 'speak', failed: 'shock' };

function Steps({ events }: { events: readonly CourtEvent[] }) {
  const states = stepsOf(events);
  return (
    <ol className="pr__steps" aria-label="Этапы дела">
      {STEPS.map((name, i) => {
        const s = states[i]!;
        return (
          <li key={name} className={`pr__step is-${s}`} aria-current={s === 'now' ? 'step' : undefined} title={`${name}: ${STEP_WORD[s]}`}>
            <i aria-hidden="true">{s === 'done' ? <CheckIcon /> : s === 'now' ? <PlayIcon /> : s === 'skipped' ? <MinusIcon /> : i + 1}</i>
            <span><Kin>{name}</Kin></span><span className="vh">{STEP_WORD[s]}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Вместо процентов, которых никто не знает: когда программа работала и когда сказала своё слово. */
function Track({ who, all, events, now }: { who: ProviderId; all: Attempt[]; events: readonly CourtEvent[]; now: number }) {
  const mine = all.filter((a) => a.who === who);
  const said = events.filter((e) => e.actor === who && PUBLIC.has(e.type));
  const at = (ms: number) => `${(ms / Math.max(now, 1)) * 100}%`;
  const spent = mine.reduce((s, a) => s + (a.end ?? now) - a.start, 0);
  const label = `${mine.length ? `Запросов: ${mine.length}, в работе ${clock(spent)}. ` : ''}Выступлений: ${said.length}.`;
  return (
    <div className="pr__track" role="img" aria-label={label} title={label}>
      <span className="pr__lane">
        {mine.map((a) => <i key={a.id + a.start} className={`pr__run ${a.end === null ? 'is-now' : a.ok ? '' : 'is-bad'}`} style={{ left: at(a.start), width: `max(${at((a.end ?? now) - a.start)}, 4px)` }} />)}
      </span>
      {said.map((e) => <i key={e.seq} className="pr__tick" style={{ left: `min(${at(e.tMs)}, 99%)` }} />)}
    </div>
  );
}

function Activity({ text, tone }: { text: string; tone: string }) {
  const path = /^читает (.+)$/.exec(text)?.[1];
  const icon = path || text.startsWith('новых файлов') ? <FileIcon /> : /ищет/.test(text) ? <SearchIcon /> : /опыт|тест/.test(text) ? <FlaskIcon /> : tone === 'bad' ? <WarnIcon /> : tone === 'ok' ? <CheckIcon /> : tone === 'off' ? <MinusIcon /> : /ждёт/.test(text) ? <TimerIcon /> : <LayersIcon />;
  return (
    <p className="pr__doing" title={text}>
      <i aria-hidden="true">{icon}</i>
      <span className="pr__act">{path ? <><Kin>Читает</Kin> <code>{path}</code></> : <Kin>{text}</Kin>}</span>
    </p>
  );
}

function Row({ who, view, events, attempts, now, real }: { who: ProviderId; view: CaseView; events: readonly CourtEvent[]; attempts: Attempt[]; now: number; real: Parameters<typeof doingOf>[2] }) {
  const p = view.providers[who];
  const d = doingOf(p, view, real, now);
  const working = p.state === 'working' && d.tone === 'wait';
  const last = attempts.findLast((a) => a.who === who);
  const time = working ? now - p.since : last ? (last.end ?? now) - last.start : null;
  const out = p.state === 'waived' || p.state === 'absent';
  return (
    <li className={`pr__row pr__row--${who} ${out ? 'is-out' : ''}`} style={{ '--role': CAST[who].color } as CSSProperties}>
      <div className="pr__face"><Portrait who={who} pose={POSE[p.state] ?? 'idle'} art={heroArt(view, who, POSE[p.state] ?? 'idle', view.lastSeq)} tone="role" pop dim={out} /></div>
      <h2 className="pr__name"><b><Kin>{CAST[who].name}</Kin></b><i aria-hidden="true">/</i><span>{CAST[who].cli}</span>{p.model && <small title={`Модель: ${p.model}`}>{modelName(p.model)}</small>}</h2>
      <Activity text={d.text} tone={d.tone} />
      <Track who={who} all={attempts} events={events} now={now} />
      <div className="pr__side">
        <span className="pr__mark">{working && <Spinner className="spinner pr__spin" />}<StatusMark tone={d.tone}>{d.word}</StatusMark></span>
        {time !== null && <b className="pr__time"><span className="vh">{working ? 'Работает ' : 'Последний запрос занял '}</span>{clock(time)}</b>}
        {p.filesRead > 0 && <span className="pr__files">{plural(p.filesRead, 'файл', 'файла', 'файлов')}</span>}
      </div>
    </li>
  );
}

function Log({ lines, events }: { lines: readonly Line[]; events: readonly CourtEvent[] }) {
  const show = (seq: number) => {
    player.seek(events.findIndex((e) => e.seq === seq) + 1);
    act.go('court');
  };
  if (!lines.length) return <p className="pr__quiet">Записей пока нет.</p>;
  return (
    <ol className="pr__log" onKeyDown={roveKeys}>
      {lines.filter((l, i) => l.text !== `${lines[i + 1]?.text.slice(0, -1)}`).slice(-60).reverse().map((l, i) => (
        <li key={l.seq}>
          <button type="button" tabIndex={i ? -1 : 0} className={`pr__fact ${l.kind === 'problem' ? 'is-bad' : ''}`} onClick={() => show(l.seq)} title={l.text}>
            <i aria-hidden="true">{LINE_ICON[l.kind]}</i>
            <b className="pr__at">{clock(l.tMs)}</b>
            <span className="pr__text">{l.actor !== 'court' && <b>{actorName(l.actor)}: </b>}{l.text.replace(`${actorName(l.actor)}: `, '')}</span>
            <span className="vh">Показать в зале</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

export default function Progress() {
  const here = useCaseHere();
  const { file, view, events, now, live } = here;
  const real = file?.summary.status ?? 'done';
  const attempts = useMemo(() => attemptsOf(events), [events]);
  const watch = useWatch(events, view.lastSeq, now);
  const [ask, setAsk] = useState(false);
  const { busy, run } = useBusy();
  useRecoveryJump(real);
  if (!file) return <NoCase label="Ход проверки" />;
  const id = file.summary.id;
  const state = { running: 'Идёт сейчас', paused: 'Нужно ваше решение', stopped: 'Остановлено', interrupted: 'Прервано', done: 'Запись' }[real];
  const stop = () => run('stop', async () => {
    await act.run(() => api.stopCase(id));
    setAsk(false);
  });

  return (
    <Screen label="Ход проверки" className="pr" backdrop={<Vigil path={watch?.path ?? null} at={[0.5, 0.3]} fallback={<Backdrop seed={6} focus={[900, 260]} splats={9} dark="right" />} />}>
      <p className="vh" role="status">{`${state}. ${stageLabel(view)}`}</p>
      <header className="pr__head">
        <Display as="h1" size="xl" slab="yellow" bolt under>Ход проверки</Display>
        <div className="pr__state">
          <PulseIcon aria-hidden="true" />
          <p><b><Kin>{stageLabel(view)}</Kin></b><span>{state}, время дела <b>{clock(now)}</b></span></p>
        </div>
      </header>

      <section className="pr__board" aria-label="Участники">
        <Steps events={events} />
        <ul className="pr__rows">
          {PROVIDERS.map((who) => <Row key={who} who={who} view={view} events={events} attempts={attempts} now={now} real={real} />)}
        </ul>
        <p className="pr__axis" aria-hidden="true"><span>0:00</span><span className="pr__key"><i className="pr__run" />запросы<i className="pr__tick" />выступления</span><span>{clock(now)}</span></p>
      </section>

      <Folder className="pr__folder" splat={5}>
        <div className="pr__journal">
          <Display as="h2" size="lg" slab="yellow" bolt under>Журнал</Display>
          <div className="pr__scroll" data-scroll role="region" aria-label="Последние события дела" tabIndex={0}><Log lines={view.lines} events={events} /></div>
        </div>
      </Folder>

      <footer className="pr__foot">
        <div className="pr__minor">
          {live && <Button size="lg" icon={<StopIcon />} busy={busy === 'stop'} onClick={() => setAsk(true)}>Остановить</Button>}
          {real === 'paused' && <Button size="lg" tone="yellow" icon={<WarnIcon />} onClick={() => act.go('recovery')}>Решить сбой</Button>}
          {(real === 'stopped' || real === 'interrupted') && <Button size="lg" tone="yellow" icon={<PlayIcon />} busy={busy === 'resume'} onClick={() => run('resume', () => resumeCase(id))}>Продолжить</Button>}
          <Button size={real === 'done' ? 'lg' : 'md'} icon={<ScaleIcon />} tone={real === 'done' ? 'ink' : 'paper'} onClick={() => act.go('summary')}>Сводка</Button>
          <Button size={real === 'done' ? 'lg' : 'md'} tone="paper" onClick={() => act.go('board')}>Доска улик</Button>
        </div>
        <Button size="xl" tone="pink" slashes className="pr__go" onClick={() => act.go('arena')}>В зал суда</Button>
      </footer>

      <Dialog open={ask} title="Остановить проверку?" confirm="Остановить" cancel="Не останавливать" busy={busy === 'stop'} onConfirm={stop} onCancel={() => setAsk(false)}>
        <p>Работа программ прервётся. Полученные ответы, обвинения и опыты останутся в деле, продолжить можно в любой момент.</p>
        <p>Незаконченные запросы придётся отправить заново, это снова расходует лимит.</p>
      </Dialog>
    </Screen>
  );
}
