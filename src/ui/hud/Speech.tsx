import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { CAST, type Line } from '../../shared/view.ts';
import { Kin, NamePlate, Plate, useReducedMotion } from '../kit/index.ts';
import { usePlayer } from '../store.ts';
import { Answer } from './Docket.tsx';
import type { Answered } from './exhibits.ts';
import { KIND_ICON } from './icons.tsx';
import { isProvider, KIND, SPEAKER, speakerName, toggleShow } from './moment.ts';
import './Speech.css';

/** Дописывает реплику. false: дописывать нечего. */
export type Skip = RefObject<(() => boolean) | null>;

/** Печать быстрее бита (42 мс на знак в player.ts): дочитать всегда остаётся время. */
const CHAR_MS = 24;
/** Реплика старше этого не печатается заново: так бывает при возврате с улики. */
const FRESH_MS = 400;

const sizeOf = (n: number) => (n <= 44 ? 'short' : n <= 95 ? 'mid' : 'long');

function Typed({ text, wait, skip }: { text: string; wait: number; skip: Skip }) {
  const { playing, rate, beatAt } = usePlayer();
  const reduced = useReducedMotion();
  const [n, setN] = useState(() => (playing && !reduced && (performance.now() - beatAt) * rate < FRESH_MS ? 0 : text.length));
  const at = useRef(n);
  at.current = n;
  const box = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLSpanElement>(null);
  const [long, setLong] = useState(false);
  const typing = n < text.length;

  // Пауза и снижение движения дописывают реплику сразу
  useEffect(() => { if (!playing || reduced) setN(text.length); }, [playing, reduced, text]);
  useEffect(() => {
    if (!typing) return;
    let raf = 0;
    const from = performance.now() + (at.current ? 0 : wait) - (at.current * CHAR_MS) / rate;
    const tick = () => {
      setN(Math.max(at.current, Math.min(text.length, Math.floor(((performance.now() - from) * rate) / CHAR_MS))));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [typing, rate, wait, text]);
  useEffect(() => {
    skip.current = () => {
      if (!typing) return false;
      setN(text.length);
      return true;
    };
    return () => { skip.current = null; };
  }, [typing, text, skip]);

  useLayoutEffect(() => {
    const b = box.current!;
    const watch = new ResizeObserver(() => setLong(b.scrollHeight > b.clientHeight + 2));
    watch.observe(b);
    return () => watch.disconnect();
  }, []);
  // Длинная реплика едет вслед за печатью
  useLayoutEffect(() => {
    const b = box.current!, c = caret.current;
    if (typing && c && c.offsetTop + c.offsetHeight > b.scrollTop + b.clientHeight) b.scrollTop = c.offsetTop + c.offsetHeight - b.clientHeight;
  }, [n, typing]);

  return (
    <div className="speech__text" ref={box} tabIndex={long ? 0 : undefined} role={long ? 'region' : undefined} aria-label={long ? 'Текст реплики, прокручивается' : undefined}>
      <p aria-hidden="true">{text.slice(0, n)}<span ref={caret} />{typing && <span className="speech__rest">{text.slice(n)}</span>}</p>
    </div>
  );
}

/** Плашка говорящего: участник, судья или программа опыта. */
export function SpeakerPlate({ line }: { line: Line }) {
  if (isProvider(line.actor)) return <NamePlate who={line.actor} />;
  const s = SPEAKER[line.actor];
  return <Plate tone="paper" slashes="start" size="lg"><b className="nameline"><Kin>{s.name}</Kin></b><i className="nameline__cli"> / {s.note}</i></Plate>;
}

/**
 * Реплика внизу сцены. wait задерживает печать на время врезки или замаха молотка. slim: слово суда узкой плашкой, лица остаются видны.
 * answer: на чьи слова отвечают. note: причина вердикта второй строкой, noted открывает её вместе со словом приговора. Место под неё занято сразу.
 */
export function Speech({ line, wait = 0, slim = false, answer, note = '', noted = true, skip }: { line: Line; wait?: number; slim?: boolean; answer?: Answered | null; note?: string; noted?: boolean; skip: Skip }) {
  const who = isProvider(line.actor) ? `${speakerName(line.actor)}, ${CAST[line.actor].cli}` : speakerName(line.actor);
  return (
    <section className={`speech speech--${slim ? 'slim' : sizeOf(line.text.length)}`} aria-label="Реплика">
      <div className="speech__head" key={line.actor} aria-hidden="true">
        <SpeakerPlate line={line} />
        <span className={`speech__kind speech__kind--${line.kind}`}><i>{KIND_ICON[line.kind]}</i><Kin>{KIND[line.kind]}</Kin></span>
        {answer && <Answer {...answer} />}
      </div>
      <div className="speech__box" onClick={() => skip.current?.()}>
        <Typed key={line.seq} text={line.text} wait={wait} skip={skip} />
        {note && <p className={`speech__note ${noted ? '' : 'speech__rest'}`} aria-hidden="true">{note}</p>}
        <i className="speech__slashes" aria-hidden="true" />
      </div>
      <p className="vh" aria-live="polite" aria-atomic="true">{`${who}. ${KIND[line.kind]}. ${line.text}${note && ` ${note}`}${answer ? ` В ответ на слова: ${answer.text}` : ''}`}</p>
    </section>
  );
}

/** Пробел: сначала дописать реплику, затем пауза или пуск. */
export const onSpace = (skip: Skip) => { if (!skip.current?.()) toggleShow(); };
