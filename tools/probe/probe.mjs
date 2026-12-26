// Снимает сырые потоки событий с настоящих CLI. Тратит немного квоты.
// node probe.mjs <claude|codex|agy> <repoDir> <outDir>
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

const [, , which, repoArg, outArg] = process.argv;
const repo = resolve(repoArg);
const out = resolve(outArg);
mkdirSync(out, { recursive: true });

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'file', 'line', 'expected', 'observed'],
        properties: {
          title: { type: 'string' },
          file: { type: 'string' },
          line: { type: 'integer' },
          expected: { type: 'string' },
          observed: { type: 'string' },
        },
      },
    },
  },
};
const schemaFile = join(out, 'schema.json');
writeFileSync(schemaFile, JSON.stringify(schema));

const prompt =
  'Прочитай retry.py в текущей папке. Найди не более одной реальной ошибки корректности. ' +
  'Ничего не изменяй и не запускай. Ответь по-русски строго по схеме.';

const npmCodex = join(
  homedir(),
  'AppData/Roaming/npm/node_modules/@openai/codex/bin/codex.js',
);

const specs = {
  claude: {
    file: join(homedir(), '.local/bin/claude.exe'),
    args: ['-p', '--output-format', 'stream-json', '--verbose', '--restricted', '--strict-mcp-config',
      '--tools', 'Read,Grep,Glob', '--permission-prompts', 'none', '--disable-slash-commands',
      '--json-schema', JSON.stringify(schema)],
    stdin: prompt,
  },
  codex: {
    file: process.execPath,
    args: [npmCodex, 'exec', '--json', '--output-schema', schemaFile, '-s', 'read-only',
      '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-C', repo, '-'],
    stdin: prompt,
  },
  agy: {
    file: join(homedir(), 'AppData/Local/agy/bin/agy.exe'),
    args: ['--output-format', 'stream-json', '--json-schema', schemaFile, '--mode', 'plan', '--sandbox',
      '--disable-slash-commands', '--print-timeout', '4m', '--log-file', join(out, 'agy.log'), '-p', prompt],
    stdin: null,
  },
};

const s = specs[which];
if (!s || !existsSync(s.file)) throw new Error(`нет спецификации или файла: ${which}`);

// Белый список окружения: ни ключей API, ни переменных внешнего агента.
const keep = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATH', 'Path', 'PATHEXT', 'TEMP', 'TMP',
  'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData',
  'ProgramFiles', 'ProgramFiles(x86)', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS'];
const env = Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));

const t0 = Date.now();
const child = spawn(s.file, s.args, { cwd: repo, env, shell: false, windowsHide: true });
child.stdout.pipe(createWriteStream(join(out, `${which}.stdout.jsonl`)));
child.stderr.pipe(createWriteStream(join(out, `${which}.stderr.txt`)));
if (s.stdin !== null) child.stdin.write(s.stdin);
child.stdin.end();
const timer = setTimeout(() => child.kill(), 5 * 60_000);
child.on('close', (code, signal) => {
  clearTimeout(timer);
  console.log(JSON.stringify({ which, code, signal, ms: Date.now() - t0 }));
});
