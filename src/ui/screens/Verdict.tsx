import { useState } from 'react';
import { castOf, type CaseView, type ClaimView, type Pose } from '../../shared/view.ts';
import {
  ArrowUpRightIcon, Backdrop, Button, CasePlate, claimStamp, Display, DownloadIcon, GavelIcon, Hero, Paper, Raven, SaveIcon, Screen, Stamp,
  type BackdropTone, type Slab, type StampKind,
} from '../kit/index.ts';
import { ArtBack } from '../art/ArtBack.tsx';
import { ART } from '../art/manifest.ts';
import { claimArt, fixedArt, heroArt } from '../art/pick.ts';
import { act, useApp } from '../store.ts';
import { savePatch, saveReport, useArtifact, useProof } from './proof/data.ts';
import { openEvidence, useHoldPlayback } from './proof/nav.ts';
import { BranchNote, ClaimTabs, ClaimTitle } from './proof/parts.tsx';
import { patchState } from './proof/patch.ts';
import { ApplyHint, CopyBrief, PlainWords, RecheckButton, RecheckResult } from './proof/Plain.tsx';
import { Coverage, VerdictBody } from './proof/VerdictBody.tsx';
import './Verdict.css';

type Look = StampKind | 'NONE';
/** Настроение сцены. Молоток бьёт только там, где суд решил по существу. */
const LOOK: Record<Look, { tone: BackdropTone; slab: Slab; gavel: boolean; author: Pose; rest: Pose }> = {
  FIXED: { tone: 'blue', slab: 'pink', gavel: true, author: 'idle', rest: 'think' },
  CONFIRMED: { tone: 'pink', slab: 'yellow', gavel: true, author: 'object', rest: 'shock' },
  REFUTED: { tone: 'cyan', slab: 'paper', gavel: true, author: 'concede', rest: 'speak' },
  CONTESTED: { tone: 'ink', slab: 'pink', gavel: false, author: 'object', rest: 'object' },
  INSUFFICIENT_EVIDENCE: { tone: 'yellow', slab: 'ink', gavel: false, author: 'think', rest: 'think' },
  BLOCKED: { tone: 'mono', slab: 'ink', gavel: false, author: 'shock', rest: 'concede' },
  OPEN: { tone: 'blue', slab: 'paper', gavel: false, author: 'speak', rest: 'think' },
  NONE: { tone: 'blue', slab: 'paper', gavel: false, author: 'idle', rest: 'idle' },
};

function Judge({ gavel }: { gavel: boolean }) {
  const [broken, setBroken] = useState(false);
  if (!gavel || broken) return <Raven gavel={gavel} className="vd-raven vd-raven--calm" />;
  return <img className="vd-raven vd-raven--strike hero--shadow" src={`${import.meta.env.BASE_URL}cast/raven-verdict.webp`} alt="" draggable={false} onError={() => setBroken(true)} />;
}

function Stage({ look, view, claim, id, drawn }: { look: Look; view: CaseView; claim: ClaimView | null; id: string; drawn: boolean }) {
  const l = LOOK[look];
  // Кто не участвовал в деле, того нет и на сцене.
  const cast = castOf(view);
  return (
    <div className={`vd-stage vd-stage--${look.toLowerCase()}`}>
      {!drawn && cast.map((w) => <Hero key={w} who={w} pose={w === claim?.author ? l.author : l.rest} art={heroArt(view, w, w === claim?.author ? l.author : l.rest, 0)} className={`vd-hero vd-hero--${w}`} />)}
      {!drawn && <Judge key={claim?.id ?? 'none'} gavel={l.gavel} />}
      <div className="vd-stage__sign">
        <Display as="h1" size="xl" slab={l.slab} tilt={5}>{claim || view.status !== 'running' ? 'Вердикт' : 'Суд идёт'}</Display>
        <CasePlate id={id} project={view.project} />
      </div>
    </div>
  );
}

