import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { cleanEnv } from './attempt.ts';
import { packTar, unpackTar } from './tar.ts';

const LOG_LIMIT = 8 * 1024 * 1024;
const OUT_LIMIT = 32 * 1024 * 1024;
const LABEL = 'com.thecourt';
const squeeze = promisify(gzip);

export const BASE_IMAGES = {
  python: 'python:3.12-slim-bookworm',
  node: 'node:24-bookworm-slim',
} as const;
export type Runtime = keyof typeof BASE_IMAGES;

export interface DockerResult {
  code: number | null;
  stdout: Buffer;
  stderr: Buffer;
  /** Причина, по которой мы сами прервали процесс. */
  cut: 'timeout' | 'output' | 'stop' | null;
}

export interface SandboxRun {
  image: string;
  files: ReadonlyMap<string, Buffer>;
  argv: string[];
  timeoutSec: number;
  /** Идёт в имя контейнера и метку. */
  runId: string;
  signal?: AbortSignal;
}

export interface SandboxResult {
  /** Почему прогон нельзя считать выполненным, либо null. */
  trouble: 'NO_SANDBOX' | 'SETUP_ERROR' | 'TIMEOUT' | 'OOM' | 'OUTPUT_LIMIT' | null;
  detail: string;
  code: number | null;
  log: string;
  out: Map<string, Buffer>;
  ms: number;
}

export type SandboxStatus =
  | { ok: true; version: string }
  | { ok: false; reason: 'NO_DOCKER' | 'DAEMON_OFF' | 'REMOTE_DAEMON' | 'NOT_LINUX' | 'OUTDATED'; detail: string };

const OUT_FILES = new Set(['status', 'report.xml', 'report.json']);

// Скрипт внутри контейнера: снимок приходит в stdin, отчёт уходит в stdout, журнал теста — в stderr.
const ENTRY = [
  'tar -xzf - -C /work || exit 126',
  // Ссылка на каждый пакет, а не на всю папку: Vite, Vitest и Babel пишут временное прямо в node_modules, а образ только для чтения.
  'if [ -d /var/tmp/deps/node_modules ] && [ ! -e /work/node_modules ]; then mkdir /work/node_modules && find /var/tmp/deps/node_modules -mindepth 1 -maxdepth 1 -exec ln -s -t /work/node_modules {} +; fi',
  't=$1; shift',
  'timeout -k 2 "$t" "$@" </dev/null >&2',
  'echo $? > /out/status',
  'tar -cf - -C /out .',
].join('\n');

