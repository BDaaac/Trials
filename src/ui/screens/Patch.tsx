import { useMemo, useState } from 'react';
import type { ProviderId } from '../../core/events.ts';
import { CAST, castOf, type CaseView, type ClaimView } from '../../shared/view.ts';
import {
  ArrowUpRightIcon, Backdrop, Button, CodeView, Display, DownloadIcon, FileIcon, FolderIcon, Hero, Kin, Paper, Plate, Portrait, Screen, StatusMark,
} from '../kit/index.ts';
import { act, useApp } from '../store.ts';
import { numberOf, runsOf, savePatch, useArtifact, useProof } from './proof/data.ts';
import { openEvidence, useHoldPlayback } from './proof/nav.ts';
import { BeforeAfter, BranchNote, ClaimTabs, FileStrip, Loading, Missing, NoClaims } from './proof/parts.tsx';
import { patchState, splitDiff, whyNoPatch, type PatchState } from './proof/patch.ts';
import './Patch.css';

function Review({ claim, view, state }: { claim: ClaimView; view: CaseView; state: PatchState }) {
  const p = claim.patch!;
  return (
    <aside className="pt-review" aria-label="Рецензия">
      <p className="pt-review__state"><StatusMark tone={state.tone}>{state.word}</StatusMark>{state.text && <span>{state.text}</span>}</p>
      {p.problems.length > 0 && <ul className="pt-review__bad">{p.problems.map((x) => <li key={x}>{x}</li>)}</ul>}
      {p.review ? (
        <div className="pt-say">
          <Portrait who={p.review.actor} pose={p.review.approved ? 'idle' : 'object'} tone="role" className="pt-say__face" />
          <p className="pt-say__who"><b><Kin>{CAST[p.review.actor].name}</Kin></b><StatusMark tone={p.review.approved ? 'ok' : 'bad'}>{p.review.approved ? 'Одобряет' : 'Не одобряет'}</StatusMark></p>
          {p.review.text && <p className="pt-say__text">{p.review.text}</p>}
          {p.review.reason && <p className="pt-say__why">{p.review.reason}</p>}
        </div>
      ) : <p className="pt-review__none">{view.status === 'running' ? 'Рецензии ещё нет.' : 'Рецензии нет.'}</p>}
      <div className="pt-why">
        <h3><Kin>{`Автор ${CAST[p.author].name}`}</Kin></h3>
        <p>{p.explanation || 'Автор не оставил пояснения.'}</p>
      </div>
    </aside>
  );
}

