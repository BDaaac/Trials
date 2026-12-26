import { useMemo, useState } from 'react';
import type { CaseFile } from '../../shared/api.ts';
import { actorName, CAST, countClaims, type CaseView, type ClaimView } from '../../shared/view.ts';
import { api } from '../api.ts';
import { Fit } from '../art/ArtBack.tsx';
import { claimArt } from '../art/pick.ts';
import {
  ArrowRightIcon, Backdrop, Button, Cell, ChevronIcon, claimStamp, Dialog, Display, DocIcon, DownloadIcon, Empty, FlaskIcon, Folder, Hero, Kin, Panel, PeopleIcon,
  Portrait, Radio, RavenMark, Screen, Stamp, Tabs, WarnIcon, Raven,
} from '../kit/index.ts';
import { BetScore } from '../hud/Bet.tsx';
import { act, useCaseNow, useApp } from '../store.ts';
import { NoCase, useBusy } from './work/control.tsx';
import { ApplyHint, CopyBrief, PlainWords, RecheckButton, RecheckResult } from './proof/Plain.tsx';
import { clock, contributionsOf, droppedOf, plural, type Contribution, type Dropped } from './work/facts.ts';
import './Summary.css';

type Filter = 'all' | 'confirmed' | 'refuted' | 'open' | 'dropped';
const inFilter = (c: ClaimView, f: Filter) =>
  f === 'all' || (f === 'confirmed' && c.status === 'CONFIRMED') || (f === 'refuted' && c.status === 'REFUTED') || (f === 'open' && c.status !== 'CONFIRMED' && c.status !== 'REFUTED');

const NOTHING: Record<Exclude<Filter, 'all'>, string> = {
  confirmed: 'Ни одно обвинение не подтверждено опытом.',
  refuted: 'Ни одно обвинение не опровергнуто.',
  open: 'Все обвинения решены.',
  dropped: 'Все находки допущены к рассмотрению.',
};

function ClaimRow({ claim }: { claim: ClaimView }) {
  const where = claim.file ? `${claim.file}:${claim.line}` : 'место не указано';
  const lab = claim.steps.length > 0 || claim.runs.length > 0;
  return (
    <li>
      <Cell className="sm__row">
        <button type="button" className="sm__open" onClick={() => act.go('evidence', { claimId: claim.id })} title={`${claim.title}\n${where}`}>
          <span className="sm__face">{claim.author ? <Portrait who={claim.author} pose="idle" /> : <Raven className="sm__judge" />}</span>
          <span className="sm__text">
            <span className="sm__line"><b className="sm__no"><span className="vh">Улика </span><Kin>{claim.evidence}</Kin></b><code className="sm__where"><bdi dir="ltr">{where}</bdi></code></span>
            <span className="sm__name">{claim.title}</span>
          </span>
          <Stamp kind={claimStamp(claim)} size="md" className="sm__stamp" />
          <ChevronIcon className="sm__go" />
        </button>
        {lab && <button type="button" className="sm__lab" onClick={() => act.go('reconstruction', { claimId: claim.id })} title="Реконструкция опыта"><FlaskIcon /><span>Опыт</span><span className="vh"> по улике {claim.evidence}</span></button>}
      </Cell>
    </li>
  );
}

const DroppedRow = ({ d }: { d: Dropped }) => (
  <li>
    <Cell className="sm__row sm__row--out">
      {d.who && <span className="sm__face"><Portrait who={d.who} pose="idle" dim /></span>}
      <p className="sm__text"><span className="sm__name">{d.title}</span><span className="sm__why">Не допущено: {d.reason || 'причина не записана'}</span></p>
    </Cell>
  </li>
);

/** Папка в руке у Рейны: вход в вердикт. */
const VerdictBook = ({ art }: { art: string | null }) => (
  <button type="button" className="sm__book" onClick={() => act.go('verdict')}>
    <i className="sm__marks" aria-hidden="true"><b /><b /></i>
    <span className="sm__cover">{art ? <span className="artplate"><Fit path={art} /></span> : <RavenMark />}<span className="sm__label"><Kin>Вердикт</Kin></span><i aria-hidden="true" /></span>
  </button>
);

function Clean({ view, over }: { view: CaseView; over: boolean }) {
  if (!over) return <Empty title="Обвинений пока нет">Участники ещё изучают код. Итог появится, когда закончится проверка.</Empty>;
  return (
    <Empty title="Ошибок не нашли" action={<Button tone="ink" icon={<ArrowRightIcon />} onClick={() => act.go('new')}>Новое дело</Button>}>
      {view.files > 0 ? `В снимке ${plural(view.files, 'файл', 'файла', 'файлов')}. ` : ''}Это не доказывает, что ошибок нет: участники могли их пропустить.
    </Empty>
  );
}

