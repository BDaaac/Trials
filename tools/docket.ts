// Пересобрать обвинения из сохранённых находок дела и сравнить с тем, что было. Запросов не делает, дело не меняет.
// node tools/docket.ts <папка дела>
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { buildDocket, type Finding } from '../src/core/claims.ts';
import { PROVIDERS, type ProviderId } from '../src/core/events.ts';

const dir = process.argv[2]!;
const files = new Map<string, Buffer>();
const walk = (d: string): void => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else files.set(relative(join(dir, 'snapshot'), p).replaceAll('\\', '/'), readFileSync(p));
  }
};
walk(join(dir, 'snapshot'));
const found = new Map<ProviderId, Finding[]>();
for (const step of readdirSync(join(dir, 'attempts'))) {
  const who = PROVIDERS.find((p) => step.endsWith(`-${p}`));
  const f = join(dir, 'attempts', step, 'answer.json');
  const list = who && existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).findings : null;
  if (list) found.set(who!, list);
}
const { claims, dropped, merged } = buildDocket(new Map(PROVIDERS.flatMap((p) => (found.has(p) ? [[p, found.get(p)!] as const] : []))), files);
for (const c of claims) {
  console.log(`${c.id} ${c.severity} ${c.file}:${c.line}-${c.endLine} ${[c.author, ...c.alsoFoundBy].join('+')} | ${c.title}`);
  if (process.argv.includes('--full')) console.log(`     условие: ${c.trigger}\n     ждали: ${c.expected}\n     вышло: ${c.observed}`);
}
console.log('объединено', merged?.map((m) => `${m.provider}: ${m.finding.title} -> ${m.into}`), 'отброшено', dropped);
