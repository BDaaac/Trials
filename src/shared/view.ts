// Единственный способ получить состояние экрана: свёртка событий журнала.
// Прямой эфир, пауза и повтор отличаются только тем, сколько событий сюда передано.
import { PROVIDERS, type Actor, type CourtEvent, type FactStatus, type ProviderId } from '../core/events.ts';
import type { CaseStatus, Supplement } from './api.ts';
import { RAVEN, RAVEN_STAGE, RAVEN_VERDICT } from './raven.ts';

export type Pose = 'idle' | 'think' | 'speak' | 'object' | 'concede' | 'shock';

export const CAST: Record<ProviderId, { name: string; cli: string; role: string; color: string }> = {
  claude: { name: 'Рейна', cli: 'Claude Code', role: 'Обвинение', color: '#FF007F' },
  codex: { name: 'Акира', cli: 'Codex', role: 'Защита', color: '#00D9F5' },
  agy: { name: 'Ирис', cli: 'agy', role: 'Экспертиза', color: '#FFDB00' },
};

export const actorName = (a: Actor): string =>
  a === 'court' ? 'Ворон' : a === 'runner' ? 'Испытание' : CAST[a].name;

export const STATUS_LABEL: Record<FactStatus | 'OPEN', string> = {
  CONFIRMED: 'Подтверждено',
  REFUTED: 'Опровергнуто',
  INSUFFICIENT_EVIDENCE: 'Мало доказательств',
  CONTESTED: 'Спорно',
  BLOCKED: 'Не удалось проверить',
  OPEN: 'Рассматривается',
};

export type LineKind =
  | 'info' | 'claim' | 'objection' | 'doubt' | 'support' | 'maintain' | 'concession' | 'note' | 'test' | 'step' | 'verdict' | 'patch' | 'problem';

/** Подпись записи: в реплике и протоколе она одинакова. */
export const KIND: Record<LineKind, string> = {
  info: 'Суд', claim: 'Обвинение', objection: 'Возражение', doubt: 'Сомневаюсь', support: 'Подтверждает', maintain: 'Настаиваю', concession: 'Признаёт',
  note: 'Об опыте', test: 'Опыт', step: 'Ход опыта', verdict: 'Вердикт', patch: 'Исправление', problem: 'Сбой',
};

/** Реплика или запись протокола. Одна на событие, порядок совпадает с журналом. */
export interface Line {
  seq: number;
  tMs: number;
  actor: Actor;
  kind: LineKind;
  text: string;
  claimId: string | null;
  pose: Pose;
  /** Только у вердикта: исход, который записало именно это событие. */
  status?: FactStatus;
  /** Только у возражения: спорит, но цитаты в снимке программа не нашла. */
  weak?: true;
}

export interface RunView {
  seq: number;
  runId: string;
  claimId: string | null;
  /** before — на исходном коде, after — с исправлением, suite — тесты проекта. */
  phase: 'before' | 'after' | 'suite';
  running: boolean;
  passed: number;
  total: number;
  outcome: string;
  detail: string;
  /** Исходы повторов одного опыта. */
  repeats: string[];
  expected: string | null;
  actual: string | null;
  ms: number;
}

export interface ReplyView {
  seq: number;
  actor: ProviderId;
  /** unfounded — поведение описано верно, но ожидание ни на чём не основано. */
  verdict: 'confirmed' | 'refuted' | 'unfounded' | 'not_established' | 'concede' | 'maintain';
  text: string;
  reason: string;
  file: string | null;
  /** Строка цитаты в файле. 0: не найдена или не записана. */
  line: number;
  quote: string | null;
  /** Программа нашла эту цитату в снимке. */
  quoteVerified: boolean;
}

export interface PatchView {
  author: ProviderId;
  explanation: string;
  files: string[];
  review: { actor: ProviderId; approved: boolean; text: string; reason: string } | null;
  status: 'proposed' | 'verified' | 'rejected';
  problems: string[];
}

