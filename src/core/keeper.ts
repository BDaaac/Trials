// Сторож одного запроса. Windows завершает дочерние процессы Node вместе с родителем, поэтому CLI
// запускает не движок, а этот отсоединённый процесс: движок может упасть, оплаченный ответ ляжет в файл.
// Аргумент — папка попытки. В ней launch.json и stdin.txt, сюда же пишутся вывод и exit.json.
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { attemptFiles, cleanEnv, killTree, type AttemptExit, type Launch } from './attempt.ts';

const files = attemptFiles(process.argv[2]!);
const launch = JSON.parse(readFileSync(files.launch, 'utf8')) as Launch;
const t0 = Date.now();
let timedOut = false;
let stopped = false;

const finish = (code: number | null, error?: string) => {
  const exit: AttemptExit = { code, timedOut, stopped, ms: Date.now() - t0, ...(error ? { error } : {}) };
  writeFileSync(`${files.exit}.tmp`, JSON.stringify(exit));
  renameSync(`${files.exit}.tmp`, files.exit);
  process.exit(0);
};

const out = openSync(files.stdout, 'a');
const err = openSync(files.stderr, 'a');
const child = spawn(launch.file, launch.args, { cwd: launch.cwd, env: cleanEnv(), shell: false, windowsHide: true, stdio: ['pipe', out, err] });
closeSync(out);
closeSync(err);
child.once('error', (e) => finish(null, e.message));
child.once('exit', (code) => finish(code));
// CLI может закрыть stdin раньше, чем мы допишем запрос. Причину покажет его код выхода.
child.stdin!.on('error', () => {});
child.stdin!.end(readFileSync(join(files.dir, 'stdin.txt')));
setTimeout(() => {
  timedOut = true;
  killTree(child);
}, launch.timeoutMs);
setInterval(() => {
  if (stopped || !existsSync(files.stop)) return;
  stopped = true;
  killTree(child);
}, 500);
