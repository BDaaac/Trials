// Вкладки улики: код, тест, журнал, спор.
import { useState, type ReactNode } from 'react';
import type { ProviderId } from '../../../core/events.ts';
import { actorName, CAST, type CaseView, type ClaimView, type Pose, type RunView } from '../../../shared/view.ts';
import { ArrowRightIcon, CodeView, Kin, Portrait, Radio, StatusMark } from '../../kit/index.ts';
import { heroArt } from '../../art/pick.ts';
import { useApp, useCaseNow } from '../../store.ts';
import { clock, failure, lines, outcomeLabel, passed, repeatsNote, REPLY, runsOf, useArtifact } from './data.ts';
import { neverRan } from '../../hud/exhibits.ts';
import { openSteps, showMoment } from './nav.ts';
import { FileStrip, Loading, Missing } from './parts.tsx';

export function CodePane({ claim: c, view }: { claim: ClaimView; view: CaseView }) {
  const text = useArtifact('source', c.file || null);
  if (!c.file) return <Missing title="Место не указано">Обвинение не привязано к файлу.</Missing>;
  return (
    <>
      <FileStrip file={c.file} where={lines(c)}>{view.baseSha && <span title={view.baseSha}>снимок {view.baseSha.slice(0, 7)}</span>}</FileStrip>
      {text === undefined ? <Loading />
        : text !== null ? <CodeView code={text} file={c.file} mark={c.line ? [c.line, c.endLine] : null} size="lg" />
          : c.quote ? (
            <div className="ev-quote">
              <p>Файл не сохранён. Ниже цитата из обвинения.</p>
              <CodeView code={c.quote} file={c.file} start={c.line || 1} mark={c.line ? [c.line, c.endLine] : null} size="lg" />
            </div>
          ) : <Missing title="Файл не сохранён">В деле остались только путь и строка.</Missing>}
    </>
  );
}

const RunLine = ({ run }: { run: RunView }) => (
  <StatusMark tone={run.running ? 'wait' : passed(run) ? 'ok' : run.outcome === 'ASSERTION_FAILED' ? 'bad' : 'off'}>
    {[neverRan(run) ? `Опыт не состоялся: ${outcomeLabel(run).toLowerCase()}` : outcomeLabel(run), run.total > 1 && !run.running ? `${run.passed} из ${run.total}` : '', repeatsNote(run)].filter(Boolean).join(', ')}
  </StatusMark>
);

export function TestPane({ claim: c, view }: { claim: ClaimView; view: CaseView }) {
  const code = useArtifact('test', c.id);
  const { before } = runsOf(view, c);
  const [side, setSide] = useState<'steps' | 'code'>(c.steps.length ? 'steps' : 'code');
  return (
    <>
      <div className="fstrip ev-bar">
        <Radio size="sm" label="Что показать" value={side} onChange={setSide} options={[{ value: 'steps', label: 'Шаги опыта' }, { value: 'code', label: 'Код теста' }]} />
        <div className="fstrip__more">{before ? <><span>На исходном коде:</span> <RunLine run={before} /></> : 'Опыт не запускали'}</div>
      </div>
      {side === 'steps' ? (
        c.steps.length ? (
          <ol className="ev-steps">
            {c.steps.map((s, i) => (
              <li key={s.seq}>
                <button type="button" onClick={() => openSteps(c.id, i)} title="Открыть этот шаг в реконструкции">
                  <ArrowRightIcon aria-hidden="true" /><b>{String(i + 1).padStart(2, '0')}</b><span>{s.text}</span>
                </button>
              </li>
            ))}
          </ol>
        ) : before && neverRan(before) ? <Missing title="Опыт не состоялся">{failure(before)}</Missing>
          : <Missing title="Шагов нет">{!before ? 'Опыт по этой улике не запускали.' : before.running ? 'Опыт идёт, шагов пока нет.' : 'Опыт завершён, но промежуточных шагов не записал.'}</Missing>
      ) : code === undefined ? <Loading />
        : code !== null ? <CodeView code={code} file={`${c.id}.${/^\s*(import .* from |const |test\()/m.test(code) && !/^\s*(def |from \w+ import )/m.test(code) ? 'mjs' : 'py'}`} />
          : before && neverRan(before) ? <Missing title="Опыт не состоялся">{`${failure(before)}. Файла теста в деле нет.`}</Missing>
          : before ? <Missing title="Тест не сохранён">Опыт запускали, но файла теста в деле нет.</Missing>
            : <Missing title="Тест не писали">Без теста это обвинение нельзя ни доказать, ни снять.</Missing>}
    </>
  );
}

type LogSide = 'protocol' | 'before' | 'after' | 'suite';

