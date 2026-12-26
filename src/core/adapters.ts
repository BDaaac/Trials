import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, relative, isAbsolute, resolve } from 'node:path';
import type { ProviderId } from './events.ts';

// Аргументы ниже проверены вживую 2026-12-25 на
// claude 2.1.356, codex-cli 0.179.0, agy 1.6.4 (см. docs/adr/0003-cli-adapters.md).
export const VERIFIED_VERSIONS: Record<ProviderId, string> = {
  claude: '2.1.356',
  codex: '0.179.0',
  agy: '1.6.4',
};

export interface Executable {
  file: string;
  /** Для codex: путь к codex.js. Так обходим .cmd-обёртку и её правила кавычек. */
  prefixArgs: string[];
}

export interface RunRequest {
  prompt: string;
  /** Корень снимка. CLI никогда не запускается в папке пользователя. */
  snapshotDir: string;
  schema: object;
  schemaFile: string;
  sessionId: string;
  timeoutMs: number;
  /** Нет — модель по умолчанию этой программы. */
  model?: string;
}

export interface Invocation {
  args: string[];
  stdin: string | null;
}

export type FailureKind =
  | 'AUTH_REQUIRED'
  | 'RATE_LIMITED'
  | 'NO_COVERAGE'
  | 'NO_RESULT'
  | 'INVALID_OUTPUT'
  | 'FORBIDDEN_TOOL'
  | 'TIMEOUT'
  | 'STOPPED'
  | 'INTERRUPTED'
  | 'NOT_INSTALLED'
  | 'FAILED';

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  /** Только если CLI сообщил сам. Для подписки это оценка по прайсу, не списание. */
  listPriceUsd?: number;
}

/** Всё, что известно о попытке по её потоку. Строится заново из файла после сбоя. */
export interface AttemptState {
  sessionId: string | null;
  /** Какой моделью отвечали. Сообщает только claude, у остальных null. */
  model: string | null;
  /** Успешно прочитанные файлы снимка, пути относительно корня, через «/». */
  filesRead: Set<string>;
  deniedTools: string[];
  forbiddenTools: string[];
  /** Человекочитаемое последнее действие для экрана «Ход проверки». */
  activity: string | null;
  output: unknown;
  hasTerminalEvent: boolean;
  usage: Usage | null;
  failure: { kind: FailureKind; detail: string } | null;
  quota: { window: string; usedFraction: number; resetsAt: string | null }[];
  unparsedLines: number;
}

export interface AttemptParser {
  readonly state: AttemptState;
  push(line: string): void;
}

export interface Adapter {
  id: ProviderId;
  locate(env?: NodeJS.ProcessEnv): Executable | null;
  invocation(req: RunRequest): Invocation;
  parser(snapshotDir: string, knownFiles: readonly string[]): AttemptParser;
}

type Json = Record<string, any>;

function emptyState(): AttemptState {
  return {
    sessionId: null, model: null, filesRead: new Set(), deniedTools: [], forbiddenTools: [], activity: null,
    output: undefined, hasTerminalEvent: false, usage: null, failure: null, quota: [], unparsedLines: 0,
  };
}

function toSnapshotPath(root: string, p: unknown): string | null {
  if (typeof p !== 'string' || !p) return null;
  const rel = relative(root, resolve(root, p));
  return !rel || rel.startsWith('..') || isAbsolute(rel) ? null : rel.replaceAll('\\', '/');
}

/**
 * Какие файлы агент увидел в выводе команды или поиска. Имени мало: список файлов — не чтение.
 * Требуем, чтобы в выводе были три самые длинные строки из начала файла.
 * Снимок не меняется, поэтому начало каждого файла читаем с диска один раз за попытку:
 * index.ts в проекте бывают сотни, и каждая команда перечитывала бы их все.
 */
function coverage(root: string, knownFiles: readonly string[]): (output: string) => string[] {
  const byName = new Map<string, string[]>();
  for (const f of knownFiles) {
    const name = f.slice(f.lastIndexOf('/') + 1);
    byName.set(name, [...(byName.get(name) ?? []), f]);
  }
  const heads = new Map<string, string[]>();
  const headOf = (f: string): string[] => {
    let head = heads.get(f);
    if (!head) {
      try {
        head = readFileSync(join(root, f), 'utf8').split('\n').slice(0, 40)
          .map((l) => l.trim()).filter((l) => l.length > 3)
          .sort((a, b) => b.length - a.length).slice(0, 3);
      } catch {
        // Файл не текстовый или уже удалён вместе со снимком: покрытие не засчитываем.
        head = [];
      }
      heads.set(f, head);
    }
    return head;
  };
  return (output) => [...byName].filter(([name]) => output.includes(name)).flatMap(([, files]) => files)
    .filter((f) => headOf(f).length && headOf(f).every((l) => output.includes(l)));
}

