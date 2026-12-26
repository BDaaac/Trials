// Сравнение тройки с каждым участником отдельно на одинаковых проектах с известными ошибками.
// node tools/bench/run.ts <папка данных> [--cases ledger,shop,clean,courier] [--teams trio,claude,codex,agy]
// Эталонные ответы лежат рядом с проектами в truth.json и участникам не передаются: в снимок попадает только repo/.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Court } from '../../src/core/court.ts';
import { PROVIDERS, type ProviderId } from '../../src/core/events.ts';
import { buildView } from '../../src/shared/view.ts';

interface Bug { id: string; file: string; from: number; to: number; what: string }
interface Row {
  case: string; team: string; status: string; known: number; found: string[]; raised: number; confirmed: number; confirmedKnown: number;
  other: string[]; patches: number; verified: number; calls: number; inputTokens: number; outputTokens: number; sec: number; caseId: string;
}

const args = process.argv.slice(2);
const list = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1]! : d).split(',');
const data = resolve(args[0]!);
const here = import.meta.dirname;
const file = join(data, 'results.json');
mkdirSync(join(data, 'repos'), { recursive: true });
const rows: Row[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
const court = new Court({ root: data, demoDir: resolve(here, '../../resources/demo'), onEvent() {} });

for (const name of list('cases', 'ledger,shop,clean,courier')) {
  const repo = join(data, 'repos', name);
  if (!existsSync(repo)) {
    cpSync(join(here, 'cases', name, 'repo'), repo, { recursive: true });
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=bench', '-c', 'user.email=bench@localhost', '-c', 'core.autocrlf=false', ...a], { cwd: repo });
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-qm', 'исходная версия');
  }
  const { bugs, maxClaims = 3 } = JSON.parse(readFileSync(join(here, 'cases', name, 'truth.json'), 'utf8')) as { bugs: Bug[]; maxClaims?: number };
  for (const team of list('teams', 'trio,claude,codex,agy')) {
    if (rows.some((r) => r.case === name && r.team === team && r.status === 'done')) continue;
    const id = court.startCase({
      repo, ref: 'main', scope: { kind: 'project' }, includeDirty: false, privatePaths: [], mode: team === 'trio' ? 'full' : 'fast',
      providers: team === 'trio' ? [...PROVIDERS] : [team as ProviderId], maxClaims, allowDeps: true, onUnavailable: 'ask',
    });
    await court.idle();
    const { events, summary } = court.openCase(id);
    const v = buildView(events);
    const hit = (c: { file: string; line: number }) => bugs.find((b) => b.file === c.file && c.line >= b.from && c.line <= b.to);
    const proven = v.claims.filter((c) => c.status === 'CONFIRMED');
    const usage = events.filter((e) => e.type === 'ATTEMPT_FINISHED').map((e) => (e.data.usage ?? {}) as { inputTokens?: number; outputTokens?: number });
    const row: Row = {
      case: name, team, status: summary.status, known: bugs.length, found: [...new Set(proven.map((c) => hit(c)?.id).filter((x) => x !== undefined))],
      raised: v.claims.length + v.dropped, confirmed: proven.length, confirmedKnown: proven.filter(hit).length,
      other: proven.filter((c) => !hit(c)).map((c) => `${c.file}:${c.line} ${c.title}`),
      patches: v.claims.filter((c) => c.patch).length, verified: v.claims.filter((c) => c.patch?.status === 'verified').length,
      calls: usage.length, inputTokens: usage.reduce((s, u) => s + (u.inputTokens ?? 0), 0), outputTokens: usage.reduce((s, u) => s + (u.outputTokens ?? 0), 0),
      sec: Math.round(v.tMs / 1000), caseId: id,
    };
    const old = rows.findIndex((r) => r.case === name && r.team === team);
    if (old >= 0) rows.splice(old, 1);
    rows.push(row);
    writeFileSync(file, JSON.stringify(rows, null, 1));
    console.log(JSON.stringify(row));
  }
}
