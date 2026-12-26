// Какую позу говорящего героя покажет дело на каждом шаге. node tools/poses.ts <journal.jsonl>
import { readFileSync } from 'node:fs';
import type { CourtEvent } from '../src/core/events.ts';
import { cueFor } from '../src/ui/scene/director.ts';
import { buildView } from '../src/shared/view.ts';
const events = readFileSync(process.argv[2]!, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as CourtEvent);
let seen = -1;
events.forEach((_, i) => {
  const view = buildView(events.slice(0, i + 1));
  const line = view.lines.at(-1);
  if (!line || line.seq === seen) return;
  seen = line.seq;
  const cue = cueFor(view, line, 'court');
  console.log(`шаг ${i + 1}: ${line.actor} ${cue.shot} ${line.actor === 'court' ? cue.judge : cue.art?.[line.actor as 'agy']}`);
});
