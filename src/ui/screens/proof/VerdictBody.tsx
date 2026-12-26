// Тело решения на экране 15. У каждого исхода свой рассказ: чем доказано, кто снял, чего не хватило.
import type { ReactNode } from 'react';
import { CAST, type CaseView, type ClaimView, type ReplyView } from '../../../shared/view.ts';
import { CodeView, Kin, Portrait, StatusMark } from '../../kit/index.ts';
import { lines, outcomeLabel, passed, plural, repeatsNote, REPLY, runsOf, useArtifact } from './data.ts';
import { BeforeAfter, FileStrip, Loading, Versus } from './parts.tsx';
import { excerpt, patchState, splitDiff, whyNoPatch } from './patch.ts';

interface Props { claim: ClaimView; view: CaseView }

const Head = ({ children }: { children: string }) => <h3 className="ba__title"><span><Kin>{children}</Kin></span></h3>;

/** Строка обвинения: цитата из речи, а если её нет, то место из снимка. */
function Accused({ claim: c, label }: { claim: ClaimView; label?: string }) {
  const source = useArtifact('source', c.quote || !c.line ? null : c.file);
  if (!c.file) return null;
  const from = Math.max(1, c.line - 2);
  const near = source ? source.split(/\r?\n/).slice(from - 1, c.endLine + 2).join('\n') : '';
  return (
    <div className="vd-code">
      <FileStrip file={c.file} where={lines(c)} />
      {(c.quote || near) && <CodeView code={c.quote || near} file={c.file} start={c.quote ? c.line || 1 : from} mark={c.line ? [c.line, c.endLine] : null} markLabel={label} />}
    </div>
  );
}

function Fixed({ claim: c, view }: Props) {
  const text = useArtifact('patch', c.id);
  const { before, after, suiteBefore, suiteAfter } = runsOf(view, c);
  const files = text ? splitDiff(text) : [];
  const main = files.find((f) => f.file === c.file) ?? files[0];
  return (
    <>
      {text === undefined ? <Loading /> : main ? (
        <div className="vd-code">
          <FileStrip file={main.file} where={lines(c)}>{files.length > 1 && <span>и ещё {files.length - 1} {plural(files.length - 1, 'файл', 'файла', 'файлов')}</span>}</FileStrip>
          <CodeView code={excerpt(main.text)} file={main.file} diff />
        </div>
      ) : <Accused claim={c} />}
      <div className="vd-tests">
        <BeforeAfter row title="Опыт" before={before} after={after} />
        {(suiteBefore || suiteAfter) && <BeforeAfter row title="Тесты проекта" before={suiteBefore} after={suiteAfter} noneBefore="нет записи" noneAfter="нет записи" />}
      </div>
    </>
  );
}

function Confirmed({ claim: c, view }: Props) {
  const state = c.patch && patchState(c.patch, view);
  return (
    <>
      <Accused claim={c} />
      <div className="vd-note">
        <StatusMark tone={state?.tone ?? 'off'}>{state ? `Патч: ${state.word.toLowerCase()}` : 'Патча нет'}</StatusMark>
        <p>{state ? state.text : whyNoPatch(c, view)}</p>
        {c.patch && c.patch.problems.length > 0 && <ul>{c.patch.problems.map((x) => <li key={x}>{x}</li>)}</ul>}
      </div>
      <Versus view={view} claim={c} />
    </>
  );
}

function Voice({ reply: r }: { reply: ReplyView }) {
  const known = REPLY[r.verdict];
  return (
    <li className="vd-voice">
      <Portrait who={r.actor} pose={r.verdict === 'concede' ? 'concede' : r.verdict === 'confirmed' ? 'speak' : 'object'} tone="role" className="vd-voice__face" />
      <div>
        <p className="vd-voice__who"><b><Kin>{CAST[r.actor].name}</Kin></b> <StatusMark tone={known?.tone ?? 'off'}>{known?.word ?? r.verdict}</StatusMark></p>
        <p>{r.text || r.reason}</p>
        {r.quote && <pre title={r.quoteVerified ? 'Цитата найдена в снимке' : 'Цитата не проверена'}>{r.quote}</pre>}
      </div>
    </li>
  );
}

function Refuted({ claim: c, view }: Props) {
  const { before } = runsOf(view, c);
  const against = c.replies.filter((r) => r.verdict === 'refuted' || r.verdict === 'unfounded' || r.verdict === 'concede');
  return (
    <>
      <p className="vd-cleared"><span><Kin>Обвинение снято</Kin></span></p>
      {against.length > 0 && <section className="vd-part"><Head>Кто снял обвинение</Head><ul>{against.map((r) => <Voice key={r.seq} reply={r} />)}</ul></section>}
      {!before && against.length === 0 && <p className="vd-plain">Опыт по этой улике в журнале не записан, возражений других участников тоже нет.</p>}
      {before && <Versus view={view} claim={c} />}
      <Accused claim={c} label="Строка, с которой снято обвинение" />
    </>
  );
}

