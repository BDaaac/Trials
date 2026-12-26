import type { RunView } from '../../shared/view.ts';
import { CheckIcon, CrossIcon, MinusIcon } from '../kit/index.ts';
import { lampsAgree, lampsOf } from './exhibits.ts';
import './Lamps.css';

const ICON = { held: <CheckIcon />, broken: <CrossIcon />, void: <MinusIcon /> };

/** Итоги повторов опыта. Событие приходит после всех повторов, поэтому лампы загораются разом, а не по одной. */
export function Lamps({ run }: { run: RunView }) {
  // Тесты проекта не повторяют
  if (run.running || run.phase === 'suite') return null;
  const lamps = lampsOf(run);
  if (!lamps.length) return <p className="lamps lamps--none">Итоги повторов: в журнале не записаны</p>;
  return (
    <div className="lamps">
      <p className="lamps__title">Итоги повторов{!lampsAgree(lamps) && <b> разошлись</b>}</p>
      <ol className="lamps__row">
        {lamps.map((l, i) => <li key={i} className={`lamp lamp--${l.state}`}><i aria-hidden="true">{ICON[l.state]}</i><span>{l.word}</span></li>)}
      </ol>
    </div>
  );
}
