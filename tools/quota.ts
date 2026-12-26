// Остатки лимитов подписок, как их видит приложение. Модели не вызываются. node tools/quota.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Court } from '../src/core/court.ts';

const root = mkdtempSync(join(tmpdir(), 'court-quota-'));
const court = new Court({ root, demoDir: resolve(import.meta.dirname, '../resources/demo'), onEvent() {} });
for (const p of await court.providers()) {
  console.log(p.id, p.version, p.problem ?? 'готов', p.quota.map((q) => `${q.window}: ${Math.round(q.usedFraction * 100)} %, сброс ${q.resetsAt ? new Date(q.resetsAt).toLocaleString('ru') : '?'}`).join(' | '));
}
await court.shutdown();
rmSync(root, { recursive: true, force: true, maxRetries: 5 });
process.exit(0);
