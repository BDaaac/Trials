// Детали, общие для экранов 10, 11, 14 и 15.
import type { ReactNode } from 'react';
import type { CaseView, ClaimView, RunView } from '../../../shared/view.ts';
import { act, useApp } from '../../store.ts';
import {
  ArrowRightIcon, BranchIcon, Button, CheckIcon, claimStamp, CrossIcon, Display, DotsIcon, Empty, FileIcon, Kin, LockIcon, MinusIcon, QuestionIcon,
  ScaleIcon, stampLabel, WarnIcon, type DisplaySize, type StampKind,
} from '../../kit/index.ts';
import { amount, branchNote, numberOf, outcomeLabel, passed, repeatsNote, runsOf } from './data.ts';
import './proof.css';

const MARK: Record<StampKind, ReactNode> = {
  CONFIRMED: <WarnIcon />, FIXED: <CheckIcon />, REFUTED: <CrossIcon />, INSUFFICIENT_EVIDENCE: <QuestionIcon />,
  CONTESTED: <ScaleIcon />, BLOCKED: <MinusIcon />, OPEN: <DotsIcon />,
};

/** Закладки улик над папкой: номер и значок исхода. Одна улика — закладка не нужна. */
export function ClaimTabs({ claims, value, onPick, className = '' }: { claims: ClaimView[]; value: ClaimView; onPick: (c: ClaimView) => void; className?: string }) {
  if (claims.length < 2) return null;
  return (
    <nav className={`ctabs ${className}`} aria-label="Улики дела">
      {claims.map((c) => {
        const kind = claimStamp(c);
        return (
          <button key={c.id} type="button" className={`ctab ctab--${kind.toLowerCase()}`} aria-current={c.id === value.id || undefined}
            title={`${c.title}. ${stampLabel(kind)}`} onClick={() => onPick(c)}>
            <span className="vh">Улика </span><b><Kin>{numberOf(c, claims)}</Kin></b>
            <i aria-hidden="true">{MARK[kind]}</i><span className="vh">. {c.title}. {stampLabel(kind)}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** Заголовок обвинения любой длины: чем длиннее, тем мельче набор. */
export function ClaimTitle({ children, as = 'h1', max = 'lg' }: { children: string; as?: 'h1' | 'h2'; max?: DisplaySize }) {
  const n = children.length;
  const fit = n <= 22 ? '' : n <= 40 ? 'ctitle--m' : n <= 56 ? 'ctitle--s' : 'ctitle--xs';
  return <Display as={as} size={max} under={n <= 40} className={`ctitle ${fit}`}>{children}</Display>;
}

/** Содержимое ячейки сравнения: короткий ответ крупно, выражение моноширинным, фраза обычным текстом. */
function Value({ children, code }: { children: string; code: boolean }) {
  if (children.length <= 14 && !/[[\](){}<>_='"A-Za-z]/.test(children)) return <Display as="p" size="lg" className="vs__big">{children}</Display>;
  // «99 (части [33, 33, 33])»: число крупно, пояснение в скобках мельче
  const split = code && /^(-?\d[\d.,]*) (\(.+\))$/.exec(children);
  if (split) return <div className="vs__split"><Display as="p" size="lg" className="vs__big">{split[1]!}</Display><p className="vs__code">{split[2]}</p></div>;
  return <p className={code ? `vs__code ${children.length <= 14 ? 'vs__code--lg' : ''}` : 'vs__text'}>{children}</p>;
}

function VsCell({ label, tone, children, note }: { label: string; tone: 'want' | 'got' | 'same'; children: ReactNode; note?: string }) {
  return (
    <div className={`vs__cell vs__cell--${tone}`}>
      <p className="vs__label"><span><Kin>{label}</Kin></span></p>
      {children}
      {note && <p className="vs__note">{note}</p>}
    </div>
  );
}

/** Пара «ожидалось / получено». Числа даёт прогон, без прогона честно подписаны слова обвинения. */
export function Versus({ view, claim: c }: { view: CaseView; claim: ClaimView }) {
  const { before } = runsOf(view, c);
  const done = before && !before.running ? before : null;
  if (done && (done.expected !== null || done.actual !== null)) {
    const same = passed(done);
    return (
      <div className="vs">
        <VsCell label="Ожидалось" tone="want" note={done.expected !== c.expected ? c.expected : undefined}><Value code>{amount(c, done.expected ?? 'Не записано')}</Value></VsCell>
        <VsCell label="Получено" tone={same ? 'same' : 'got'} note={!same && done.actual !== c.observed ? c.observed : undefined}><Value code>{amount(c, done.actual ?? 'Не записано')}</Value></VsCell>
      </div>
    );
  }
  if (c.expected || c.observed) {
    const ran = done && (passed(done) ? 'Опыт показал ожидаемое поведение' : `Опыт: ${outcomeLabel(done).toLowerCase()}`);
    return (
      <div className="vs">
        <VsCell label="Ожидалось" tone="want"><Value code={false}>{c.expected || 'Не записано'}</Value></VsCell>
        <VsCell label="По версии обвинения" tone="got" note={ran ?? 'Опыт этого не проверял'}><Value code={false}>{c.observed || 'Не записано'}</Value></VsCell>
      </div>
    );
  }
  return (
    <div className="vs vs--none">
      <p><QuestionIcon aria-hidden="true" /><span><b>Сравнивать нечего.</b> {done ? `Опыт: ${outcomeLabel(done).toLowerCase()}. Чисел в журнале нет.` : 'Опыт по этой улике в журнале не записан.'}</span></p>
    </div>
  );
}

/** Результат прогона: значок, подпись, счёт. Нет прогона — так и написано. */
export function RunChip({ label, run, none }: { label: string; run: RunView | null; none: string }) {
  if (!run) return <div className="run run--none"><span className="run__icon" aria-hidden="true"><MinusIcon /></span><span className="run__label"><Kin>{label}</Kin><small>{none}</small></span></div>;
  const ok = passed(run);
  const env = !run.running && !ok && run.outcome !== 'ASSERTION_FAILED';
  const note = run.running || env ? outcomeLabel(run) : repeatsNote(run);
  return (
    <div className={`run run--${run.running ? 'wait' : ok ? 'ok' : env ? 'env' : 'bad'}`}>
      <span className="run__icon" aria-hidden="true">{run.running ? <DotsIcon /> : ok ? <CheckIcon /> : env ? <MinusIcon /> : <CrossIcon />}</span>
      <span className="run__label"><Kin>{label}</Kin>{note && <small>{note}</small>}</span>
      <span className="run__score"><span className="vh">{ok ? 'Прошло ' : env ? 'Не состоялся ' : 'Не всё прошло: '}</span>{run.running ? '…' : run.total && !env ? `${run.passed}/${run.total}` : '–'}</span>
    </div>
  );
}

/** Строка «до → после». Одинаковые условия, разница только в исправлении. */
export function BeforeAfter({ title, row, before, after, noneBefore = 'не запускали', noneAfter = 'не запускали' }: {
  title: string; /** Название слева от результатов, а не над ними. */ row?: boolean; before: RunView | null; after: RunView | null; noneBefore?: string; noneAfter?: string;
}) {
  return (
    <section className={`ba ${row ? 'ba--row' : ''}`} aria-label={title}>
      <h3 className="ba__title"><span><Kin>{title}</Kin></span></h3>
      <div className="ba__row">
        <RunChip label="До" run={before} none={noneBefore} />
        <ArrowRightIcon className="ba__arrow" aria-hidden="true" />
        <RunChip label="После" run={after} none={noneAfter} />
      </div>
    </section>
  );
}

/** Тёмная шапка файла над кодом. */
export function FileStrip({ file, where, children }: { file: string; where?: string; children?: ReactNode }) {
  return (
    <div className="fstrip">
      <FileIcon className="fstrip__icon" aria-hidden="true" />
      <p className="fstrip__name" title={file}>{file}{where && <b> : {where}</b>}</p>
      {children && <div className="fstrip__more">{children}</div>}
    </div>
  );
}

/** Файла нет: коротко сказать, чего нет и почему это не ошибка показа. */
export function Missing({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="missing"><Empty dark title={title} action={action}>{children}</Empty></div>;
}

export const Loading = () => <p className="loading" role="status">Читаю файл дела…</p>;

export function BranchNote({ view, className = '' }: { view: CaseView; className?: string }) {
  return <p className={`bnote ${className}`}>{view.branch ? <BranchIcon aria-hidden="true" /> : <LockIcon aria-hidden="true" />}<span>{branchNote(view)}</span></p>;
}

/** Дело без обвинений на экранах 10, 11 и 14. Итог такого дела показывает 15. */
export function NoClaims({ title, view }: { title: string; view: CaseView }) {
  const { file } = useApp();
  const running = view.status === 'running';
  return (
    <div className="noclaims">
      <Empty title={title} action={file ? <Button tone="pink" onClick={() => act.go(running ? 'progress' : 'verdict')}>{running ? 'К ходу проверки' : 'К итогу дела'}</Button> : <Button tone="pink" onClick={() => act.go('archive')}>Открыть архив</Button>}>
        {!file ? 'Сначала откройте дело.' : running ? 'Участники ещё изучают материалы. Улика появится здесь, когда обвинение её предъявит.' : 'В журнале этого дела нет ни одного допущенного обвинения.'}
      </Empty>
    </div>
  );
}
