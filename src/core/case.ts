// Ход дела. Это программа, а не модель: она решает, кого спросить, что запустить и какой вынести вердикт.
// run() всегда проходит дело с начала. Сделанные шаги лежат на диске и не повторяются,
// поэтому продолжение после паузы, остановки или сбоя — это просто новый вызов run().
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { dirname, extname, join } from 'node:path';
import { finderOf, type CaseRequest } from '../shared/api.ts';
import { isJsx, probeName, runtimeOf } from '../shared/languages.ts';
import { CAST } from '../shared/view.ts';
import { LOST_FORM, type AttemptOutcome, type AttemptState, type FailureKind } from './adapters.ts';
import type { Agents, AskSpec } from './agents.ts';
import { applyEdits, buildDocket, foundBy, isProtected, locateQuote, type Claim, type Docket, type Edit, type Finding } from './claims.ts';
import type { EventDraft, ProviderId } from './events.ts';
import type { Journal } from './journal.ts';
import { characterNote } from './characters.ts';
import * as P from './prompts.ts';
import { detectToolchain, digestOf, failedAsClaimed, prepareImage, probeHint, probePlan, reachesProject, runTests, type Files, type SuitePlan, type TestRun } from './runners.ts';
import type { Runtime, Sandbox } from './sandbox.ts';
import { coveredBy, createSnapshot, currentBase, filesInScope, makePatch, scopeDiff, type Snapshot } from './snapshot.ts';
import { ruleOnClaim, ruleOnPatch, type Experiment, type RunOutcome } from './verdict.ts';

export type Lab = Pick<Sandbox, 'status' | 'imageId' | 'pullBase' | 'prepareDeps' | 'run'>;
export type CaseEnd = 'done' | 'paused' | 'stopped';

const REPEATS = 3;
const MINUTE = 60_000;
const NO_LANGUAGE = 'Опыты для этого языка пока не поддерживаются.';

/** Прерывает ход дела. Событие пишет run(), когда вся начатая работа уже закончена. */
class Halt extends Error {
  end: CaseEnd;
  event: EventDraft;
  constructor(end: 'paused' | 'stopped', data: Record<string, unknown> = {}) {
    super(end);
    this.end = end;
    this.event = { actor: 'court', type: end === 'paused' ? 'CASE_PAUSED' : 'CASE_STOPPED', data };
  }
}
class Unavailable extends Error {
  provider: ProviderId;
  kind: FailureKind;
  constructor(provider: ProviderId, kind: FailureKind) {
    super(`${provider}: ${kind}`);
    this.provider = provider;
    this.kind = kind;
  }
}

interface Reply { claim: string; verdict: 'confirmed' | 'refuted' | 'unfounded' | 'not_established'; speech: string; reason: string; quote_file: string; quote: string }
interface Rebuttal { claim: string; stance: 'concede' | 'maintain'; speech: string; reason: string }
interface TestDraft { claim: string; possible: boolean; code: string; speech: string; why: string }
interface PatchDraft { claim: string; speech: string; explanation: string; edits: Edit[] }

interface Probe {
  claim: Claim;
  runtime: Runtime;
  file: string;
  code: string;
  version: number;
  /** Кто писал тест: автор первой версии и автор починки. Рецензировать его они не могут. */
  authors: ProviderId[];
}

/** Собственные тесты проекта на одном языке и их итог на исходном коде. */
interface OwnSuite {
  runtime: Runtime;
  plan: SuitePlan | null;
  image: string | null;
  baseline: TestRun | null;
  /** Раннер, который мы запускать не умеем. */
  unknown: string | null;
}

interface ClaimResult {
  probe: Probe | null;
  runs: TestRun[];
  status: string;
}

const writeAtomic = (path: string, data: string | Buffer) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, data);
  renameSync(`${path}.tmp`, path);
};
const readJson = <T>(path: string): T | null => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : null);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const short = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export interface CaseOptions {
  dir: string;
  request: CaseRequest;
  project: string;
  journal: Journal;
  agents: Agents;
  lab: Lab;
  /** Папка с характерами героев. Без неё герои говорят нейтрально. */
  characters?: string;
}

export class CaseRun {
  readonly dir: string;
  readonly journal: Journal;
  #o: CaseOptions;
  #keys: Set<string>;
  #abort = new AbortController();
  #active = new Set<{ stop(): void }>();
  #snapshot!: Snapshot & { inScope: string[] };
  #files!: Files;
  #noSandbox: string | null = null;
  /** Дело начато прежней версией: оплаченные ответы и состав допроса остаются прежними. */
  #legacy = false;
  #images = new Map<Runtime, Promise<string | null>>();
  /** Почему образ получился без зависимостей проекта. */
  #bare = new Map<Runtime, string>();

  constructor(o: CaseOptions) {
    this.#o = o;
    this.dir = o.dir;
    this.journal = o.journal;
    this.#keys = new Set(o.journal.events.flatMap((e) => (e.key ? [e.key] : [])));
  }

  async run(): Promise<CaseEnd> {
    try {
      await this.#proceed();
      return 'done';
    } catch (e) {
      if (!(e instanceof Halt)) throw e;
      this.#emit(e.event);
      return e.end;
    }
  }

  /** Завершает CLI и контейнеры. Уже полученные ответы остаются на диске. */
  stop(): void {
    this.#abort.abort();
    for (const a of this.#active) a.stop();
  }

  #emit(draft: EventDraft): void {
    if (draft.key) {
      if (this.#keys.has(draft.key)) return;
      this.#keys.add(draft.key);
    }
    this.journal.append(draft);
  }

  #stage(stage: string): void {
    this.#emit({ actor: 'court', type: 'STAGE', data: { stage }, key: `stage:${stage}` });
  }

