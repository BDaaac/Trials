import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { cleanEnv } from './attempt.ts';

const MAX_FILE = 1024 * 1024;
const MAX_TOTAL = 200 * 1024 * 1024;
/** Сколько содержимого просим у git за один запуск: двоичные файлы большого проекта в память разом не помещаются. */
const BLOB_BATCH = 64 * 1024 * 1024;

export class GitError extends Error {}

/**
 * Git чужого репозитория — потенциально исполняемый код: хуки, fsmonitor, фильтры, pager.
 * Отключаем их и читаем только объекты, рабочую папку не меняем.
 */
function git(repo: string, args: string[], input?: string, okCodes: readonly number[] = [0], extraEnv: NodeJS.ProcessEnv = {}): Buffer {
  const r = spawnSync('git', [
    '-c', 'core.hooksPath=NUL', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false',
    '-c', 'diff.external=', '-c', 'protocol.allow=never', '--no-pager', '-C', repo, ...args,
  ], {
    env: { ...cleanEnv(), GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...extraEnv },
    input, maxBuffer: 2 * MAX_TOTAL, windowsHide: true, timeout: 120_000,
  });
  if (r.error) throw new GitError(r.error.message);
  if (!okCodes.includes(r.status ?? -1)) throw new GitError(r.stderr.toString('utf8').trim().slice(0, 500) || `git ${args[0]}: код ${r.status}`);
  return r.stdout;
}

const text = (b: Buffer) => b.toString('utf8').trim();
const zlist = (b: Buffer) => b.toString('utf8').split('\0').filter(Boolean);

export interface RepoInfo {
  root: string;
  name: string;
  head: string;
  branch: string | null;
  branches: string[];
  /** Файлы, изменённые и ещё не сохранённые в Git. */
  dirty: string[];
}

export function inspectRepo(path: string): RepoInfo {
  const root = resolve(text(git(path, ['rev-parse', '--show-toplevel'])));
  const head = text(git(root, ['rev-parse', '--verify', 'HEAD^{commit}']));
  const branch = text(git(root, ['branch', '--show-current'])) || null;
  const branches = text(git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads']))
    .split('\n').filter(Boolean);
  return { root, name: root.split(sep).pop()!, head, branch, branches, dirty: dirtyFiles(root) };
}

/**
 * Фильтры clean/smudge из .git/config исполняются при сравнении файлов. Гасим каждый по имени.
 * Имена передаём через окружение: `-c имя=значение` git делит по первому «=», а «=» бывает и в самом имени.
 */
function withoutFilters(root: string): NodeJS.ProcessEnv {
  let names: string[] = [];
  try {
    names = zlist(git(root, ['config', '--name-only', '-z', '--get-regexp', '^filter\\.']));
  } catch {
    // Код 1 означает, что фильтров нет.
  }
  const drivers = new Set(names.map((n) => n.slice('filter.'.length, n.lastIndexOf('.'))));
  if ([...drivers].some((d) => d.includes('\ufffd'))) throw new GitError('В настройках репозитория фильтр с нечитаемым именем. Открывать такой репозиторий небезопасно.');
  const off = [...drivers].flatMap((d) => [...['clean', 'smudge', 'process'].map((k) => [`filter.${d}.${k}`, '']), [`filter.${d}.required`, 'false']]);
  return Object.fromEntries([['GIT_CONFIG_COUNT', String(off.length)],
    ...off.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])]);
}

function dirtyFiles(root: string): string[] {
  // Внутрь подмодуля не заходим: у него свой .git/config, и его фильтры мы не погасили.
  const changed = zlist(git(root, ['diff', '--name-only', '--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', '-z', 'HEAD', '--'], undefined, [0], withoutFilters(root)));
  const untracked = zlist(git(root, ['ls-files', '--others', '--exclude-standard', '-z']));
  return [...new Set([...changed, ...untracked])].sort();
}

// Не покидают компьютер: ни в снимок для агентов, ни в песочницу.
const PRIVATE = [
  /(^|\/)\.env([._-](?!example$|sample$|template$)[^/]*)?$/i,
  /(^|\/)(\.envrc|\.dev\.vars|[^/]+\.env)$/i,
  /\.tfvars(\.json)?$/i,
  // Папка secrets: всё, кроме исходного кода.
  /(^|\/)\.?secrets?\/(?!.*\.(py|[cm]?[jt]sx?|go|rs|java|kt|rb|cs|php|c|h|cpp)$)/i,
  /\.(pem|key|pfx|p12|jks|keystore|kdbx|ppk)$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)$/i,
  /(^|\/)(\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.htpasswd)$/i,
  /(^|\/)(credentials|secrets?)(\.[^/]*)?$/i,
  /(^|\/)(service-account|client_secret)[^/]*\.json$/i,
  /\.tfstate(\.backup)?$/i,
  /(^|\/)\.(aws|ssh|gnupg|azure|kube)\//i,
];
// Инструкции для агентов внутри проверяемого проекта — данные, а не приказы нашим агентам.
const AGENT_INSTRUCTIONS = /(^|\/)((CLAUDE|AGENTS?|GEMINI)(\.[^/]*)?\.md|copilot-instructions\.md|\.(cursor|windsurf|cline)rules)$|(^|\/)([._]agents?|\.(claude|codex|gemini|cursor|antigravity|windsurf))\//i;