function Contested({ claim: c, view }: Props) {
  const { before } = runsOf(view, c);
  const pro = c.replies.filter((r) => r.verdict === 'confirmed' || r.verdict === 'maintain');
  const con = c.replies.filter((r) => !pro.includes(r));
  return (
    <>
      {before && <p className="vd-note"><StatusMark tone={passed(before) ? 'ok' : 'warn'}>{`Опыт: ${outcomeLabel(before).toLowerCase()}`}</StatusMark> {repeatsNote(before)}</p>}
      <div className="vd-sides">
        <section className="vd-side vd-side--pro" aria-label="За обвинение">
          <h3><Kin>За</Kin></h3>
          <ul>
            {c.author && <li className="vd-voice"><Portrait who={c.author} pose="object" tone="role" className="vd-voice__face" /><div><p className="vd-voice__who"><b><Kin>{CAST[c.author].name}</Kin></b> <StatusMark tone="warn">Обвинение</StatusMark></p><p>{c.speech || c.title}</p></div></li>}
            {!c.author && !pro.length && <li><p>Кто выдвинул обвинение, в записи не указано.</p></li>}
            {pro.map((r) => <Voice key={r.seq} reply={r} />)}
          </ul>
        </section>
        <section className="vd-side vd-side--con" aria-label="Против обвинения">
          <h3><Kin>Против</Kin></h3>
          {con.length ? <ul>{con.map((r) => <Voice key={r.seq} reply={r} />)}</ul> : <p className="vd-plain">Возражений в журнале нет.</p>}
        </section>
      </div>
    </>
  );
}

function Lacking({ claim: c, view }: Props) {
  const { before } = runsOf(view, c);
  return (
    <>
      <section className="vd-part vd-lack">
        <Head>Чего не хватило</Head>
        {c.reasons.length ? <ul className="vd-list">{c.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : <p className="vd-plain">{before ? 'Причина в журнале не записана.' : 'Опыт по этой улике не запускали, причина в журнале не записана.'}</p>}
      </section>
      {(before || c.expected || c.observed) && <Versus view={view} claim={c} />}
      {c.falsifier && <section className="vd-part"><Head>Что снимет обвинение</Head><p className="vd-plain">{c.falsifier}</p></section>}
    </>
  );
}

function Blocked({ claim: c, view }: Props) {
  const { before, after } = runsOf(view, c);
  const run = before ?? after;
  return (
    <>
      <div className="vd-block">
        <p><b><Kin>{run ? outcomeLabel(run) : 'Опыт не состоялся'}</Kin></b><span>Это сбой проверки, а не решение об ошибке.</span></p>
        {run?.detail && <pre>{run.detail}</pre>}
      </div>
      {c.reasons.length > 0 && <section className="vd-part"><Head>Причина</Head><ul className="vd-list">{c.reasons.map((r) => <li key={r}>{r}</li>)}</ul></section>}
      <Accused claim={c} />
    </>
  );
}

const Open = ({ claim, view }: Props) => (
  <>
    <p className="vd-plain">{view.status === 'running' ? 'Суд ещё рассматривает эту улику.' : 'Дело остановлено до решения по этой улике.'}</p>
    <Accused claim={claim} />
    <Versus view={view} claim={claim} />
  </>
);

export function VerdictBody({ claim, view }: Props): ReactNode {
  switch (claim.status) {
    case 'CONFIRMED': return claim.patch?.status === 'verified' ? <Fixed claim={claim} view={view} /> : <Confirmed claim={claim} view={view} />;
    case 'REFUTED': return <Refuted claim={claim} view={view} />;
    case 'CONTESTED': return <Contested claim={claim} view={view} />;
    case 'INSUFFICIENT_EVIDENCE': return <Lacking claim={claim} view={view} />;
    case 'BLOCKED': return <Blocked claim={claim} view={view} />;
    default: return <Open claim={claim} view={view} />;
  }
}

/** Дело без обвинений: что именно просмотрено, цифрами из журнала. */
export function Coverage({ view }: { view: CaseView }) {
  const suite = view.suite.findLast((r) => !r.running) ?? null;
  const facts: [string, string][] = [
    ['Файлов в снимке', String(view.files)],
    ['Исключено из проверки', String(view.excluded)],
    ['Обвинений не допущено', String(view.dropped)],
    ['Тесты проекта', suite ? `${passed(suite) ? 'Прошли' : suite.outcome === 'ASSERTION_FAILED' ? 'Не прошли' : outcomeLabel(suite)}${suite.total ? `, ${suite.passed} из ${suite.total}` : ''}` : 'Не запускали'],
  ];
  const seen = (['claude', 'codex', 'agy'] as const).filter((w) => view.providers[w].state !== 'absent');
  return (
    <>
      <p className="vd-warn">Это не значит, что ошибок нет. Участники не предъявили ни одного обвинения, которое суд мог бы разобрать.</p>
      <dl className="vd-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <section className="vd-part">
        <Head>Кто смотрел</Head>
        <ul className="vd-seen">
          {seen.map((w) => {
            const p = view.providers[w];
            return (
              <li key={w}><Portrait who={w} tone="role" dim={p.state === 'failed' || p.state === 'waived'} className="vd-voice__face" />
                <span><b><Kin>{CAST[w].name}</Kin></b>{p.problem ? p.problem.detail || 'Не закончил проверку' : p.waits || `Файлов прочитано:\u00a0${p.filesRead}`}</span></li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
