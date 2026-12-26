// Какие полнокадровые рисунки покажет дело и на каком шаге показа. node tools/moments.ts <journal.jsonl>
import { readFileSync } from 'node:fs';
import type { CourtEvent } from '../src/core/events.ts';
import { scenesOf } from '../src/ui/art/moments.ts';
const events = readFileSync(process.argv[2]!, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as CourtEvent);
for (const [seq, name] of scenesOf(events)) {
  const i = events.findIndex((e) => e.seq === seq);
  console.log(`шаг ${i + 1} из ${events.length}: ${events[i]!.actor} ${events[i]!.type} -> ${name}`);
}
