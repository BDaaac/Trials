import { useState } from 'react';
import type { ProviderId } from '../../../core/events.ts';
import type { Pose } from '../../../shared/view.ts';
import { Hero } from '../../kit/index.ts';

/** Герой с предметом: рисунок вне обычной шестёрки поз. Пока файла нет, стоит обычная поза. */
export function PropHero({ file, who, fallback, className = '' }: { file: string; who: ProviderId; fallback: Pose; className?: string }) {
  const [miss, setMiss] = useState(false);
  if (miss) return <Hero who={who} pose={fallback} className={className} />;
  return <img className={`hero hero--shadow ${className}`} src={`${import.meta.env.BASE_URL}cast/${file}.webp`} onError={() => setMiss(true)} alt="" draggable={false} />;
}
