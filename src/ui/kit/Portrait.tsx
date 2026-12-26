import { useState, type CSSProperties, type ReactNode } from 'react';
import type { ProviderId } from '../../core/events.ts';
import { CAST, type Pose } from '../../shared/view.ts';
import { ART } from '../art/manifest.ts';
import { RavenMark } from './icons.tsx';
import './Portrait.css';

const FILE: Record<ProviderId, string> = { claude: 'reina', codex: 'akira', agy: 'iris' };
/** Центр лица в долях листа 2:3 и во сколько раз лист шире головы: у каждого рисунка своё, из списка рисунков. */
const faceOf = (name: string) => ART[`cast/${name}`]?.face ?? [0.55, 0.23, 2.1];

/** Файлы серии приходят по одному: нет нужной позы — берём ближайшую, а не битую картинку. */
const NEAREST: readonly Pose[] = ['idle', 'think', 'speak', 'object'];

export const castUrl = (who: ProviderId, pose: Pose) => `${import.meta.env.BASE_URL}cast/${FILE[who]}-${pose}.webp`;

/** art: вариант позы из art/pick.ts. Не загрузился — основной рисунок позы. */
function useSprite(who: ProviderId, pose: Pose, art?: string) {
  const key = art ?? `${who}-${pose}`;
  const [miss, setMiss] = useState<{ key: string; n: number }>({ key, n: 0 });
  const n = miss.key === key ? miss.n : 0;
  const chain = [...new Set([art ?? `${FILE[who]}-${pose}`, ...[pose, ...NEAREST].map((p) => `${FILE[who]}-${p}`)])];
  const use = chain[n];
  return { name: use, src: use && `${import.meta.env.BASE_URL}cast/${use}.webp`, onError: () => setMiss({ key, n: n + 1 }) };
}

/**
 * Герой-наклейка: прозрачный лист в полный рост до бёдер, край рисунка чистый, кромку света даёт CSS.
 * Размер задаёт родитель высотой или шириной, пропорция 2:3. shadow — кромка света и жёсткая тень.
 */
export function Hero({ who, pose = 'idle', art, flip, shadow = true, className = '', style, alt }: {
  who: ProviderId; pose?: Pose; art?: string; flip?: boolean; shadow?: boolean; className?: string; style?: CSSProperties; alt?: string;
}) {
  const s = useSprite(who, pose, art);
  if (!s.src) return null;
  return <img className={`hero hero--${who} ${shadow ? 'hero--shadow' : ''} ${flip ? 'hero--flip' : ''} ${className}`} style={style} src={s.src} onError={s.onError} alt={alt ?? ''} draggable={false} />;
}

/** Лицо в наклонной рамке: строки списков, ход проверки, архив. pop: волосы выходят за верхний край рамки. */
export function Portrait({ who, pose = 'idle', art, tone, shape = 'slant', pop, dim, flip, className = '', children }: {
  who: ProviderId; pose?: Pose; art?: string; tone?: 'role' | 'blue' | 'mono'; shape?: 'slant' | 'box' | 'photo'; pop?: boolean; dim?: boolean; flip?: boolean; className?: string; children?: ReactNode;
}) {
  const s = useSprite(who, pose, art);
  const [x, y, zoom] = faceOf(s.name ?? '');
  return (
    <span className={`portrait portrait--${shape} ${pop ? 'portrait--pop' : ''} ${dim ? 'portrait--dim' : ''} portrait--${tone ?? 'blue'} ${className}`}
      style={{ '--role': CAST[who].color, '--fx': x, '--fy': y, '--zoom': zoom } as CSSProperties} role="img" aria-label={CAST[who].name}>
      <span className="portrait__bg" />
      <span className="portrait__clip">{s.src && <img className={flip ? 'flip' : ''} src={s.src} onError={s.onError} alt="" draggable={false} />}</span>
      {children}
    </span>
  );
}

/** Ворон-судья. Пока рисунок не готов, стоит векторный знак. */
export function Raven({ gavel, className = '' }: { gavel?: boolean; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <RavenMark className={`raven ${className}`} />;
  return <img className={`raven hero--shadow ${className}`} src={`${import.meta.env.BASE_URL}cast/${gavel ? 'raven-gavel' : 'raven'}.webp`} onError={() => setBroken(true)} alt="" draggable={false} />;
}
