import { useRef } from 'react';
import type { CourtEvent } from '../../core/events.ts';
import type { ClaimView } from '../../shared/view.ts';
import { freeSide, SceneCut, useSceneCut } from '../art/SceneCut.tsx';
import { Vigil } from '../art/Vigil.tsx';
import { Bet } from '../hud/Bet.tsx';
import { CaseAction, Notice, useRecovery } from '../hud/CaseBar.tsx';
import { Clash, useClash } from '../hud/Clash.tsx';
import { Docket } from '../hud/Docket.tsx';
import { Exhibit } from '../hud/Exhibit.tsx';
import { answeredTo, toldOf } from '../hud/exhibits.ts';
import { Hud, NoCase } from '../hud/Hud.tsx';
import { useCaseClock, useMoment, useWatch, type Moment } from '../hud/moment.ts';
import { Quiet } from '../hud/Quiet.tsx';
import { Quote } from '../hud/Quote.tsx';
import { STRIKE_MS } from '../hud/ruling.ts';
import { useRuling } from '../hud/useRuling.ts';
import { onSpace, Speech } from '../hud/Speech.tsx';
import { CasePlate, EvidenceTag, MS, useReducedMotion } from '../kit/index.ts';
import { cueFor } from '../scene/director.ts';
import Word from '../scene/Verdict.tsx';
import { act, player, useApp, usePlayer } from '../store.ts';

/** На ярлыке имя файла и строка, полный путь в подсказке улики. */
const place = (c: ClaimView) => (c.file ? `${c.file.split('/').at(-1)}${c.line ? ` : ${c.line}` : ''}` : undefined);

interface WaitProps { m: Moment; events: readonly CourtEvent[]; live: boolean }
/** Часы тикают только здесь, а не во всём зале. Картина и подписи считаются из одного времени дела. */
function Watching({ m, events, live }: WaitProps) {
  const w = useWatch(events, m.shown.lastSeq, useCaseClock(m.shown, events[0], live && m.quiet));
  return <Vigil path={m.quiet ? w?.path ?? null : null} className="artback--hall" />;
}
function Waiting({ m, events, live }: WaitProps) {
  const time = useCaseClock(m.shown, events[0], live);
  return <Quiet view={m.shown} watch={useWatch(events, m.shown.lastSeq, time)} time={time} />;
}

export default function Court() {
  const { file, settings } = useApp();
  const { live } = usePlayer();
  const m = useMoment();
  const [clash, endClash] = useClash(m.line);
  const skip = useRef<(() => boolean) | null>(null);
  const [cut, endCut] = useSceneCut(m.shown.lines);
  const cue = cueFor(m.shown, m.line, 'court');
  const ruling = useRuling(m.line, cue.key, useReducedMotion());
  useRecovery(m, live);
  if (!file) return <NoCase label="Зал суда" />;

  const { line, claim, quiet } = m;
  // На общем плане говорит суд: всё убирается к краям, чтобы трибуны были видны
  const wide = cue.shot === 'arena';
  const exhibit = line && !quiet && <Exhibit line={line} claim={claim} suite={m.shown.suite} />;
  const verdict = line?.kind === 'verdict';
  const open = (id: string) => act.go('evidence', { claimId: id });
  // Рисунок события один на экране: на нём номер улики, а исход опыта назван одной плашкой
  const pictured = !!cut && !clash;
  const evidence = line?.claimId && claim ? claim.evidence : null;
  const told = pictured && line?.kind === 'test' ? toldOf(claim?.runs.at(-1)) : null;
  return (
    <Hud label="Зал суда" plan="court" m={m} peak={clash?.seq ?? cut?.seq ?? null} onSpace={() => onSpace(skip)}
      over={<>
        <Watching m={m} events={file.events} live={live && m.status === 'running'} />
        {cut && !clash && <SceneCut key={cut.seq} show={cut} evidence={evidence} told={told} onEnd={endCut} />}
        {clash && <Clash key={clash.seq} line={clash} against={cue.against} view={m.shown} evidence={evidence} onEnd={endClash} />}
      </>}>
      <h1 className="vh">Зал суда</h1>
      <Docket m={m} />
      <div className={`hud__top ${clash ? 'is-clash' : cut ? 'is-cut' : ''} ${told ? 'is-told' : ''}`}>
        <div className="hud__left">
          <CasePlate id={file.summary.id} project={m.now.project || file.summary.project} />
          <Notice m={m} />
          {wide && exhibit}
          <Quote m={m} free={pictured && line?.kind === 'concession' ? freeSide(cut.path) : null} />
        </div>
        <div className="hud__right">
          <CaseAction m={m} id={file.summary.id} />
          {claim && !quiet && <EvidenceTag number={claim.evidence} where={place(claim)} onClick={() => open(claim.id)} />}
          {!wide && exhibit}
          <Bet m={m} wide={wide} />
        </div>
        {ruling && !quiet && <Word key={cue.key} word={ruling.word} glow={ruling.glow} still={ruling.still} soft={settings.softFlash} pace={player.pace()} />}
      </div>
      {quiet || !line
        ? <Waiting m={m} events={file.events} live={live && m.status === 'running'} />
        : <Speech line={line} wait={clash ? MS.objection : verdict ? STRIKE_MS : 0} slim={wide || verdict} answer={answeredTo(m.shown, line)} skip={skip}
            note={verdict ? claim?.reasons.join(' ') : ''} noted={!!ruling} />}
    </Hud>
  );
}
