// Только для разработки интерфейса в браузере. В собранное приложение данные приходят через Electron.
import type { CourtEvent } from '../core/events.ts';
import { DEFAULT_SETTINGS, type CaseFile, type CaseSummary, type CourtApi, type ProviderInfo, type Settings } from '../shared/api.ts';
import { fixBrief } from '../core/brief.ts';
import { buildView, countClaims } from '../shared/view.ts';
import caseJson from '../../resources/demo/case.json';
import journal from '../../resources/demo/journal.jsonl?raw';
import patch from '../../resources/demo/patches/F01.patch?raw';
import source from '../../resources/demo/snapshot/retry.py?raw';
import probe from '../../resources/demo/tests/F01.py?raw';

const events = journal.trim().split('\n').map((l) => JSON.parse(l) as CourtEvent);
const summary: CaseSummary = {
  id: '001', project: 'DaoTranslate', branch: 'main', demo: true, startedAt: null,
  durationMs: events.at(-1)!.tMs, status: 'done', counts: { confirmed: 1, refuted: 1, open: 1 },
};
// Настоящее дело: записано живыми CLI на учебном проекте tools/bench/cases/ledger.
const real = import.meta.glob('../../test/fixtures/ledger/**/*', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const realFile = (p: string) => real[`../../test/fixtures/ledger/${p}`] ?? null;
const realEvents = realFile('journal.jsonl')!.trim().split('\n').map((l) => JSON.parse(l) as CourtEvent);
const realSummary: CaseSummary = {
  id: '002', project: 'ledger', branch: 'main', demo: false, startedAt: JSON.parse(realFile('case.json')!).createdAt,
  durationMs: realEvents.at(-1)!.tMs, status: 'done', counts: countClaims(buildView(realEvents).claims),
};
const realArtifact: CourtApi['artifact'] = async (_id, kind, name) => {
  if (kind === 'source') return realFile(`snapshot/${name}`);
  if (kind === 'patch') return realFile(`patches/${name}.patch`);
  if (kind === 'test') return realFile(`tests/${name}.py`);
  const run = realFile(`runs/${name}.json`);
  return run && ((JSON.parse(run) as { log: string }).log.trim() || 'Тест ничего не напечатал.');
};
// Второе записанное дело: все споры, признание, пять исходов и два исправления.
const more = import.meta.glob('../../resources/demo/000/**/*', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const moreEvents = (more['../../resources/demo/000/journal.jsonl'] ?? '').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as CourtEvent);
const moreSummary: CaseSummary = {
  id: '000', project: 'kassa', branch: 'main', demo: true, startedAt: null,
  durationMs: moreEvents.at(-1)?.tMs ?? 0, status: 'done', counts: countClaims(buildView(moreEvents).claims),
};
const offline = async (): Promise<never> => {
  throw new Error('Доступно только в приложении.');
};
const provider = (id: ProviderInfo['id'], version: string, problem: string | null): ProviderInfo => ({
  id, version, verifiedVersion: version, installed: true, loggedIn: !problem, problem,
  quota: id === 'claude' ? [{ window: 'five_hour', usedFraction: 0.31, resetsAt: new Date(Date.now() + 7.2e6).toISOString() }] : [],
  models: { claude: [{ id: 'opus', name: 'Claude Opus' }, { id: 'sonnet', name: 'Claude Sonnet' }], codex: [{ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', byDefault: true }], agy: [{ id: 'gemini-helium-high', name: 'Gemini Helium (High)' }] }[id],
});
let settings: Settings = { ...DEFAULT_SETTINGS };

export const mockApi: CourtApi = {
  version: async () => 'разработка',
  providers: async () => [
    provider('claude', '2.1.356', null), provider('codex', '0.179.0', null), provider('agy', '1.6.4', 'Нужен вход в аккаунт.'),
  ],
  login: async () => {},
  sandbox: async () => ({ ready: false, problem: 'Docker установлен, но не запущен.', canPrepare: false, images: { python: true, node: false } }),
  prepareSandbox: async () => ({ ready: true, problem: null, canPrepare: false, images: { python: true, node: true } }),
  pickRepo: async () => 'C:\\Projects\\DaoTranslate',
  inspectRepo: async (root) => ({ root, name: 'DaoTranslate', head: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', branch: 'main', branches: ['main', 'fix/retry-key', 'feature/очередь'], dirty: ['retry.py', 'docs/заметки.md'] }),
  previewSnapshot: async () => ({ files: ['retry.py', 'README.md', 'src/queue.py', 'src/store.ts', 'src/Panel.tsx'], inScope: ['retry.py', 'src/queue.py', 'src/store.ts', 'src/Panel.tsx'], excluded: [{ path: '.env', reason: 'private' }, { path: 'logo.png', reason: 'binary' }], bytes: 48213 }),
  listCases: async () => [realSummary, moreSummary, summary],
  openCase: async (id) => (id === '000' ? { summary: moreSummary, events: moreEvents, supplement: {}, repo: null, recheck: null } : id === '002' ? { summary: realSummary, events: realEvents, supplement: {}, repo: 'C:\\Projects\\ledger', recheck: null } : { summary, events, supplement: caseJson.supplement, repo: null, recheck: null }),
  startCase: offline, stopCase: offline, resumeCase: offline, retryProvider: offline, waiveProvider: offline, deleteCase: offline,
  artifact: async (id, kind, name) => (id === '002' ? realArtifact(id, kind, name) : { source, test: probe, patch, log: null }[kind]),
  savePatch: async () => 'C:\\Projects\\F01.patch',
  saveReport: async () => 'C:\\Projects\\001.md',
  copyBrief: async (id, claimId) => {
    const view = id === '002' ? buildView(realEvents) : buildView(events, caseJson.supplement as CaseFile['supplement']);
    const [test, diff] = await Promise.all([mockApi.artifact(id, 'test', claimId), mockApi.artifact(id, 'patch', claimId)]);
    const text = fixBrief({ view, claim: view.claims.find((c) => c.id === claimId)!, test, patch: diff });
    if (!text) throw new Error('Задание готовится только для подтверждённой ошибки.');
    await navigator.clipboard.writeText(text);
  },
  // Образцы ответов: настоящая проверка идёт только в приложении.
  recheck: async () => {
    await new Promise((r) => setTimeout(r, 1500));
    return {
      at: new Date().toISOString(), ref: 'main', baseSha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', dirty: 1, elsewhere: null,
      items: [{ claim: 'F01', outcome: 'fixed', reason: 'Опыт прошёл 3 раза подряд.' }, { claim: 'F02', outcome: 'still', reason: 'Опыт падает на той же проверке.' }],
    };
  },
  getSettings: async () => settings,
  setSettings: async (s) => { settings = s; },
  onEvent: () => () => {},
  onHostHidden: () => () => {},
};
