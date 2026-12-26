// Живая проверка адаптеров через настоящий код ядра. Тратит немного квоты.
// node tools/probe/live.ts <repoDir> <outDir> [claude codex agy]
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ADAPTERS, settle } from '../../src/core/adapters.ts';
import { startAttempt } from '../../src/core/attempt.ts';
import { PROVIDERS, type ProviderId } from '../../src/core/events.ts';

const [, , repoArg, outArg, ...only] = process.argv;
const repo = resolve(repoArg!);
const base = join(resolve(outArg!), randomUUID().slice(0, 8));
mkdirSync(base, { recursive: true });
const schema = {
  type: 'object', additionalProperties: false, required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['title', 'file', 'line'],
        properties: { title: { type: 'string' }, file: { type: 'string' }, line: { type: 'integer' } },
      },
    },
  },
};
const schemaFile = join(base, 'schema.json');
writeFileSync(schemaFile, JSON.stringify(schema));
const files = readdirSync(repo).filter((f) => !f.startsWith('.'));

await Promise.all((only.length ? (only as ProviderId[]) : PROVIDERS).map(async (id) => {
  const a = ADAPTERS[id];
  const exe = a.locate();
  if (!exe) return console.log(id, 'НЕ НАЙДЕН');
  const parser = a.parser(repo, files);
  const seen: string[] = [];
  const run = startAttempt({
    exe, parser, cwd: repo, dir: join(base, id), timeoutMs: 240_000,
    invocation: a.invocation({
      prompt: `Опись снимка (пути от текущей папки): ${files.join(', ')}. ` + 'Прочитай эти файлы по указанным путям. Найди не более одной реальной ошибки корректности. Ничего не изменяй. Ответь по-русски по схеме.',
      snapshotDir: repo, schema, schemaFile, sessionId: randomUUID(), timeoutMs: 240_000,
    }),
    onProgress: () => {
      const t = parser.state.activity;
      if (t && seen.at(-1) !== t) seen.push(t);
    },
  });
  const exit = await run.done;
  console.log(JSON.stringify({ id, exit, read: [...parser.state.filesRead], seen, denied: parser.state.deniedTools,
    usage: parser.state.usage, result: settle(parser.state, exit) }, null, 1));
}));
