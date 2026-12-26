import type { CSSProperties } from 'react';
import type { ProviderId } from '../../core/events.ts';
import { CAST } from '../../shared/view.ts';
import { SCENE_MS } from '../art/moments.ts';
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
    <button type="button" className={`quote quote--${by} ${struck ? 'is-struck' : ''} ${q.rows.length > 1 ? 'quote--rows' : ''} ${className}`} onClick={onClick} title={[q.file, ...q.rows].join('\n')}>
      <span className="quote__head"><b><Kin>{by ? CAST[by].name : 'Обвинение'}</Kin></b>{struck && <i className={`quote__disputed quote__disputed--${struck}`}><Kin>Оспорено</Kin></i>}{q.where && <span className="quote__where">{q.where}</span>}</span>
      <code className="quote__code">
        {highlightLines(q.rows.join('\n'), langOf(q.file)).map((row, i) => <span key={i}>{row.map((t, j) => <span key={j} className={t.kind ? `t-${t.kind}` : undefined}>{t.text}</span>)}</span>)}
      </code>
      {(mark || q.more > 0) && (
        <span className="quote__foot">
          {mark && <span className={`quote__mark quote__mark--${mark}`}>{mark === 'found' ? <CheckIcon /> : <QuestionIcon />}{mark === 'found' ? 'есть в файле' : 'не проверена'}</span>}
          {q.more > 0 && <span>ещё строк: {q.more}</span>}
        </span>
      )}
      {struck && <span className="vh">Спорит {CAST[struck].name}</span>}
    </button>
  );
}

/** Код как оружие спора: строка обвинения и строка, которой ему возражают. Обе ведут к материалам улики. free: свободная сторона рисунка признания, на нём остаётся только решающая цитата. */
export function Quote({ m, free = null }: { m: Moment; free?: 'left' | 'right' | null }) {
  const { line, claim } = m;
  const q = m.quiet ? null : quotesAt(line, claim);
  // В дуэли края заняты лицами, свободна середина
  const side = duelSide(m.shown, line);
  const place = free ? `quotes--free-${free}` : side ? `quotes--duel quotes--${side}` : '';
  return (
    <Soft>
      {q && claim && (!free || q.answer) && (
        <section key={claim.id} className={`quotes ${place}`} style={{ '--life': `${SCENE_MS}ms` } as CSSProperties} aria-label="Код в споре">
          {side && !free && <p className="quotes__no"><Kin>{`Улика ${claim.evidence}`}</Kin></p>}
          {q.accuse && !free && <Card q={q.accuse} by={claim.author} className="quote--accuse" struck={q.answer?.strikes ? q.answer.by : undefined} onClick={() => openEvidence(claim.id, 'code')} />}
          {q.answer && <Card key={q.answer.seq} q={q.answer} by={q.answer.by} mark={q.answer.verified ? 'found' : 'missing'}
            className={`quote--answer ${q.answer.verified ? '' : 'is-missing'} ${q.answer.strikes ? 'is-striking' : ''}`} onClick={() => openEvidence(claim.id, 'dispute')} />}
        </section>
      )}
    </Soft>
  );
}
