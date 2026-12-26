// Служба дел: хранит, открывает, запускает и продолжает. Не знает ни об Electron, ни об интерфейсе.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isModelId } from '../shared/api.ts';
import type {
  ArtifactKind, CaseFile, CaseRequest, CaseStatus, CaseSummary, ProviderInfo, Recheck, RepoInfo, SandboxInfo, SnapshotPreview, Supplement,
} from '../shared/api.ts';
import { buildView, countClaims } from '../shared/view.ts';
import { liveAgents, type Agents } from './agents.ts';
import { fixBrief } from './brief.ts';
import { CaseRun, type Lab } from './case.ts';
import { PROVIDERS, type CourtEvent, type EventDraft, type ProviderId } from './events.ts';
import { Journal, readJournal } from './journal.ts';
import { inspectProviders } from './providers.ts';
import { lastRecheck, recheck, saveRecheck } from './recheck.ts';
import { reportMarkdown, reportSarif } from './report.ts';
import { BASE_IMAGES, Sandbox, type Runtime } from './sandbox.ts';
import { filesInScope, inspectRepo, planSnapshot } from './snapshot.ts';

interface CaseMeta {
  id: string;
  project: string;
  branch: string;
  createdAt: string | null;
  demo?: boolean;
  about?: string;
  request?: CaseRequest;
  supplement?: Supplement;
}

export interface CourtOptions {
  root: string;
  demoDir: string;
  /** Другие записанные дела: номер и папка. Номера своих дел начинаются с 002, поэтому брать можно только меньшие. */
  moreDemos?: Readonly<Record<string, string>>;
  /** Папка с характерами героев (resources/characters). */
  characters?: string;
  onEvent: (e: CourtEvent) => void;
  agents?: Agents;
  sandbox?: Sandbox;
}

const DEMO_ID = '001';
const SAFE = /^[\w-]+$/;

export class Court {
  #o: CourtOptions;
  #cases: string;
  #demos: ReadonlyMap<string, string>;
  #active: { id: string; run: CaseRun; ended: Promise<void> } | null = null;
  #rechecking: { id: string; stop: AbortController; ended: Promise<unknown> } | null = null;
  #sandbox: Sandbox;
  #quotaFile: string;