function Actions({ claim: c, view, id }: { claim: ClaimView | null; view: CaseView; id: string }) {
  const [busy, setBusy] = useState(false);
  const patch = useArtifact('patch', c?.patch ? c.id : null);
  const run = async (work: Promise<void>) => {
    setBusy(true);
    await work;
    setBusy(false);
  };
  const main = !c ? null
    : c.patch?.status === 'verified'
      ? <Button tone="pink" size="lg" slashes icon={<DownloadIcon />} busy={busy} why={patch === null ? 'Файл патча не сохранён' : null} onClick={() => void run(savePatch(id, c.id))}>Сохранить патч</Button>
      : c.patch
        ? <Button tone="pink" size="lg" slashes onClick={() => act.go('patch', { claimId: c.id })}>Проверка патча</Button>
        : <Button tone="pink" size="lg" slashes icon={<ArrowUpRightIcon />} onClick={() => openEvidence(c.id, c.replies.length ? 'dispute' : 'code')}>К материалам</Button>;
  return (
    <footer className="vd-foot">
      <div className="vd-foot__main">
        {main}
        {c?.patch && c.patch.status === 'proposed' && <Button tone="paper" size="sm" icon={<DownloadIcon />} busy={busy} why={patch === null ? 'Файл патча не сохранён' : null} onClick={() => void run(savePatch(id, c.id))}>{patchState(c.patch, view).save}</Button>}
        {c?.patch?.status === 'verified' && <Button tone="ink" onClick={() => act.go('patch', { claimId: c.id })}>Весь патч</Button>}
        <Button tone="paper" icon={<GavelIcon />} onClick={() => void act.openCase(id, 'court', 'start')}>{view.status === 'running' ? 'В зал суда' : 'Повтор суда'}</Button>
      </div>
      <div className="vd-foot__more">
        <BranchNote view={view} />
        <div>
          <Button tone="paper" size="sm" icon={<SaveIcon />} onClick={() => void saveReport(id, 'md')}>Отчёт MD</Button>
          <Button tone="paper" size="sm" icon={<SaveIcon />} onClick={() => void saveReport(id, 'sarif')}>Отчёт SARIF</Button>
        </div>
      </div>
    </footer>
  );
}

const NO_CLAIMS: Record<CaseView['status'], string> = {
  running: 'Суд ещё идёт', done: 'Обвинений нет', paused: 'Дело на паузе', stopped: 'Дело остановлено', interrupted: 'Дело прервано',
};

export default function Verdict() {
  const { file } = useApp();
  const { id, view, claim } = useProof((c) => c.status === 'CONFIRMED');
  useHoldPlayback();
  const look: Look = claim ? claimStamp(claim) : 'NONE';
  const l = LOOK[look];
  const art = (look === 'FIXED' && fixedArt(id, claim?.patch?.author)) || claimArt(view, claim);
  // Лист закрывает правую часть: приближаем настолько, чтобы лицо дошло до открытой слева полосы
  const zoom = Math.max(1.15, 0.8 / (1 - (art && ART[art]?.focus?.[0] || 0)));
  return (
    <Screen label={claim ? `Вердикт: ${claim.title}` : 'Вердикт'} className={`vd vd--${look.toLowerCase()}`} backdrop={<ArtBack path={art} at={[0.2, 0.4]} zoom={zoom} fallback={<Backdrop key={l.tone} tone={l.tone} seed={15} focus={[430, 620]} splats={8} />} />}>
      <Stage look={look} view={view} claim={claim} id={id} drawn={!!art} />
      <div className="vd-desk">
        {claim && <ClaimTabs claims={view.claims} value={claim} onPick={(c) => act.go('verdict', { claimId: c.id })} className="vd-desk__tabs" />}
        <Paper torn className="vd-sheet">
          <div className="vd-page" key={claim?.id ?? 'none'} tabIndex={-1}>
            <header className="vd-head">
              <div>
                <ClaimTitle as="h2">{claim ? claim.title : NO_CLAIMS[view.status]}</ClaimTitle>
                {claim?.speech && claim.status !== 'CONTESTED' && <p className="vd-head__speech">{claim.speech}</p>}
              </div>
              {claim && <Stamp kind={claimStamp(claim)} size="lg" className="stamp--slam" />}
            </header>
            {file && claim?.status === 'CONFIRMED' && (
              <section className="vd-part" aria-label="Простыми словами">
                <PlainWords claim={claim} />
                <div className="pl-acts"><CopyBrief key={claim.id} id={id} claim={claim} /><RecheckButton file={file} /></div>
                <RecheckResult file={file} claim={claim.id} />
                {claim.patch?.status === 'verified' && <ApplyHint />}
              </section>
            )}
            {claim ? <VerdictBody claim={claim} view={view} /> : <Coverage view={view} />}
          </div>
          <Actions key={'actions-' + (claim?.id ?? '')} claim={claim} view={view} id={id} />
        </Paper>
      </div>
    </Screen>
  );
}
