import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADAPTERS, settle, type AttemptOutcome, type AttemptState } from './adapters.ts';
import { attemptFiles, follow, startAttempt } from './attempt.ts';
import type { ProviderId } from './events.ts';

export interface AskSpec {
  provider: ProviderId;
  /** Папка попытки. Всё, что ответил CLI, остаётся в ней. */
  dir: string;
  snapshotDir: string;
  files: readonly string[];
  prompt: string;
  schema: object;
  timeoutMs: number;
  model?: string;
  /** Ответ без чтения кода не принимается. */
  requireReading: boolean;
  onProgress: (s: AttemptState) => void;
}

export interface AskResult {
  outcome: AttemptOutcome;
  state: AttemptState | null;
}

/** Отдельно от движка, чтобы проверять ход дела без настоящих CLI и расхода квоты. */
export interface Agents {
  start(spec: AskSpec): { done: Promise<AskResult>; stop(): void };
  /** Подбирает ответ прерванной попытки. null — CLI так и не был запущен. signal останавливает уцелевший CLI. */
  recover(spec: AskSpec, signal?: AbortSignal): Promise<AskResult | null>;
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const liveAgents: Agents = {
  start(s) {
    const adapter = ADAPTERS[s.provider];
    const exe = adapter.locate();
    if (!exe) {
      const outcome: AttemptOutcome = { ok: false, kind: 'NOT_INSTALLED', detail: 'Программа не найдена.' };
      return { done: Promise.resolve({ outcome, state: null }), stop() {} };
    }
    mkdirSync(s.dir, { recursive: true });
    const schemaFile = join(s.dir, 'schema.json');
    writeFileSync(schemaFile, JSON.stringify(s.schema));
    writeFileSync(join(s.dir, 'prompt.md'), s.prompt);
    const parser = adapter.parser(s.snapshotDir, s.files);
    const run = startAttempt({
      exe, parser, dir: s.dir, cwd: s.snapshotDir, timeoutMs: s.timeoutMs, onProgress: () => s.onProgress(parser.state),
      invocation: adapter.invocation({
        prompt: s.prompt, snapshotDir: s.snapshotDir, schema: s.schema, schemaFile, sessionId: randomUUID(), timeoutMs: s.timeoutMs, model: s.model,
      }),
    });
    if (run.pid) writeFileSync(join(s.dir, 'pid'), String(run.pid));
    return {
      stop: () => run.stop(),
      done: run.done.then(
        (exit) => ({ outcome: settle(parser.state, exit, s.requireReading), state: parser.state }),
        (e: Error) => ({ outcome: { ok: false, kind: 'FAILED', detail: e.message }, state: parser.state }),
      ),
    };
  },

  async recover(s, signal) {
    const adapter = ADAPTERS[s.provider];
    const pidFile = join(s.dir, 'pid');
    const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0;
    const deadline = pid ? statSync(pidFile).mtimeMs + s.timeoutMs : 0;
    let stopBy = Infinity;
    const followed = follow(adapter, s.dir, s.snapshotDir, s.files);
    if (!followed) return null;
    const { state } = followed.parser;
    try {
      for (;;) {
        // Сначала процесс, потом файлы: сторож пишет исход до выхода, и он не потеряется между проверками.
        const running = !!pid && alive(pid) && Date.now() <= deadline;
        const exit = followed.read(!running);
        if (!signal?.aborted) s.onProgress(state);
        if (exit || state.hasTerminalEvent || (!running && state.failure)) {
          return { outcome: settle(state, exit ?? { code: null }, s.requireReading), state };
        }
        // CLI пережил перезапуск приложения: ждём его, а не платим второй раз.
        if (!running) {
          return { outcome: { ok: false, kind: 'INTERRUPTED', detail: 'Приложение закрылось раньше, чем пришёл ответ.' }, state };
        }
        if (signal?.aborted) {
          writeFileSync(attemptFiles(s.dir).stop, '');
          // Сторож не отвечает: скорее всего, его номер уже достался чужой программе.
          stopBy = Math.min(stopBy, Date.now() + 8000);
          if (Date.now() >= stopBy) return { outcome: { ok: false, kind: 'STOPPED', detail: 'Остановлено пользователем.' }, state };
        }
        await wait(500);
      }
    } finally {
      // Иначе открытый файл не даст удалить дело.
      followed.read(true);
    }
  },
};