export function classifyMessage(text: string): FailureKind {
  if (/usage limit|rate.?limit|quota|too many requests|\b429\b|resource.?exhausted/i.test(text)) return 'RATE_LIMITED';
  if (/not logged in|log ?in|unauthori[sz]ed|authenticat|\b401\b|expired token/i.test(text)) return 'AUTH_REQUIRED';
  return 'FAILED';
}

/** Общая обвязка: одна строка — один объект JSON, мусор считаем, но не падаем. */
function jsonl(state: AttemptState, onEvent: (e: Json) => void): AttemptParser {
  return {
    state,
    push(line) {
      const s = line.trim();
      if (!s) return;
      let e: unknown;
      try {
        e = JSON.parse(s);
      } catch {
        state.unparsedLines++;
        return;
      }
      if (e && typeof e === 'object') onEvent(e as Json);
    },
  };
}

function fail(state: AttemptState, detail: unknown): void {
  const text = typeof detail === 'string' ? detail : JSON.stringify(detail ?? 'нет описания');
  state.failure ??= { kind: classifyMessage(text), detail: text.slice(0, 600) };
}

/** CLI сам справился с временной ошибкой (переподключение, ожидание лимита): ответ оплачен и годится. */
const recovered = (state: AttemptState) => void (state.failure = null);

function findOnPath(name: string, env: NodeJS.ProcessEnv): string | null {
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (dir && existsSync(join(dir, name))) return join(dir, name);
  }
  return null;
}

const withModel = (r: RunRequest) => (r.model ? ['--model', r.model] : []);

/** Так claude называет отказ принять ответ, пять раз подряд записанный не в той форме. */
export const LOST_FORM = 'error_max_structured_output_retries';

/**
 * Ответ бывает целым, но сложенным в одно поле: `summary: "…</summary>\n<findings>[…]</findings>"`.
 * Раскладываем его обратно по полям. Содержание не трогаем, форму потом проверяет сама схема.
 */