export interface ClaimView {
  id: string;
  evidence: string;
  /** null: обвинителя журнал не называет, выдумывать его нельзя. */
  author: ProviderId | null;
  alsoFoundBy: ProviderId[];
  title: string;
  speech: string;
  file: string;
  line: number;
  endLine: number;
  quote: string;
  trigger: string;
  expected: string;
  expectedSource: string;
  observed: string;
  consequence: string;
  falsifier: string;
  severity: 'high' | 'medium' | 'low';
  status: FactStatus | 'OPEN';
  reasons: string[];
  replies: ReplyView[];
  steps: { seq: number; kind: string; text: string }[];
  runs: RunView[];
  patch: PatchView | null;
}

export interface ProviderView {
  id: ProviderId;
  state: 'waiting' | 'working' | 'done' | 'failed' | 'waived' | 'absent';
  stage: string;
  activity: string;
  /** Чего ждёт проверяющий, пока ищет другой. Пусто — сказать нечего. */
  waits: string;
  /** tMs начала текущей попытки. */
  since: number;
  /** tMs её конца. */
  until: number;
  /** tMs последней записи о занятии. */
  actAt: number;
  filesRead: number;
  problem: { kind: string; detail: string } | null;
  attemptId: string | null;
  /** Модель, которую назвала сама программа, иначе выбранная в деле. null — по умолчанию, какая именно, программа не сказала. */
  model: string | null;
}

/** Столько без новой записи о файле, и «читает файл» уже неправда. */
export const QUIET_MS = 45_000;