  constructor(options: CourtOptions) {
    mkdirSync(options.root, { recursive: true });
    // Claude Code не читает файлы по коротким путям Windows вида C:\Users\ИМЯ~1.
    const o = { ...options, root: realpathSync.native(options.root) };
    this.#o = o;
    this.#demos = new Map([...Object.entries(o.moreDemos ?? {}), [DEMO_ID, o.demoDir]]);
    this.#cases = join(o.root, 'cases');
    mkdirSync(this.#cases, { recursive: true });
    this.#quotaFile = join(o.root, 'quota.json');
    this.#sandbox = o.sandbox ?? new Sandbox(join(o.root, 'docker'), 'app');
  }

  get activeCase(): string | null {
    return this.#active?.id ?? null;
  }

  // ——— Подключения ———

  providers(): Promise<ProviderInfo[]> {
    return inspectProviders(this.#quota());
  }

  #quota(): Partial<Record<ProviderId, ProviderInfo['quota']>> {
    try {
      return JSON.parse(readFileSync(this.#quotaFile, 'utf8'));
    } catch {
      return {};
    }
  }

  async sandbox(): Promise<SandboxInfo> {
    const s = await this.#sandbox.status();
    if (!s.ok) return { ready: false, problem: s.detail, canPrepare: false, images: { python: false, node: false } };
    const has = async (r: Runtime) => (await this.#sandbox.imageId(BASE_IMAGES[r])) !== null;
    const images = { python: await has('python'), node: await has('node') };
    const ready = images.python && images.node;
    return { ready, problem: ready ? null : 'Не скачаны базовые образы Python и Node.', canPrepare: !ready, images };
  }

  async prepareSandbox(): Promise<SandboxInfo> {
    const now = await this.sandbox();
    for (const r of ['python', 'node'] as const) if (now.canPrepare && !now.images[r]) await this.#sandbox.pullBase(r);
    return this.sandbox();
  }

  // ——— Репозиторий ———

  inspectRepo(path: string): RepoInfo {
    return inspectRepo(path);
  }

  previewSnapshot(req: CaseRequest): SnapshotPreview {
    const s = planSnapshot({ repo: req.repo, ref: req.ref, includeDirty: req.includeDirty, privatePaths: req.privatePaths });
    const scope = req.scope.kind === 'changes' ? { kind: 'changes' as const, against: req.scope.against ?? '' }
      : req.scope.kind === 'folder' ? { kind: 'folder' as const, path: req.scope.path ?? '' } : { kind: 'project' as const };
    return { files: s.files, inScope: filesInScope(req.repo, s, scope, req.includeDirty), excluded: s.excluded, bytes: s.bytes };
  }

  // ——— Архив ———

  #dir(id: string): string {
    if (!SAFE.test(id)) throw new Error('Неверный номер дела.');
    const dir = this.#demos.get(id) ?? join(this.#cases, id);
    if (!existsSync(join(dir, 'case.json'))) throw new Error(`Дело ${id} не найдено.`);
    return dir;
  }

  #meta(id: string): CaseMeta {
    return JSON.parse(readFileSync(join(this.#dir(id), 'case.json'), 'utf8')) as CaseMeta;
  }

  #events(id: string): CourtEvent[] {
    const file = join(this.#dir(id), 'journal.jsonl');
    return existsSync(file) ? readJournal(file).events : [];
  }

  #summary(id: string, meta = this.#meta(id), events = this.#events(id)): CaseSummary {
    const v = buildView(events, meta.supplement);
    // Дело, которое по журналу ещё идёт, но никем не ведётся, прервал сбой или выход из приложения.
    const status: CaseStatus = v.status === 'running' && this.#active?.id !== id ? 'interrupted' : v.status;
    return {
      id, project: meta.project, branch: meta.branch, demo: !!meta.demo, ...(meta.demo && meta.about ? { about: meta.about } : {}), startedAt: meta.createdAt,
      durationMs: v.tMs, status, counts: countClaims(v.claims),
    };
  }

  listCases(): CaseSummary[] {
    const own = readdirSync(this.#cases).filter((d) => SAFE.test(d) && existsSync(join(this.#cases, d, 'case.json')));
    const list: CaseSummary[] = [];
    for (const id of [...own.sort().reverse(), ...this.#demos.keys()]) {
      try {
        list.push(this.#summary(id));
      } catch (e) {
        // Повреждённое дело не должно прятать остальные.
        list.push({
          id, project: `Журнал повреждён: ${(e as Error).message.slice(0, 80)}`, branch: '', demo: false, startedAt: null, durationMs: 0,
          status: 'interrupted', counts: { confirmed: 0, refuted: 0, open: 0 },
        });
      }
    }
    return list;
  }

  openCase(id: string): CaseFile {
    const meta = this.#meta(id);
    const events = this.#events(id);
    return { summary: this.#summary(id, meta, events), events, supplement: meta.supplement ?? {}, repo: meta.request?.repo ?? null, recheck: lastRecheck(this.#dir(id)) };
  }

  async deleteCase(id: string): Promise<void> {
    if (this.#demos.has(id)) throw new Error('Демонстрационное дело удалить нельзя.');
    if (this.#active?.id === id || this.#rechecking?.id === id) throw new Error('Сначала остановите проверку.');
    rmSync(this.#dir(id), { recursive: true, force: true });
  }

  artifact(id: string, kind: ArtifactKind, name: string): string | null {
    const dir = this.#dir(id);
    const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
    if (kind === 'source') {
      const listed = id === DEMO_ID ? readdirSync(join(dir, 'snapshot'))
        : (JSON.parse(read(join(dir, 'snapshot.json')) ?? '{"files":[]}') as { files: string[] }).files;
      return listed.includes(name) ? read(join(dir, 'snapshot', name)) : null;
    }
    if (!SAFE.test(name)) return null;
    if (kind === 'patch') return read(join(dir, 'patches', `${name}.patch`));
    if (kind === 'test') return read(join(dir, 'tests', `${name}.py`)) ?? read(join(dir, 'tests', `${name}.mjs`));
    const run = read(join(dir, 'runs', `${name}.json`));
    if (!run) return null;
    const r = JSON.parse(run) as { log: string; detail: string };
    return [r.log.trim(), r.detail && !r.log.includes(r.detail) ? r.detail : ''].filter(Boolean).join('\n\n') || 'Тест ничего не напечатал.';
  }

  report(id: string, format: 'md' | 'sarif'): string {
    const file = this.openCase(id);
    const view = buildView(file.events, file.supplement);
    return format === 'md' ? reportMarkdown(view, file.summary) : reportSarif(view);
  }

  brief(id: string, claimId: string): string {
    const file = this.openCase(id);
    const view = buildView(file.events, file.supplement);
    const claim = view.claims.find((c) => c.id === claimId);
    const text = claim && fixBrief({ view, claim, test: this.artifact(id, 'test', claim.id), patch: this.artifact(id, 'patch', claim.id) });
    if (!text) throw new Error('Задание готовится только для подтверждённой ошибки.');
    return text;
  }

  /** Повторяет опыты закрытого дела на свежем снимке. Журнал не трогает, итог пишет отдельным файлом. */
  async recheck(id: string): Promise<Recheck | null> {
    this.#requireIdle();
    const dir = this.#dir(id);
    const { request, supplement } = this.#meta(id);
    if (!request) throw new Error('Это запись, её можно только смотреть.');
    const view = buildView(this.#events(id), supplement);
    if (view.status !== 'done') throw new Error('Дело ещё не закрыто.');
    const claims = view.claims.filter((c) => c.status === 'CONFIRMED');
    if (!claims.length) throw new Error('Подтверждённых ошибок в этом деле нет.');
    const stop = new AbortController();
    const work = this.#sandbox.sweep(true).catch(() => 0)
      .then(() => recheck({ dir, caseId: id, request, claims, lab: this.#sandbox as Lab, signal: stop.signal }))
      .then((r) => (stop.signal.aborted ? null : (saveRecheck(dir, r), r)))
      .finally(() => (this.#rechecking = null));
    this.#rechecking = { id, stop, ended: work.catch(() => {}) };
    return work;
  }

  // ——— Ведение дела ———

  startCase(req: CaseRequest): string {
    this.#requireIdle();
    if (!req.providers.length || req.providers.some((p) => !PROVIDERS.includes(p))) throw new Error('Не выбран ни один участник.');
    if (req.mode === 'lead' && new Set(req.providers).size < 2) throw new Error('Проверять находки некому: нужен ещё один участник.');
    if (req.mode === 'lead' && req.finder && !req.providers.includes(req.finder)) throw new Error('Тот, кто ищет ошибки, не взят в дело.');
    if (Object.entries(req.models ?? {}).some(([p, m]) => !PROVIDERS.includes(p as ProviderId) || !isModelId(m))) throw new Error('Неверное название модели.');
    const repo = inspectRepo(req.repo);
    const last = readdirSync(this.#cases).map(Number).filter(Number.isInteger).reduce((a, b) => Math.max(a, b), 1);
    const id = String(last + 1).padStart(3, '0');
    const dir = join(this.#cases, id);
    mkdirSync(dir);
    const request: CaseRequest = { ...req, repo: repo.root, maxClaims: Math.min(8, Math.max(1, Math.round(req.maxClaims))) };
    const meta: CaseMeta = { id, project: repo.name, branch: req.ref, createdAt: new Date().toISOString(), request };
    writeFileSync(join(dir, 'case.json'), JSON.stringify(meta, null, 2));
    this.#launch(meta, []);
    return id;
  }

  resumeCase(id: string): void {
    this.#requireIdle();
    const meta = this.#meta(id);
    if (!meta.request) throw new Error('Это запись, её можно только смотреть.');
    if (buildView(this.#events(id)).status === 'done') throw new Error('Дело уже закрыто.');
    this.#launch(meta, [{ actor: 'court', type: 'CASE_RESUMED', data: {} }]);
  }

  /** Решение владельца записывается в журнал. Продолжает дело отдельный вызов resumeCase. */
  decide(id: string, type: 'RETRY_APPROVED' | 'PROVIDER_WAIVED', provider: ProviderId): void {
    if (this.#active?.id === id) throw new Error('Проверка ещё идёт.');
    const dir = this.#dir(id);
    if (this.#demos.has(id)) throw new Error('Это запись, её можно только смотреть.');
    const journal = this.#journal(id, dir);
    journal.append({ actor: 'court', type, data: { provider } });
    journal.close();
  }

  async stopCase(id: string): Promise<void> {
    if (this.#rechecking?.id === id) {
      this.#rechecking.stop.abort();
      await this.#rechecking.ended;
    }
    if (this.#active?.id !== id) return;
    const { run, ended } = this.#active;
    run.stop();
    await ended;
  }

  async shutdown(): Promise<void> {
    const id = this.#active?.id ?? this.#rechecking?.id;
    if (id) await this.stopCase(id);
  }

  /** Ждёт конца идущего дела. Нужно командной строке и проверкам. */
  async idle(): Promise<void> {
    await this.#active?.ended;
  }

  #requireIdle(): void {
    if (this.#active) throw new Error(`Уже идёт дело ${this.#active.id}. Дождитесь конца или остановите его.`);
    if (this.#rechecking) throw new Error(`Идёт повторная проверка дела ${this.#rechecking.id}. Дождитесь конца или остановите её.`);
  }

  #journal(id: string, dir: string): Journal {
    const journal = new Journal(join(dir, 'journal.jsonl'), id);
    journal.subscribe((e) => {
      if (e.type === 'QUOTA') writeFileSync(this.#quotaFile, JSON.stringify({ ...this.#quota(), [e.actor]: e.data.quota }));
      this.#o.onEvent(e);
    });
    return journal;
  }

  #launch(meta: CaseMeta, first: EventDraft[]): void {
    const dir = this.#dir(meta.id);
    const journal = this.#journal(meta.id, dir);
    first.forEach((e) => journal.append(e));
    const run = new CaseRun({
      dir, request: meta.request!, project: meta.project, journal, agents: this.#o.agents ?? liveAgents, lab: this.#sandbox as Lab, characters: this.#o.characters,
    });
    // Отдаём управление вызвавшему, чтобы он успел открыть дело до первых событий.
    const ended = new Promise((r) => setTimeout(r, 0))
      .then(() => this.#sandbox.sweep(true).catch(() => 0))
      .then(() => run.run())
      .catch((e: Error) => {
        journal.append({ actor: 'court', type: 'NOTE', data: { text: `Дело прервано: ${e.message.slice(0, 400)}` } });
        journal.append({ actor: 'court', type: 'CASE_STOPPED', data: { error: true } });
      })
      .then(() => {
        journal.close();
        this.#active = null;
      });
    this.#active = { id: meta.id, run, ended };
  }
}
