import type { ProviderId } from '../../core/events.ts';
import { CAST } from '../../shared/view.ts';
import { highlightLines, langOf } from '../kit/highlight.ts';
import { CheckIcon, Kin, QuestionIcon } from '../kit/index.ts';
import { openEvidence } from '../screens/proof/nav.ts';
import { duelSide, quotesAt, type CodeQuote } from './exhibits.ts';
import type { Moment } from './moment.ts';
import { Soft } from './Soft.tsx';
import './Quote.css';

function Card({ q, by, className, mark, struck, onClick }: {
  q: CodeQuote; by: ProviderId | null; className: string; mark?: 'found' | 'missing'; struck?: ProviderId; onClick: () => void;
}) {
  return (
    <button type="button" className={`quote quote--${by} ${q.rows.length > 1 ? 'quote--rows' : ''} ${className}`} onClick={onClick} title={[q.file, ...q.rows].join('\n')}>
      <span className="quote__head"><b><Kin>{by ? CAST[by].name : 'Обвинение'}</Kin></b>{q.where && <span className="quote__where">{q.where}</span>}</span>
      <code className="quote__code">
        {highlightLines(q.rows.join('\n'), langOf(q.file)).map((row, i) => <span key={i}>{row.map((t, j) => <span key={j} className={t.kind ? `t-${t.kind}` : undefined}>{t.text}</span>)}</span>)}
        {struck && <i className={`quote__strike quote__strike--${struck}`} aria-hidden="true" />}
      </code>
      {(mark || q.more > 0) && (
        <span className="quote__foot">
          {mark && <span className={`quote__mark quote__mark--${mark}`}>{mark === 'found' ? <CheckIcon /> : <QuestionIcon />}{mark === 'found' ? 'есть в файле' : 'не проверена'}</span>}
          {q.more > 0 && <span>ещё строк: {q.more}</span>}
        </span>
      )}
      {struck && <span className="vh">Оспорена цитатой: {CAST[struck].name}</span>}
    </button>
  );
}

/** Код как оружие спора: строка обвинения и строка, которой ему возражают. Обе ведут к материалам улики. */
export function Quote({ m }: { m: Moment }) {
  const { line, claim } = m;
  const q = m.quiet ? null : quotesAt(line, claim);
  // В дуэли края заняты лицами, свободна середина
  const side = duelSide(m.shown, line);
  const duel = side ? `quotes--duel quotes--${side}` : '';
  return (
    <Soft>
      {q && claim && (
        <section key={claim.id} className={`quotes ${duel}`} aria-label="Код в споре">
          {q.accuse && <Card q={q.accuse} by={claim.author} className="quote--accuse" struck={q.answer?.strikes ? q.answer.by : undefined} onClick={() => openEvidence(claim.id, 'code')} />}
          {q.answer && <Card key={q.answer.seq} q={q.answer} by={q.answer.by} mark={q.answer.verified ? 'found' : 'missing'}
            className={`quote--answer ${q.answer.verified ? '' : 'is-missing'} ${q.answer.strikes ? 'is-striking' : ''}`} onClick={() => openEvidence(claim.id, 'dispute')} />}
        </section>
      )}
    </Soft>
  );
}