export type ExclusionReason = 'private' | 'agent-instructions' | 'too-large' | 'link' | 'submodule' | 'unsafe-path' | 'binary' | 'lfs';

export interface Snapshot {
  dir: string;
  baseSha: string;
  /** Отпечаток содержимого: отличает снимок с незафиксированными правками. */
  digest: string;
  files: string[];
  excluded: { path: string; reason: ExclusionReason }[];
  /** Незафиксированные файлы на момент снимка, если их просили учесть. */
  dirty?: string[];
}

/** Личный путь пишет человек: с любыми чертами и в любом регистре. */
export function coveredBy(path: string, privatePath: string): boolean {
  const e = privatePath.trim().replaceAll('\\', '/').replace(/^(\.?\/)+/, '').replace(/\/+$/, '').toLowerCase();
  const p = path.toLowerCase();
  return e !== '' && (p === e || p.startsWith(`${e}/`));
}

function pathProblem(p: string, extraPrivate: readonly string[]): ExclusionReason | null {
  const parts = p.split('/');
  if (parts.some((x) => x === '' || x === '.' || x === '..' || /^\.git$/i.test(x) || /[<>:"|?*\\\x00-\x1f]|[. ]$/.test(x)
    || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x))) return 'unsafe-path';
  if (PRIVATE.some((r) => r.test(p)) || extraPrivate.some((e) => coveredBy(p, e))) return 'private';
  if (AGENT_INSTRUCTIONS.test(p)) return 'agent-instructions';
  return null;
}

function contentProblem(b: Buffer): ExclusionReason | null {
  if (b.length > MAX_FILE) return 'too-large';
  if (b.subarray(0, 60).toString('latin1').startsWith('version https://git-lfs')) return 'lfs';
  return b.subarray(0, 8000).includes(0) ? 'binary' : null;
}

