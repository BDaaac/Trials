// Второе демонстрационное дело 000: на нём видны все сцены, а записанное сходится с кодом, тестами и правилами суда.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import type { Agents } from '../src/core/agents.ts';
import { isProtected, locateQuote } from '../src/core/claims.ts';
import { Court } from '../src/core/court.ts';
import { PROVIDERS, type CourtEvent } from '../src/core/events.ts';
import { readJournal } from '../src/core/journal.ts';
import { failedAsClaimed, type TestRun } from '../src/core/runners.ts';
import type { Sandbox } from '../src/core/sandbox.ts';
import { ruleOnClaim, ruleOnPatch, type RunOutcome } from '../src/core/verdict.ts';
import type { CaseRequest } from '../src/shared/api.ts';
import { buildView, type LineKind, type RunView } from '../src/shared/view.ts';
import { beatMs } from '../src/ui/player.ts';
import { cueFor } from '../src/ui/scene/director.ts';

const demoDir = resolve(import.meta.dirname, '../resources/demo');
const dir = join(demoDir, '000');
const tmp = mkdtempSync(join(tmpdir(), 'court-demo-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const { events, tornTail } = readJournal(join(dir, 'journal.jsonl'));
const view = buildView(events);
const source = (f: string) => readFileSync(join(dir, 'snapshot', f), 'utf8');
const runOf = (name: string) => JSON.parse(readFileSync(join(dir, 'runs', `${name}.json`), 'utf8')) as TestRun;
/** Все повторы опыта, который журнал называет по первому из них. */
const repeatsOf = (r: RunView) => r.repeats.map((_, i) => runOf(r.runId.replace(/-1$/, `-${i + 1}`)));
const noAgents: Agents = {
  start: () => ({ done: Promise.resolve({ outcome: { ok: true, output: { summary: '', findings: [] } }, state: null }), stop() {} }),
  recover: async () => null,
};
const noDocker = { status: async () => ({ ok: false, reason: 'NO_DOCKER', detail: 'Docker не нужен.' }), sweep: async () => 0 } as unknown as Sandbox;
let n = 0;
const court = (root = join(tmp, `root${++n}`)) => new Court({ root, demoDir, moreDemos: { '000': dir }, onEvent() {}, agents: noAgents, sandbox: noDocker });

test('журнал целый, помечен ДЕМО и укладывается в три-четыре минуты', () => {
  assert.equal(tornTail, false);
  assert.ok(events.length >= 35 && events.length <= 55, String(events.length));
  assert.ok(events.every((e, i) => e.demo === true && e.caseId === '000' && e.seq === i + 1 && !e.utc && e.tMs >= (events[i - 1]?.tMs ?? 0)));
  assert.equal(new Set(events.map((e) => e.key)).size, events.length, 'ключи шагов не повторяются');
  const sec = events.reduce((s, e) => s + beatMs(e), 0) / 1000;
  assert.ok(sec >= 170 && sec <= 250, `${sec} с`);
  for (const l of view.lines) assert.ok([...l.text].length <= 180, l.text);
});

test('на показе встречаются все сцены, споры всех пар и все вердикты', () => {
  const shots = new Set<string>(), kinds = new Set<LineKind>(), poses = new Set<string>();
  const pairs = new Set<string>(), duels = new Set<string>(), objectors = new Set<string>();
  events.forEach((e, i) => {
    const v = buildView(events.slice(0, i + 1));
    const line = v.lines.at(-1)!;
    assert.equal(line.seq, e.seq, `${e.type}: у каждого события своя реплика`);
    assert.ok(line.text.trim(), `${e.type}: реплика не пустая`);
    assert.equal(v.demo, true);
    assert.equal(cueFor(v, line, 'arena').shot, 'arena');
    assert.equal(cueFor(v, line, 'title').shot, 'title');
    const cue = cueFor(v, line, 'court');
    shots.add(cue.shot);
    kinds.add(line.kind);
    for (const p of PROVIDERS) if (p === cue.speaker) poses.add(`${p}:${cue.poses[p]}`);
    if (cue.shot !== 'objection' && cue.shot !== 'duel') return;
    assert.ok(cue.against && cue.against !== cue.speaker);
    pairs.add([cue.speaker, cue.against].sort().join('-'));
    if (cue.shot === 'objection') objectors.add(cue.speaker!);
    else duels.add(line.kind);
  });
  assert.deepEqual([...shots].sort(), ['arena', 'duel', 'gavel', 'judge', 'objection', 'speaker']);
  assert.deepEqual([...kinds].sort(), ['claim', 'concession', 'doubt', 'info', 'maintain', 'note', 'objection', 'patch', 'step', 'support', 'test', 'verdict']);
  assert.deepEqual([...pairs].sort(), ['agy-claude', 'agy-codex', 'claude-codex']);
  assert.deepEqual([...objectors].sort(), ['agy', 'claude', 'codex']);
  assert.deepEqual([...duels].sort(), ['concession', 'maintain']);
  assert.ok(PROVIDERS.every((p) => poses.has(`${p}:speak`) && poses.has(`${p}:object`)) && poses.has('claude:concede'));
  assert.deepEqual(view.claims.map((c) => [c.id, c.author, c.status, c.patch?.status ?? null]), [
    ['F01', 'claude', 'CONFIRMED', 'verified'], ['F02', 'agy', 'CONFIRMED', 'rejected'], ['F03', 'codex', 'CONTESTED', null],
    ['F04', 'agy', 'REFUTED', null], ['F05', 'claude', 'INSUFFICIENT_EVIDENCE', null], ['F06', 'codex', 'BLOCKED', null],
  ]);
  assert.deepEqual([view.status, view.stage], ['done', 'done']);
});

test('вердикты следуют из записанных исходов', () => {
  for (const c of view.claims) {
    const before = c.runs.filter((r) => r.phase === 'before');
    for (const r of c.runs.filter((x) => x.phase !== 'suite')) {
      assert.equal(r.repeats.length, 3);
      const saved = repeatsOf(r);
      assert.deepEqual(saved.map((x) => x.outcome), r.repeats, r.runId);
      assert.deepEqual([r.outcome, r.detail], [saved[0]!.outcome, saved[0]!.detail]);
      if (r.phase === 'before') assert.deepEqual([...saved[0]!.log.matchAll(/COURT_STEP (.+)/g)].map((m) => m[1]), c.steps.map((s) => s.text));
    }
    const ruling = ruleOnClaim(before.map((r) => ({
      id: r.runId, outcomes: r.repeats as RunOutcome[],
      relevanceApproved: events.some((e) => e.type === 'NOTE' && e.data.claim === c.id && e.actor !== 'agy' && String(e.data.text).startsWith('Опыт проверяет именно это обвинение.')),
      failedForClaimedReason: repeatsOf(r).every((x) => x.outcome === 'PASSED' || failedAsClaimed(x, c.id)),
    })));
    assert.equal(c.status, ruling.status, c.id);
    assert.deepEqual(c.reasons.slice(0, ruling.reasons.length), ruling.reasons, c.id);
  }
});

test('решения по исправлениям следуют из опытов, тестов проекта и рецензий', () => {
  const passed = (r: TestRun) => r.cases.filter((x) => x.status === 'passed').map((x) => x.name);
  for (const c of view.claims.filter((x) => x.patch)) {
    const run = (phase: RunView['phase']) => c.runs.findLast((r) => r.phase === phase)!;
    const suite = runOf(run('suite').runId);
    assert.deepEqual([run('suite').passed, run('suite').total], [passed(suite).length, suite.cases.length]);
    const ruling = ruleOnPatch({
      caseBaseSha: view.baseSha, currentBaseSha: view.baseSha, before: run('before').outcome as RunOutcome,
      beforeFailedForClaimedReason: failedAsClaimed(repeatsOf(run('before'))[0]!, c.id), after: run('after').outcome as RunOutcome,
      baselinePassed: passed(runOf('suite-before')), afterPassed: passed(suite), patchedFiles: c.patch!.files,
      protectedTestFiles: c.patch!.files.filter(isProtected), reviewerApproved: c.patch!.review!.approved,
    });
    assert.equal(c.patch!.status, ruling.verified ? 'verified' : 'rejected');
    assert.deepEqual(c.patch!.problems, ruling.problems);
    assert.notEqual(c.patch!.review!.actor, c.patch!.author, 'своё исправление никто не рецензирует');
  }
});

test('строки и цитаты есть в снимке, патчи ложатся на чистую копию', () => {
  for (const c of view.claims) {
    assert.deepEqual(locateQuote(source(c.file), c.quote, c.line), { start: c.line, end: c.endLine }, c.id);
    for (const r of c.replies.filter((x) => x.quote)) assert.ok(r.quoteVerified && locateQuote(source(r.file!), r.quote!, 0), `${c.id}: ${r.quote}`);
  }
  const snap = JSON.parse(readFileSync(join(dir, 'snapshot.json'), 'utf8')) as { files: string[]; baseSha: string };
  const onDisk = readdirSync(join(dir, 'snapshot'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && !f.parentPath.includes('__pycache__'));
  assert.deepEqual([snap.files.length, snap.baseSha, onDisk.length], [view.files, view.baseSha, view.files]);
  const copy = join(tmp, 'copy');
  cpSync(join(dir, 'snapshot'), copy, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: copy });
  for (const c of view.claims.filter((x) => x.patch)) execFileSync('git', ['-c', 'core.autocrlf=false', 'apply', '--check', join(dir, 'patches', `${c.id}.patch`)], { cwd: copy });
});

test('дело 000 открывается как запись и не мешает делам пользователя', async () => {
  const c = court();
  assert.deepEqual(c.listCases().map((x) => [x.id, x.demo, x.status]), [['000', true, 'done'], ['001', true, 'done']]);
  assert.deepEqual(c.listCases()[0]!.counts, { confirmed: 2, refuted: 1, open: 3 });
  assert.equal(c.openCase('000').events.length, events.length);
  for (const x of view.claims) {
    assert.ok(c.artifact('000', 'source', x.file), x.file);
    if (x.patch) assert.ok(c.artifact('000', 'patch', x.id));
    if (x.runs.length) assert.ok(c.artifact('000', 'test', x.id));
    for (const r of x.runs) assert.ok(c.artifact('000', 'log', r.runId), r.runId);
  }
  assert.match(c.report('000', 'md'), /> ДЕМО\./);
  const { results } = JSON.parse(c.report('000', 'sarif')).runs[0] as { results: { message: { text: string } }[] };
  assert.ok(results.length === 2 && results.every((r) => r.message.text.startsWith('ДЕМО. ')));
  await assert.rejects(c.deleteCase('000'), /нельзя/);
  assert.throws(() => c.resumeCase('000'), /Это запись/);
  assert.throws(() => c.decide('000', 'RETRY_APPROVED', 'agy'), /Это запись/);

  const repo = join(tmp, 'repo');
  cpSync(join(dir, 'snapshot'), repo, { recursive: true });
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'x');
  const req: CaseRequest = {
    repo, ref: 'main', scope: { kind: 'project' }, includeDirty: false, privatePaths: [], providers: ['claude'], mode: 'full', maxClaims: 3, allowDeps: false, onUnavailable: 'ask',
  };
  assert.equal(c.startCase(req), '002', 'своя нумерация по-прежнему начинается с 002');
  await c.idle();
  assert.deepEqual(c.listCases().map((x) => [x.id, x.demo]), [['002', false], ['000', true], ['001', true]]);
});

test('старое дело пользователя с номером 002 остаётся его делом', () => {
  const root = join(tmp, 'old');
  mkdirSync(join(root, 'cases/002'), { recursive: true });
  const old: CourtEvent = { caseId: '002', seq: 1, tMs: 0, actor: 'court', type: 'CASE_OPENED', data: { project: 'моё', branch: 'main' } };
  writeFileSync(join(root, 'cases/002/case.json'), JSON.stringify({ id: '002', project: 'моё', branch: 'main', createdAt: null }));
  writeFileSync(join(root, 'cases/002/journal.jsonl'), `${JSON.stringify(old)}\n`);
  const c = court(root);
  assert.deepEqual([c.openCase('002').summary.project, c.openCase('002').summary.demo], ['моё', false]);
  assert.equal(c.openCase('000').summary.project, 'kassa');
});
