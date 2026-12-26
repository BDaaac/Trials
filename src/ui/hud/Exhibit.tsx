import { CAST, type ClaimView, type Line, type RunView } from '../../shared/view.ts';
import { Kin, StatusMark } from '../kit/index.ts';
import { heldOf, neverRan, toldOf } from './exhibits.ts';
import { Lamps } from './Lamps.tsx';
import './Exhibit.css';

const PHASE: Record<RunView['phase'], string> = { before: 'Опыт на исходном коде', after: 'Опыт с исправлением', suite: 'Тесты проекта' };
const PATCH = { proposed: { tone: 'wait', text: 'ждёт проверки' }, verified: { tone: 'ok', text: 'проверено в копии' }, rejected: { tone: 'bad', text: 'отклонено' } } as const;

/** Табло опыта: пока он идёт, последние шаги, потом исход. Числа только из журнала. */
function Trial({ run, steps }: { run: RunView; steps: ClaimView['steps'] }) {
  const passed = run.outcome === 'PASSED';
  const told = toldOf(run);
  const [held, all] = heldOf(run);
  return (
    <section className="trial" aria-label={PHASE[run.phase]}>
      <h2 className="trial__title"><Kin>{PHASE[run.phase]}</Kin></h2>
      {run.running && steps.length > 0 && <ol className="trial__steps">{steps.slice(-3).map((s) => <li key={s.seq}>{s.text}</li>)}</ol>}
      {!run.running && run.expected !== null && run.actual !== null && (
        <dl className="trial__pair">
          <div><dt>Ожидалось</dt><dd>{run.expected}</dd></div>
          <div className="trial__got"><dt>Получено</dt><dd>{run.actual}</dd></div>
        </dl>
      )}
      <p className="trial__out">
        {run.running ? <StatusMark tone="wait">Опыт идёт</StatusMark>
          : neverRan(run) ? <><StatusMark tone="off">Опыт не состоялся</StatusMark>{run.detail && <code>{run.detail.trim()}</code>}</>
          : <StatusMark tone={passed ? 'ok' : 'bad'}>{told?.word ?? (passed ? 'Пройдено' : 'Не пройдено')}: {told ? `верно ${held} из ${all}` : `${run.passed} из ${run.total}`}</StatusMark>}
      </p>
      <Lamps run={run} />
    </section>
  );
}

/** Вещественная часть кадра: совпавшие находки, табло опыта или судьба исправления. Вердикт сюда не входит: его слово ложится на саму сцену. */
export function Exhibit({ line, claim, suite }: { line: Line; claim: ClaimView | null; suite: RunView[] }) {
  if (line.kind === 'test' || line.kind === 'step') {
    const runs = claim?.runs.length ? claim.runs : suite;
    const run = runs.at(-1);
    // Шаги прошлого опыта по той же улике на табло не остаются
    const since = runs.at(-2)?.seq ?? 0;
    return run ? <Trial run={run} steps={claim?.steps.filter((s) => s.seq > since) ?? []} /> : null;
  }
  const also = line.kind === 'claim' ? claim?.alsoFoundBy.filter((id) => id !== claim.author) ?? [] : [];
  if (also.length) {
    return (
      <section className="patchline" aria-label="Совпавшие находки">
        <b>Нашли независимо: {also.map((id) => CAST[id].name).join(', ')}</b>
        <span className="patchline__hint">Совпадение, не доказательство</span>
      </section>
    );
  }
  if (line.kind === 'patch' && claim?.patch) {
    const p = PATCH[claim.patch.status];
    return (
      <section className="patchline" aria-label="Исправление">
        {claim.patch.files.map((f) => <code key={f}>{f}</code>)}
        <StatusMark tone={p.tone}>{p.text}</StatusMark>
      </section>
    );
  }
  return null;
}
