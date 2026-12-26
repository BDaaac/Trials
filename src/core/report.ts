import type { CaseSummary } from '../shared/api.ts';
import { CAST, STATUS_LABEL, actorName, countClaims, failureLabel, modelName, type CaseView, type ClaimView } from '../shared/view.ts';
import { PROVIDERS } from './events.ts';

const OUTCOME: Record<string, string> = {
  PASSED: 'пройден', ASSERTION_FAILED: 'проверка не выполнена', SETUP_ERROR: 'сбой среды', COLLECTION_ERROR: 'тест не загрузился',
  TIMEOUT: 'истекло время', OOM: 'не хватило памяти', NO_SANDBOX: 'нет песочницы',
};
const PHASE = { before: 'исходный код', after: 'с исправлением', suite: 'тесты проекта' };
// Текст моделей не должен ломать таблицы и вставлять разметку.
const plain = (s: string) => s.replace(/\s+/g, ' ').replace(/[<>|`]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '|': '\\|', '`': "'" })[c]!).trim();
const where = (c: ClaimView) => (c.file ? `${c.file}:${c.line}` : 'место не указано');

export function reportMarkdown(v: CaseView, s: CaseSummary): string {
  const n = countClaims(v.claims);
  const out = [
    `# Дело ${v.caseId}: ${plain(v.project)}`, '',
    ...(v.demo ? ['> ДЕМО. Это заранее записанное дело, а не проверка вашего кода.', ''] : []),
    `Ревизия: ${v.baseSha || 'не указана'}, ветка ${plain(v.branch)}.${s.startedAt ? ` Начато ${s.startedAt}.` : ''}`,
    `Файлов в снимке: ${v.files}, исключено: ${v.excluded}.`, '',
    `Подтверждено: ${n.confirmed}. Опровергнуто: ${n.refuted}. Без решения: ${n.open}. Не разобрано: ${v.dropped}.`, '',
    '## Участники', '',
    ...PROVIDERS.filter((p) => v.providers[p].state !== 'absent').map((p) => {
      const x = v.providers[p];
      return `- ${CAST[p].name} (${CAST[p].cli}${x.model ? `, модель ${plain(modelName(x.model))}` : v.demo ? '' : ', модель по умолчанию'}): ${x.problem ? failureLabel(x.problem.kind) : x.state === 'waived' ? 'выбыл из дела' : x.waits || 'работа сдана'}`;
    }), '',
  ];
  for (const c of v.claims) {
    out.push(`## Улика ${c.evidence}. ${plain(c.title)}`, '', `**${STATUS_LABEL[c.status]}.** ${c.reasons.map(plain).join(' ')}`, '', `- Место: ${plain(where(c))}`);
    for (const [k, t] of [['Условие', c.trigger], ['Ожидается', c.expected], ['Основание', c.expectedSource], ['На деле', c.observed], ['Последствие', c.consequence]] as const) {
      if (t) out.push(`- ${k}: ${plain(t)}`);
    }
    out.push('');
    if (c.quote) out.push(...c.quote.split('\n').map((l) => `    ${l}`), '');
    if (c.replies.length) out.push(...c.replies.map((r) => `- ${actorName(r.actor)}: ${plain(r.text)}${r.reason ? ` ${plain(r.reason)}` : ''}`), '');
    if (c.runs.length) {
      out.push('| Запуск | Итог | Пройдено |', '|---|---|---|');
      for (const r of c.runs) out.push(`| ${PHASE[r.phase]} | ${OUTCOME[r.outcome] ?? r.outcome}${r.repeats.length > 1 ? `, повторов ${r.repeats.length}` : ''} | ${r.passed} из ${r.total} |`);
      out.push('');
    }
    if (c.patch) {
      const st = { proposed: 'предложено', verified: 'проверено', rejected: 'отклонено' }[c.patch.status];
      out.push(`Исправление ${st}: ${c.patch.files.map(plain).join(', ')}. ${plain(c.patch.explanation)}`, ...c.patch.problems.map((p) => `- ${plain(p)}`),
        ...(c.patch.review?.reason ? [`- Рецензия, ${CAST[c.patch.review.actor].name}: ${plain(c.patch.review.reason)}`] : []), '');
    }
  }
  out.push('Исправления не применялись. Исходный репозиторий не изменялся.', '');
  return out.join('\n');
}

export function reportSarif(v: CaseView): string {
  const level = { high: 'error', medium: 'warning', low: 'note' } as const;
  return JSON.stringify({
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'THE COURT', rules: [{ id: 'court/claim', shortDescription: { text: 'Обвинение, проверенное опытом' } }] } },
      // В список проблем попадает только доказанное. Остальное есть в отчёте.
      results: v.claims.filter((c) => c.status === 'CONFIRMED' && c.file).map((c) => ({
        ruleId: 'court/claim', level: level[c.severity],
        message: { text: `${v.demo ? 'ДЕМО. ' : ''}${c.title}. ${c.observed} Ожидается: ${c.expected}` },
        locations: [{ physicalLocation: { artifactLocation: { uri: encodeURI(c.file) }, region: { startLine: Math.max(1, c.line), endLine: Math.max(1, c.endLine) } } }],
      })),
    }],
  }, null, 2);
}
