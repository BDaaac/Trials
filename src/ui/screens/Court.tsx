import { useRef } from 'react';
import type { ClaimView } from '../../shared/view.ts';
import { Waiting } from '../art/ArtBack.tsx';
import { SceneCut, useSceneCut } from '../art/SceneCut.tsx';
import { Bet } from '../hud/Bet.tsx';
import { CaseAction, Notice, useRecovery } from '../hud/CaseBar.tsx';
import { Clash, useClash } from '../hud/Clash.tsx';
import { Docket } from '../hud/Docket.tsx';
import { Exhibit } from '../hud/Exhibit.tsx';
import { answeredTo } from '../hud/exhibits.ts';
import { Hud, NoCase } from '../hud/Hud.tsx';
import { useMoment } from '../hud/moment.ts';
import { Quiet } from '../hud/Quiet.tsx';
import { Quote } from '../hud/Quote.tsx';
import { STRIKE_MS } from '../hud/ruling.ts';
import { useRuling } from '../hud/useRuling.ts';
import { onSpace, Speech } from '../hud/Speech.tsx';
import { Button, CasePlate, EvidenceTag, MS, Splat, useReducedMotion } from '../kit/index.ts';
import { cueFor } from '../scene/director.ts';
import Word from '../scene/Verdict.tsx';
import { act, player, useApp, usePlayer } from '../store.ts';
import './Court.css';

/** На ярлыке имя файла и строка, полный путь в подсказке улики. */
const place = (c: ClaimView) => (c.file ? `${c.file.split('/').at(-1)}${c.line ? ` : ${c.line}` : ''}` : undefined);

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
  return (
    <Hud label="Зал суда" plan="court" m={m} onSpace={() => onSpace(skip)}
      over={<>
        {quiet && <Waiting view={m.shown} className="artback--hall" />}
        {cut && !clash && <SceneCut key={cut.seq} show={cut} onEnd={endCut} />}
        <Splat seed={5} angle={-32} density={1.5} color="var(--akira)" className="court__ink court__ink--left" />
        <Splat seed={17} angle={28} density={1.5} color="var(--akira)" className="court__ink court__ink--right" />
        {clash && <Clash key={clash.seq} line={clash} against={cue.against} view={m.shown} onEnd={endClash} />}
      </>}>
      <h1 className="vh">Зал суда</h1>
      <Docket m={m} />
      <div className="hud__top">
        <div className="hud__left">
          <CasePlate id={file.summary.id} project={m.now.project || file.summary.project} />
          <Notice m={m} />
          {wide && exhibit}
          <Quote m={m} />
        </div>
        <div className="hud__right">
          <CaseAction m={m} id={file.summary.id} />
          {claim && !quiet && <EvidenceTag number={claim.evidence} where={place(claim)} onClick={() => open(claim.id)} />}
          {claim && (line?.kind === 'objection' || line?.kind === 'doubt') && <Button tone="ink" slashes onClick={() => open(claim.id)}>Открыть спор</Button>}
          {!wide && exhibit}
          <Bet m={m} wide={wide} />
        </div>
        {ruling && !quiet && <Word key={cue.key} word={ruling.word} glow={ruling.glow} still={ruling.still} soft={settings.softFlash} pace={player.pace()} />}
      </div>
      {quiet || !line
        ? <Quiet view={m.shown} first={file.events[0]} live={live && m.status === 'running'} />
        : <Speech line={line} wait={clash ? MS.objection : verdict ? STRIKE_MS : 0} slim={wide || verdict} answer={answeredTo(m.shown, line)} skip={skip}
            note={verdict ? claim?.reasons.join(' ') : ''} noted={!!ruling} />}
    </Hud>
  );
}
