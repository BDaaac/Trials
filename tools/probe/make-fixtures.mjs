// Обезличивает снятые потоки для тестов: node make-fixtures.mjs <probeOut> <repoDir> <fixturesDir>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [, , src, repoArg, dst] = process.argv;
const repo = resolve(repoArg);
mkdirSync(dst, { recursive: true });
const names = { claude: 'claude.ok', codex: 'codex.false-clean', agy: 'agy.ok' };

function trim(v) {
  if (typeof v === 'string') return v.length > 1200 ? v.slice(0, 1200) + '…' : v;
  if (Array.isArray(v)) return v.map(trim);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x)]));
  return v;
}

for (const [who, name] of Object.entries(names)) {
  const lines = readFileSync(join(src, `${who}.stdout.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => {
    let e = trim(JSON.parse(l));
    if (e.type === 'system') e = { type: e.type, subtype: e.subtype, session_id: e.session_id, tools: e.tools };
    if (e.event === 'init') e = { event: 'init', conversation_id: e.conversation_id, init: { permission_mode: e.init.permission_mode } };
    delete e.credential_expires_at;
    const text = JSON.stringify(e).replaceAll(JSON.stringify(repo).slice(1, -1), 'C:\\\\snap');
    if (/Users/.test(text)) throw new Error(`${who}: в фикстуре остался личный путь`);
    return text;
  });
  writeFileSync(join(dst, `${name}.jsonl`), lines.join('\n') + '\n');
  console.log(name, lines.length);
}
