// Характеры: у каждого героя свой файл, он доходит до запроса и не меняет ничего, кроме слов в зале.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { CHARACTER_FILE, CHARACTER_MAX, characterNote } from '../src/core/characters.ts';
import { PROVIDERS, type CourtEvent, type FactStatus } from '../src/core/events.ts';
import { RAVEN, RAVEN_STAGE, RAVEN_VERDICT, RAVEN_WAIT } from '../src/shared/raven.ts';
import { buildView, CAST, STAGE_LABEL } from '../src/shared/view.ts';

const dir = resolve(import.meta.dirname, '../resources/characters');
const tmp = mkdtempSync(join(tmpdir(), 'court-characters-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

test('у каждого героя свой файл с именем и родом, и он целиком доходит до запроса', () => {
  assert.deepEqual(readdirSync(dir).sort(), [...Object.values(CHARACTER_FILE), 'raven.md'].sort());
  for (const p of PROVIDERS) {
    const text = readFileSync(join(dir, CHARACTER_FILE[p]), 'utf8').trim();
    assert.ok(text.startsWith(`# ${CAST[p].name}`), p);
    assert.match(text, p === 'codex' ? /в мужском роде/ : /в женском роде/);
    assert.ok(text.length < CHARACTER_MAX, `${p}: ${text.length}`);
    assert.ok(characterNote(dir, p, 'speech').includes(text), p);
    // Примеры задают длину: сами обязаны в неё укладываться.
    const samples = text.split('## Как это звучит')[1]!.split('\n').filter((l) => l.startsWith('- «'));
    assert.ok(samples.length >= 3 && samples.every((l) => l.length <= 180), p);
  }
});

test('без файла дело идёт без характера, слишком длинный обрезается', () => {
  assert.equal(characterNote(undefined, 'claude', 'speech'), '');
  assert.equal(characterNote(tmp, 'claude', 'speech'), '');
  writeFileSync(join(tmp, 'reina.md'), `\uFEFF${'я'.repeat(CHARACTER_MAX * 2)}`);
  assert.equal(characterNote(tmp, 'claude', 'speech').match(/я{100,}/)![0].length, CHARACTER_MAX);
});

test('рецензенту опыта характер задан для reason, остальным для speech', () => {
  assert.match(characterNote(dir, 'codex', 'reason'), /Поле reason звучит/);
  assert.match(characterNote(dir, 'codex', 'speech'), /Поле speech звучит/);
});

test('слова ворона: фраза на каждый этап, исход назван прямо, повторы не подряд', () => {
  for (const stage of Object.keys(RAVEN_STAGE)) assert.ok(STAGE_LABEL[stage], stage);
  for (const status of Object.keys(RAVEN_VERDICT) as FactStatus[]) {
    const events: CourtEvent[] = ['F01', 'F02'].map((claim, i) => ({ caseId: '009', seq: i + 1, tMs: i, actor: 'court', type: 'VERDICT', data: { claim, title: 'Копейка', status } }));
    const [a, b] = buildView(events).lines.map((l) => l.text);
    assert.ok(a!.endsWith(RAVEN_VERDICT[status][0]!) && b!.endsWith(RAVEN_VERDICT[status][1]!), a);
  }
  // Файл ворона обещает фразы, которые он и правда говорит.
  const said = JSON.stringify([RAVEN_STAGE, RAVEN_VERDICT, RAVEN, RAVEN_WAIT]);
  for (const [, phrase] of readFileSync(join(dir, 'raven.md'), 'utf8').matchAll(/«(.+?)»/g)) assert.ok(said.includes(phrase!), phrase);
});
