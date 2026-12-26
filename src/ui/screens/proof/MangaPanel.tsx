// Одна панель реконструкции: рамка, подпись шага, чёрно-белый герой или предмет, надписи из записи.
import { memo, useState, type CSSProperties, type ReactNode } from 'react';
import { CheckIcon, FlaskIcon, Hero, Kin, WarnIcon } from '../../kit/index.ts';
import { rays } from '../../kit/ink.ts';
import type { Panel, Scene } from './scenes.ts';
import './MangaPanel.css';

/** Обесцвечивает рисунок и оставляет только чистый розовый: перчатка Рейны, линза, сигнал. */
export const MonoFilter = () => (
  <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
    <filter id="rc-mono" colorInterpolationFilters="sRGB">
      <feColorMatrix in="SourceGraphic" result="g" values=".40 .75 .14 0 -.12  .40 .75 .14 0 -.12  .40 .75 .14 0 -.12  0 0 0 1 0" />
      <feColorMatrix in="SourceGraphic" result="p" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 -6 6 0 -.95" />
      <feMerge><feMergeNode in="g" /><feMergeNode in="p" /></feMerge>
    </filter>
  </svg>
);

const Burst = memo(function Burst({ seed, dark }: { seed: number; dark?: boolean }) {
  return (
    <svg className="mp-burst" viewBox="0 0 400 500" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="400" height="500" fill={dark ? '#0b0c12' : '#f7f3ea'} />
      <path d={rays(seed, 205, 215, 170, 118, 900)} fill={dark ? '#f7f3ea' : '#101118'} />
    </svg>
  );
});

/** Чем длиннее надпись, тем мельче: предмет в кадре не растёт. */
const fit = (s: string): CSSProperties => ({ '--ch': Math.max(3, s.length) }) as CSSProperties;

function Ticket({ top, value, tone }: { top: string; value: string; tone?: 'got' }) {
  return (
    <span className={`mp-ticket ${tone ? 'mp-ticket--got' : ''}`}>
      {top && <small>{top}</small>}
      <b style={fit(value)}>{value}</b>
      <i aria-hidden="true" />
    </span>
  );
}

function Server({ label, value, accepted }: { label: string; value: string; accepted: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={`mp-server ${broken ? 'mp-server--drawn' : ''}`}>
      {!broken && <img src={`${import.meta.env.BASE_URL}bg/panel-server.webp`} alt="" draggable={false} onError={() => setBroken(true)} />}
      <span className="mp-screen">
        <small>{label}</small>
        {accepted ? <span className="mp-accepted"><CheckIcon /><b><Kin>Принято</Kin></b></span> : <b className="mp-screen__value" style={fit(value)}>{value}</b>}
        {accepted && value && <small>{value}</small>}
      </span>
    </span>
  );
}

function Prop({ scene: s }: { scene: Scene }): ReactNode {
  switch (s.prop) {
    case 'letter': return <span className="mp-letter"><i aria-hidden="true" /><b style={fit(s.key)}>{s.key || '—'}</b><small>запрос</small></span>;
    case 'sign': return <><span className="mp-sign"><span className="mp-sign__top"><WarnIcon /><Kin>{s.text}</Kin></span><span className="mp-sign__line" aria-hidden="true">- - : - -</span></span><span className="mp-bang" aria-hidden="true">!!</span></>;
    case 'tickets': return <span className="mp-pair">{s.keys.slice(-3).map((k, i) => <Ticket key={i} top="операция" value={k} />)}</span>;
    case 'slip': return <span className="mp-slip"><FlaskIcon /><code style={fit(s.code)}>{s.code}</code></span>;
    case 'pair': return <span className={`mp-pair ${s.got.length > 10 || s.want.length > 10 ? 'mp-pair--stack' : ''}`}><Ticket top="получено" value={s.got} tone={s.got === s.want ? undefined : 'got'} /><Ticket top="ожидалось" value={s.want} /></span>;
    default: return null;
  }
}

export function MangaPanel({ panel, index, active, outcome, onPick }: {
  panel: Panel; index: number; active: boolean; outcome: { text: string; ok: boolean } | null; onPick: () => void;
}) {
  const { scene } = panel;
  const long = panel.text.length > 90;
  return (
    <button type="button" className={`mp mp--${scene.prop} ${'who' in scene ? `mp--${scene.who}` : ''}`} aria-current={active ? 'step' : undefined} onClick={onPick}>
      <i className="mp__edge" aria-hidden="true" /><i className="mp__ink" aria-hidden="true" />
      <span className="mp__in">
        <span className={`mp__cap ${long ? 'mp__cap--long' : ''}`}>
          <b className="mp__no"><span className="vh">Шаг </span><Kin>{String(index + 1).padStart(2, '0')}</Kin></b>
          <span className="mp__text">{panel.text}</span>
        </span>
        {/* Надписи на предметах повторяют подпись шага, диктору хватает подписи. */}
        <span className="mp__art" aria-hidden="true">
          <Burst seed={index * 7 + 3} dark={scene.prop === 'none'} />
          {'who' in scene && <Hero who={scene.who} pose={scene.pose} shadow={false} className="mp__hero" />}
          {scene.prop === 'screen' ? <Server label={scene.label} value={scene.value} accepted={scene.accepted} /> : <Prop scene={scene} />}
        </span>
        {outcome && <span className={`mp__outcome ${outcome.ok ? 'mp__outcome--ok' : ''}`}><Kin>{outcome.text}</Kin></span>}
      </span>
    </button>
  );
}
