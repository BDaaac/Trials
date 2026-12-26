import { useMemo, useState, type CSSProperties } from 'react';
import { PROVIDERS, type ProviderId } from '../../core/events.ts';
import { CAST, countClaims, STATUS_LABEL, type CaseView, type ClaimView } from '../../shared/view.ts';
import {
  Backdrop, Button, CasePlate, ChevronsIcon, claimStamp, Display, FileIcon, Hero, Kin, langOf, Meter, NamePlate, Paper, Portrait, Screen, Splat, Stamp,
} from '../kit/index.ts';
import { highlightLines } from '../kit/highlight.ts';
import { act, useApp } from '../store.ts';
import { clock, doingOf, droppedOf, plural, readingOf, settled, stageLabel, type FileRead } from './work/facts.ts';
import { alarmsOn, pinsFor, sag, seatPhotos, type Slot } from './work/pins.ts';
import { PropHero } from './work/PropHero.tsx';
import { useCaseHere, useRecoveryJump, useSource, type Here } from './work/useCaseHere.ts';
import './Board.css';

const MAX = 8;
const at = (s: { x: number; y: number; w: number; h?: number; r: number }) =>
  ({ left: `${s.x}%`, top: `${s.y}%`, width: `${s.w}%`, height: s.h ? `${s.h}%` : undefined, rotate: `${s.r}deg` }) as CSSProperties;

type Knot = 'found' | 'object';
interface Thread { sheet: number; who: ProviderId; kind: Knot }

const Pin = ({ className = '', style }: { className?: string; style?: CSSProperties }) => (
  <svg className={`bd__pin ${className}`} style={style} viewBox="0 0 40 46" aria-hidden="true">
    <path d="m20 24-3 20" stroke="#08090d" strokeWidth="5" strokeLinecap="round" /><path d="m20 24-3 19" stroke="#c9c6cc" strokeWidth="2" />
    <path d="M8 24c3-3 5-7 5-12h14c0 5 2 9 5 12-4 5-20 5-24 0z" fill="#c8102e" stroke="#08090d" strokeWidth="2.500" />
    <ellipse cx="20" cy="9" rx="13" ry="7.500" fill="#f0244a" stroke="#08090d" strokeWidth="2.500" /><path d="M12 8c2-3 7-4 11-3" stroke="#fff" strokeWidth="2.500" fill="none" strokeLinecap="round" />
  </svg>
);

/** Строки вокруг обвинения из снимка дела. Нет исходника: хотя бы сама цитата. */
function Snippet({ caseId, claim, rows }: { caseId: string; claim: Pick<ClaimView, 'file' | 'line' | 'endLine' | 'quote'>; rows: number }) {
  const source = useSource(caseId, claim.file);
  const lines = useMemo(() => {
    const lang = langOf(claim.file);
    if (!source) return claim.quote ? highlightLines(claim.quote, lang).map((t, i) => ({ n: claim.line + i, t })) : [];
    const all = highlightLines(source, lang);
    const from = Math.max(1, claim.line - 1);
    return all.slice(from - 1, from - 1 + rows).map((t, i) => ({ n: from + i, t }));
  }, [source, claim.file, claim.line, claim.quote, rows]);
  if (!lines.length) return null;
  return (
    <span className="bd__code">
      {lines.map(({ n, t }) => (
        <span key={n} className={`bd__line ${n >= claim.line && n <= claim.endLine ? 'is-hot' : ''}`}>
          <i data-n={n} /><code>{t.map((x, i) => (x.kind ? <span key={i} className={`bt-${x.kind}`}>{x.text}</span> : x.text))}</code>
        </span>
      ))}
    </span>
  );
}

const short = (path: string) => path.split('/').at(-1) ?? path;

function ClaimSheet({ caseId, claim, slot, dense, onHover }: { caseId: string; claim: ClaimView; slot: Slot; dense: boolean; onHover: (on: boolean) => void }) {
  const stamp = claimStamp(claim);
  const where = claim.file ? `${claim.file}, строка ${claim.line}` : 'место не указано';
  return (
    <li className="bd__item" style={at(slot)}>
      <button type="button" className={`bd__sheet ${slot.left ? 'is-left' : ''}`} title={`${claim.title}\n${where}`} aria-label={`Улика ${claim.evidence}. ${claim.title}. ${where}. ${stamp === 'OPEN' ? 'Ещё не проверена' : STATUS_LABEL[claim.status]}`} onClick={() => act.go('evidence', { claimId: claim.id })}
        onPointerEnter={() => onHover(true)} onPointerLeave={() => onHover(false)} onFocus={() => onHover(true)} onBlur={() => onHover(false)}>
        <span className="bd__head"><b className="bd__no"><span className="vh">Улика </span><Kin>{claim.evidence}</Kin></b><span className="bd__file">{short(claim.file) || 'без файла'}</span>{claim.line > 0 && <em className="bd__at">:{claim.line}</em>}</span>
        <span className="bd__what">{claim.title}</span>
        <Snippet caseId={caseId} claim={claim} rows={dense ? 3 : 6} />
        {stamp === 'OPEN' ? <span className="bd__guess">Гипотеза, ещё не проверена</span> : <Stamp kind={stamp} size="sm" className="bd__stamp" />}
      </button>
    </li>
  );
}