/** autocrlf на Windows меняет переводы строк на диске. Возвращаем вид, в котором файл хранится в Git. */
function sameNewlines(disk: Buffer, stored: Buffer | undefined): Buffer {
  if (!stored || stored.includes('\r\n') || !disk.includes('\r\n') || disk.includes(0)) return disk;
  return Buffer.from(disk.toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
}

/** Отдаёт объекты порциями. Буфер порции общий: что нужно надолго, копирует получатель. */
function eachBlob(root: string, sizes: ReadonlyMap<string, number>, take: (sha: string, data: Buffer) => void): void {
  let batch: string[] = [];
  let bytes = 0;
  const flush = () => {
    if (!batch.length) return;
    const raw = git(root, ['cat-file', '--batch'], batch.join('\n') + '\n');
    let pos = 0;
    for (const sha of batch) {
      const nl = raw.indexOf(0x0a, pos);
      const [, type, size] = raw.subarray(pos, nl).toString('latin1').split(' ');
      if (type !== 'blob') throw new GitError(`Объект ${sha} недоступен локально`);
      const start = nl + 1;
      take(sha, raw.subarray(start, start + Number(size)));
      pos = start + Number(size) + 1;
    }
    batch = [];
    bytes = 0;
  };
  for (const [sha, size] of sizes) {
    if (bytes + size > BLOB_BATCH) flush();
    batch.push(sha);
    bytes += size;
  }
  flush();
}

export interface SnapshotOptions {
  repo: string;
  ref: string;
  dest: string;
  includeDirty?: boolean;
  privatePaths?: readonly string[];
}

type Source = Omit<SnapshotOptions, 'dest'>;
type Gathered = Omit<Snapshot, 'dir' | 'digest' | 'files'> & { files: Map<string, Buffer> };

/** Собирает содержимое снимка в памяти. На диск ничего не пишет. */
function gather(o: Source): Gathered {
  const root = resolve(o.repo);
  const extra = o.privatePaths ?? [];
  const baseSha = text(git(root, ['rev-parse', '--verify', '--end-of-options', `${o.ref}^{commit}`]));
  const excluded: Snapshot['excluded'] = [];
  const stored = new Map<string, { sha: string; size: number }>();
  const edited = new Map<string, Buffer>();

  for (const row of zlist(git(root, ['ls-tree', '-r', '-l', '-z', '--full-tree', baseSha]))) {
    const tab = row.indexOf('\t');
    const path = row.slice(tab + 1);
    const [mode, , sha, size] = row.slice(0, tab).split(/\s+/);
    const problem = pathProblem(path, extra)
      ?? (mode === '160000' ? 'submodule' : mode === '120000' ? 'link' : Number(size) > MAX_FILE ? 'too-large' : null);
    if (problem) excluded.push({ path, reason: problem });
    else stored.set(path, { sha: sha!, size: Number(size) });
  }

  const dirty = o.includeDirty ? dirtyFiles(root) : undefined;
  if (dirty) {
    const realRoot = realpathSync.native(root);
    // Ссылка может стоять на любой папке по пути к файлу, поэтому сверяем настоящий адрес целиком.
    const inPlace = (path: string, abs: string) => realpathSync.native(abs).toLowerCase() === join(realRoot, path).toLowerCase();
    for (const path of dirty) {
      const abs = join(root, path);
      const st = lstatSync(abs, { throwIfNoEntry: false });
      const problem = pathProblem(path, extra) ?? (st && (!st.isFile() || !inPlace(path, abs)) ? 'link' : st && st.size > MAX_FILE ? 'too-large' : null);
      if (!st || problem) stored.delete(path);
      if (problem) excluded.push({ path, reason: problem });
      else if (st) edited.set(path, readFileSync(abs));
    }
  }

  // В Windows Util.py и util.py — один файл. Судить один вместо другого нельзя, исключаем оба.
  const paths = [...new Set([...stored.keys(), ...edited.keys()])];
  const seen = new Map<string, number>();
  const folders = new Set<string>();
  for (const p of paths) {
    const low = p.toLowerCase();
    seen.set(low, (seen.get(low) ?? 0) + 1);
    for (let i = low.lastIndexOf('/'); i > 0 && !folders.has(low.slice(0, i)); i = low.lastIndexOf('/', i - 1)) folders.add(low.slice(0, i));
  }
  const clash = (p: string) => seen.get(p.toLowerCase()) !== 1 || folders.has(p.toLowerCase());
  for (const p of paths.filter(clash)) {
    stored.delete(p);
    edited.delete(p);
    excluded.push({ path: p, reason: 'unsafe-path' });
  }

  let total = 0;
  const grow = (n: number) => {
    // Сужение области не помогло бы: снимок всегда берёт проект целиком.
    if ((total += n) > MAX_TOTAL) throw new Error('Снимок больше 200 МБ. Скройте ненужные папки в поле «Не показывать участникам».');
  };
  // Негодное по содержимому отбрасываем сразу, пока читаем: иначе картинки проекта лежат в памяти вместе с кодом.
  const blobs = new Map<string, Buffer | ExclusionReason>();
  const editedShas = new Set([...edited.keys()].flatMap((p) => stored.get(p)?.sha ?? []));
  eachBlob(root, new Map([...stored.values()].map((b) => [b.sha, b.size])), (sha, data) => {
    const problem = editedShas.has(sha) ? null : contentProblem(data);
    blobs.set(sha, problem ?? Buffer.from(data));
    if (!problem && !editedShas.has(sha)) grow(data.length);
  });

  const files = new Map<string, Buffer>();
  total = 0;
  for (const path of paths.filter((p) => stored.has(p) || edited.has(p)).sort()) {
    const blob = blobs.get(stored.get(path)?.sha ?? '');
    const disk = edited.get(path);
    const data = disk ? sameNewlines(disk, Buffer.isBuffer(blob) ? blob : undefined) : blob!;
    const problem = Buffer.isBuffer(data) ? contentProblem(data) : data;
    if (problem) {
      excluded.push({ path, reason: problem });
      continue;
    }
    grow(data.length);
    files.set(path, data as Buffer);
  }
  return { baseSha, files, excluded, ...(dirty ? { dirty } : {}) };
}

/** Что войдёт в снимок. Для экрана нового дела: файлы не копируются. */
export function planSnapshot(o: Source): Omit<Snapshot, 'dir' | 'digest'> & { bytes: number } {
  const { files, ...rest } = gather(o);
  return { ...rest, files: [...files.keys()], bytes: [...files.values()].reduce((n, b) => n + b.length, 0) };
}

export function createSnapshot(o: SnapshotOptions): Snapshot {
  if (existsSync(o.dest)) throw new Error(`Папка снимка уже существует: ${o.dest}`);
  const { files, ...rest } = gather(o);
  const hash = createHash('sha256');
  const made = new Set<string>();
  for (const [path, data] of files) {
    const target = join(o.dest, path);
    const folder = dirname(target);
    if (!made.has(folder)) {
      mkdirSync(folder, { recursive: true });
      made.add(folder);
    }
    writeFileSync(target, data);
    hash.update(path).update('\0').update(String(data.length)).update('\0').update(data);
  }
  return { dir: o.dest, digest: hash.digest('hex'), files: [...files.keys()], ...rest };
}

export type Scope = { kind: 'project' } | { kind: 'changes'; against: string } | { kind: 'folder'; path: string };

/** Какие файлы снимка проверять. Остальные агент может читать как контекст. */
export function filesInScope(repo: string, s: Pick<Snapshot, 'baseSha' | 'files' | 'dirty'>, scope: Scope, includeDirty = false): string[] {
  if (scope.kind === 'project') return s.files;
  if (scope.kind === 'folder') {
    const prefix = scope.path.replaceAll('\\', '/').replace(/^\.?\//, '').replace(/\/*$/, '/');
    return prefix === '/' ? s.files : s.files.filter((f) => f.startsWith(prefix));
  }
  const base = text(git(repo, ['merge-base', '--end-of-options', scope.against, s.baseSha]));
  const changed = new Set(zlist(git(repo, ['diff', '--name-only', '--no-ext-diff', '--no-textconv', '-z', base, s.baseSha, '--'])));
  if (includeDirty) (s.dirty ?? dirtyFiles(repo)).forEach((f) => changed.add(f));
  return s.files.filter((f) => changed.has(f));
}

/** Текст изменений для агентов. Исключённые файлы в него не попадают. */
export function scopeDiff(repo: string, s: Snapshot, against: string, files: readonly string[], includeDirty: boolean, limit = 60_000): string {
  const base = text(git(repo, ['merge-base', '--end-of-options', against, s.baseSha]));
  const env = withoutFilters(repo);
  let out = '';
  // Командная строка Windows короче 32 тысяч знаков: длинный список файлов отдаём частями, пока не наберётся предел.
  for (let i = 0; i < files.length && out.length <= limit; ) {
    const part: string[] = [];
    for (let len = 0; i < files.length && (!part.length || len + files[i]!.length < 24_000); len += files[i++]!.length + 3) part.push(files[i]!);
    // Имя вида [id].ts — это имя, а не шаблон: иначе в текст попадут и чужие файлы.
    out += git(repo, ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', '--no-color', base,
      ...(includeDirty ? [] : [s.baseSha]), '--', ...part], undefined, [0], env).toString('utf8');
  }
  return out.length > limit ? `${out.slice(0, limit)}\n… изменения обрезаны, остальное смотри в файлах` : out;
}

/**
 * Ревизия, с которой сверяем исправление перед вердиктом. Ветка могла уйти вперёд, но если файлы исправления
 * в ней те же, что в снимке, дело не устарело: возвращаем прежнюю ревизию.
 */
export function currentBase(repo: string, ref: string, baseSha: string, files: ReadonlyMap<string, Buffer>, touched: readonly string[]): string {
  const now = text(git(repo, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]));
  if (now === baseSha) return baseSha;
  const same = (f: string) => {
    const [mode, , sha] = text(git(repo, ['ls-tree', '--full-tree', now, '--', f])).split(/\s+/);
    let equal = false;
    if (mode) eachBlob(repo, new Map([[sha!, 0]]), (_, data) => { equal = data.equals(files.get(f)!); });
    return equal;
  };
  return touched.every(same) ? baseSha : now;
}

/** Собирает .patch и убеждается, что он ложится на чистую копию. */
export function makePatch(before: ReadonlyMap<string, Buffer>, after: ReadonlyMap<string, Buffer>, touched: readonly string[]): { diff: string } | { error: string } {
  const dir = mkdtempSync(join(tmpdir(), 'court-patch-'));
  try {
    for (const [side, files] of [['a', before], ['b', after]] as const) {
      for (const f of touched) {
        const p = join(dir, side, f);
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, files.get(f)!);
      }
    }
    const diff = git(dir, ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-prefix', '--no-ext-diff', '--no-textconv', '--no-color', 'a', 'b'], undefined, [0, 1])
      .toString('utf8');
    if (!diff.trim()) return { error: 'Исправление ничего не меняет.' };
    git(join(dir, 'a'), ['-c', 'core.autocrlf=false', 'apply', '--check', '--unsafe-paths', '-p1', '-'], diff);
    return { diff };
  } catch (e) {
    return { error: `Исправление не удалось оформить: ${(e as Error).message}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
