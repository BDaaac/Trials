// Состояние подключений. Спрашиваем только сами CLI: файлы с токенами приложение не открывает.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { isModelId, type ProviderInfo } from '../shared/api.ts';
import { ADAPTERS, VERIFIED_VERSIONS, type Executable } from './adapters.ts';
import { cleanEnv, killTree } from './attempt.ts';
import { PROVIDERS, type ProviderId } from './events.ts';

type Quota = ProviderInfo['quota'];

interface Out {
  code: number | null;
  text: string;
}

function call(exe: Executable, args: string[], timeoutMs = 15_000, talk?: (line: string, send: (o: object) => void) => boolean, hello: object[] = []): Promise<Out> {
  return new Promise((resolve) => {
    const child = spawn(exe.file, [...exe.prefixArgs, ...args], {
      cwd: tmpdir(), env: cleanEnv(), windowsHide: true, stdio: [talk ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    let text = '';
    let rest = '';
    let over = false;
    const finish = (code: number | null) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      resolve({ code, text: text.slice(0, 200_000) });
    };
    const timer = setTimeout(() => {
      killTree(child);
      finish(null);
    }, timeoutMs);
    const send = (o: object) => void child.stdin?.write(JSON.stringify(o) + '\n');
    child.stdin?.on('error', () => {});
    child.stdout!.on('data', (b: Buffer) => {
      text += b;
      if (!talk) return;
      const lines = (rest + b).split('\n');
      rest = lines.pop()!;
      if (lines.some((l) => talk(l, send))) {
        killTree(child);
        finish(0);
      }
    });
    child.stderr!.on('data', (b: Buffer) => (text += b));
    child.once('error', () => finish(null));
    child.once('close', finish);
    hello.forEach(send);
  });
}

const unix = (s: unknown) => (typeof s === 'number' ? new Date(s * 1000).toISOString() : null);
const json = (s: string): any => {
  try {
    return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
};

interface Account {
  loggedIn: boolean | null;
  quota: Quota;
  models?: ProviderInfo['models'];
}

/** Списка claude не отдаёт. Короткие имена он сам переводит в последнюю версию. */
const CLAUDE_MODELS = ['fable', 'opus', 'sonnet', 'haiku'].map((id) => ({ id, name: `Claude ${id[0]!.toUpperCase()}${id.slice(1)}` }));

/**
 * «код<TAB>Название» построчно. Claude из списка agy не берём: спорили бы две одинаковые модели.
 * Оркестраторы сами раздают работу другим агентам, с нашими запретами их не проверяли.
 */
export const agyModels = (text: string): ProviderInfo['models'] => text.split(/\r?\n/).flatMap((l) => {
  const [id, name] = l.split('\t').map((s) => s.trim());
  return id && name && isModelId(id) && id.startsWith('gemini-') && !id.includes('orchestrator') ? [{ id, name }] : [];
});

const ACCOUNT: Record<ProviderId, (exe: Executable) => Promise<Account>> = {
  async claude(exe) {
    // Лимиты claude сообщает только во время работы, их запоминает служба дел.
    const r = json((await call(exe, ['auth', 'status'])).text);
    return { loggedIn: typeof r?.loggedIn === 'boolean' ? r.loggedIn : null, quota: [], models: CLAUDE_MODELS };
  },
  async codex(exe) {
    const login = await call(exe, ['login', 'status']);
    if (login.code === null) return { loggedIn: null, quota: [] };
    if (login.code !== 0) return { loggedIn: false, quota: [] };
    let quota: Quota = [];
    let models: Account['models'];
    let limits = false;
    await call(exe, ['app-server'], 12_000, (line) => {
      const m = json(line);
      if (m?.id === 3) {
        models = (m.result?.data ?? []).filter((x: any) => !x.hidden && isModelId(x.model))
          .map((x: any) => ({ id: x.model, name: String(x.displayName ?? x.model), ...(x.isDefault ? { byDefault: true } : {}) }));
      }
      if (m?.id !== 2) return limits && !!models;
      limits = true;
      const l = m.result?.rateLimits ?? {};
      quota = [l.primary, l.secondary].filter(Boolean).map((w: any) => ({
        window: w.windowDurationMins >= 1440 ? 'weekly' : '5h', usedFraction: w.usedPercent / 100, resetsAt: unix(w.resetsAt),
      }));
      return !!models;
    }, [
      { id: 1, method: 'initialize', params: { clientInfo: { name: 'the-court', title: null, version: '0.1.0' }, capabilities: null } },
      { method: 'initialized' },
      { id: 2, method: 'account/rateLimits/read' },
      { id: 3, method: 'model/list', params: {} },
    ]);
    return { loggedIn: true, quota, models };
  },
  async agy(exe) {
    const [usage, list] = await Promise.all([call(exe, ['usage', '--output-format', 'json'], 20_000), call(exe, ['models'], 20_000)]);
    const r = json(usage.text);
    if (!r) return { loggedIn: null, quota: [] };
    if (r.status !== 'SUCCESS') return { loggedIn: false, quota: [] };
    const group = r.command?.data?.groups?.[0];
    return {
      loggedIn: true,
      models: agyModels(list.text),
      quota: (group?.buckets ?? []).map((b: any) => ({ window: b.window, usedFraction: 1 - b.remaining_fraction, resetsAt: b.reset_time ?? null })),
    };
  },
};

export async function inspectProvider(id: ProviderId, remembered: Quota = []): Promise<ProviderInfo> {
  const verifiedVersion = VERIFIED_VERSIONS[id];
  const exe = ADAPTERS[id].locate();
  if (!exe) {
    return { id, installed: false, version: null, verifiedVersion, loggedIn: null, problem: 'Программа не установлена.', quota: [], models: [] };
  }
  const [v, account] = await Promise.all([call(exe, ['--version']), ACCOUNT[id](exe)]);
  const version = /\d+\.\d+\.\d+/.exec(v.text)?.[0] ?? null;
  const quota = account.quota.length ? account.quota : remembered.filter((q) => !q.resetsAt || Date.parse(q.resetsAt) > Date.now());
  const spent = quota.find((q) => q.usedFraction >= 0.995);
  const problem = !version ? 'Программа не отвечает.'
    : account.loggedIn === false ? 'Нужен вход в аккаунт.'
      : spent ? 'Лимит исчерпан.'
        : account.loggedIn === null ? 'Не удалось узнать, выполнен ли вход.' : null;
  return { id, installed: true, version, verifiedVersion, loggedIn: account.loggedIn, problem, quota, models: account.models ?? [] };
}

export const inspectProviders = (remembered: Partial<Record<ProviderId, Quota>>): Promise<ProviderInfo[]> =>
  Promise.all(PROVIDERS.map((id) => inspectProvider(id, remembered[id])));

/** Команда входа в официальном клиенте. Её запускает отдельное окно консоли. */
export function loginCommand(id: ProviderId): string[] | null {
  const exe = ADAPTERS[id].locate();
  if (!exe) return null;
  return [exe.file, ...exe.prefixArgs, ...(id === 'claude' ? ['auth', 'login'] : ['login'])];
}