function FileSheet({ caseId, file, slot }: { caseId: string; file: FileRead; slot: Slot }) {
  const names = (ids: ProviderId[]) => ids.map((id) => CAST[id].name).join(', ');
  return (
    <li className="bd__item" style={at(slot)}>
      <div className="bd__sheet bd__sheet--file" title={file.path}>
        <span className="bd__head"><FileIcon className="bd__ficon" /><span className="bd__path">{file.path}</span></span>
        <Snippet caseId={caseId} claim={{ file: file.path, line: 0, endLine: 0, quote: '' }} rows={12} />
        <span className="bd__who">{file.now.length ? <><b>Читает:</b> {names(file.now)}</> : <><b>Открывали:</b> {names(file.readers)}</>}</span>
      </div>
    </li>
  );
}

/** Обрывки под листами: без текста, только черновые штрихи. */
const Scraps = () => (
  <svg className="bd__scraps" viewBox="0 0 800 760" preserveAspectRatio="none" aria-hidden="true">
    <g fill="#d8cfbf" stroke="#08090d" strokeWidth="2.500" opacity=".72">
      <path d="m330 14 122 10-8 96-120-8zM706 26l84 14-6 104-90-8zM8 330l92-8 6 120-98 6zM330 330l96 6-6 84-98-4zM690 356l104-10 2 112-102 4zM14 610l104 6-8 124-100-4zM604 660l128-10 8 98-130 6zM470 380l70-8 8 60-72 6z" />
    </g>
    <g fill="none" stroke="#1b1a20" strokeWidth="2" opacity=".55">
      <path d="M24 634h34v18H24zM70 660h34v18H70zM30 696l16-12 16 12-16 12zM58 643h30v17M46 652v32M62 696h26v-18" />
      <path d="M622 738v-22M640 737v-34M658 736v-28M676 735v-50M694 734v-64M712 733v-74M616 740l112-6" strokeWidth="5" />
      <path d="M344 40l90 7M342 56l92 7M341 72l60 5M718 56l58 10M716 74l60 10M714 92l40 7M20 350l68-6M21 368l68-6M22 386l46-4M340 350l74 5M339 366l74 5M704 378l80-8M705 396l80-7M706 414l50-5" />
    </g>
  </svg>
);

