// Отдельный процесс: git, архивы и потоки CLI не должны тормозить окно, а падение окна — убивать дело.
import { join } from 'node:path';
import { Court } from '../core/court.ts';
import { loginCommand } from '../core/providers.ts';

interface Call {
  id: number;
  method: string;
  args: any[];
}

const [root, demoDir, characters] = process.argv.slice(2) as [string, string, string];
const port = process.parentPort;
const court = new Court({ root, demoDir, characters, moreDemos: { '000': join(demoDir, '000') }, onEvent: (event) => port.postMessage({ event }) });

const METHODS: Record<string, (...a: any[]) => unknown> = {
  providers: () => court.providers(),
  loginCommand,
  sandbox: () => court.sandbox(),
  prepareSandbox: () => court.prepareSandbox(),
  inspectRepo: (p) => court.inspectRepo(p),
  previewSnapshot: (r) => court.previewSnapshot(r),
  listCases: () => court.listCases(),
  openCase: (id) => court.openCase(id),
  startCase: (r) => court.startCase(r),
  stopCase: (id) => court.stopCase(id),
  resumeCase: (id) => court.resumeCase(id),
  retryProvider: (id, p) => court.decide(id, 'RETRY_APPROVED', p),
  waiveProvider: (id, p) => court.decide(id, 'PROVIDER_WAIVED', p),
  deleteCase: (id) => court.deleteCase(id),
  artifact: (id, kind, name) => court.artifact(id, kind, name),
  report: (id, format) => court.report(id, format),
  brief: (id, claim) => court.brief(id, claim),
  recheck: (id) => court.recheck(id),
  activeCase: () => court.activeCase,
  shutdown: () => court.shutdown(),
};

port.on('message', async ({ data }: { data: Call }) => {
  try {
    const method = METHODS[data.method];
    if (!method) throw new Error(`Неизвестная команда ${data.method}`);
    port.postMessage({ id: data.id, ok: true, value: (await method(...data.args)) ?? null });
  } catch (e) {
    port.postMessage({ id: data.id, ok: false, error: (e as Error).message });
  }
});
