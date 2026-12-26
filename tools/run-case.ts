// Дело из командной строки, без окна. Тот же движок, что и в приложении.
// node tools/run-case.ts <репозиторий> [--data папка] [--models claude=opus,agy=gemini-helium-high] [--ref main] [--mode full|lead|fast] [--finder claude] [--providers claude,codex,agy]
//                        [--claims 3] [--against ветка] [--continue] [--resume номер]
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { Court } from '../src/core/court.ts';
import type { ProviderId } from '../src/core/events.ts';
import type { CaseMode } from '../src/shared/api.ts';
import { actorName, buildView } from '../src/shared/view.ts';

const args = process.argv.slice(2);
const opt = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1]! : d);
const data = resolve(opt('data', join(homedir(), '.the-court')));
const events: Parameters<typeof buildView>[0][number][] = [];
const court = new Court({
  root: data, demoDir: resolve(import.meta.dirname, '../resources/demo'), characters: resolve(import.meta.dirname, '../resources/characters'),
  onEvent(e) {
    events.push(e);
    if (['QUOTA'].includes(e.type)) return;
    const d = e.data;
    console.log(`${(e.tMs / 1000).toFixed(1).padStart(7)}  ${actorName(e.actor).padEnd(9)} ${e.type.padEnd(16)} ${String(d.text ?? d.speech ?? d.stage ?? JSON.stringify(d)).slice(0, 220)}`);
  },
});
process.on('SIGINT', () => void court.shutdown());

const resume = opt('resume', '');
let id = resume;
if (resume) court.resumeCase(resume);
else {
  const repo = court.inspectRepo(resolve(args[0]!));
  const against = opt('against', '');
  id = court.startCase({
    repo: repo.root, ref: opt('ref', repo.branch ?? repo.head), scope: against ? { kind: 'changes', against } : { kind: 'project' },
    includeDirty: false, privatePaths: [], providers: opt('providers', 'claude,codex,agy').split(',') as ProviderId[],
    mode: opt('mode', 'full') as CaseMode, finder: (opt('finder', '') || undefined) as ProviderId | undefined, maxClaims: Number(opt('claims', '3')), allowDeps: true,
    models: Object.fromEntries(opt('models', '').split(',').filter(Boolean).map((x) => x.split('='))),
    onUnavailable: args.includes('--continue') ? 'continue' : 'ask',
  });
}
await court.idle();
console.log(`\n${court.report(id, 'md')}`);
console.log(`Папка дела: ${join(data, 'cases', id)}`);
