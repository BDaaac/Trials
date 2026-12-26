// Граница между интерфейсом и приложением. Интерфейс видит только этот файл и события журнала.
import type { CourtEvent, ProviderId } from '../core/events.ts';

export type ScopeKind = 'project' | 'changes' | 'folder';

/** Оставляет только записи, похожие на выбор модели. */
export const cleanModels = (m: unknown): Models =>
  Object.fromEntries(Object.entries(m && typeof m === 'object' ? m : {}).filter(([p, id]) => ['claude', 'codex', 'agy'].includes(p) && isModelId(id)));

export type CaseMode = 'full' | 'lead' | 'fast';

export type Models = Partial<Record<ProviderId, string>>;
/** Название уходит в командную строку CLI, поэтому не может начинаться с дефиса и содержать пробелы. */
export const isModelId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9][\w.:[\]-]{0,80}$/.test(s);

export interface CaseRequest {
  repo: string;
  /** Ветка, метка или SHA. */
  ref: string;
  scope: { kind: ScopeKind; against?: string; path?: string };
  includeDirty: boolean;
  privatePaths: string[];
  providers: ProviderId[];
  /** full — ищут все и спорят, lead — ищет один, остальные проверяют, fast — один участник плюс программные проверки. */
  mode: CaseMode;
  /** Кто ищет ошибки в режиме lead. В других режимах и в старых делах поля нет. */
  finder?: ProviderId;
  /** Модель героя. Нет записи — программа берёт свою по умолчанию. */
  models?: Models;
  maxClaims: number;
  /** Разрешено ли один раз скачать зависимости проекта из официальных реестров. */
  allowDeps: boolean;
  /** Что делать, если участник недоступен. */
  onUnavailable: 'ask' | 'continue';
}

/** Кто ищет один. Не выбран или снят с дела — первый из состава. null — ищут все. */
export function finderOf(r: Pick<CaseRequest, 'mode' | 'finder' | 'providers'>): ProviderId | null {
  if (r.mode !== 'lead') return null;
  if (r.finder && r.providers.includes(r.finder)) return r.finder;
  return (['claude', 'codex', 'agy'] as const).find((p) => r.providers.includes(p)) ?? null;
}

export interface ProviderInfo {
  id: ProviderId;
  installed: boolean;
  version: string | null;
  /** Версия, на которой проверялся адаптер. */
  verifiedVersion: string;
  loggedIn: boolean | null;
  /** Готовая фраза для человека, null — всё в порядке. */
  problem: string | null;
  quota: { window: string; usedFraction: number; resetsAt: string | null }[];
  /** Из чего можно выбрать. Пусто — программа список не дала. */
  models: { id: string; name: string; byDefault?: boolean }[];
}

export interface SandboxInfo {
  ready: boolean;
  problem: string | null;
  /** Docker запущен, не хватает только образов: приложение может скачать их само. */
  canPrepare: boolean;
  images: { python: boolean; node: boolean };
}

export interface RepoInfo {
  root: string;
  name: string;
  head: string;
  branch: string | null;
  branches: string[];
  dirty: string[];
}

export interface SnapshotPreview {
  files: string[];
  inScope: string[];
  excluded: { path: string; reason: string }[];
  bytes: number;
}

export type CaseStatus = 'running' | 'paused' | 'stopped' | 'interrupted' | 'done';

export interface CaseSummary {
  id: string;
  project: string;
  branch: string;
  demo: boolean;
  /** Что это за запись. Есть только у демонстрационных дел. */
  about?: string;
  startedAt: string | null;
  durationMs: number;
  status: CaseStatus;
  counts: { confirmed: number; refuted: number; open: number };
}

/** Детали обвинения, которых нет в журнале демонстрации кита. */
export type Supplement = Record<string, Record<string, unknown>>;

/** fixed — исправлено, still — ещё падает, stale — опыт больше не подходит к коду, unknown — не удалось проверить. */
export type RecheckOutcome = 'fixed' | 'still' | 'stale' | 'unknown';
export interface RecheckItem { claim: string; outcome: RecheckOutcome; reason: string }