function BoardMap({ here, caseId }: { here: Here; caseId: string }) {
  const { view, events } = here;
  const [hot, setHot] = useState<number | null>(null);
  const claims = view.claims.slice(0, MAX);
  const files = useMemo(() => (claims.length ? [] : readingOf(events, view).slice(0, 6)), [claims.length, events, view]);
  const n = claims.length || files.length;
  const pins = pinsFor(n);

  const threads: Thread[] = claims.length
    ? claims.flatMap((c, sheet) => [
      ...[...new Set([...(c.author ? [c.author] : []), ...c.alsoFoundBy])].map((who) => ({ sheet, who, kind: 'found' as const })),
      ...[...new Set(c.replies.filter((r) => ['refuted', 'unfounded', 'not_established'].includes(r.verdict)).map((r) => r.actor))].map((who) => ({ sheet, who, kind: 'object' as const })),
    ])
    : files.flatMap((f, sheet) => (f.now.length ? f.now : f.readers).map((who) => ({ sheet, who, kind: f.now.length ? 'found' as const : 'object' as const })));
  const seats = seatPhotos(pins, threads.map((t) => [PROVIDERS.indexOf(t.who), t.sheet]));
  const shot = Object.fromEntries(PROVIDERS.map((id, i) => [id, seats[i]!])) as Record<ProviderId, (typeof seats)[number]>;
  const end = (t: Thread) => [shot[t.who].x + shot[t.who].w / 2, shot[t.who].y + 1.5] as const;
  const alarms = alarmsOn(claims.length ? threads.filter((t) => t.kind === 'object').map((t) => ({ from: end(t), to: pins.sheets[t.sheet]!.pin })) : [], seats, n > 3 ? 1.75 : 1.25);
  const used = new Set(threads.map((t) => t.who));

  return (
    <div className={`bd__map ${hot !== null ? 'has-hot' : ''}`}>
      {pins.sheets.map((s, i) => <div key={i} className="bd__paper" style={at(s)}><Paper torn>{null}</Paper></div>)}
      <svg className="bd__threads" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {threads.map((t) => {
          const d = sag(pins.sheets[t.sheet]!.pin, end(t));
          return (
            <g key={`${t.sheet}${t.who}${t.kind}`} className={`bd__thread bd__thread--${t.kind} ${hot === t.sheet ? 'is-hot' : ''}`}>
              <path d={d} className="bd__shade" vectorEffect="non-scaling-stroke" /><path d={d} className="bd__yarn" vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}
      </svg>
      {PROVIDERS.map((id) => (
        <figure key={id} className={`bd__photo bd__photo--${id} ${used.size && !used.has(id) ? 'is-idle' : ''}`} style={at(shot[id])}>
          <Portrait who={id} pose="idle" shape="photo" tone="mono" dim={['failed', 'waived', 'absent'].includes(view.providers[id].state)} />
          <figcaption>{CAST[id].name}</figcaption>
          <Pin />
        </figure>
      ))}
      {alarms.map(([x, y], i) => <i key={i} className="bd__alarm" style={{ left: `${x}%`, top: `${y}%` }} aria-hidden="true"><Kin>!</Kin></i>)}
      {n < 4 && view.files > 0 && <p className="bd__note"><b><Kin>{String(view.files)}</Kin></b><span>{plural(view.files, 'файл', 'файла', 'файлов').replace(/^\d+ /, '')} в снимке</span></p>}
      {claims.length > 0 && (
        <ul className="bd__list" aria-label="Обвинения на доске">
          {claims.map((c, i) => <ClaimSheet key={c.id} caseId={caseId} claim={c} slot={pins.sheets[i]!} dense={n > 3} onHover={(on) => setHot(on ? i : null)} />)}
        </ul>
      )}
      {files.length > 0 && <ul className="bd__list" aria-label="Файлы, которые читают участники">{files.map((f, i) => <FileSheet key={f.path} caseId={caseId} file={f} slot={pins.sheets[i]!} />)}</ul>}
      {pins.sheets.map((s, i) => <Pin key={i} className="bd__pin--sheet" style={{ left: `${s.pin[0]}%`, top: `${s.pin[1]}%` }} />)}
      {pins.sheets.map((s, i) => s.pin[1] > s.y + s.h / 2 && <Pin key={i} className="bd__pin--sheet" style={{ left: `${s.x + s.w / 2}%`, top: `${s.y + 1.2}%` }} />)}
      {!n && <EmptyNote view={view} />}
    </div>
  );
}

function EmptyNote({ view }: { view: CaseView }) {
  const closed = view.status === 'done';
  return (
    <div className="bd__empty">
      <Paper torn>
        <Display as="p" size="lg">{closed ? 'Обвинений нет' : 'Доска пока пуста'}</Display>
        <p>{closed ? 'Участники не нашли ошибок. Это не доказывает, что их нет.' : 'Участники читают снимок проекта. Первое обвинение появится здесь.'}</p>
      </Paper>
      <Pin />
    </div>
  );
}

function Tape({ here }: { here: Here }) {
  const { view, status, now } = here;
  const busy = PROVIDERS.filter((id) => view.providers[id].state === 'working' && (status === 'running' || view.status === 'running'));
  const done = settled(view), total = view.claims.length;
  const state = status === 'done' ? 'Заседание закрыто' : status === 'stopped' ? 'Проверка остановлена' : status === 'interrupted' ? 'Проверка прервана' : status === 'paused' ? 'Нужно ваше решение' : null;
  const last = view.lines.at(-1), sum = countClaims(view.claims);
  const tally = `Подтверждено ${sum.confirmed}, опровергнуто ${sum.refuted}, без решения ${sum.open}`;
  return (
    <footer className="bd__tape">
      <i className="bd__tapeend" aria-hidden="true" />
      <ChevronsIcon className="bd__chev" />
      <p className="vh" role="status">{status === 'running' ? stageLabel(view) : `${state ?? ''}. ${tally}`}</p>
      <div className="bd__busy" aria-live="off">
        {state && <p className="bd__now" title={tally}><b><Kin>{state}</Kin></b> {total > 0 ? <span>{tally}</span> : status === 'done' && <span>Обвинений нет. Это не доказывает, что ошибок нет.</span>}</p>}
        {!state && busy.map((id) => {
          const d = doingOf(view.providers[id], view, status, now);
          return <p key={id} className="bd__now" title={`${CAST[id].name} ${d.text}`}><b><Kin>{CAST[id].name}</Kin></b> <span>{d.text}</span></p>;
        })}
        {!state && !busy.length && last && <p className="bd__now" title={last.text}><b><Kin>{stageLabel(view)}</Kin></b> <span>{last.text}</span></p>}
      </div>
      <div className="bd__gauge">
        {total > 0 && done > 0
          ? <><Meter value={done} total={total} label={`Решено обвинений: ${done} из ${total}`} /><p>Решено <b>{done} из {total}</b></p></>
          : !state && <p>{stageLabel(view)}</p>}
        <p><span className="vh">Время дела </span><b>{clock(now)}</b></p>
      </div>
      <Button tone="ink" onClick={() => act.go(status === 'paused' ? 'recovery' : 'progress')}>{status === 'paused' ? 'Решить' : 'Ход проверки'}</Button>
      <Button tone="pink" slashes onClick={() => act.go('court')}>В зал суда</Button>
    </footer>
  );
}

export default function Board() {
  const here = useCaseHere();
  const { settings } = useApp();
  const { file, view, events } = here;
  useRecoveryJump(here.status);
  const dropped = useMemo(() => droppedOf(events).length, [events]);
  const n = view.claims.length || Math.min(6, readingOf(events, view).length);
  const wide = n > 5 || (n > 3 && settings.textScale > 1) ? 'xl' : n > 3 || settings.textScale > 1.25 ? 'l' : 'm';
  // Кого нет в деле, того нет и в кадре: двоим хватает места, чтобы не закрывать друг друга
  const present = PROVIDERS.filter((id) => view.providers[id].state !== 'absent');
  const cast = present.length ? present : PROVIDERS;
  const off = (id: ProviderId) => (['failed', 'waived'].includes(view.providers[id].state) ? 'is-off' : '');
  const facts = [
    view.files && n > 3 ? `В снимке ${plural(view.files, 'файл', 'файла', 'файлов')}` : null,
    view.claims.length > MAX ? `На доске ${MAX} из ${view.claims.length}` : null,
    dropped ? `Не разобрано: ${dropped}` : null,
  ].filter(Boolean);

  return (
    <Screen label="Расследование" className={`bd bd--${wide} bd--n${n} bd--cast${cast.length}`} backdrop={<Backdrop seed={27} focus={[1010, 330]} splats={8} />}>
      <div className="bd__cast" aria-hidden="true">
        {cast.includes('claude') && <Hero who="claude" pose="think" className={`bd__hero bd__hero--claude ${off('claude')}`} />}
        {cast.includes('codex') && <Hero who="codex" pose="think" className={`bd__hero bd__hero--codex ${off('codex')}`} />}
        {cast.includes('agy') && <PropHero file="iris-loupe" who="agy" fallback="think" className={`bd__hero bd__hero--agy ${off('agy')}`} />}
      </div>

      <section className="bd__board" aria-label="Доска улик">
        <i className="bd__frame" aria-hidden="true" /><i className="bd__cork tx-hatch" aria-hidden="true" />
        <Scraps />
        <Splat seed={12} color="var(--spatter)" className="bd__splat" />
        <p className="bd__legend">
          {view.claims.some((c) => c.replies.some((r) => ['refuted', 'unfounded', 'not_established'].includes(r.verdict))) && <><span><i className="bd__key" />нашёл</span><span><i className="bd__key bd__key--object" />возразил</span></>}
          {facts.map((f) => <span key={f}>{f}</span>)}
        </p>
        <BoardMap here={here} caseId={file?.summary.id ?? ''} />
      </section>

      <div className="bd__names" aria-hidden="true">{cast.map((id) => <NamePlate key={id} who={id} variant="tag" className={`bd__name bd__name--${id}`} />)}</div>
      <header className="bd__title">
        <Display as="h1" size="xl" slab="ink" tilt={6}>Расследование</Display>
        <CasePlate id={view.caseId || '000'} project={view.project || file?.summary.project || 'дело не открыто'} className="bd__case" />
      </header>
      <Tape here={here} />
    </Screen>
  );
}
