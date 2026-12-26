import { useState } from 'react';
import type { ProviderId } from '../../core/events.ts';
import { castOf, type CaseView, type ClaimView, type Pose } from '../../shared/view.ts';
import {
  ArrowLeftIcon, ArrowRightIcon, Backdrop, Button, claimStamp, Display, FileIcon, Folder, Hero, Kin, NamePlate, Raven, Screen, Stamp, StatusMark, Tabs,
} from '../kit/index.ts';
import { heroArt } from '../art/pick.ts';
import { act, useApp } from '../store.ts';
import { CodePane, DisputePane, LogPane, TestPane } from './proof/EvidencePanes.tsx';
import { neverRan } from '../hud/exhibits.ts';
import { lines, numberOf, runsOf, useProof } from './proof/data.ts';
import { memory, openSteps, useHoldPlayback, type EvidenceTab } from './proof/nav.ts';
import { ClaimTabs, ClaimTitle, NoClaims, Versus } from './proof/parts.tsx';
import './Evidence.css';

const TABS: { value: EvidenceTab; label: string }[] = [
  { value: 'code', label: 'Код' }, { value: 'test', label: 'Тест' }, { value: 'log', label: 'Журнал' }, { value: 'dispute', label: 'Спор' },
];

/** Впереди тот, чьё это доказательство: код предъявил автор, опыт ведёт экспертиза, журнал хранит ворон, в споре последний говоривший. */
function front(tab: EvidenceTab, c: ClaimView, view: CaseView): { who: ProviderId | 'court'; pose: Pose } {
  if (tab === 'log') return { who: 'court', pose: 'idle' };
  if (tab === 'test' && !['absent', 'waived'].includes(view.providers.agy.state)) return { who: 'agy', pose: c.steps.length || c.runs.length ? 'object' : 'concede' };
  const last = tab === 'dispute' ? c.replies.at(-1) : null;
  if (last) return { who: last.actor, pose: last.verdict === 'concede' ? 'concede' : last.verdict === 'confirmed' ? 'speak' : 'object' };
  return { who: c.author ?? 'court', pose: c.status === 'REFUTED' ? 'concede' : 'object' };
}

function Cast({ who, pose, view, onBack }: { view: CaseView; who: ProviderId | 'court'; pose: Pose; onBack: (() => void) | null }) {
  const rest = castOf(view).filter((w) => w !== who);
  return (
    <div className="ev-cast">
      {rest.slice(0, 2).map((w, i) => <Hero key={w} who={w} pose={i ? 'think' : 'idle'} className={`ev-cast__back ev-cast__back--${i} ev-cast__back--${w}`} />)}
      {who === 'court' ? <Raven className="ev-cast__raven" /> : <Hero key={who} who={who} pose={pose} art={heroArt(view, who, pose, 0)} className={`ev-cast__front ev-cast__front--${who}`} />}
      <div className="ev-cast__sign">
        {who === 'court'
          ? <div className="nameplate nameplate--tag nameplate--pink"><p className="nameplate__name"><Kin>Ворон</Kin></p><p className="nameplate__cli"><span>протокол</span></p></div>
          : <NamePlate who={who} variant="tag" />}
        {onBack && <Button tone="ink" icon={<ArrowLeftIcon />} onClick={onBack}>В зал суда</Button>}
      </div>
    </div>
  );
}

export default function Evidence() {
  const { settings } = useApp();
  const { view, claim } = useProof();
  useHoldPlayback();
  const [tab, setTab] = useState<EvidenceTab | null>(memory.claim === claim?.id ? memory.tab : null);
  if (!claim) {
    return <Screen label="Улики" backdrop={<Backdrop seed={10} />}><NoClaims title="Улик нет" view={view} /></Screen>;
  }
  const now: EvidenceTab = tab ?? (claim.steps.length ? 'test' : 'code');
  const choose = (t: EvidenceTab) => {
    Object.assign(memory, { claim: claim.id, tab: t });
    setTab(t);
  };
  const pick = (c: ClaimView) => {
    Object.assign(memory, { claim: c.id, tab: now, step: 0 });
    setTab(now);
    act.go('evidence', { claimId: c.id });
  };
  // При крупном тексте герои уступают ширину папке, и кнопка возврата переезжает вниз.
  const wide = settings.textScale === 1;
  const toCourt = () => act.go('court');
  const { who, pose } = front(now, claim, view);
  const { before } = runsOf(view, claim);
  const where = [claim.file, lines(claim)].filter(Boolean).join(':');

  return (
    <Screen label={`Улика ${numberOf(claim, view.claims)}`} className={`ev ${wide ? '' : 'ev--big'}`} backdrop={<Backdrop seed={10} dark="right" focus={[330, 420]} />}>
      <Cast who={who} pose={pose} view={view} onBack={wide ? toCourt : null} />
      <div className="ev-desk">
        <ClaimTabs claims={view.claims} value={claim} onPick={pick} className="ev-desk__claims" />
        <Folder scroll splat={12} className="ev-folder" footer={
          <div className="ev-foot">
            {!wide && <Button tone="paper" icon={<ArrowLeftIcon />} onClick={toCourt}>В зал суда</Button>}
            <Button tone="ink" className="ev-foot__steps" icon={<ArrowRightIcon />} why={claim.steps.length ? null : !before ? 'Опыт не запускали' : neverRan(before) ? 'Опыт не состоялся' : 'Опыт не записал ни одного шага'} onClick={() => openSteps(claim.id)}>Реконструкция</Button>
            {claim.patch
              ? <Button tone="pink" slashes onClick={() => act.go('patch', { claimId: claim.id })}>Проверка патча</Button>
              : <Button tone="pink" slashes onClick={() => act.go('verdict', { claimId: claim.id })}>К вердикту</Button>}
          </div>
        }>
          <div className="ev-page">
            <header className="ev-head">
              <Display as="p" size="lg" slab="yellow" tilt={2} className="ev-head__no">{`Улика ${numberOf(claim, view.claims)}`}</Display>
              <div className="ev-head__what">
                <ClaimTitle>{claim.title}</ClaimTitle>
                {claim.file && <p className="ev-head__where" title={where}><FileIcon aria-hidden="true" /><span><bdi dir="ltr">{where}</bdi></span></p>}
              </div>
            </header>
            <div className="ev-case">
              <Tabs id="ev" label="Материалы улики" value={now} onChange={choose} options={TABS} />
              <div className="ev-panel" role="tabpanel" id="ev-panel" aria-labelledby={`ev-${now}`} key={`${claim.id}-${now}`}>
                {now === 'code' && <CodePane claim={claim} view={view} />}
                {now === 'test' && <TestPane claim={claim} view={view} />}
                {now === 'log' && <LogPane claim={claim} view={view} />}
                {now === 'dispute' && <DisputePane claim={claim} />}
              </div>
            </div>
            <div className="ev-sum">
              <Versus view={view} claim={claim} />
              <div className="ev-ruling">
                <Stamp key={claim.id} kind={claim.status} className="stamp--slam" />
                {claimStamp(claim) === 'FIXED' && <StatusMark tone="ok">Исправлено в копии</StatusMark>}
                {claim.reasons.length
                  ? <ul>{claim.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                  : <p>{claim.status === 'OPEN' ? 'Суд ещё не вынес решение.' : 'Причина в журнале не записана.'}</p>}
              </div>
            </div>
          </div>
        </Folder>
      </div>
    </Screen>
  );
}