export function LogPane({ claim: c, view }: { claim: ClaimView; view: CaseView }) {
  const { file } = useApp();
  const [side, setSide] = useState<LogSide>('protocol');
  const { before, after, suiteAfter } = runsOf(view, c);
  const runs: Record<Exclude<LogSide, 'protocol'>, RunView | null> = { before, after, suite: suiteAfter };
  const run = side === 'protocol' ? null : runs[side];
  const log = useArtifact('log', run?.runId);
  const said = view.lines.filter((l) => l.claimId === c.id);
  const options: { value: LogSide; label: string }[] = [{ value: 'protocol', label: 'Протокол' }];
  if (before) options.push({ value: 'before', label: 'Опыт до' });
  if (after) options.push({ value: 'after', label: 'Опыт после' });
  if (suiteAfter) options.push({ value: 'suite', label: 'Тесты проекта' });
  return (
    <>
      <div className="fstrip ev-bar">
        {options.length > 1 ? <Radio size="sm" label="Какая запись" value={side} onChange={setSide} options={options} /> : <p className="fstrip__name">Протокол заседания</p>}
        <div className="fstrip__more">{run ? <RunLine run={run} /> : 'Время от открытия дела'}</div>
      </div>
      {!run ? (
        <ol className="ev-log">
          {said.map((l) => (
            <li key={l.seq}>
              <button type="button" onClick={() => showMoment(file?.events ?? [], l.seq)} title="Показать этот момент в зале">
                <time>{clock(l.tMs)}</time><b className={`ev-log__who ev-log__who--${l.actor}`}>{actorName(l.actor)}</b><span>{l.text}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : log === undefined ? <Loading />
        : log === null ? <Missing title="Вывод не сохранён">{run.detail || 'В деле есть только итог прогона, без вывода программы.'}</Missing>
          : <CodeView code={log} file={`${run.runId}.log`} wrap />}
    </>
  );
}

function Speech({ who, pose, seq, word, text, children }: { who: ProviderId; pose: Pose; seq: number; word: ReactNode; text: string; children?: ReactNode }) {
  return (
    <li className={`ev-say ev-say--${who}`}>
      <Portrait who={who} pose={pose} art={heroArt(useCaseNow(), who, pose, seq)} tone="role" className="ev-say__face" />
      <div className="ev-say__body">
        <p className="ev-say__who"><b><Kin>{CAST[who].name}</Kin></b> <span>{CAST[who].cli}</span> {word}</p>
        {text && <p className="ev-say__text">{text}</p>}
        {children}
      </div>
    </li>
  );
}

export function DisputePane({ claim: c }: { claim: ClaimView }) {
  const facts: [string, string][] = [['Условие', c.trigger], ['Последствие', c.consequence], ['Основание', c.expectedSource], ['Что снимет обвинение', c.falsifier]];
  const known = facts.filter(([, v]) => v);
  const { lines } = useCaseNow();
  const list = known.length > 0 && <dl className="ev-facts">{known.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
  const POSE: Record<string, Pose> = { confirmed: 'speak', refuted: 'object', unfounded: 'object', not_established: 'think', concede: 'concede', maintain: 'object' };
  return (
    <ol className="ev-talk">
      {c.author ? <Speech who={c.author} pose="speak" seq={lines.find((l) => l.kind === 'claim' && l.claimId === c.id)?.seq ?? 0} text={c.speech || c.title} word={<StatusMark tone="warn">Обвинение</StatusMark>}>
        {c.alsoFoundBy.length > 0 && <p className="ev-say__also">Независимо нашли то же: {c.alsoFoundBy.map((w) => CAST[w]?.name ?? w).join(', ')}</p>}
        {list}
      </Speech> : <li><p className="ev-say__also">Кто выдвинул обвинение, в записи не указано.</p>{list}</li>}
      {c.replies.map((r) => (
        <Speech key={r.seq} who={r.actor} seq={r.seq} pose={POSE[r.verdict] ?? 'speak'} text={r.text} word={<StatusMark tone={REPLY[r.verdict]?.tone ?? 'off'}>{REPLY[r.verdict]?.word ?? r.verdict}</StatusMark>}>
          {r.reason && <p className="ev-say__reason">{r.reason}</p>}
          {r.quote && (
            <figure className="ev-say__quote">
              <pre>{r.quote}</pre>
              <figcaption>{r.file && <code>{r.file}</code>} <StatusMark tone={r.quoteVerified ? 'ok' : 'warn'}>{r.quoteVerified ? 'Цитата найдена в снимке' : 'Цитата не проверена'}</StatusMark></figcaption>
            </figure>
          )}
        </Speech>
      ))}
      {c.replies.length === 0 && <li className="ev-talk__none">Другие участники по этой улике не высказались.</li>}
    </ol>
  );
}