  #note(text: string, key: string, claim?: string, actor: EventDraft['actor'] = 'court'): void {
    this.#emit({ actor, type: 'NOTE', data: { text, ...(claim ? { claim } : {}) }, key: `note:${key}` });
  }

  #check(): void {
    if (this.#abort.signal.aborted) throw new Halt('stopped');
  }

  #waived(): Set<ProviderId> {
    return new Set(this.journal.events.filter((e) => e.type === 'PROVIDER_WAIVED').map((e) => e.data.provider as ProviderId));
  }

  /**
   * Кто выбыл до начала этапа. Выбывшие позже состав не меняют: иначе после перезапуска
   * вопросы и роли разошлись бы с тем, что уже записано в журнале.
   */
  #absentAt(stage: string): Set<ProviderId> {
    const from = this.journal.events.find((e) => e.key === `stage:${stage}`)?.seq ?? Infinity;
    return new Set(this.journal.events.filter((e) => e.type === 'PROVIDER_WAIVED' && e.seq < from).map((e) => e.data.provider as ProviderId));
  }

  /** В быстром режиме работает один выбранный участник. */
  get #team(): readonly ProviderId[] {
    const { mode, providers } = this.#o.request;
    return mode === 'fast' ? providers.slice(0, 1) : providers;
  }

  /** Участники в порядке предпочтения для роли. */
  #cast(...order: ProviderId[]): ProviderId[] {
    const waived = this.#waived();
    return order.filter((p) => this.#team.includes(p) && !waived.has(p));
  }

  /**
   * То же для одного поручения. Выбывший участник, который успел ответить, остаётся:
   * иначе после перезапуска дело пошло бы по другим ответам, чем записано в журнале.
   */
  #able(step: string, order: readonly ProviderId[], prompt: (p: ProviderId) => string): ProviderId[] {
    const waived = this.#waived();
    return order.filter((p) => this.#team.includes(p) && (!waived.has(p) || existsSync(join(this.#slot(step, p, prompt(p)).base, 'answer.json'))));
  }

  /** Папка вопроса. Ответ годится только к тому вопросу, на который дан: другой текст получает свою папку. */
  #slot(step: string, provider: ProviderId, prompt: string): { id: string; base: string; hash: string } {
    const hash = sha(prompt).slice(0, 16);
    const at = (id: string) => ({ id, base: join(this.dir, 'attempts', id), hash });
    const first = at(`${step}-${provider}`);
    const file = join(first.base, 'question');
    return !existsSync(file) || readFileSync(file, 'utf8') === hash ? first : at(`${step}-${hash.slice(0, 8)}-${provider}`);
  }

  /** В старом деле вопрос о тех же обвинениях уже оплачен: новая формулировка его не отменяет. */
  #keepPaid(step: string, prompt: (p: ProviderId) => string): void {
    for (const p of this.#legacy ? this.#team : []) {
      const file = join(this.dir, 'attempts', `${step}-${p}`, 'question');
      if (existsSync(file)) writeAtomic(file, sha(prompt(p)).slice(0, 16));
    }
  }

  // ——— Запросы к участникам ———

  /** Один вопрос участнику. Ответ оплачивается один раз и переживает перезапуск. */
  async #ask<T>(provider: ProviderId, step: string, stage: string, prompt: string, schema: object, requireReading = false): Promise<T> {
    const { id, base, hash } = this.#slot(step, provider, prompt);
    const answer = join(base, 'answer.json');
    const saved = readJson<T>(answer);
    if (saved && !P.misfit(schema, saved)) return saved;
    // Прежние версии сохраняли ответ, не проверив форму, и дело падало на нём при каждом продолжении.
    if (saved) renameSync(answer, join(base, 'answer.invalid.json'));
    const tries = existsSync(base) ? readdirSync(base).map(Number).filter(Number.isInteger).sort((a, b) => a - b) : [];
    let n = tries.at(-1) ?? 1;
    // Каждая неудача, уже записанная в журнал, требует своего разрешения: одно не оплачивает два запроса.
    for (let end; (end = this.journal.events.findLast((e) => e.key === `end:${id}-${n}` || e.key === `bad:${id}-${n}`)) && !end.data.ok; n++) {
      const kind = end.data.kind as FailureKind;
      // Прежняя версия не разобрала ответ, но он оплачен и лежит на диске.
      if (kind === 'FAILED' && String(end.data.detail).includes(LOST_FORM)) {
        const old = await this.#o.agents.recover({ provider, prompt, schema, requireReading, dir: join(base, String(n)), snapshotDir: this.#snapshot.dir, files: this.#snapshot.files, timeoutMs: 0, onProgress() {} });
        if (old?.outcome.ok && !P.misfit(schema, old.outcome.output)) {
          writeAtomic(answer, JSON.stringify(old.outcome.output));
          this.#finished(`${id}-${n}`, provider, old.outcome, old.state, 'saved');
          return old.outcome.output as T;
        }
      }
      if (!this.#mayRetry(provider, end.seq, kind)) throw new Unavailable(provider, kind);
    }
    if (!existsSync(join(base, 'question'))) writeAtomic(join(base, 'question'), hash);
    let lastActivity = '';
    let lastAt = 0;
    const spec = (): AskSpec & { attemptId: string } => {
      const attemptId = `${id}-${n}`;
      return {
        // Характер не входит в отпечаток вопроса: правка файла не отменяет оплаченный ответ.
        attemptId, provider, prompt: prompt + characterNote(this.#o.characters, provider, schema === P.RELEVANCE ? 'reason' : 'speech'), schema, requireReading, dir: join(base, String(n)), snapshotDir: this.#snapshot.dir,
        files: this.#snapshot.files, timeoutMs: (requireReading ? 20 : 12) * MINUTE, model: this.#o.request.models?.[provider],
        onProgress: (s) => {
          const text = `${s.activity ?? 'изучает материалы'}`;
          if (text === lastActivity || Date.now() - lastAt < 1200) return;
          lastActivity = text;
          lastAt = Date.now();
          this.#emit({ actor: provider, type: 'ACTIVITY', attemptId, data: { text, filesRead: s.filesRead.size } });
        },
      };
    };

    const s = spec();
    let got = existsSync(s.dir) ? await this.#o.agents.recover(s, this.#abort.signal) : null;
    if (!got) {
      this.#check();
      this.#emit({ actor: provider, type: 'ATTEMPT_STARTED', attemptId: s.attemptId, data: { stage, step }, key: `start:${s.attemptId}` });
      const run = this.#o.agents.start(s);
      this.#active.add(run);
      try {
        got = await run.done;
      } finally {
        this.#active.delete(run);
      }
    }
    const wrong = got.outcome.ok ? P.misfit(schema, got.outcome.output) : null;
    const outcome: AttemptOutcome = wrong ? { ok: false, kind: 'INVALID_OUTPUT', detail: `Ответ не по схеме. ${wrong}.` } : got.outcome;
    // Сначала ответ на диск, потом событие: при сбое между ними ответ не потеряется.
    if (outcome.ok) writeAtomic(answer, JSON.stringify(outcome.output));
    this.#finished(s.attemptId, provider, outcome, got.state);
    if (!outcome.ok) throw new Unavailable(provider, outcome.kind);
    return outcome.output as T;
  }

  #finished(attemptId: string, provider: ProviderId, outcome: { ok: boolean; kind?: string; detail?: string }, state: AttemptState | null, as?: 'saved'): void {
    // bad: прежняя версия записала эту попытку удачной, а ответ оказался не по схеме.
    const key = as ? `${as}:${attemptId}` : !outcome.ok && this.#keys.has(`end:${attemptId}`) ? `bad:${attemptId}` : `end:${attemptId}`;
    this.#emit({
      actor: provider, type: 'ATTEMPT_FINISHED', attemptId, key,
      data: {
        ok: outcome.ok, ...(outcome.ok ? {} : { kind: outcome.kind, detail: short(outcome.detail ?? '') }),
        filesRead: state?.filesRead.size ?? 0, ...(state?.usage ? { usage: { ...state.usage } } : {}), ...(state?.model ? { model: state.model } : {}),
      },
    });
    if (state?.quota.length) {
      this.#emit({ actor: provider, type: 'QUOTA', attemptId, data: { quota: state.quota }, key: `quota:${attemptId}` });
    }
  }

  /** Повтор платного запроса — только после решения человека, принятого уже после сбоя. */
  #mayRetry(provider: ProviderId, end: number, kind: FailureKind): boolean {
    return this.journal.events.some((e) => e.seq > end && (
      (e.type === 'RETRY_APPROVED' && e.data.provider === provider) || (e.type === 'CASE_RESUMED' && kind === 'STOPPED')));
  }

  /**
   * Спрашивает нескольких участников сразу. Отказ одного не отменяет работу остальных:
   * сначала все доделывают своё, потом дело встаёт на паузу или идёт дальше без отказавшего.
   */
  async #askAll<T>(jobs: readonly { provider: ProviderId; ask: () => Promise<T> }[]): Promise<Map<ProviderId, T>> {
    const settled = await Promise.allSettled(jobs.map((j) => j.ask()));
    this.#check();
    const answers = new Map<ProviderId, T>();
    const lost: Unavailable[] = [];
    settled.forEach((r, i) => {
      if (r.status === 'fulfilled') answers.set(jobs[i]!.provider, r.value);
      else if (r.reason instanceof Unavailable) lost.push(r.reason);
      else throw r.reason;
    });
    if (lost.length) this.#loseProviders(lost);
    return answers;
  }

  #loseProviders(lost: readonly Unavailable[]): void {
    const left = this.#cast('claude', 'codex', 'agy').filter((p) => !lost.some((l) => l.provider === p));
    if (this.#o.request.onUnavailable === 'continue' && left.length) {
      for (const l of lost) this.#emit({ actor: 'court', type: 'PROVIDER_WAIVED', data: { provider: l.provider, kind: l.kind }, key: `waive:${l.provider}` });
      return;
    }
    throw new Halt('paused', { providers: lost.map((l) => l.provider), kinds: lost.map((l) => l.kind) });
  }

  /** Поручение первому доступному участнику. Замена исполнителя всегда видна в журнале. */
  async #delegate<T>(order: readonly ProviderId[], step: string, stage: string, prompt: (p: ProviderId) => string, schema: object, requireReading = false): Promise<{ by: ProviderId; answer: T } | null> {
    for (;;) {
      const by = this.#able(step, order, prompt)[0];
      if (!by) return null;
      if (by !== order[0]) this.#note(`${CAST[by].name} берёт поручение: ${CAST[order[0]!].name} не участвует.`, `sub:${step}:${by}`);
      const got = await this.#askAll([{ provider: by, ask: () => this.#ask<T>(by, step, stage, prompt(by), schema, requireReading) }]);
      if (got.has(by)) return { by, answer: got.get(by)! };
    }
  }

  /**
   * Кто пишет опыт, когда ищет один. Порядок такой, чтобы при любом выбывшем остался рецензент, который не искал и не писал:
   * один проверяющий, затем сам искавший, затем второй. Уже ответивший остаётся первым, иначе после перезапуска автор сменится.
   */
  #testers(finder: ProviderId, prompt: (p: ProviderId) => string): ProviderId[] {
    const waived = this.#waived();
    const [a, b] = (['agy', 'codex', 'claude'] as ProviderId[]).filter((p) => p !== finder && this.#team.includes(p));
    const order = !a ? [finder] : !b ? [finder, a] : waived.has(b) && !waived.has(a) ? [b, finder, a] : [a, finder, b];
    const wrote = order.find((p) => existsSync(join(this.#slot('repro', p, prompt(p)).base, 'answer.json')));
    return wrote ? [wrote, ...order.filter((p) => p !== wrote)] : order;
  }

  // ——— Ход заседания ———

  async #proceed(): Promise<void> {
    this.#open();
    this.#stage('investigate');
    const lab = this.#prepareLab();
    const labSettled = lab.then(() => {}, () => {});
    const docket = await this.#docket().finally(() => labSettled);
    const own = await lab;
    this.#check();

    const claims = this.#announceClaims(docket);
    if (!claims.length) {
      this.#note('Обвинений нет. Это не доказывает, что ошибок нет: участники их не нашли.', 'empty');
    } else {
      const conceded = this.#o.request.mode === 'fast' ? new Set<string>() : await this.#debate(claims);
      const results = await this.#experiments(claims, conceded);
      await this.#patches(results, own);
    }
    this.#stage('done');
    this.#emit({ actor: 'court', type: 'CASE_COMPLETED', data: { applied: false }, key: 'done' });
  }

  #open(): void {
    const { request: r } = this.#o;
    const metaFile = join(this.dir, 'snapshot.json');
    const finder = finderOf(r);
    const models = Object.fromEntries(this.#team.flatMap((p) => (r.models?.[p] ? [[p, r.models[p]]] : [])));
    this.#emit({
      actor: 'court', type: 'CASE_OPENED', key: 'open',
      data: { project: this.#o.project, branch: r.ref, providers: this.#team, mode: r.mode, scope: r.scope.kind, ...(finder ? { finder } : {}), ...(Object.keys(models).length ? { models } : {}) },
    });
    let snap = readJson<Snapshot & { inScope: string[] }>(metaFile);
    if (!snap) {
      const dest = join(this.dir, 'snapshot');
      rmSync(dest, { recursive: true, force: true });
      const made = createSnapshot({ repo: r.repo, ref: r.ref, dest, includeDirty: r.includeDirty, privatePaths: r.privatePaths });
      const scope = r.scope.kind === 'changes' ? { kind: 'changes' as const, against: r.scope.against ?? '' }
        : r.scope.kind === 'folder' ? { kind: 'folder' as const, path: r.scope.path ?? '' } : { kind: 'project' as const };
      const inScope = filesInScope(r.repo, made, scope, r.includeDirty);
      if (!inScope.length) throw new Error('В выбранной области нет файлов для проверки.');
      const diff = scope.kind === 'changes' ? scopeDiff(r.repo, made, scope.against, inScope, r.includeDirty) : '';
      writeAtomic(join(this.dir, 'scope.diff'), diff);
      snap = { ...made, inScope };
      writeAtomic(metaFile, JSON.stringify(snap));
    }
    this.#snapshot = snap;
    const idle = r.privatePaths.filter((p) => p.trim() && !snap.excluded.some((x) => x.reason === 'private' && coveredBy(x.path, p)));
    if (idle.length) this.#note(`Личный путь ничего не исключил: ${short(idle.join(', '), 200)}. Проверьте написание.`, 'private-idle');
    this.#files = new Map(snap.files.map((f) => [f, readFileSync(join(snap.dir, f))]));
    this.#emit({
      actor: 'court', type: 'SNAPSHOT_READY', key: 'snapshot', baseSha: snap.baseSha,
      data: { files: snap.files.length, inScope: snap.inScope.length, excluded: snap.excluded.length, digest: snap.digest, dirty: r.includeDirty },
    });
  }

  async #investigate(): Promise<Map<ProviderId, Finding[]>> {
    const diff = readFileSync(join(this.dir, 'scope.diff'), 'utf8');
    const { files, inScope } = this.#snapshot;
    const prompt = (p: ProviderId) => P.investigatePrompt(p, files, inScope, diff, Math.max(5, this.#o.request.maxClaims));
    const everyone: ProviderId[] = ['claude', 'codex', 'agy'];
    const finder = finderOf(this.#o.request);
    if (finder) {
      // Другой берётся искать, только если ищущий выбыл решением владельца. Замена видна в журнале.
      const got = await this.#delegate<{ findings: Finding[] }>(
        [finder, ...everyone.filter((p) => p !== finder)], 'investigate', 'investigate', prompt, P.FINDINGS, true);
      if (!got) throw new Error('Все участники выбыли, проверять код некому.');
      return new Map([[got.by, got.answer.findings]]);
    }
    for (;;) {
      const team = this.#able('investigate', everyone, prompt);
      if (!team.length) throw new Error('Все участники выбыли, проверять код некому.');
      const got = await this.#askAll(team.map((p) => ({
        provider: p,
        ask: () => this.#ask<{ findings: Finding[] }>(p, 'investigate', 'investigate', prompt(p), P.FINDINGS, true),
      })));
      if (got.size) return new Map([...got].map(([p, a]) => [p, a.findings]));
    }
  }

  /** Список обвинений составляется один раз. Номер улики навсегда принадлежит одному обвинению. */
  async #docket(): Promise<Docket> {
    const file = join(this.dir, 'docket.json');
    const saved = readJson<Docket>(file);
    if (saved) return saved;
    const docket = buildDocket(await this.#investigate(), this.#files);
    writeAtomic(file, JSON.stringify(docket));
    return docket;
  }

  #announceClaims({ claims, dropped, merged }: Docket): Claim[] {
    this.#legacy = !merged;
    const scope = new Set(this.#snapshot.inScope);
    const drop = (actor: ProviderId, title: string, reason: string, i: string) =>
      this.#emit({ actor, type: 'CLAIM_DROPPED', data: { title, reason }, key: `drop:${i}` });
    dropped.forEach((d, i) => drop(d.provider, d.title, d.reason, `q${i}`));
    const inside = claims.filter((c) => scope.has(c.file) || (drop(c.author, c.title, 'Файл вне области проверки.', c.id), false));
    const taken = inside.slice(0, this.#o.request.maxClaims);
    inside.slice(taken.length).forEach((c) => drop(c.author, c.title, 'Достигнут предел обвинений в этом деле.', c.id));
    for (const c of taken) {
      this.#emit({
        actor: c.author, type: 'CLAIM', key: `claim:${c.id}`,
        data: {
          id: c.id, evidence: c.evidence, title: c.title, speech: c.speech, alsoFoundBy: c.alsoFoundBy, file: c.file, line: c.line,
          endLine: c.endLine, quote: c.quote, trigger: c.trigger, expected: c.expected, expectedSource: c.expected_source,
          observed: c.observed, consequence: c.consequence, falsifier: c.falsifier, severity: c.severity,
        },
      });
    }
    merged?.forEach(({ into, provider, finding: f }, i) => {
      const twin = claims.find((c) => c.id === into)!;
      this.#emit({
        actor: 'court', type: 'NOTE', key: `merge:${i}`,
        data: {
          text: `Находка «${f.title}» (${CAST[provider].name}, ${f.file}:${f.line}) объединена с «${twin.title}»: похоже, это одна ошибка. ${short(f.observed, 200)}`,
          ...(taken.includes(twin) ? { claim: into } : {}), merged: { provider, title: f.title, trigger: f.trigger, expected: f.expected, observed: f.observed },
        },
      });
    });
    return taken;
  }

  /** Перекрёстный допрос. Возвращает обвинения, которые снял сам автор и не поддержал никто из не находивших эту ошибку. */
  async #debate(claims: readonly Claim[]): Promise<Set<string>> {
    this.#stage('cross');
    const absent = this.#absentAt('cross');
    // Спрашиваем тех, кто сам эту ошибку не находил. Соавтора — только если таких нет.
    const fresh = (c: Claim) => this.#team.some((q) => !absent.has(q) && !foundBy(c, q));
    const others = (p: ProviderId) => claims.filter((c) => c.author !== p && (this.#legacy || !foundBy(c, p) || !fresh(c)));
    this.#keepPaid('cross', (p) => P.crossPrompt(p, others(p)));
    const judges = this.#able('cross', ['claude', 'codex', 'agy'], (p) => P.crossPrompt(p, others(p))).map((p) => ({ p, mine: others(p) })).filter((x) => x.mine.length);
    const answers = await this.#askAll(judges.map(({ p, mine }) => ({
      provider: p, ask: () => this.#ask<{ replies: Reply[] }>(p, 'cross', 'cross', P.crossPrompt(p, mine), P.REPLIES),
    })));

    const refuted = new Map<string, P.Objection[]>();
    const supported = new Set<string>();
    for (const c of claims) {
      for (const [p, a] of answers) {
        const r = others(p).includes(c) ? a.replies.find((x) => x.claim === c.id) : undefined;
        if (!r) continue;
        const src = this.#files.get(r.quote_file)?.toString('utf8');
        const at = src && r.quote ? locateQuote(src, r.quote, 0) : null;
        // «Основания нет» без объяснения — это только сомнение.
        const verdict = r.verdict === 'unfounded' && r.reason.trim().length < 20 ? 'not_established' : r.verdict;
        const own = foundBy(c, p);
        // Соавтор уже высказался своей находкой: второй раз его голос не считается.
        if (verdict === 'confirmed' && (!own || this.#legacy)) supported.add(c.id);
        if (verdict === 'unfounded' || (verdict === 'refuted' && at)) {
          const objection = { reason: r.reason, file: at ? r.quote_file : '', quote: at ? r.quote : '', ...(verdict === 'unfounded' ? { unfounded: true } : {}) };
          refuted.set(c.id, [...(refuted.get(c.id) ?? []), objection]);
        }
        this.#emit({
          actor: p, type: verdict === 'confirmed' ? 'SUPPORT' : 'OBJECTION', key: `reply:${c.id}:${p}`,
          data: {
            claim: c.id, verdict, text: r.speech, reason: r.reason, ...(own ? { own: true } : {}),
            ...(r.quote ? { file: r.quote_file, quote: r.quote, quoteVerified: !!at, line: at?.start ?? 0 } : {}),
          },
        });
      }
    }

    const conceded = new Set<string>();
    if (!refuted.size) return conceded;
    this.#stage('rebuttal');
    const blamed = (p: ProviderId) => claims.filter((c) => c.author === p && refuted.has(c.id)).map((claim) => ({ claim, objections: refuted.get(claim.id)! }));
    this.#keepPaid('rebuttal', (p) => P.rebuttalPrompt(p, blamed(p)));
    const authors = this.#able('rebuttal', ['claude', 'codex', 'agy'], (p) => P.rebuttalPrompt(p, blamed(p)))
      .map((p) => ({ p, items: blamed(p) }))
      .filter((x) => x.items.length);
    const rebuttals = await this.#askAll(authors.map(({ p, items }) => ({
      provider: p, ask: () => this.#ask<{ answers: Rebuttal[] }>(p, 'rebuttal', 'rebuttal', P.rebuttalPrompt(p, items), P.REBUTTALS),
    })));
    for (const { p, items } of authors) {
      for (const { claim } of items) {
        const r = rebuttals.get(p)?.answers.find((x) => x.claim === claim.id);
        if (!r) continue;
        const gaveUp = r.stance === 'concede';
        if (gaveUp && !supported.has(claim.id)) conceded.add(claim.id);
        this.#emit({
          actor: p, type: gaveUp ? 'CONCESSION' : 'SUPPORT', key: `rebuttal:${claim.id}`,
          data: { claim: claim.id, verdict: r.stance, text: r.speech, reason: r.reason },
        });
      }
    }
    return conceded;
  }

  // ——— Испытания ———

  /** Песочница и собственные тесты проекта. Идёт параллельно с расследованием. */
  async #prepareLab(): Promise<OwnSuite | null> {
    const st = await this.#o.lab.status();
    if (!st.ok) {
      this.#noSandbox = st.detail;
      this.#note(`${st.detail} Опыты не исполняются, обвинения останутся непроверенными.`, `sandbox:${st.reason}`);
      return null;
    }
    const main = detectToolchain(this.#files)?.runtime;
    if (main) return this.#ownSuite(main, 'suite-before');
    this.#note('Собственных тестов, которые суд умеет запускать, в проекте нет.', 'no-suite');
    return null;
  }

  async #ownSuite(runtime: Runtime, id: string): Promise<OwnSuite> {
    const { suite: plan, unknownSuite: unknown } = detectToolchain(this.#files, runtime)!;
    if (unknown) this.#note(`Тесты в проекте есть, но запускать их суд не умеет: ${unknown}.`, `unknown-suite:${runtime}`);
    else if (!plan && id === 'suite-before') this.#note(`Собственных тестов на ${runtime === 'python' ? 'Python' : 'JavaScript'}, которые суд умеет запускать, в проекте нет.`, 'no-suite');
    const image = plan && (await this.#image(runtime));
    const baseline = plan && image ? await this.#suite(plan, image, this.#files, id, 'suite') : null;
    return { runtime, plan, image, baseline, unknown };
  }

  /** Образ для языка. null — изолированно исполнить не получится. */
  #image(runtime: Runtime): Promise<string | null> {
    let p = this.#images.get(runtime);
    if (!p) {
      p = this.#makeImage(runtime);
      this.#images.set(runtime, p);
    }
    return p;
  }

  async #makeImage(runtime: Runtime): Promise<string | null> {
    const { lab, request } = this.#o;
    if (this.#noSandbox) return null;
    const { image, notes, failed } = await prepareImage(lab, this.#files, runtime, request.allowDeps, this.#runName('deps'), this.#abort.signal);
    this.#check();
    for (const n of notes) this.#note(n.text, `${n.key}:${runtime}`);
    if (failed) this.#bare.set(runtime, failed);
    return image;
  }

  /** Почему опыт с этим файлом невозможен даже в готовой среде. .tsx и .jsx собирает компилятор из зависимостей проекта. */
  #unfit(file: string): string | null {
    return isJsx(file) ? detectToolchain(this.#files, 'node')!.noJsx ?? this.#bare.get('node') ?? null : null;
  }

  #runName = (id: string) => `${this.journal.caseId}-${id}-${randomBytes(3).toString('hex')}`.replace(/[^\w-]/g, '-').toLowerCase();

  /** Один запуск в песочнице. Сохранённый результат годится, только если совпали команда, образ и все файлы. */
  async #execute(id: string, plan: SuitePlan, image: string, files: Files, timeoutSec: number): Promise<TestRun> {
    const file = join(this.dir, 'runs', `${id}.json`);
    const input = sha(JSON.stringify([plan.argv, image, timeoutSec, digestOf(files)]));
    const saved = readJson<TestRun & { input: string }>(file);
    if (saved?.input === input && saved.outcome !== 'NO_SANDBOX') return saved;
    const go = async () => {
      this.#check();
      const run = await runTests(this.#o.lab as Sandbox, image, plan, files, this.#runName(id), timeoutSec, this.#abort.signal);
      this.#check();
      return run;
    };
    let run = await go();
    // Сбой среды ничего не говорит об опыте: пробуем ещё раз и не запоминаем, чтобы продолжение дела не упёрлось в него снова.
    if (run.outcome === 'NO_SANDBOX') run = await go();
    if (run.outcome !== 'NO_SANDBOX') writeAtomic(file, JSON.stringify({ ...run, input }));
    return run;
  }

  async #suite(plan: SuitePlan, image: string, files: Files, id: string, phase: 'suite' | 'after', claim?: string): Promise<TestRun> {
    const tag = claim ? { claim } : {};
    this.#emit({ actor: 'runner', type: 'TEST_STARTED', data: { runId: id, phase: 'suite', ...tag, text: 'Запускаю тесты проекта.' }, key: `run:${id}` });
    const r = await this.#execute(id, plan, image, files, 300);
    const total = r.cases.filter((c) => c.status !== 'skipped').length;
    const passed = r.cases.filter((c) => c.status === 'passed').length;
    this.#emit({
      actor: 'runner', type: 'TEST_FINISHED', key: `ran:${id}`,
      data: {
        runId: id, phase: 'suite', ...tag, passed, total, outcome: r.outcome, detail: short(r.detail), ms: r.ms,
        text: total ? `Тесты проекта ${phase === 'after' ? 'с исправлением' : 'на исходном коде'}: ${passed} из ${total}.` : `Тесты проекта не запустились. ${short(r.detail, 160)}`,
      },
    });
    return r;
  }

  #withProbe(files: Files, p: Probe): Files {
    return new Map(files).set(p.file, Buffer.from(p.code, 'utf8'));
  }

  async #experiments(claims: readonly Claim[], conceded: ReadonlySet<string>): Promise<Map<Claim, ClaimResult>> {
    const results = new Map<Claim, ClaimResult>();
    const probes: { claim: Claim; runtime: Runtime; hint?: string }[] = [];
    // Объявленный вердикт остаётся в силе: новые правила не пересматривают его и не тратят на него запросы.
    const ruled = (c: Claim) => this.journal.events.find((e) => e.key === `verdict:${c.id}`);
    const rule = (claim: Claim, experiments: Experiment[], why: string[], result: Omit<ClaimResult, 'status'>, blocked = false) => {
      const r = blocked ? { status: 'BLOCKED' as const, reasons: [] } : ruleOnClaim(experiments);
      results.set(claim, { ...result, status: String(ruled(claim)?.data.status ?? r.status) });
      this.#emit({
        actor: 'court', type: 'VERDICT', key: `verdict:${claim.id}`,
        data: { claim: claim.id, title: claim.title, evidence: claim.evidence, status: r.status, reasons: [...r.reasons, ...why], scope: this.#snapshot.baseSha.slice(0, 12) },
      });
    };
    const none = { probe: null, runs: [] };

    for (const claim of claims) {
      const runtime = runtimeOf(claim.file);
      if (conceded.has(claim.id)) rule(claim, [], ['Автор снял обвинение после возражения.'], none);
      else if (this.#noSandbox) rule(claim, [], [this.#noSandbox], none, true);
      // Прежняя версия уже отказала этому файлу. Состав вопроса об опытах не меняем: на него могли ответить.
      else if (!runtime || (ruled(claim)?.data.reasons as string[] | undefined)?.includes(NO_LANGUAGE)) rule(claim, [], [NO_LANGUAGE], none, true);
      else if (!(await this.#image(runtime))) rule(claim, [], ['Нет изолированной среды для этого языка.'], none, true);
      else if (this.#unfit(claim.file)) rule(claim, [], [this.#unfit(claim.file)!], none, true);
      else probes.push({ claim, runtime });
    }
    if (!probes.length) return results;

    this.#stage('repro');
    // Режим «Один ищет»: искавший и авторы опыта его не рецензируют.
    const finder = finderOf(this.#o.request) ? claims[0]!.author : null;
    const asked = (p: ProviderId) => P.testPrompt(p, probes);
    // Дело прежней версии: на вопрос без подсказок о проекте уже ответили, второй раз за него не платим.
    if (!this.#team.some((p) => existsSync(join(this.#slot('repro', p, asked(p)).base, 'question')))) {
      for (const x of probes) x.hint = probeHint(this.#files, x.claim.file);
    }
    const authors: ProviderId[] = finder ? this.#testers(finder, asked) : ['agy', 'codex', 'claude'];
    const first = await this.#delegate<{ tests: TestDraft[] }>(authors, 'repro', 'repro', asked, P.TESTS);
    if (!first) throw new Error('Некому подготовить опыт.');

    const ready: Probe[] = [];
    const toFix: { probe: Probe; problem: string }[] = [];
    const make = (d: TestDraft | undefined, claim: Claim, runtime: Runtime, version: number, authors: ProviderId[]): Probe | null => {
      if (!d?.possible || !d.code.trim()) return null;
      const file = probeName(runtime, claim.id);
      const probe = { claim, runtime, file, code: d.code, version, authors: [...new Set(authors)] };
      writeAtomic(join(this.dir, 'tests', `${claim.id}${extname(file)}`), d.code);
      return probe;
    };
    // Пробный запуск отделяет сломанный тест от настоящего результата.
    const problemOf = (p: Probe, r: TestRun): string | null =>
      r.outcome === 'PASSED' && !r.log.includes('COURT_STEP') ? 'Опыт прошёл, но не напечатал ни одной строки COURT_STEP. Неизвестно, дошло ли дело до проверки.'
        : r.outcome === 'PASSED' || failedAsClaimed(r, p.claim.id) ? null
        : r.outcome === 'ASSERTION_FAILED' ? `Упала проверка без метки COURT ${p.claim.id}:\n${short(r.detail, 1500)}`
          : `${r.outcome}: ${short(r.detail, 1500)}\n${r.log.slice(-1500)}`;
    // Эту проверку проходит каждая версия опыта. null — годится; lab — виноват не тест, а среда.
    const pilot = async (p: Probe): Promise<{ lab: boolean; problem: string } | null> => {
      if (!ruled(p.claim) && !reachesProject(p.code, p.runtime, this.#files)) return { lab: false, problem: `Опыт не обращается к коду проекта. Он должен вызывать настоящий код из ${p.claim.file}.` };
      const r = await this.#shot(p, 1);
      if (r.outcome === 'NO_SANDBOX') return { lab: true, problem: r.detail };
      const problem = problemOf(p, r);
      return problem ? { lab: false, problem } : null;
    };
    const noLab = (claim: Claim, detail: string) => rule(claim, [], [`Среда не позволила выполнить опыт. ${short(detail, 200)}`], none, true);
    for (const { claim, runtime } of probes) {
      const draft = first.answer.tests.find((t) => t.claim === claim.id);
      const probe = make(draft, claim, runtime, 1, [first.by]);
      if (!probe) {
        rule(claim, [], [draft?.why ? `Опыт невозможен: ${short(draft.why, 200)}` : 'Опыт не подготовлен.'], none);
        continue;
      }
      this.#announce(probe, first.by, draft?.speech ?? '');
      const bad = await pilot(probe);
      if (!bad) ready.push(probe);
      else if (bad.lab) noLab(claim, bad.problem);
      else toFix.push({ probe, problem: bad.problem });
    }

    if (toFix.length) {
      toFix.forEach(({ probe }) => this.#note(`Опыт по улике ${probe.claim.evidence} не удался из-за самого теста. Тест исправляется.`, `fix:${probe.claim.id}`, probe.claim.id));
      const second = await this.#delegate<{ tests: TestDraft[] }>([first.by, ...authors.filter((a) => a !== first.by)], 'repro-fix', 'repro',
        (p) => P.repairTestPrompt(p, toFix.map((t) => ({ claim: t.probe.claim, runtime: t.probe.runtime, hint: probes.find((x) => x.claim === t.probe.claim)?.hint, code: t.probe.code, problem: t.problem }))), P.TESTS);
      for (const { probe } of toFix) {
        const next = make(second?.answer.tests.find((t) => t.claim === probe.claim.id), probe.claim, probe.runtime, 2, [first.by, second?.by ?? first.by]);
        const bad = next && !ruled(probe.claim) ? await pilot(next) : null;
        if (!next) rule(probe.claim, [], ['Рабочий опыт подготовить не удалось.'], none);
        else if (!bad) ready.push(next);
        else if (bad.lab) noLab(probe.claim, bad.problem);
        else rule(probe.claim, [], [`Исправленный опыт тоже не годится. ${short(bad.problem.split('\n')[0]!.replace(/^[A-Z_]+: /, ''), 200)}`], none);
      }
    }
    if (!ready.length) return results;
    ready.sort((a, b) => a.claim.id.localeCompare(b.claim.id));

    // Рецензент не видит результатов и не писал этот опыт: ни первую версию, ни починку.
    this.#stage('relevance');
    const absent = this.#absentAt('relevance');
    const others = (ps: readonly Probe[]) => (['codex', 'claude', 'agy'] as ProviderId[]).filter((p) => p !== finder && !ps.some((x) => x.authors.includes(p)));
    const independent = (ps: readonly Probe[]) => others(ps).some((p) => this.#team.includes(p) && !absent.has(p));
    // Хватает одного вопроса, если кто-то не писал ни одного из опытов. Иначе у каждого опыта свой рецензент.
    const groups = ready.every((p) => ruled(p.claim)) ? [] : independent(ready) ? [ready] : [...new Set(ready.map((p) => p.authors.join()))].map((a) => ready.filter((p) => p.authors.join() === a));
    const reviews = new Map<string, { by: ProviderId; self: boolean; relevant: boolean; reason: string }>();
    for (const g of groups) {
      // Когда ищет один, проверять опыт его автору нельзя: лучше честно остаться без рецензии.
      const self = !finder && !independent(g);
      if (self) this.#note('Независимого рецензента нет: опыт рецензирует его автор в новом сеансе.', 'self-review');
      const got = await this.#delegate<{ reviews: { claim: string; relevant: boolean; reason: string }[] }>(
        self ? g[0]!.authors : others(g), 'relevance', 'relevance', (p) => P.relevancePrompt(p, g), P.RELEVANCE);
      for (const p of g) {
        const r = got?.answer.reviews.find((x) => x.claim === p.claim.id);
        if (got && r) reviews.set(p.claim.id, { by: got.by, self, relevant: r.relevant, reason: r.reason });
      }
    }

    this.#stage('test');
    for (const probe of ready) {
      const { claim } = probe;
      const say = reviews.get(claim.id);
      const why = say ? short(say.reason, 200) : '';
      this.#emit({
        actor: say?.by ?? 'court', type: 'NOTE', key: `note:relevance:${claim.id}`,
        data: {
          claim: claim.id, relevant: say?.relevant ?? null,
          text: !say ? 'Рецензии на опыт нет.' : say.relevant ? why || 'Опыт проверяет именно это обвинение.' : `Опыт не принят. ${why}`.trim(),
        },
      });
      const runs = await this.#trial(probe, this.#files, 'before');
      rule(claim, [{
        id: `${claim.id}-v${probe.version}`, outcomes: runs.map((r) => r.outcome), relevanceApproved: say?.relevant ?? null,
        failedForClaimedReason: runs.every((r) => r.outcome === 'PASSED' || failedAsClaimed(r, claim.id)),
      }], [
        ...(say && !say.relevant ? [short(say.reason, 200)] : []),
        ...(say?.self ? ['Независимого рецензента не было: опыт проверил его автор.'] : []),
        ...(finder && !say ? ['Независимого рецензента нет: тот, кто искал ошибку, и автор опыта его не проверяют.'] : []),
      ], { probe, runs });
    }
    return results;
  }

  #announce(p: Probe, by: ProviderId, speech: string): void {
    this.#note(speech || `Опыт по улике ${p.claim.evidence} готов.`, `probe:${p.claim.id}`, p.claim.id, by);
  }

  async #shot(p: Probe, i: number, files: Files = this.#files, phase: 'before' | 'after' = 'before', patch = 1): Promise<TestRun> {
    const image = await this.#image(p.runtime);
    const id = phase === 'before' ? `${p.claim.id}-v${p.version}-before-${i}` : `${p.claim.id}-v${p.version}-p${patch}-after-${i}`;
    return this.#execute(id, probePlan(p.runtime, p.file, this.#files, p.claim.file), image!, this.#withProbe(files, p), 60);
  }

  /** Повторяет один и тот же опыт и пишет в журнал общий итог. */
  async #trial(p: Probe, files: Files, phase: 'before' | 'after', patch = 1): Promise<TestRun[]> {
    const { claim } = p;
    const id = phase === 'before' ? `${claim.id}-v${p.version}-before` : `${claim.id}-v${p.version}-p${patch}-after`;
    this.#emit({
      actor: 'runner', type: 'TEST_STARTED', key: `run:${id}`,
      data: { claim: claim.id, evidence: claim.evidence, runId: `${id}-1`, phase, text: phase === 'before' ? `Провожу опыт по улике ${claim.evidence} на исходном коде.` : `Повторяю опыт по улике ${claim.evidence} с исправлением.` },
    });
    const runs: TestRun[] = [];
    for (let i = 1; i <= REPEATS; i++) runs.push(await this.#shot(p, i, files, phase, patch));
    const differ = new Set(runs.map((x) => x.outcome)).size > 1;
    // Показываем первый запуск, а если повторы разошлись, то сбой: удачный проход его не отменяет.
    const r = (differ && runs.find((x) => x.outcome !== 'PASSED')) || runs[0]!;
    if (phase === 'before') {
      const steps = r.log.split('\n').flatMap((l) => /COURT_STEP[:\s]+(.+)/.exec(l)?.[1] ?? []).slice(0, 8);
      steps.forEach((text, i) => this.#emit({ actor: 'runner', type: 'STEP', data: { claim: claim.id, text: short(text.trim(), 200) }, key: `step:${id}:${i}` }));
    }
    const said = /ожидалось\s+(.+?),\s*получено\s+(.+)/i.exec(r.cases.find((c) => c.status === 'failed')?.message ?? '');
    const total = r.cases.filter((c) => c.status !== 'skipped').length;
    const passed = r.cases.filter((c) => c.status === 'passed').length;
    this.#emit({
      actor: 'runner', type: 'TEST_FINISHED', key: `ran:${id}`,
      data: {
        claim: claim.id, runId: `${id}-1`, phase, passed, total, outcome: r.outcome, detail: short(r.detail), repeats: runs.map((x) => x.outcome),
        ms: runs.reduce((s, x) => s + x.ms, 0), ...(said ? { expected: short(said[1]!, 120), actual: short(said[2]!.split('\n')[0]!, 120) } : {}),
        text: differ ? `Повторы дали разный результат: прошли ${runs.filter((x) => x.outcome === 'PASSED').length} из ${REPEATS}.`
          : r.outcome === 'PASSED' ? `Ожидаемое поведение подтвердилось. Повторов: ${REPEATS}.`
          : r.outcome === 'ASSERTION_FAILED' ? (said ? `Ожидалось ${said[1]}, получено ${said[2]!.split('\n')[0]}.` : 'Ожидаемое поведение нарушено.')
            : `Опыт не состоялся. ${short(r.detail, 160)}`,
      },
    });
    return runs;
  }

  // ——— Исправления ———

  /** Ревизия перед вердиктом об исправлении: пока шло дело, ветка могла измениться. */
  #baseNow(claim: Claim, touched: readonly string[]): string {
    const { repo, ref } = this.#o.request;
    try {
      return currentBase(repo, ref, this.#snapshot.baseSha, this.#files, touched);
    } catch {
      this.#note('Не удалось сверить исправление с текущей ревизией: репозиторий или ветка недоступны.', `base-unknown:${claim.id}`, claim.id);
      return this.#snapshot.baseSha;
    }
  }

  async #patches(results: ReadonlyMap<Claim, ClaimResult>, own: OwnSuite | null): Promise<void> {
    const proven = [...results].flatMap(([claim, r]) => (r.status === 'CONFIRMED' && r.probe ? [{ claim, probe: r.probe, runs: r.runs }] : []));
    if (!proven.length) return;
    this.#stage('patch');
    const item = (x: (typeof proven)[number], previous?: string) =>
      ({ claim: x.claim, code: x.probe.code, failure: short(x.runs[0]!.detail, 1200), ...(previous ? { previous } : {}) });
    const authors: ProviderId[] = ['codex', 'claude', 'agy'];
    const first = await this.#delegate<{ patches: PatchDraft[] }>(authors, 'patch', 'patch', (p) => P.patchPrompt(p, proven.map((x) => item(x))), P.PATCHES);
    if (!first) return;

    interface Made { x: (typeof proven)[number]; by: ProviderId; draft: PatchDraft; files: Files; touched: string[]; diff: string; after: TestRun[]; version: number }
    const attempt = async (x: (typeof proven)[number], draft: PatchDraft | undefined, version: number, by: ProviderId): Promise<Made | string | null> => {
      if (!draft?.edits.length) return 'Исправление не предложено.';
      const applied = applyEdits(this.#files, draft.edits);
      if ('error' in applied) return applied.error;
      const made = makePatch(this.#files, applied.files, applied.touched);
      if ('error' in made) return made.error;
      const after = await this.#trial(x.probe, applied.files, 'after', version);
      const lost = after.find((r) => r.outcome === 'NO_SANDBOX');
      if (lost) {
        // Виновата среда, а не исправление: новый платный запрос ничего не изменит.
        this.#note(`Исправление по улике ${x.claim.evidence} проверить не удалось: среда не запустилась. ${short(lost.detail, 200)}`, `patch-lab:${x.claim.id}`, x.claim.id);
        return null;
      }
      const bad = after.find((r) => r.outcome !== 'PASSED');
      if (bad) return `Опыт с исправлением не прошёл (${bad.outcome}): ${short(bad.detail, 800)}\n${made.diff}`;
      return { x, by, draft, files: applied.files, touched: applied.touched, diff: made.diff, after, version };
    };

    const good: Made[] = [];
    const retry: { x: (typeof proven)[number]; problem: string }[] = [];
    for (const x of proven) {
      const m = await attempt(x, first.answer.patches.find((p) => p.claim === x.claim.id), 1, first.by);
      if (typeof m === 'string') retry.push({ x, problem: m });
      else if (m) good.push(m);
    }
    if (retry.length) {
      const second = await this.#delegate<{ patches: PatchDraft[] }>([first.by, ...authors.filter((a) => a !== first.by)], 'patch-fix', 'patch',
        (p) => P.patchPrompt(p, retry.map((r) => item(r.x, r.problem))), P.PATCHES);
      for (const { x } of retry) {
        const m = await attempt(x, second?.answer.patches.find((p) => p.claim === x.claim.id), 2, second?.by ?? first.by);
        if (m === null) continue;
        if (typeof m !== 'string') good.push(m);
        else this.#emit({ actor: 'court', type: 'PATCH_REJECTED', data: { claim: x.claim.id, problems: [short(m.split('\n')[0]!, 300)] }, key: `patched:${x.claim.id}` });
      }
    }
    if (!good.length) return;
    good.sort((a, b) => a.x.claim.id.localeCompare(b.x.claim.id));
    for (const m of good) {
      const { id } = m.x.claim;
      writeAtomic(join(this.dir, 'patches', `${id}.patch`), m.diff);
      this.#emit({
        actor: m.by, type: 'PATCH_CREATED', key: `patch:${id}`,
        data: { claim: id, text: m.draft.speech, explanation: m.draft.explanation, files: m.touched, file: `${id}.patch` },
      });
    }

    this.#stage('review');
    // Рецензент не должен быть автором ни одного из этих исправлений.
    const others = (['claude', 'agy', 'codex'] as ProviderId[]).filter((p) => !good.some((m) => m.by === p));
    const question = (p: ProviderId) => P.patchReviewPrompt(p, good.map((m) => ({ claim: m.x.claim, diff: m.diff, explanation: m.draft.explanation })));
    const review = !this.#able('review', others, question).length ? null : await this.#delegate<{ reviews: { claim: string; approved: boolean; speech: string; reason: string }[] }>(
      others, 'review', 'review', question, P.PATCH_REVIEWS);

    const names = (r: TestRun | null) => r?.cases.filter((c) => c.status === 'passed').map((c) => c.name) ?? [];
    const suites = new Map<Runtime, OwnSuite>(own ? [[own.runtime, own]] : []);
    for (const m of good) {
      const { claim, runs, probe } = m.x;
      if (this.#keys.has(`patched:${claim.id}`)) continue;
      const said = review?.answer.reviews.find((r) => r.claim === claim.id);
      if (review && said) {
        this.#emit({
          actor: review.by, type: 'PATCH_REVIEWED', key: `reviewed:${claim.id}`,
          data: { claim: claim.id, approved: said.approved, text: said.speech, reason: said.reason },
        });
      }
      // Исправление проверяют тесты тех языков, чьи файлы оно меняет: зелёные тесты другого языка о нём ничего не говорят.
      const before: string[] = [];
      const after: string[] = [];
      let ran = 0;
      let dead: TestRun | null = null;
      const gaps: string[] = [];
      for (const runtime of new Set([probe.runtime, ...m.touched.flatMap((f) => runtimeOf(f) ?? [])])) {
        const s = suites.get(runtime) ?? await this.#ownSuite(runtime, `suite-before-${runtime}`);
        suites.set(runtime, s);
        // Сравнивать есть с чем, только если на исходном коде хоть что-то проходило.
        if (s.plan && s.image && s.baseline && names(s.baseline).length) {
          const r = await this.#suite(s.plan, s.image, m.files, `suite-after-${claim.id}${runtime === own?.runtime ? '' : `-${runtime}`}`, 'after', claim.id);
          const tag = ran++ ? `${runtime}: ` : '';
          before.push(...names(s.baseline).map((x) => tag + x));
          after.push(...names(r).map((x) => tag + x));
          if (r.outcome !== 'PASSED' && !names(r).length) dead = r;
        } else {
          gaps.push(s.unknown ? `тесты проекта запускать не умеем (${s.unknown})` : !s.plan ? 'собственных тестов на этом языке у проекта нет'
            : !s.image ? 'для тестов проекта нет изолированной среды' : 'тесты проекта не прошли и на исходном коде');
        }
      }
      const ruling = ruleOnPatch({
        caseBaseSha: this.#snapshot.baseSha, currentBaseSha: this.#baseNow(claim, m.touched),
        before: runs[0]!.outcome, beforeFailedForClaimedReason: failedAsClaimed(runs[0]!, claim.id),
        after: (m.after.find((r) => r.outcome !== 'PASSED')?.outcome ?? 'PASSED') as RunOutcome,
        baselinePassed: before, afterPassed: after, patchedFiles: m.touched,
        suiteTrouble: dead && short(dead.detail || dead.outcome, 200),
        protectedTestFiles: [probe.file, ...m.touched.filter(isProtected)], reviewerApproved: said?.approved ?? null,
      });
      this.#emit({
        actor: 'court', type: ruling.verified ? 'PATCH_VERIFIED' : 'PATCH_REJECTED', key: `patched:${claim.id}`,
        data: {
          claim: claim.id, problems: ruling.problems, ...(ruling.pending ? { pending: true } : {}),
          scope: `${!ran ? 'Только опыт' : gaps.length ? 'Опыт и часть тестов проекта' : 'Опыт и тесты проекта'}${gaps.length ? `: ${gaps.join('; ')}` : ''}`,
        },
      });
    }
  }
}
