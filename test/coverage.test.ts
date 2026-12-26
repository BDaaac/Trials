import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ADAPTERS } from '../src/core/adapters.ts';

const root = mkdtempSync(join(tmpdir(), 'court-cov-'));
const source = 'def send(task, post):\n    ids = iter(("A17", "B29"))\n    new_id = lambda: next(ids)\n';
writeFileSync(join(root, 'retry.py'), source);

const codexRead = (command: string, output: string) => {
  const p = ADAPTERS.codex.parser(root, ['retry.py']);
  p.push(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command, aggregated_output: output, exit_code: 0, status: 'completed' } }));
  return [...p.state.filesRead];
};

test('codex: содержимое в выводе засчитывается, даже если имени нет в команде', () => {
  assert.deepEqual(codexRead('Get-ChildItem -Recurse | Get-Content', 'retry.py\r\n' + source.replaceAll('\n', '\r\n')), ['retry.py']);
});

test('codex: список имён файлов — не чтение', () => {
  assert.deepEqual(codexRead('Get-ChildItem -Name', 'retry.py\r\n'), []);
});

test('claude: Grep с содержимым засчитывается, одиночное совпадение — нет', () => {
  const run = (content: string) => {
    const p = ADAPTERS.claude.parser(root, ['retry.py']);
    p.push(JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'g', name: 'Grep', input: {} }] } }));
    p.push(JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: 'g', content }] } }));
    return p.state.filesRead.size;
  };
  assert.equal(run(source.split('\n').map((l, i) => `retry.py:${i + 1}:${l}`).join('\n')), 1);
  assert.equal(run('retry.py:1:def send(task, post):'), 0);
});
