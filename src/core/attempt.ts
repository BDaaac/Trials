import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import {
  appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Adapter, AttemptParser, Executable, Invocation } from './adapters.ts';

// Белый список: дочерний CLI не видит ключей API и переменных чужого агента,
// поэтому работает через уже выполненный вход пользователя.
const ENV_KEEP = [
  'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATH', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'USERNAME',
  'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY',
];

export function cleanEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const byUpper = new Map(Object.keys(source).map((k) => [k.toUpperCase(), k]));
  const out: NodeJS.ProcessEnv = {};
  for (const k of ENV_KEEP) {
    const real = byUpper.get(k.toUpperCase());
    if (real && source[real]) out[k] = source[real];
  }
  return out;
}

/** Завершает процесс вместе с потомками: у codex рабочий процесс — внук. */
export function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    const r = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    if (r.status === 0) return;
  }
  child.kill('SIGKILL');
}

export interface AttemptFiles {
  dir: string;
  stdout: string;
  stderr: string;
  exit: string;
  launch: string;
  /** Просьба сторожу остановиться. Чужой процесс по номеру не завершаем: номер мог достаться другой программе. */
  stop: string;
}

export interface Launch {
  file: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
}

export function attemptFiles(dir: string): AttemptFiles {
  return { dir, stdout: join(dir, 'stdout.jsonl'), stderr: join(dir, 'stderr.txt'), exit: join(dir, 'exit.json'), launch: join(dir, 'launch.json'), stop: join(dir, 'stop') };
}

export interface AttemptExit {
  code: number | null;
  timedOut: boolean;
  stopped: boolean;
  ms: number;
  /** Программа не запустилась. */
  error?: string;
}

export interface RunningAttempt {
  pid: number | undefined;
  parser: AttemptParser;
  done: Promise<AttemptExit>;
  stop(): void;
}

/** Дочитывает файл порциями и отдаёт целые строки. */
class LineTail {
  #fd: number;
  #pos = 0;
  #rest = '';
  #decoder = new StringDecoder('utf8');
  #buf = Buffer.alloc(64 * 1024);
  #onLine: (line: string) => void;

  constructor(path: string, onLine: (line: string) => void) {
    this.#fd = openSync(path, 'r');
    this.#onLine = onLine;
  }

  drain(): boolean {
    let any = false;
    while (this.#pos < fstatSync(this.#fd).size) {
      const n = readSync(this.#fd, this.#buf, 0, this.#buf.length, this.#pos);
      if (n === 0) break;
      any = true;
      this.#pos += n;
      const text = this.#decoder.write(this.#buf.subarray(0, n));
      const cut = text.lastIndexOf('\n');
      // Строка бывает в мегабайты: пока она не кончилась, только копим, не перебирая накопленное заново.
      if (cut >= 0) (this.#rest + text.slice(0, cut)).split('\n').forEach((l) => this.#onLine(l));
      this.#rest = cut >= 0 ? text.slice(cut + 1) : this.#rest + text;
    }
    return any;
  }

  close(): void {
    this.drain();
    if (this.#rest) this.#onLine(this.#rest);
    closeSync(this.#fd);
  }
}

export interface StartOptions {
  exe: Executable;
  invocation: Invocation;
  parser: AttemptParser;
  cwd: string;
  dir: string;
  timeoutMs: number;
  onProgress?: () => void;
  pollMs?: number;
}

const KEEPER = ['keeper.js', 'keeper.ts'].map((f) => join(import.meta.dirname, f)).find((f) => existsSync(f));

/** Запускает CLI через отсоединённого сторожа (см. keeper.ts) и читает растущий файл вывода. */
export function startAttempt(o: StartOptions): RunningAttempt {
  if (!KEEPER) throw new Error('В сборке нет keeper.js.');
  mkdirSync(o.dir, { recursive: true });
  const files = attemptFiles(o.dir);
  if (existsSync(files.stdout)) throw new Error(`Попытка уже запускалась: ${o.dir}`);
  const launch: Launch = { file: o.exe.file, args: [...o.exe.prefixArgs, ...o.invocation.args], cwd: o.cwd, timeoutMs: o.timeoutMs };
  writeFileSync(files.launch, JSON.stringify(launch));
  writeFileSync(join(o.dir, 'stdin.txt'), o.invocation.stdin ?? '');
  writeFileSync(files.stderr, '');
  writeFileSync(files.stdout, '', { flag: 'wx' });
  const t0 = Date.now();
  let stopped = false;

  // Причина падения самого сторожа нужна отдельно от вывода CLI.
  const log = openSync(join(o.dir, 'keeper.txt'), 'a');
  const child = spawn(process.execPath, [KEEPER, o.dir], {
    env: { ...cleanEnv(), ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
    detached: true, windowsHide: true, stdio: ['ignore', 'ignore', log],
  });
  closeSync(log);

  const tail = new LineTail(files.stdout, (l) => o.parser.push(l));
  const poll = setInterval(() => {
    if (tail.drain()) o.onProgress?.();
    if (o.parser.state.forbiddenTools.length) killTree(child);
  }, o.pollMs ?? 150);

  const done = new Promise<AttemptExit>((resolveDone, reject) => {
    const cleanup = () => {
      clearInterval(poll);
      tail.close();
    };
    child.once('error', (e) => {
      cleanup();
      reject(e);
    });
    child.once('exit', (code, signal) => {
      cleanup();
      if (code !== 0 && !stopped) appendFileSync(join(o.dir, 'keeper.txt'), `\nсторож завершился: код ${code}, сигнал ${signal}\n`);
      // Остановленный сторож не успевает записать исход или не знает, что его остановили: дописываем сами.
      const exit: AttemptExit = { code: null, timedOut: false, ms: Date.now() - t0, ...readExit(files.exit), stopped };
      writeFileSync(files.exit, JSON.stringify(exit));
      o.onProgress?.();
      if (exit.error) reject(new Error(exit.error));
      else resolveDone(exit);
    });
  });

  return {
    pid: child.pid,
    parser: o.parser,
    done,
    stop() {
      stopped = true;
      killTree(child);
    },
  };
}

function readExit(file: string): AttemptExit | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as AttemptExit;
  } catch {
    // Файла ещё нет или запись оборвалась вместе с питанием.
    return null;
  }
}

export interface Followed {
  parser: AttemptParser;
  /** Дочитывает то, что появилось с прошлого раза. last — больше ничего не появится. */
  read(last: boolean): AttemptExit | null;
}

/** Следит за прерванной попыткой по файлам. CLI не запускает и квоту не тратит. */
export function follow(adapter: Adapter, dir: string, snapshotDir: string, knownFiles: readonly string[]): Followed | null {
  const files = attemptFiles(dir);
  if (!existsSync(files.stdout)) return null;
  const parser = adapter.parser(snapshotDir, knownFiles);
  const tail = new LineTail(files.stdout, (l) => parser.push(l));
  let closed = false;
  return {
    parser,
    read(last) {
      // Сначала исход, потом вывод: исход пишется последним, значит к этому времени весь вывод уже в файле.
      const exit = readExit(files.exit);
      if (closed) return exit;
      if (exit || last) {
        tail.close();
        closed = true;
      } else tail.drain();
      return exit;
    },
  };
}

/** Состояние прерванной попытки, как оно сейчас лежит на диске. */
export function harvest(
  adapter: Adapter, dir: string, snapshotDir: string, knownFiles: readonly string[],
): { parser: AttemptParser; exit: AttemptExit | null } | null {
  const f = follow(adapter, dir, snapshotDir, knownFiles);
  return f && { parser: f.parser, exit: f.read(true) };
}