/** Чем занят работающий участник. Программа давно не открывала файлов: так и говорим, о раздумьях не гадаем. */
export function activityOf(p: ProviderView, now: number): string {
  const idle = now - p.actAt;
  if (idle < QUIET_MS || !p.activity.startsWith('читает ')) return p.activity || 'изучает материалы';
  const s = Math.floor(idle / 1000);
  return `новых файлов нет ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** claude-opus-5-6 → Claude Opus 5.6. Незнакомое название остаётся узнаваемым. */
export const modelName = (id: string): string => id.replace(/-\d{8}$/, '').replace(/(\d)-(?=\d)/g, '$1.').split('-')
  .map((w) => (w === 'gpt' ? 'GPT' : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');

export interface CaseView {
  caseId: string;
  project: string;
  branch: string;
  baseSha: string;
  demo: boolean;
  status: CaseStatus;
  stage: string;
  files: number;
  excluded: number;
  claims: ClaimView[];
  providers: Record<ProviderId, ProviderView>;
  /** Кто ищет один, остальные только проверяют. null — ищут все. */
  finder: ProviderId | null;
  online: number;
  lines: Line[];
  dropped: number;
  suite: RunView[];
  pausedBy: ProviderId[];
  lastSeq: number;
  tMs: number;
}

const str = (v: unknown, d = ''): string => (v === undefined || v === null ? d : String(v));
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

export const STAGE_LABEL: Record<string, string> = {
  open: 'Дело открыто',
  investigate: 'Независимое расследование',
  cross: 'Перекрёстный допрос',
  rebuttal: 'Ответ обвинения',
  repro: 'Подготовка опыта',
  relevance: 'Проверка опыта',
  test: 'Испытание',
  verdict: 'Вердикт',
  patch: 'Подготовка исправления',
  review: 'Проверка исправления',
  done: 'Заседание закрыто',
};

function blankProvider(id: ProviderId): ProviderView {
  return { id, state: 'waiting', stage: '', activity: '', waits: '', since: 0, until: 0, actAt: 0, filesRead: 0, problem: null, attemptId: null, model: null };
}

function makeClaim(id: string, actor: Actor, d: Record<string, unknown>): ClaimView {
  return {
    id,
    evidence: str(d.evidence),
    author: actor === 'court' || actor === 'runner' ? null : actor,
    alsoFoundBy: list(d.alsoFoundBy) as ProviderId[],
    title: str(d.title, id),
    speech: str(d.speech ?? d.text),
    file: str(d.file),
    line: num(d.line),
    endLine: num(d.endLine, num(d.line)),
    quote: str(d.quote),
    trigger: str(d.trigger),
    expected: str(d.expected),
    expectedSource: str(d.expectedSource),
    observed: str(d.observed),
    consequence: str(d.consequence),
    falsifier: str(d.falsifier),
    severity: (['high', 'medium', 'low'].includes(str(d.severity)) ? d.severity : 'medium') as ClaimView['severity'],
    status: 'OPEN',
    reasons: [],
    replies: [],
    steps: [],
    runs: [],
    patch: null,
  };
}

const STEP_TEXT: Record<string, (d: Record<string, unknown>) => string> = {
  REQUEST: (d) => `Отправлен запрос с ключом ${str(d.key)}`,
  ACCEPTED: (d) => `Сервер принял запрос ${str(d.key)}. Операций: ${str(d.operations)}`,
  TIMEOUT: (d) => `Ответ на запрос ${str(d.key)} потерян`,
};

const UNAVAILABLE: Record<string, string> = {
  AUTH_REQUIRED: 'нужен вход в аккаунт',
  RATE_LIMITED: 'исчерпан лимит',
  NO_COVERAGE: 'ответ без чтения кода',
  NO_RESULT: 'соединение оборвалось',
  INVALID_OUTPUT: 'ответ не по форме',
  FORBIDDEN_TOOL: 'попытка выйти за пределы снимка',
  TIMEOUT: 'истекло время',
  STOPPED: 'остановлено',
  INTERRUPTED: 'прервано, исход неизвестен',
  NOT_INSTALLED: 'программа не установлена',
  FAILED: 'сбой программы',
};
export const failureLabel = (kind: string): string => UNAVAILABLE[kind] ?? UNAVAILABLE.FAILED!;

export function buildView(events: readonly CourtEvent[], supplement: Supplement = {}): CaseView {
  const v: CaseView = {
    caseId: events[0]?.caseId ?? '', project: '', branch: '', baseSha: '', demo: !!events[0]?.demo,
    status: 'running', stage: 'open', files: 0, excluded: 0, claims: [],
    providers: { claude: blankProvider('claude'), codex: blankProvider('codex'), agy: blankProvider('agy') },
    finder: null, online: 3, lines: [], dropped: 0, suite: [], pausedBy: [],
    lastSeq: events.at(-1)?.seq ?? 0, tMs: events.at(-1)?.tMs ?? 0,
  };
  const claims = new Map<string, ClaimView>();
  const claimOf = (id: string, actor: Actor, d: Record<string, unknown>): ClaimView => {
    let c = claims.get(id);
    if (!c) {
      c = makeClaim(id, actor, { ...supplement[id], ...d });
      // У снятых обвинений демонстрации своего номера нет: показываем номер обвинения.
      if (!/^\d{1,3}$/.test(c.evidence) || v.claims.some((x) => x.evidence === c!.evidence)) c.evidence = id;
      claims.set(id, c);
      v.claims.push(c);
    }
    return c;
  };
  // Фразы ворона идут по кругу, чтобы два одинаковых исхода подряд не звучали одинаково.
  const spoken = new Map<string, number>();
  const next = (key: string, phrases: readonly string[] | undefined): string => {
    const n = spoken.get(key) ?? 0;
    spoken.set(key, n + 1);
    return phrases?.[n % phrases.length] ?? '';
  };
  // В журнале кита у тестов нет номера обвинения: относим их к последнему открытому.
  const currentClaim = () => v.claims.findLast((c) => c.status === 'OPEN' || c.status === 'CONFIRMED') ?? null;

  for (const e of events) {
    const d = e.data;
    const p = PROVIDERS.includes(e.actor as ProviderId) ? v.providers[e.actor as ProviderId] : null;
    const say = (kind: LineKind, text: string, claimId: string | null, pose: Pose = 'speak') =>
      v.lines.push({ seq: e.seq, tMs: e.tMs, actor: e.actor, kind, text, claimId, pose });

    switch (e.type) {
      case 'CASE_OPENED': {
        v.project = str(d.project);
        v.branch = str(d.branch);
        const members = Array.isArray(d.providers) ? (d.providers as ProviderId[]) : PROVIDERS;
        for (const id of PROVIDERS) if (!members.includes(id)) v.providers[id].state = 'absent';
        if (PROVIDERS.includes(d.finder as ProviderId)) v.finder = d.finder as ProviderId;
        for (const id of PROVIDERS) v.providers[id].model = str((d.models as Record<string, unknown> | undefined)?.[id]) || null;
        say('info', RAVEN.open(e.caseId, v.project), null, 'idle');
        break;
      }
      case 'SNAPSHOT_READY':
        v.baseSha = str(e.baseSha ?? d.baseSha);
        v.files = num(d.files);
        v.excluded = num(d.excluded);
        say('info', `Снимок готов. Файлов: ${v.files}, исключено: ${v.excluded}.`, null, 'idle');
        break;
      case 'STAGE':
        v.stage = str(d.stage);
        // О закрытии заседания скажет CASE_COMPLETED.
        if (v.stage !== 'done') say('info', RAVEN_STAGE[v.stage] ?? STAGE_LABEL[v.stage] ?? v.stage, null, 'idle');
        break;
      case 'ATTEMPT_STARTED':
        if (p) Object.assign(p, { state: 'working', stage: str(d.stage), activity: 'изучает материалы', filesRead: 0, since: e.tMs, actAt: e.tMs, problem: null, attemptId: e.attemptId ?? null });
        if (p && v.finder && d.stage === 'investigate') v.finder = p.id;
        break;
      case 'ACTIVITY':
        if (p) {
          p.activity = str(d.text);
          p.actAt = e.tMs;
          p.filesRead = num(d.filesRead, p.filesRead);
        }
        break;
      case 'ATTEMPT_FINISHED':
        if (p) {
          const ok = d.ok === true;
          Object.assign(p, { state: ok ? 'done' : 'failed', until: e.tMs, activity: ok ? 'работа сдана' : failureLabel(str(d.kind)) });
          p.filesRead = num(d.filesRead, p.filesRead);
          p.model = str(d.model) || p.model;
          p.problem = ok ? null : { kind: str(d.kind), detail: str(d.detail) };
          // Остановку просил пользователь: это не отказ участника, о ней скажет сам суд.
          if (!ok && d.kind !== 'STOPPED') say('problem', `Не могу продолжать: ${failureLabel(str(d.kind))}.`, null, 'shock');
        }
        break;
      case 'CLAIM': {
        const c = claimOf(str(d.id), e.actor, d);
        say('claim', c.speech || c.title, c.id);
        break;
      }
      case 'CLAIM_DROPPED':
        v.dropped++;
        say('info', `Находку «${str(d.title)}» суд не разбирал. ${str(d.reason)}`, null, 'think');
        break;
      case 'OBJECTION':
      case 'SUPPORT':
      case 'CONCESSION': {
        const c = claimOf(str(d.claim), e.actor, {});
        const fallback = e.type === 'OBJECTION' ? 'not_established' : e.type === 'SUPPORT' ? 'confirmed' : 'concede';
        c.replies.push({
          seq: e.seq, actor: e.actor as ProviderId, verdict: str(d.verdict, fallback) as ReplyView['verdict'],
          text: str(d.text), reason: str(d.reason), file: d.file ? str(d.file) : null, line: num(d.line), quote: d.quote ? str(d.quote) : null,
          quoteVerified: d.quoteVerified === true,
        });
        // Без поля verdict (старые дела и демо) возражение остаётся возражением
        if (e.type === 'OBJECTION' && d.verdict === 'not_established') say('doubt', str(d.text), c.id, 'think');
        else if (e.type === 'OBJECTION') {
          const weak = d.verdict !== undefined && !(d.verdict === 'refuted' && d.quoteVerified === true);
          say('objection', str(d.text), c.id, weak ? 'speak' : 'object');
          if (weak) v.lines.at(-1)!.weak = true;
        } else if (e.type === 'SUPPORT') say(d.verdict === 'maintain' ? 'maintain' : 'support', str(d.text), c.id, 'speak');
        else say('concession', str(d.text), c.id, 'concede');
        break;
      }
      case 'TEST_STARTED': {
        const c = d.claim ? claimOf(str(d.claim), e.actor, {}) : d.phase === 'suite' ? null : currentClaim();
        const run: RunView = {
          seq: e.seq, runId: str(d.runId), claimId: c?.id ?? null, phase: str(d.phase, 'before') as RunView['phase'], running: true,
          passed: 0, total: 0, outcome: '', detail: '', repeats: [], expected: null, actual: null, ms: 0,
        };
        (c ? c.runs : v.suite).push(run);
        say('test', str(d.text, c ? `Запускаю опыт по улике ${c.evidence}.` : 'Запускаю тесты проекта.'), c?.id ?? null, 'think');
        break;
      }
      case 'REQUEST':
      case 'ACCEPTED':
      case 'TIMEOUT':
      case 'STEP': {
        const c = d.claim ? claimOf(str(d.claim), e.actor, {}) : currentClaim();
        const text = str(d.text) || STEP_TEXT[e.type]?.(d) || e.type;
        c?.steps.push({ seq: e.seq, kind: e.type, text });
        say('step', text, c?.id ?? null, 'think');
        break;
      }
      case 'TEST_FINISHED': {
        const c = d.claim ? claimOf(str(d.claim), e.actor, {}) : d.phase === 'suite' ? null : currentClaim();
        const runs = c ? c.runs : v.suite;
        const phase = str(d.phase, c?.patch ? 'after' : 'before') as RunView['phase'];
        let run = runs.findLast((r) => r.running && (!d.runId || r.runId === d.runId));
        if (!run) {
          run = { seq: e.seq, runId: str(d.runId), claimId: c?.id ?? null, phase, running: false, passed: 0, total: 0, outcome: '', detail: '', repeats: [], expected: null, actual: null, ms: 0 };
          runs.push(run);
        }
        Object.assign(run, {
          seq: e.seq, phase, running: false, passed: num(d.passed), total: num(d.total),
          outcome: str(d.outcome, num(d.passed) === num(d.total) ? 'PASSED' : 'ASSERTION_FAILED'),
          detail: str(d.detail), repeats: list(d.repeats), ms: num(d.ms),
          expected: d.expected === undefined ? null : str(d.expected), actual: d.actual === undefined ? null : str(d.actual),
        });
        say('test', str(d.text, `Тесты: ${run.passed} из ${run.total}.`), c?.id ?? null, run.outcome === 'PASSED' ? 'speak' : 'object');
        break;
      }
      case 'VERDICT': {
        const c = claimOf(str(d.claim), e.actor, d);
        c.status = str(d.status) as FactStatus;
        c.reasons = list(d.reasons);
        if (d.title) c.title = str(d.title);
        v.stage = 'verdict';
        say('verdict', `${c.title}. ${STATUS_LABEL[c.status] ?? c.status}. ${next(c.status, RAVEN_VERDICT[c.status as FactStatus])}`.trim(), c.id, 'idle');
        v.lines.at(-1)!.status = c.status;
        break;
      }
      case 'PATCH_CREATED': {
        const c = d.claim ? claimOf(str(d.claim), e.actor, {}) : v.claims.find((x) => x.status === 'CONFIRMED');
        if (c) {
          c.patch = {
            author: e.actor as ProviderId, explanation: str(d.explanation ?? d.text), files: list(d.files),
            review: null, status: 'proposed', problems: [],
          };
        }
        say('patch', str(d.text, 'Исправление готово. Проверьте мою работу.'), c?.id ?? null);
        break;
      }
      case 'PATCH_REVIEWED': {
        const c = d.claim ? claimOf(str(d.claim), e.actor, {}) : v.claims.findLast((x) => x.patch);
        const approved = d.approved !== false;
        if (c?.patch) c.patch.review = { actor: e.actor as ProviderId, approved, text: str(d.text), reason: str(d.reason) };
        say('patch', str(d.text), c?.id ?? null, approved ? 'speak' : 'object');
        break;
      }
      case 'PATCH_VERIFIED':
      case 'PATCH_REJECTED': {
        const c = d.claim ? claimOf(str(d.claim), e.actor, {}) : v.claims.findLast((x) => x.patch);
        const ok = e.type === 'PATCH_VERIFIED';
        if (c?.patch) {
          c.patch.status = ok ? 'verified' : d.pending ? 'proposed' : 'rejected';
          c.patch.problems = list(d.problems);
        }
        say('patch', ok ? next('fixed', RAVEN.fixed) : d.pending ? RAVEN.unread : `${RAVEN.refused} ${list(d.problems)[0] ?? ''}`.trim(), c?.id ?? null, 'idle');
        break;
      }
      case 'NOTE':
        // Участник рассказывает об опыте сам: это не слово суда
        say(p ? 'note' : 'info', str(d.text), d.claim ? str(d.claim) : null, p ? 'speak' : 'idle');
        break;
      case 'CASE_PAUSED':
        v.status = 'paused';
        v.pausedBy = list(d.providers) as ProviderId[];
        say('problem', RAVEN.paused, null, 'idle');
        break;
      case 'CASE_RESUMED':
        v.status = 'running';
        v.pausedBy = [];
        say('info', RAVEN.resumed, null, 'idle');
        break;
      case 'RETRY_APPROVED':
      case 'PROVIDER_WAIVED': {
        const id = str(d.provider) as ProviderId;
        const waived = e.type === 'PROVIDER_WAIVED';
        if (v.providers[id]) v.providers[id].state = waived ? 'waived' : 'waiting';
        say('info', waived ? `${CAST[id].name} выбывает из дела.` : `Разрешён повторный запрос: ${CAST[id].name}.`, null, 'idle');
        break;
      }
      case 'CASE_STOPPED':
        v.status = 'stopped';
        for (const id of PROVIDERS) if (v.providers[id].state === 'working') v.providers[id].state = 'waiting';
        say('info', RAVEN.stopped, null, 'idle');
        break;
      case 'CASE_COMPLETED':
        v.status = 'done';
        v.stage = 'done';
        say('info', RAVEN.closed, null, 'idle');
        break;
      default:
        break;
    }
  }
  // Проверяющие ещё не работали: не выдаём ожидание за поиск, а пустое дело за сданную работу.
  const idle = v.claims.length ? '' : v.status === 'done' ? 'проверять было нечего' : 'ждёт обвинений';
  if (v.finder) for (const id of PROVIDERS) if (id !== v.finder && v.providers[id].state === 'waiting') v.providers[id].waits = idle;
  v.online = PROVIDERS.filter((id) => !['failed', 'waived', 'absent'].includes(v.providers[id].state)).length;
  return v;
}

/** Кого рисовать на экранах дела: тех, кто в нём работает или успел сказать своё до выбытия. */
export const castOf = (view: Pick<CaseView, 'providers' | 'lines'>): ProviderId[] =>
  PROVIDERS.filter((id) => !['absent', 'waived', 'failed'].includes(view.providers[id].state) || view.lines.some((l) => l.actor === id && l.kind !== 'info' && l.kind !== 'problem'));

export const countClaims = (claims: readonly ClaimView[]) => ({
  confirmed: claims.filter((c) => c.status === 'CONFIRMED').length,
  refuted: claims.filter((c) => c.status === 'REFUTED').length,
  open: claims.filter((c) => c.status !== 'CONFIRMED' && c.status !== 'REFUTED').length,
});