function Workbench({ claim, view, id }: { claim: ClaimView; view: CaseView; id: string }) {
  const p = claim.patch!;
  const text = useArtifact('patch', claim.id);
  const diff = useMemo(() => (text ? splitDiff(text) : []), [text]);
  // Файл мог не сохраниться: тогда список берётся из журнала, без счёта строк.
  const files = diff.length ? diff : p.files.map((file) => ({ file, note: '', added: 0, removed: 0, text: '' }));
  const [open, setOpen] = useState(0);
  const [busy, setBusy] = useState(false);
  const file = files[Math.min(open, files.length - 1)];
  const state = patchState(p, view);
  const { before, after, suiteBefore, suiteAfter } = runsOf(view, claim);
  const save = async () => {
    setBusy(true);
    await savePatch(id, claim.id);
    setBusy(false);
  };
  return (
    <>
      <div className="pt-frame">
        <nav className="pt-files" aria-label="Файлы патча">
          <h2><FolderIcon aria-hidden="true" /><Kin>Файлы</Kin></h2>
          <ul>
            {files.map((f, i) => (
              <li key={f.file + i}>
                <button type="button" aria-current={f === file || undefined} onClick={() => setOpen(i)} title={f.file}>
                  <FileIcon aria-hidden="true" />
                  <span>{f.file || 'Без имени'}{f.note && <small> {f.note}</small>}</span>
                  {f.text && <em><i className="vh">добавлено </i>+{f.added} <i className="vh">удалено </i>−{f.removed}</em>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section className="pt-diff" aria-label="Изменения">
          {file && <FileStrip file={file.file}>{file.text && <span>+{file.added} −{file.removed}</span>}</FileStrip>}
          {text === undefined ? <Loading />
            : text === null ? <Missing title="Патч не сохранён">В журнале есть запись о патче, но файла в деле нет.</Missing>
              : file?.text ? <CodeView key={file.file} code={file.text} file={file.file} diff size="lg" />
                : <Missing title="Строк нет">Содержимое файла не менялось.</Missing>}
        </section>
        <Review claim={claim} view={view} state={state} />
        <div className="pt-tests">
          <BeforeAfter row title="Опыт" before={before} after={after} />
          <BeforeAfter row title="Тесты проекта" before={suiteBefore} after={suiteAfter} noneBefore="нет записи" noneAfter="нет записи" />
        </div>
      </div>
      <footer className="pt-foot">
        <Hero who={p.author} pose={p.status === 'rejected' ? 'concede' : 'object'} className={`pt-foot__hero pt-foot__hero--${p.author}`} />
        <BranchNote view={view} className="pt-foot__note" />
        <Button tone="paper" size="lg" icon={<ArrowUpRightIcon />} className="pt-foot__back" onClick={() => openEvidence(claim.id, 'code')}>{`К улике ${numberOf(claim, view.claims)}`}</Button>
        <Button tone={p.status === 'rejected' ? 'ink' : 'pink'} size={p.status === 'verified' ? 'xl' : 'lg'} slashes busy={busy} icon={<DownloadIcon />}
          why={text === null ? 'Файл патча не сохранён' : null} onClick={() => void save()}>{state.save}</Button>
      </footer>
    </>
  );
}

export default function Patch() {
  const { settings } = useApp();
  const { id, view, claim } = useProof((c) => !!c.patch);
  useHoldPlayback();
  if (!claim) return <Screen label="Проверка патча" backdrop={<Backdrop seed={14} />}><NoClaims title="Проверять нечего" view={view} /></Screen>;
  const p = claim.patch;
  const cast = castOf(view).filter((w) => w !== p?.author);
  const pose = (w: ProviderId) => (p?.review?.actor !== w ? 'think' : p.review.approved ? 'idle' : 'object');
  const other = view.claims.find((c) => c.patch);

  return (
    <Screen label={`Проверка патча, улика ${numberOf(claim, view.claims)}`} className={`pt ${settings.textScale > 1 ? 'pt--big' : ''}`} scroll
      backdrop={<Backdrop seed={14} focus={[1180, 190]} splats={8} />}>
      <header className="pt-head">
        <div className="pt-head__cast" aria-hidden="true">{p && cast.map((w) => <Hero key={w} who={w} pose={pose(w)} className={`pt-head__${w}`} />)}</div>
        <Display as="h1" size="xl" slab="yellow" bolt under>Проверка патча</Display>
        <Plate tone="ink" className="pt-head__case"><b>Улика {numberOf(claim, view.claims)}</b> {claim.title}</Plate>
        <ClaimTabs claims={view.claims} value={claim} onPick={(c) => act.go('patch', { claimId: c.id })} className="pt-head__tabs" />
      </header>
      {p ? <Workbench key={claim.id} claim={claim} view={view} id={id} /> : (
        <section className="pt-none">
          <Hero who={cast[0] ?? 'claude'} pose="think" className="pt-none__hero" />
          <Paper torn className="pt-none__paper">
            <Display as="h2" size="lg">Патча нет</Display>
            <p>{whyNoPatch(claim, view)}</p>
            <BranchNote view={view} />
            <div className="pt-none__row">
              <Button tone="pink" size="lg" slashes onClick={() => act.go('verdict', { claimId: claim.id })}>К вердикту</Button>
              {other && <Button tone="paper" onClick={() => act.go('patch', { claimId: other.id })}>{`Патч улики ${numberOf(other, view.claims)}`}</Button>}
            </div>
          </Paper>
        </section>
      )}
    </Screen>
  );
}
