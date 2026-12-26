// Прослушивание характеров: шесть вопросов настоящим CLI о маленьком учебном проекте, на экран выходят только реплики.
// Тратит квоту. node tools/voices.ts <пустая папка для ответов>
import { cpSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { liveAgents } from '../src/core/agents.ts';
import { characterNote } from '../src/core/characters.ts';
import type { Claim } from '../src/core/claims.ts';
import type { ProviderId } from '../src/core/events.ts';
import * as P from '../src/core/prompts.ts';
import { CAST } from '../src/shared/view.ts';

const out = resolve(process.argv[2]!);
const characters = resolve(import.meta.dirname, '../resources/characters');
mkdirSync(out, { recursive: true });
const snapshotDir = join(out, 'shop');
cpSync(resolve(import.meta.dirname, 'bench/cases/shop/repo'), snapshotDir, { recursive: true });
const files = ['src/cache.js', 'src/catalog.js', 'src/query.js', 'test/shop.test.js', 'package.json'];

const base = { speech: '', evidence: '01', author: 'claude' as ProviderId, alsoFoundBy: [], severity: 'high' as const };
const sort: Claim = {
  ...base, id: 'F01', title: 'cheapest меняет переданный массив', file: 'src/catalog.js', line: 6, endLine: 6,
  quote: 'return products.sort((a, b) => a.price - b.price).slice(0, count);', trigger: 'cheapest([{price: 3}, {price: 1}], 1)',
  expected: 'порядок цен в исходном массиве 3, 1', expected_source: 'Комментарий: «Переданный массив не изменяется»', observed: 'порядок становится 1, 3',
  consequence: 'Покупатель видит перемешанный список', falsifier: 'Массив копируется до сортировки',
};
const dup: Claim = {
  ...base, id: 'F02', evidence: '02', title: 'parseQuery теряет первое значение повторного ключа', file: 'src/query.js', line: 9, endLine: 9,
  quote: 'out[decodeURIComponent(key)] = decodeURIComponent(value);', trigger: 'parseQuery("a=1&a=2")', expected: 'оба значения: 1 и 2',
  expected_source: 'Смысл строки запроса', observed: 'остаётся только 2', consequence: 'Фильтр теряет выбранное', falsifier: 'Перезапись описана как задуманная',
};
const test = "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { cheapest } from './src/catalog.js';\ntest('F01', () => { const a = [{ price: 3 }, { price: 1 }]; cheapest(a, 1); assert.equal(a[0].price, 3, `COURT F01: ожидалось 3, получено ${a[0].price}`); });";
const diff = (now: string) => `--- a/src/catalog.js\n+++ b/src/catalog.js\n@@ -6 +6 @@\n-  return products.sort((a, b) => a.price - b.price).slice(0, count);\n+  ${now}`;

const SCENES: [string, ProviderId, string, object][] = [
  ['Признаёт ошибку', 'claude', P.rebuttalPrompt('claude', [{ claim: dup, objections: [{ reason: 'Комментарий к функции прямо говорит: повтор ключа перезаписывает прежнее значение.', file: 'src/query.js', quote: 'Повтор ключа перезаписывает прежнее значение' }] }]), P.REBUTTALS],
  ['Рецензирует плохую починку', 'claude', P.patchReviewPrompt('claude', [{ claim: sort, diff: diff('return products.slice(0, count).sort((a, b) => a.price - b.price);'), explanation: 'Сортируется копия.' }]), P.PATCH_REVIEWS],
  ['Рецензирует хорошую починку', 'claude', P.patchReviewPrompt('claude', [{ claim: sort, diff: diff('return [...products].sort((a, b) => a.price - b.price).slice(0, count);'), explanation: 'Сортируется копия.' }]), P.PATCH_REVIEWS],
  ['Возражает', 'agy', P.crossPrompt('agy', [dup]), P.REPLIES],
  ['Ставит опыт', 'agy', P.testPrompt('agy', [{ claim: sort, runtime: 'node' }]), P.TESTS],
  ['Чинит', 'agy', P.patchPrompt('agy', [{ claim: sort, code: test, failure: 'COURT F01: ожидалось 3, получено 1' }]), P.PATCHES],
];

const only = process.argv[3]?.split(',');
const queue = (p: ProviderId) => SCENES.filter((s) => s[1] === p && (!only || only.includes(p)));
await Promise.all((['claude', 'agy'] as const).map(async (p) => {
  for (const [name, , prompt, schema] of queue(p)) {
    const spec = {
      provider: p, dir: join(out, `${p}-${name}`), snapshotDir, files, prompt: prompt + characterNote(characters, p, 'speech'), schema, timeoutMs: 6 * 60_000, requireReading: false, onProgress() {},
    };
    const { outcome } = await liveAgents.start(spec).done;
    const said = outcome.ok ? (Object.values(outcome.output as object)[0] as { speech: string }[]).map((x) => x.speech) : [`нет ответа: ${outcome.kind} ${outcome.detail}`];
    for (const s of said) console.log(`${CAST[p].name}. ${name} (${[...s].length}): ${s}`);
  }
}));
