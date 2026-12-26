// Оплаченный ответ переживает падение движка. На Windows без сторожа CLI погибает вместе с ним.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'court-keeper-'));
after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
const until = async (f: () => boolean, ms = 15_000) => {
  for (const end = Date.now() + ms; !f(); ) {
    if (Date.now() > end) throw new Error('не дождались');
    await new Promise((r) => setTimeout(r, 50));
  }
};

function engine(name: string, ms: number) {
  const dir = join(tmp, name);
  const cli = join(tmp, 'cli.mjs');
  writeFileSync(cli, `let t='';process.stdin.on('data',b=>t+=b).on('end',()=>{console.log('начал');setTimeout(()=>console.log('ответ: '+t),Number(process.argv[2]))})`);
  const driver = join(tmp, `${name}.mjs`);
  writeFileSync(driver, `
import { startAttempt } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, '../src/core/attempt.ts')).href)};
startAttempt({ exe: { file: process.execPath, prefixArgs: [] }, invocation: { args: [${JSON.stringify(cli)}, '${ms}'], stdin: 'вопрос' }, cwd: ${JSON.stringify(tmp)},
  dir: ${JSON.stringify(dir)}, timeoutMs: 60000, parser: { push() {}, state: { forbiddenTools: [] } } });
setInterval(() => {}, 1000);`);
  return { dir, child: spawn(process.execPath, [driver], { stdio: 'inherit', windowsHide: true }) };
}
const read = (dir: string, f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');

test('Движок убит посреди запроса, ответ и код выхода остаются на диске', async () => {
  const { dir, child } = engine('crash', 2500);
  await until(() => read(dir, 'stdout.jsonl').includes('начал'));
  child.kill('SIGKILL');
  await new Promise((r) => child.once('exit', r));
  assert.equal(read(dir, 'exit.json'), '');
  await until(() => read(dir, 'exit.json') !== '');
  assert.match(read(dir, 'stdout.jsonl'), /ответ: вопрос/);
  assert.equal(JSON.parse(read(dir, 'exit.json')).code, 0);
});

test('Уцелевший CLI останавливается по просьбе', async () => {
  const { dir, child } = engine('stop', 60_000);
  await until(() => read(dir, 'stdout.jsonl').includes('начал'));
  child.kill('SIGKILL');
  writeFileSync(join(dir, 'stop'), '');
  await until(() => read(dir, 'exit.json') !== '');
  assert.equal(JSON.parse(read(dir, 'exit.json')).stopped, true);
});