const semver = (v: string) => v.split('.').map(Number);
const older = (a: string, b: string) => {
  const [x, y] = [semver(a), semver(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
};

export class Sandbox {
  #configDir: string;
  #instance: string;
  #host: string | null = null;

  constructor(configDir: string, instance: string) {
    mkdirSync(configDir, { recursive: true });
    this.#configDir = configDir;
    this.#instance = instance;
  }

  /** Своя пустая DOCKER_CONFIG: иначе docker подставит в контейнер прокси пользователя вместе с паролем. */
  #docker(args: string[], o: { input?: Buffer; timeoutMs?: number; ownConfig?: boolean; signal?: AbortSignal | undefined } = {}): Promise<DockerResult> {
    const own = o.ownConfig ?? true;
    const env = { ...cleanEnv(), ...(own ? { DOCKER_CONFIG: this.#configDir } : {}) };
    const full = own && this.#host ? ['--host', this.#host, ...args] : args;
    return new Promise((resolve) => {
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn('docker', full, { env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) {
        // Слишком длинную команду Node отвергает исключением, а не событием error. Это сбой запуска, а не всего дела.
        resolve({ code: null, stdout: Buffer.alloc(0), stderr: Buffer.from((e as Error).message), cut: null });
        return;
      }
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let outSize = 0;
      let errSize = 0;
      let cut: DockerResult['cut'] = null;
      const abort = (why: 'timeout' | 'output' | 'stop') => {
        cut ??= why;
        child.kill();
      };
      const timer = setTimeout(() => abort('timeout'), o.timeoutMs ?? 20_000);
      const onStop = () => abort('stop');
      if (o.signal?.aborted) onStop();
      o.signal?.addEventListener('abort', onStop);
      child.stdout.on('data', (b: Buffer) => ((outSize += b.length) > OUT_LIMIT ? abort('output') : out.push(b)));
      child.stderr.on('data', (b: Buffer) => ((errSize += b.length) > LOG_LIMIT ? abort('output') : err.push(b)));
      // Контейнер может выйти раньше, чем примет весь снимок. Причину даст код выхода.
      child.stdin.on('error', () => {});
      child.stdin.end(o.input);
      let settled = false;
      const finish = (code: number | null, extra = '') => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        o.signal?.removeEventListener('abort', onStop);
        if (extra) err.push(Buffer.from(extra));
        resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err), cut });
      };
      child.once('error', (e) => finish(null, e.message));
      child.once('close', (code) => finish(code));
    });
  }

  async status(): Promise<SandboxStatus> {
    const ctx = await this.#docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], { ownConfig: false });
    if (ctx.code === null) return { ok: false, reason: 'NO_DOCKER', detail: 'Docker не установлен.' };
    const host = ctx.stdout.toString('utf8').trim();
    if (!host.startsWith('npipe:////./pipe/')) {
      return { ok: false, reason: 'REMOTE_DAEMON', detail: 'Docker настроен на другой компьютер. Нужен локальный.' };
    }
    this.#host = host;
    const v = await this.#docker(['version', '--format', '{{.Server.Version}}|{{.Server.Os}}|{{.Server.Platform.Name}}'], { timeoutMs: 8000 });
    if (v.code !== 0) return { ok: false, reason: 'DAEMON_OFF', detail: 'Docker установлен, но не запущен.' };
    const [version = '', os, platform = ''] = v.stdout.toString('utf8').trim().split('|');
    if (os !== 'linux') return { ok: false, reason: 'NOT_LINUX', detail: 'Переключите Docker на Linux-контейнеры.' };
    const desktop = /Docker Desktop (\d+\.\d+\.\d+)/.exec(platform)?.[1];
    if (desktop && older(desktop, '4.44.3')) {
      return { ok: false, reason: 'OUTDATED', detail: `Docker Desktop ${desktop} уязвим (CVE-2025-9074). Нужен 4.44.3 или новее.` };
    }
    return { ok: true, version };
  }

  async imageId(ref: string): Promise<string | null> {
    const r = await this.#docker(['image', 'inspect', '--format', '{{.Id}}', ref]);
    return r.code === 0 ? r.stdout.toString('utf8').trim() : null;
  }

  async pullBase(runtime: Runtime, signal?: AbortSignal): Promise<string | null> {
    await this.#docker(['pull', '--quiet', BASE_IMAGES[runtime]], { timeoutMs: 600_000, signal });
    return this.imageId(BASE_IMAGES[runtime]);
  }

  #limits(runId: string, network: 'none' | 'bridge', ttlSec: number): string[] {
    return [
      '--interactive', '--pull', 'never', '--name', `court-${runId}`,
      '--label', `${LABEL}.managed=1`, '--label', `${LABEL}.instance=${this.#instance}`,
      '--label', `${LABEL}.expires=${Math.ceil(Date.now() / 1000) + ttlSec}`,
      '--network', network, '--user', '10001:10001', '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges=true', '--security-opt', 'seccomp=builtin',
      '--pids-limit', '256', '--memory', '3g', '--memory-swap', '3g', '--cpus', '2', '--shm-size', '64m',
      '--ulimit', 'core=0:0', '--ulimit', 'nofile=4096:4096', '--ipc', 'private', '--cgroupns', 'private',
      '--init', '--no-healthcheck', '--restart', 'no', '--stop-timeout', '2', '--log-driver', 'none',
      '--hostname', 'court',
      ...['HOME=/tmp', 'TMPDIR=/tmp', 'CI=1', 'TZ=UTC', 'LANG=C.UTF-8', 'PYTHONHASHSEED=0',
        'PYTHONDONTWRITEBYTECODE=1', 'PYTHONPATH=/var/tmp/deps/py', 'PYTHONUNBUFFERED=1', 'NO_COLOR=1'].flatMap((e) => ['--env', e]),
    ];
  }

  async run(r: SandboxRun): Promise<SandboxResult> {
    const t0 = Date.now();
    const done = (trouble: SandboxResult['trouble'], detail: string, x: Partial<SandboxResult> = {}): SandboxResult =>
      ({ trouble, detail, code: null, log: '', out: new Map(), ms: Date.now() - t0, ...x });

    const tmpfs = (path: string, size: string, exec: string) =>
      ['--tmpfs', `${path}:rw,${exec},nosuid,nodev,size=${size},mode=0700,uid=10001,gid=10001`];
    // Docker на Windows принимает stdin со скоростью около 8 МБ/с, поэтому снимок сжимаем. Идёт параллельно с созданием контейнера.
    const input = squeeze(packTar(r.files), { level: 1 });
    const created = await this.#docker(['create', ...this.#limits(r.runId, 'none', r.timeoutSec + 120), '--read-only',
      ...tmpfs('/work', '1g', 'exec'), ...tmpfs('/tmp', '256m', 'exec'), ...tmpfs('/out', '32m', 'noexec'),
      '--workdir', '/work', '--entrypoint', '/bin/sh', r.image, '-c', ENTRY, 'court', String(r.timeoutSec), ...r.argv]);
    const id = created.stdout.toString('utf8').trim();
    if (created.code !== 0 || !/^[0-9a-f]{64}$/.test(id)) {
      return done('NO_SANDBOX', `Контейнер не создан: ${created.stderr.toString('utf8').slice(0, 300)}`);
    }
    try {
      const broken = await this.#policyProblem(id);
      if (broken) return done('NO_SANDBOX', `Политика изоляции не применилась: ${broken}`);

      const ran = await this.#docker(['start', '--attach', '--interactive', id],
        { input: await input, timeoutMs: (r.timeoutSec + 15) * 1000, signal: r.signal });
      const log = ran.stderr.toString('utf8');
      if (ran.cut === 'stop') return done('SETUP_ERROR', 'Опыт остановлен.', { log });
      if (ran.cut === 'timeout') return done('TIMEOUT', 'Контейнер не ответил вовремя.', { log });
      if (ran.cut === 'output') return done('OUTPUT_LIMIT', 'Тест вывел слишком много данных.', { log });

      const st = await this.#docker(['inspect', '--format', '{{.State.OOMKilled}}', id]);
      if (st.stdout.toString('utf8').trim() === 'true') return done('OOM', 'Не хватило памяти.', { log });

      const out = unpackTar(ran.stdout, OUT_FILES);
      const status = out.get('status');
      if (ran.code !== 0 || !status) return done('SETUP_ERROR', `Среда не запустилась, код ${ran.code}.`, { log });
      const code = Number(status.toString('latin1').trim());
      if (code === 124 || code === 137) return done('TIMEOUT', `Тест не уложился в ${r.timeoutSec} с.`, { log, code });
      if (code === 126 || code === 127) return done('SETUP_ERROR', 'Команда теста не найдена.', { log, code });
      return done(null, '', { log, code, out });
    } finally {
      // Завершение docker.exe не останавливает контейнер, убираем его по id.
      await this.#docker(['rm', '--force', '--volumes', id]);
    }
  }

  async #policyProblem(id: string): Promise<string | null> {
    const r = await this.#docker(['inspect', '--format', '{{json .HostConfig}}', id]);
    if (r.code !== 0) return 'нет ответа docker inspect';
    const h = JSON.parse(r.stdout.toString('utf8'));
    if (h.NetworkMode !== 'none') return `сеть ${h.NetworkMode}`;
    if (!h.ReadonlyRootfs) return 'корень доступен на запись';
    if (h.Privileged) return 'привилегированный режим';
    if (!h.CapDrop?.some((c: string) => c.toUpperCase() === 'ALL')) return 'не сняты capabilities';
    if (h.Binds?.length || h.Mounts?.length) return 'подключены папки компьютера';
    return null;
  }

  /**
   * Образ с зависимостями. Единственный шаг с сетью: контейнер видит только манифесты,
   * установочные скрипты пакетов отключены.
   */
  async prepareDeps(runtime: Runtime, manifests: ReadonlyMap<string, Buffer>, argv: string[], runId: string, signal?: AbortSignal): Promise<
    { image: string; cached: boolean } | { error: string }> {
    const base = await this.imageId(BASE_IMAGES[runtime]);
    if (!base) {
      // Молчащий Docker и отсутствие образа отсюда выглядят одинаково: спрашиваем прямо.
      const s = await this.status();
      return { error: s.ok ? `Нет образа ${BASE_IMAGES[runtime]}.` : s.detail };
    }
    const h = createHash('sha256').update('v1\0').update(base).update(JSON.stringify(argv));
    for (const k of [...manifests.keys()].sort()) h.update(k).update('\0').update(manifests.get(k)!);
    const tag = `thecourt/deps:${h.digest('hex').slice(0, 32)}`;
    const hit = await this.imageId(tag);
    if (hit) return { image: hit, cached: true };

    // /tmp при запуске тестов закрыт tmpfs, поэтому зависимости живут в /var/tmp.
    const script = 'mkdir -p /var/tmp/deps && tar -xf - -C /var/tmp/deps && cd /var/tmp/deps && exec "$@" </dev/null >&2';
    const created = await this.#docker(['create', ...this.#limits(runId, 'bridge', 900), '--workdir', '/var/tmp',
      '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=1g,mode=1777',
      '--entrypoint', '/bin/sh', base, '-c', script, 'court', ...argv]);
    const id = created.stdout.toString('utf8').trim();
    if (created.code !== 0) return { error: created.stderr.toString('utf8').slice(0, 300) };
    try {
      const ran = await this.#docker(['start', '--attach', '--interactive', id], { input: packTar(manifests), timeoutMs: 600_000, signal });
      if (ran.code !== 0) return { error: ran.stderr.toString('utf8').trim().split('\n').slice(-4).map((l) => l.slice(0, 200)).join('\n') };
      const c = await this.#docker(['commit', '--change', 'WORKDIR /work', id, tag], { timeoutMs: 120_000 });
      const image = c.code === 0 ? await this.imageId(tag) : null;
      return image ? { image, cached: false } : { error: 'Не удалось сохранить образ с зависимостями.' };
    } finally {
      await this.#docker(['rm', '--force', '--volumes', id]);
    }
  }

  /** Удаляет контейнеры, которые остались после аварийного завершения этой же установки. */
  async sweep(all = false): Promise<number> {
    const r = await this.#docker(['ps', '--all', '--no-trunc', '--format', `{{.ID}}|{{.Label "${LABEL}.expires"}}`,
      '--filter', `label=${LABEL}.managed=1`, '--filter', `label=${LABEL}.instance=${this.#instance}`]);
    const now = Date.now() / 1000;
    const dead = r.stdout.toString('utf8').split('\n').map((l) => l.trim().split('|'))
      .filter(([id, exp]) => id && (all || Number(exp) < now)).map(([id]) => id!);
    if (dead.length) await this.#docker(['rm', '--force', '--volumes', ...dead]);
    return dead.length;
  }
}
