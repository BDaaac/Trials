// Генерация графики через уже подключённые CLI пользователя: codex или agy.
// node tools/art/gen.mjs <codex|agy> <задание.json> <папка>
// задание: { "name": "...", "prompt": "...", "refs": ["абсолютный путь", ...] }
// Каждое задание исполняется в отдельной папке, готовый файл: <папка>/<name>/<name>.png
import { spawn } from 'node:child_process';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { ADAPTERS } from '../../src/core/adapters.ts';
import { cleanEnv } from '../../src/core/attempt.ts';

const [, , provider, jobFile, outRoot] = process.argv;
const job = JSON.parse(readFileSync(jobFile, 'utf8'));
const dir = resolve(outRoot, job.name);
const target = join(dir, `${job.name}.png`);
if (existsSync(target)) {
  console.log('уже есть', target);
  process.exit(0);
}
mkdirSync(dir, { recursive: true });
const refs = (job.refs ?? []).map((r, i) => {
  const to = join(dir, `ref${i + 1}${extname(r)}`);
  copyFileSync(r, to);
  return to;
});
const t0 = Date.now();
const exe = ADAPTERS[provider].locate();
const refNote = refs.length ? `Reference images: ${refs.map((r) => basename(r)).join(', ')} (in the working folder, also attached). ` : '';
const prompt = `Generate exactly ONE image with your built-in image generation tool. Do not draw it with code. ${refNote}`
  + `Use the references as visual references for the image tool.\n\n${job.prompt}\n\n`
  + `After the tool finishes, reply with the absolute path of the saved image file and nothing else. Do not run other work.`;

const args = provider === 'codex'
  ? ['exec', '--json', '-s', 'workspace-write', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
    '--enable', 'image_generation', ...['apps', 'plugins', 'browser_use', 'computer_use', 'hooks'].flatMap((f) => ['--disable', f]),
    '-c', 'approval_policy="never"', '-c', 'windows.sandbox="elevated"', ...refs.flatMap((r) => ['-i', r]), '-C', dir, '-']
  : ['--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', 'accept-edits', '--sandbox',
    '--settings', JSON.stringify({ permissions: { deny: ['mcp(*)', 'command(*)', 'unsandboxed(*)', 'read_url(*)', 'execute_url(*)'] } }),
    '--print-timeout', '420s'];
const stdin = provider === 'codex' ? prompt : JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n';

const child = spawn(exe.file, [...exe.prefixArgs, ...args], { cwd: dir, env: cleanEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
const log = createWriteStream(join(dir, 'log.jsonl'));
let out = '';
child.stdout.on('data', (b) => { out += b; log.write(b); });
child.stderr.pipe(createWriteStream(join(dir, 'err.txt')));
child.stdin.end(stdin);
const timer = setTimeout(() => child.kill(), 480_000);
const code = await new Promise((r) => child.once('close', r));
clearTimeout(timer);

// Где CLI сохранил картинку: ищем свежие файлы в папке задания и в хранилищах самих CLI.
const IMG = /\.(png|jpe?g|webp)$/i;
function fresh(root, depth = 5) {
  if (depth < 0 || !existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).flatMap((e) => {
    const p = join(root, e.name);
    if (e.isDirectory()) return statSync(p).mtimeMs > t0 - 1000 || depth === 5 ? fresh(p, depth - 1) : [];
    return IMG.test(e.name) && !/^ref\d/.test(e.name) && statSync(p).mtimeMs > t0 ? [p] : [];
  });
}
const session = /"(?:thread_id|conversation_id)":"([0-9a-f-]{36})"/.exec(out)?.[1] ?? 'нет';
const stores = provider === 'codex'
  ? [join(homedir(), '.codex/generated_images', session)]
  : [join(homedir(), '.gemini/antigravity-cli/brain', session)];
const found = [dir, ...stores].flatMap((s) => fresh(s)).sort((a, b) => statSync(b).size - statSync(a).size);
if (found[0]) copyFileSync(found[0], target);
console.log(JSON.stringify({ provider, name: job.name, code, sec: Math.round((Date.now() - t0) / 1000), session, found }));