export function unfold(input: unknown): Json | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out: Json = { ...input };
  let found = false;
  for (const [key, value] of Object.entries(input)) {
    const cut = typeof value === 'string' ? value.indexOf(`</${key}>`) : -1;
    if (cut < 0) continue;
    out[key] = value.slice(0, cut);
    for (const m of value.slice(cut).matchAll(/<(\w+)>\s*([[{][\s\S]*?)\s*<\/\1>/g)) {
      try {
        out[m[1]!] = JSON.parse(m[2]!);
        found = true;
      } catch {
        // Не JSON: догадываться о смысле не будем.
      }
    }
  }
  return found ? out : null;
}

const claude: Adapter = {
  id: 'claude',
  locate(env = process.env) {
    const file = findOnPath('claude.exe', env) ?? join(homedir(), '.local/bin/claude.exe');
    return existsSync(file) ? { file, prefixArgs: [] } : null;
  },
  invocation: (r) => ({
    args: ['-p', '--output-format', 'stream-json', '--verbose', '--restricted', '--strict-mcp-config',
      '--tools', 'Read,Grep,Glob', '--permission-prompts', 'none', '--disable-slash-commands',
      '--session-id', r.sessionId, '--json-schema', JSON.stringify(r.schema), ...withModel(r)],
    stdin: r.prompt,
  }),
  parser(root, knownFiles) {
    const state = emptyState();
    const greps = new Set<string>();
    const shownIn = coverage(root, knownFiles);
    const pendingReads = new Map<string, string>();
    /** Первый из отвергнутых ответов, который удалось разложить: дальше их обычно сокращают. */
    let mended: Json | null = null;
    const allowed = new Set(['Read', 'Grep', 'Glob', 'StructuredOutput']);
    return jsonl(state, (e) => {
      if (e.session_id) state.sessionId = e.session_id;
      // Ответы об ошибках программа подписывает «<synthetic>»: это не модель.
      const model = e.subtype === 'init' ? e.model : e.message?.model;
      if (typeof model === 'string' && !model.startsWith('<')) state.model = model;
      for (const c of Array.isArray(e.message?.content) ? e.message.content : []) {
        if (c.type === 'tool_use') {
          if (!allowed.has(c.name)) state.forbiddenTools.push(c.name);
          if (c.name === 'StructuredOutput') {
            mended ??= unfold(c.input);
            state.activity = 'записывает ответ';
          }
          const p = c.name === 'Read' ? toSnapshotPath(root, c.input?.file_path) : null;
          if (p) {
            pendingReads.set(c.id, p);
            state.activity = `читает ${p}`;
          } else if (c.name === 'Grep') {
            greps.add(c.id);
            state.activity = 'ищет по коду';
          }
        } else if (c.type === 'tool_result') {
          const p = pendingReads.get(c.tool_use_id);
          if (p && !c.is_error) state.filesRead.add(p);
          pendingReads.delete(c.tool_use_id);
          if (greps.delete(c.tool_use_id) && !c.is_error && typeof c.content === 'string') {
            shownIn(c.content).forEach((f) => state.filesRead.add(f));
          }
        }
      }
      if (e.type === 'rate_limit_event') {
        const w = e.rate_limit_info?.unifiedWindows ?? {};
        state.quota = Object.entries<Json>(w).map(([window, q]) => ({
          window,
          usedFraction: Number(q.utilization),
          resetsAt: q.resetsAt ? new Date(q.resetsAt * 1000).toISOString() : null,
        }));
        if (e.rate_limit_info?.status === 'rejected') {
          state.failure ??= { kind: 'RATE_LIMITED', detail: `окно ${e.rate_limit_info.rateLimitType}` };
        }
      }
      if (e.type === 'result') {
        state.hasTerminalEvent = true;
        state.output = e.structured_output;
        state.deniedTools.push(...(e.permission_denials ?? []).map((d: Json) => String(d.tool_name)));
        const u = e.usage ?? {};
        state.usage = {
          inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
          outputTokens: u.output_tokens ?? 0,
          cachedTokens: u.cache_read_input_tokens ?? 0,
          listPriceUsd: e.total_cost_usd,
        };
        if (e.subtype === LOST_FORM && mended) {
          state.output = mended;
          recovered(state);
        } else if (e.is_error || e.subtype !== 'success') fail(state, e.api_error_status ?? e.result ?? e.subtype);
        else recovered(state);
      }
    });
  },
};

const CODEX_DISABLED = ['apps', 'plugins', 'browser_use', 'computer_use', 'image_generation', 'hooks'];

const codex: Adapter = {
  id: 'codex',
  locate(env = process.env) {
    const roots = [join(env.APPDATA ?? '', 'npm')];
    const shim = findOnPath('codex.cmd', env);
    if (shim) roots.unshift(join(shim, '..'));
    for (const r of roots) {
      const js = join(r, 'node_modules/@openai/codex/bin/codex.js');
      const node = findOnPath('node.exe', env);
      if (existsSync(js) && node) return { file: node, prefixArgs: [js] };
    }
    return null;
  },
  invocation: (r) => ({
    // Без approval_policy=never и windows.sandbox codex молча не читает файлы и отвечает «ошибок нет».
    args: ['exec', '--json', '--output-schema', r.schemaFile, '-s', 'read-only', '--ignore-user-config',
      '--ignore-rules', '--skip-git-repo-check', ...CODEX_DISABLED.flatMap((f) => ['--disable', f]),
      '-c', 'approval_policy="never"', '-c', 'windows.sandbox="elevated"', ...withModel(r), '-C', r.snapshotDir, '-'],
    stdin: r.prompt,
  }),
  parser(root, knownFiles) {
    const state = emptyState();
    let lastMessage: string | null = null;
    const shownIn = coverage(root, knownFiles);
    return jsonl(state, (e) => {
      if (e.type === 'thread.started') state.sessionId = e.thread_id;
      const it: Json = e.item ?? {};
      if (it.type === 'command_execution') {
        // codex читает файлы командами, поэтому чтение узнаём по имени файла в успешной команде.
        const cmd = String(it.command).replaceAll('\\\\', '/').replaceAll('\\', '/');
        const hits = knownFiles.filter((f) => cmd.includes(f));
        if (e.type === 'item.started') state.activity = hits[0] ? `читает ${hits[0]}` : 'изучает проект';
        if (e.type === 'item.completed') {
          if (it.status === 'completed' && it.exit_code === 0) {
            const shown = shownIn(String(it.aggregated_output ?? ''));
            [...hits, ...shown].forEach((f) => state.filesRead.add(f));
          }
          else if (it.exit_code === null) state.deniedTools.push('exec');
        }
      }
      if (it.type === 'file_change' || (it.type === 'mcp_tool_call' && it.server !== 'codex')) {
        state.forbiddenTools.push(it.type === 'file_change' ? 'file_change' : `mcp:${it.server}`);
      }
      if (e.type === 'item.completed' && it.type === 'agent_message' && it.phase !== 'commentary') lastMessage = it.text;
      if (e.type === 'turn.failed' || e.type === 'error') fail(state, e.error?.message ?? e.message ?? e);
      if (e.type === 'turn.completed') {
        state.hasTerminalEvent = true;
        recovered(state);
        const u = e.usage ?? {};
        state.usage = {
          inputTokens: u.input_tokens ?? 0,
          outputTokens: u.output_tokens ?? 0,
          cachedTokens: u.cached_input_tokens ?? 0,
        };
        try {
          state.output = lastMessage === null ? undefined : JSON.parse(lastMessage);
        } catch {
          state.failure ??= { kind: 'INVALID_OUTPUT', detail: 'Ответ не является JSON.' };
        }
      }
    });
  },
};

/** Запреты действуют только на этот сеанс и важнее пользовательских разрешений. */
const AGY_SETTINGS = JSON.stringify({
  permissions: { deny: ['mcp(*)', 'command(*)', 'unsandboxed(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)'] },
});

const AGY_FORBIDDEN = new Set(['call_mcp_tool', 'run_command', 'write_file', 'write_to_file', 'replace_file_content',
  'multi_replace_file_content', 'sed_file', 'read_url_content', 'open_browser_url']);

const agy: Adapter = {
  id: 'agy',
  locate(env = process.env) {
    const file = findOnPath('agy.exe', env) ?? join(env.LOCALAPPDATA ?? '', 'agy/bin/agy.exe');
    return existsSync(file) ? { file, prefixArgs: [] } : null;
  },
  invocation: (r) => ({
    // Запрос идёт через stdin: у Windows предел командной строки 32 тысячи символов.
    args: ['--input-format', 'stream-json', '--output-format', 'stream-json', '--json-schema', r.schemaFile,
      '--mode', 'plan', '--sandbox', '--settings', AGY_SETTINGS,
      '--print-timeout', `${Math.ceil(r.timeoutMs / 1000)}s`, ...withModel(r)],
    stdin: JSON.stringify({ event: 'user', message: { content: r.prompt } }) + '\n',
  }),
  parser(root) {
    const state = emptyState();
    return jsonl(state, (e) => {
      if (e.conversation_id) state.sessionId = e.conversation_id;
      const s: Json = e.step_update ?? {};
      if (s.step_type === 'tool') {
        const p = toSnapshotPath(root, s.tool_info?.parameters?.Path);
        if (s.state === 'ACTIVE') state.activity = p ? `читает ${p}` : 'изучает проект';
        if (s.state === 'ERROR') state.deniedTools.push(String(s.tool_name));
        if (s.state === 'DONE') {
          if (AGY_FORBIDDEN.has(s.tool_name)) state.forbiddenTools.push(String(s.tool_name));
          else if (p && /^(read|view)_file$/.test(s.tool_name)) state.filesRead.add(p);
        }
      }
      if (e.event === 'result') {
        const r: Json = e.result ?? {};
        state.hasTerminalEvent = true;
        state.output = r.structured_output;
        const u = r.usage ?? {};
        state.usage = {
          inputTokens: (u.input_tokens ?? 0) + (u.cache_read_tokens ?? 0),
          outputTokens: u.output_tokens ?? 0,
          cachedTokens: u.cache_read_tokens ?? 0,
        };
        if (r.status !== 'SUCCESS') fail(state, r.error ?? r.status);
        else recovered(state);
      }
    });
  },
};

export const ADAPTERS: Record<ProviderId, Adapter> = { claude, codex, agy };

export type AttemptOutcome =
  | { ok: true; output: unknown }
  | { ok: false; kind: FailureKind; detail: string };

/**
 * Итог попытки. Код выхода 0 сам по себе ничего не значит: codex без песочницы
 * отвечал `{"findings":[]}` с кодом 0, не прочитав ни одного файла.
 */
export function settle(
  s: AttemptState,
  exit: { code: number | null; timedOut?: boolean; stopped?: boolean },
  requireReading = true,
): AttemptOutcome {
  const no = (kind: FailureKind, detail: string): AttemptOutcome => ({ ok: false, kind, detail });
  if (s.forbiddenTools.length) return no('FORBIDDEN_TOOL', `Использован запрещённый инструмент: ${s.forbiddenTools.join(', ')}`);
  if (s.failure) return no(s.failure.kind, s.failure.detail);
  if (!s.hasTerminalEvent) {
    if (exit.stopped) return no('STOPPED', 'Остановлено пользователем.');
    if (exit.timedOut) return no('TIMEOUT', 'Истекло время попытки.');
    return no('NO_RESULT', `Поток оборван, код выхода ${exit.code}.`);
  }
  if (s.output === undefined || s.output === null) return no('INVALID_OUTPUT', 'Нет ответа по схеме.');
  if (requireReading && s.filesRead.size === 0) {
    return no('NO_COVERAGE', 'Агент ответил, но не прочитал ни одного файла снимка.');
  }
  return { ok: true, output: s.output };
}