/** Повтор сохранённых опытов на свежем снимке. Хранится рядом с журналом, сам журнал не меняется. */
export interface Recheck {
  at: string;
  ref: string;
  /** null — до снимка дело не дошло. */
  baseSha: string | null;
  /** Сколько несохранённых файлов вошло в снимок. */
  dirty: number;
  /** В проекте открыта другая ветка: её правки не проверялись. */
  elsewhere: string | null;
  items: RecheckItem[];
}

export interface CaseFile {
  summary: CaseSummary;
  events: CourtEvent[];
  supplement: Supplement;
  /** Папка проекта. null — запись, проверять заново нечего. */
  repo: string | null;
  /** Последняя повторная проверка. */
  recheck: Recheck | null;
}

export interface Settings {
  textScale: 1 | 1.25 | 1.5;
  motion: 'system' | 'full' | 'reduced';
  /** Мягкий режим для светочувствительных: без контрастных врезок и лучей. */
  softFlash: boolean;
  /** Общий выключатель: без него молчит и музыка. */
  sound: boolean;
  volume: number;
  music: boolean;
  musicVolume: number;
  playbackRate: 1 | 2 | 4;
  /** Ставка зрителя в зале: включают в настройках. Сами ставки хранит окно, сюда они не попадают. */
  bets: boolean;
  onClose: 'ask' | 'background' | 'stop';
  castSeen: boolean;
  /** Последний выбор моделей: с него начинается следующее дело. */
  models: Models;
}

export const DEFAULT_SETTINGS: Settings = {
  textScale: 1, motion: 'system', softFlash: false, sound: true, volume: 0.6, music: true, musicVolume: 0.5, playbackRate: 1, bets: false, onClose: 'ask', castSeen: false, models: {},
};

export type ArtifactKind = 'source' | 'test' | 'log' | 'patch';

export interface CourtApi {
  version(): Promise<string>;
  providers(): Promise<ProviderInfo[]>;
  /** Открывает вход в официальном клиенте. Пароли и токены приложение не видит. */
  login(id: ProviderId): Promise<void>;
  sandbox(): Promise<SandboxInfo>;
  /** Скачивает базовые образы Python и Node. */
  prepareSandbox(): Promise<SandboxInfo>;

  pickRepo(): Promise<string | null>;
  inspectRepo(path: string): Promise<RepoInfo>;
  previewSnapshot(req: CaseRequest): Promise<SnapshotPreview>;

  listCases(): Promise<CaseSummary[]>;
  openCase(id: string): Promise<CaseFile>;
  startCase(req: CaseRequest): Promise<string>;
  stopCase(id: string): Promise<void>;
  resumeCase(id: string): Promise<void>;
  /** Явное разрешение повторить платный запрос участника. */
  retryProvider(id: string, provider: ProviderId): Promise<void>;
  waiveProvider(id: string, provider: ProviderId): Promise<void>;
  deleteCase(id: string): Promise<void>;

  /** name: путь файла снимка, номер обвинения или имя прогона. null — артефакта нет. */
  artifact(id: string, kind: ArtifactKind, name: string): Promise<string | null>;
  /** Сохраняет .patch или отчёт в выбранное место. К проекту ничего не применяет. */
  savePatch(id: string, claimId: string): Promise<string | null>;
  saveReport(id: string, format: 'md' | 'sarif'): Promise<string | null>;
  /** Кладёт в буфер обмена задание для ИИ-помощника. Только для подтверждённой ошибки. */
  copyBrief(id: string, claimId: string): Promise<void>;
  /** Повторяет опыты закрытого дела на свежем снимке, без участия моделей. null — остановлено через stopCase. */
  recheck(id: string): Promise<Recheck | null>;

  getSettings(): Promise<Settings>;
  setSettings(s: Settings): Promise<void>;

  onEvent(cb: (e: CourtEvent) => void): () => void;
  onHostHidden(cb: (hidden: boolean) => void): () => void;
}
