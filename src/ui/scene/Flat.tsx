// Спокойный плоский вариант без WebGL: тот же фон и те же герои обычными картинками.
import { PROVIDERS, type ProviderId } from '../../core/events.ts';
import { hallArt } from '../art/pick.ts';
import type { Cue } from './types.ts';

const FILE: Record<ProviderId, string> = { claude: 'reina', codex: 'akira', agy: 'iris' };
const SPOT: Record<ProviderId, number> = { claude: 20, codex: 50, agy: 80 };
const url = (path: string) => `${import.meta.env.BASE_URL}${path}`;

interface Card { src: string; fallback?: string; left: number; height: number; front: boolean; bottom?: number }

function cardsFor(cue: Cue): Card[] {
  if (cue.shot === 'title') return [];
  if (cue.shot === 'judge' || cue.shot === 'gavel') {
    return [{ src: `cast/${cue.shot === 'gavel' ? 'raven-gavel' : cue.judge ?? 'raven'}.webp`, fallback: 'cast/raven.webp', left: 50, height: 78, front: true, bottom: 10 }];
  }
  const here = PROVIDERS.filter((id) => !cue.absent.includes(id));
  // На общем плане каждый стоит на своём месте, как в зале: под ним подпись с именем.
  const lead = cue.shot === 'arena' ? undefined : here.find((id) => id === cue.speaker);
  const shown = cue.shot === 'duel' && cue.against ? here.filter((id) => id === lead || id === cue.against) : here;
  const rest = shown.filter((id) => id !== lead);
  const places = lead ? [18, 82] : rest.length === 3 ? [20, 50, 80] : [32, 68];
  const card = (id: ProviderId, left: number, front: boolean): Card => ({
    src: `cast/${cue.art?.[id] ?? `${FILE[id]}-${cue.poses[id]}`}.webp`, fallback: `cast/${FILE[id]}-idle.webp`, left, height: front ? 104 : 72, front,
  });
  return [...rest.map((id, i) => card(id, cue.shot === 'arena' ? SPOT[id] : places[i]!, false)), ...(lead ? [card(lead, 50, true)] : [])];
}

export function Flat({ cue }: { cue: Cue }) {
  return (
    <div style={{ position: 'absolute', inset: 0, background: `#08090d url("${url(`${hallArt(cue.key.split(':')[1] ?? '')}.webp`)}") center 30% / cover no-repeat` }}>
      {cardsFor(cue).map((c) => (
        <img
          key={c.src} src={url(c.src)} alt="" draggable={false}
          onError={(e) => {
            // Рисунка позы ещё нет: спокойная поза, а если нет и её — пустое место.
            const img = e.currentTarget;
            if (c.fallback && !img.src.endsWith(c.fallback.slice(5))) img.src = url(c.fallback);
            else img.style.visibility = 'hidden';
          }}
          style={{
            position: 'absolute', left: `${c.left}%`, height: `${c.height}%`, transform: 'translateX(-50%)',
            bottom: `${c.bottom ?? (c.front ? -22 : -4)}%`, filter: c.front ? undefined : 'brightness(.72) saturate(.8)',
          }}
        />
      ))}
      <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(transparent 55%, rgba(8, 9, 13, .82))' }} />
    </div>
  );
}
