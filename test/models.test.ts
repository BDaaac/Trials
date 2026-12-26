// Выбор модели: от запроса до командной строки, журнала и отчёта.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ADAPTERS } from '../src/core/adapters.ts';
import type { CourtEvent } from '../src/core/events.ts';
import { agyModels } from '../src/core/providers.ts';
import { reportMarkdown } from '../src/core/report.ts';
import { cleanModels, isModelId, type CaseSummary } from '../src/shared/api.ts';
import { buildView, modelName } from '../src/shared/view.ts';

const req = { prompt: 'вопрос', snapshotDir: 'C:/снимок', schema: {}, schemaFile: 'C:/s.json', sessionId: 'id', timeoutMs: 1000 };

test('Выбранная модель уходит программе отдельным аргументом, без выбора флага нет', () => {
  for (const id of ['claude', 'codex', 'agy'] as const) {
    assert.ok(!ADAPTERS[id].invocation(req).args.includes('--model'), id);
    const { args } = ADAPTERS[id].invocation({ ...req, model: 'm-1' });
    assert.equal(args[args.indexOf('--model') + 1], 'm-1', id);
  }
  // У codex последним стоит «-»: запрос читается из stdin.
  assert.equal(ADAPTERS.codex.invocation({ ...req, model: 'm-1' }).args.at(-1), '-');
});

test('Название модели не может стать флагом или командой', () => {
  for (const ok of ['opus', 'claude-opus-5-6', 'gpt-6.3-astra', 'opus[1m]']) assert.ok(isModelId(ok), ok);
  for (const bad of ['', '--sandbox', '-c', 'a b', 'a"b', 'a\nb', 'a&b', 5, null, 'x'.repeat(90)]) assert.ok(!isModelId(bad), String(bad));
  assert.deepEqual(cleanModels({ claude: 'opus', codex: '--yolo', чужой: 'x' }), { claude: 'opus' });
  for (const junk of [null, undefined, 'opus', 5]) assert.deepEqual(cleanModels(junk), {});
});

test('Из списка agy берутся только модели Gemini', () => {
  assert.deepEqual(agyModels('Fetching available models...\r\ngemini-helium-high\tGemini Helium (High)\r\nclaude-opus-5-5-high\tClaude\r\ngemini-pro-orchestrator\tO\r\n'),
    [{ id: 'gemini-helium-high', name: 'Gemini Helium (High)' }]);
});

test('Дело показывает модель, которую назвала программа, а без неё выбранную', () => {
  const e = (seq: number, actor: string, type: string, data: object) => ({ caseId: '002', seq, tMs: seq, actor, type, data }) as unknown as CourtEvent;
  const events = [
    e(1, 'court', 'CASE_OPENED', { project: 'p', branch: 'main', providers: ['claude', 'codex', 'agy'], models: { claude: 'opus', agy: 'gemini-helium-high' } }),
    e(2, 'claude', 'ATTEMPT_STARTED', { stage: 'investigate' }),
    e(3, 'claude', 'ATTEMPT_FINISHED', { ok: true, model: 'claude-opus-5-6' }),
  ];
  assert.equal(buildView(events.slice(0, 2)).providers.claude.model, 'opus');
  const v = buildView(events);
  assert.deepEqual([v.providers.claude.model, v.providers.codex.model, v.providers.agy.model], ['claude-opus-5-6', null, 'gemini-helium-high']);
  const md = reportMarkdown(v, { startedAt: null } as CaseSummary);
  assert.match(md, /Рейна \(Claude Code, модель Claude Opus 5\.6\)/);
  assert.match(md, /Акира \(Codex, модель по умолчанию\)/);
  assert.equal(modelName('gpt-6.3-astra'), 'GPT 6.3 Astra');
  assert.equal(modelName('claude-haiku-5-5-20251001'), 'Claude Haiku 5.5');
});

test('Модель, которой отвечал claude, берётся из его потока', () => {
  const p = ADAPTERS.claude.parser('C:/снимок', []);
  p.push('{"type":"system","subtype":"init","model":"claude-opus-5-6"}');
  p.push('{"type":"assistant","message":{"model":"<synthetic>","content":[]}}');
  assert.equal(p.state.model, 'claude-opus-5-6');
});