function SaveDialog({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  const [format, setFormat] = useState<'md' | 'sarif'>('md');
  const { busy, run } = useBusy();
  const save = () => run('save', async () => {
    const path = await act.run(() => api.saveReport(id, format));
    if (path === undefined) return;
    onClose();
    if (path) act.toast(`Отчёт сохранён: ${path}`);
  });
  return (
    <Dialog open={open} title="Скачать отчёт" danger={false} confirm="Выбрать место" busy={!!busy} onConfirm={save} onCancel={onClose}>
      <div className="sm__format"><Radio label="Формат" value={format} onChange={setFormat} options={[{ value: 'md', label: 'Документ' }, { value: 'sarif', label: 'SARIF' }]} /></div>
      <p className="sm__hint">{format === 'md' ? 'Текст в Markdown: обвинения, опыты, вердикты, исправления.' : 'Файл для редактора кода и систем проверки: места ошибок по строкам.'}</p>
      <p>Отчёт останется на этом компьютере. В проект ничего не записываем.</p>
    </Dialog>
  );
}

function Broken({ file, claims }: { file: CaseFile; claims: ClaimView[] }) {
  return (
    <div className="sm__broken">
      <div className="pl-acts"><RecheckButton file={file} /></div>
      <RecheckResult file={file} name={(id) => claims.find((c) => c.id === id)?.title ?? id} />
      {claims.map((c) => (
        <section key={c.id} className="sm__bug">
          <h3>{c.title}</h3>
          <code>{c.file}{c.line ? `:${c.line}` : ''}</code>
          <PlainWords claim={c} />
          <div className="pl-acts"><CopyBrief id={file.summary.id} claim={c} /></div>
        </section>
      ))}
      {claims.some((c) => c.patch?.status === 'verified') && <ApplyHint />}
    </div>
  );
}

const num = (n: number) => n.toLocaleString('ru');

function Shares({ list }: { list: Contribution[] }) {
  return (
    <div className="sm__shares">
      {list.map((x) => (
        <section key={x.who} className="sm__share">
          <Portrait who={x.who} tone="role" />
          <div>
            <h3><Kin>{CAST[x.who].name}</Kin></h3>
            <dl>
              <div><dt>Находок</dt><dd>{x.found}</dd></div>
              <div><dt>Совпало с другими</dt><dd>{x.matched}</dd></div>
              <div><dt>Отпало после спора</dt><dd>{x.withdrawn}</dd></div>
              <div><dt>Суд не допустил</dt><dd>{x.dropped}</dd></div>
            </dl>
            <p>{x.tokens ? `Токены по собственному счёту: на входе ${num(x.tokens.input)}, из них из кэша ${num(x.tokens.cached)}; на выходе ${num(x.tokens.output)}.` : 'Расход токенов в журнале не записан.'}
              {x.tokens && x.untold > 0 && ` Без счёта: ${plural(x.untold, 'ответ', 'ответа', 'ответов')}.`}</p>
          </div>
        </section>
      ))}
      <p className="pl-hint">Каждый поставщик считает токены по-своему, поэтому складывать и сравнивать их между собой нельзя.</p>
    </div>
  );
}

export default function Summary() {
  const { file, claimId } = useApp();
  const view = useCaseNow();
  const events = file?.events;
  const dropped = useMemo(() => droppedOf(events ?? []), [events]);
  const shares = useMemo(() => contributionsOf(events ?? []), [events]);
  const [filter, setFilter] = useState<Filter>('all');
  const [panel, setPanel] = useState<'log' | 'save' | 'broken' | 'shares' | null>(null);
  if (!file) return <NoCase label="Сводка дела" />;

  const { id, status } = file.summary;
  const n = countClaims(view.claims), total = view.claims.length;
  const over = status === 'done';
  const broken = view.claims.filter((c) => c.status === 'CONFIRMED');
  const shown = view.claims.filter((c) => inFilter(c, filter));
  /** Обложка обещает ровно тот вердикт, который откроется по нажатию: выбор как в useProof. */
  const first = view.claims.find((c) => c.id === claimId) ?? view.claims.find((c) => c.status === 'CONFIRMED') ?? view.claims[0];
  const unfinished = { running: 'Проверка ещё идёт, итог предварительный.', paused: 'Дело на паузе, итог предварительный.', stopped: 'Проверку остановили, итог неполный.', interrupted: 'Проверка прервалась, итог неполный.', done: null }[status];

  return (
    <Screen label="Сводка дела" className="sm" backdrop={<Backdrop seed={13} focus={[430, 420]} splats={9} dark="right" />}>
      <div className="sm__hero"><Hero who="claude" pose={total ? 'object' : 'idle'} /></div>
      {total > 0 && <VerdictBook art={claimArt(view, first)} />}

      <Folder className="sm__folder" footer={(
        <>
          <div className="sm__more">
            {broken.length > 0 && <Button size="sm" tone="yellow" icon={<WarnIcon />} onClick={() => setPanel('broken')}>Что сломано</Button>}
            {broken.length > 0 && <RecheckButton file={file} onStart={() => setPanel('broken')} />}
            {shares.length > 0 && <Button size="sm" tone="paper" icon={<PeopleIcon />} onClick={() => setPanel('shares')}>Кто что дал</Button>}
          </div>
          <div className="sm__acts">
            <Button size="lg" slashes icon={<DocIcon />} onClick={() => setPanel('log')}>Протокол</Button>
            <Button size="lg" tone="pink" slashes icon={<DownloadIcon />} onClick={() => setPanel('save')}>Скачать отчёт</Button>
          </div>
        </>
      )}>
        <div className="sm__page">
          <header className="sm__head">
            <Display as="h1" size="xl" slab="yellow" bolt under>Сводка дела</Display>
            <Cell className="sm__case"><b><Kin>{id}</Kin></b><i aria-hidden="true">/</i><span title={view.project}>{view.project}</span></Cell>
          </header>
          {unfinished && <p className="sm__note"><WarnIcon /><span>{unfinished}</span><Button size="sm" tone="ink" onClick={() => act.go(status === 'running' ? 'progress' : 'recovery')}>{status === 'running' ? 'Ход проверки' : status === 'paused' ? 'Решить' : 'Продолжить'}</Button></p>}
          <BetScore view={view} />
          {total + dropped.length > 0 && (
            <Tabs<Filter> id="sm" label="Какие обвинения показать" value={filter} onChange={setFilter} className="sm__tabs" options={[
              { value: 'all', label: 'Все', badge: <b className="sm__n">{total}</b> },
              { value: 'confirmed', label: 'Подтверждено', badge: <b className="sm__n">{n.confirmed}</b> },
              { value: 'refuted', label: 'Опровергнуто', badge: <b className="sm__n">{n.refuted}</b> },
              { value: 'open', label: 'Без решения', badge: <b className="sm__n">{n.open}</b> },
              { value: 'dropped', label: 'Не допущено', badge: <b className="sm__n">{dropped.length}</b> },
            ]} />
          )}
          <div className="sm__list" id="sm-panel" role={total + dropped.length ? 'tabpanel' : undefined} tabIndex={-1} data-scroll>
            {total + dropped.length === 0 || (total === 0 && filter === 'all') ? <Clean view={view} over={over} />
              : filter === 'dropped' ? (dropped.length ? <ul className="sm__rows">{dropped.map((d, i) => <DroppedRow key={i} d={d} />)}</ul> : <p className="sm__none">{NOTHING.dropped}</p>)
                : shown.length ? <ul className={`sm__rows ${shown.length > 3 ? 'is-dense' : ''}`}>{shown.map((c) => <ClaimRow key={c.id} claim={c} />)}</ul> : <p className="sm__none">{NOTHING[filter as Exclude<Filter, 'all'>]}</p>}
          </div>
        </div>
      </Folder>

      <Panel open={panel === 'log'} onClose={() => setPanel(null)} title="Протокол" wide>
        <ol className="sm__log">
          {view.lines.map((l) => <li key={l.seq}><b>{clock(l.tMs)}</b><p><b>{actorName(l.actor)}.</b> {l.text.replace(`${actorName(l.actor)}: `, '')}</p></li>)}
        </ol>
      </Panel>
      <Panel open={panel === 'broken'} onClose={() => setPanel(null)} title="Что сломано" wide><Broken file={file} claims={broken} /></Panel>
      <Panel open={panel === 'shares'} onClose={() => setPanel(null)} title="Кто что дал" wide><Shares list={shares} /></Panel>
      <SaveDialog id={id} open={panel === 'save'} onClose={() => setPanel(null)} />
    </Screen>
  );
}
