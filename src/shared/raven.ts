// Слова ворона. Он программа, а не ИИ, поэтому фразы заданы заранее. Характер описан в resources/characters/raven.md.
// Фраза не утверждает больше, чем записано в журнале.
import type { FactStatus } from '../core/events.ts';
import type { CaseView } from './view.ts';

export const RAVEN_STAGE: Record<string, string> = {
  investigate: 'Читайте код. Выводы потом.',
  cross: 'Начинаем допрос. Говорите по существу.',
  rebuttal: 'Слово обвинению. Вам возразили, отвечайте.',
  repro: 'Хватит слов. Готовьте опыт.',
  relevance: 'Сначала проверим сам опыт. Подделок не люблю.',
  test: 'К испытанию. Теперь говорит код.',
  patch: 'Сломанное надо чинить. Приступайте.',
  review: 'Починку тоже проверим. На слово не верю.',
};

/** Что ворон добавляет к исходу. Первая фраза для первого такого вердикта, дальше по кругу. */
export const RAVEN_VERDICT: Record<FactStatus, readonly string[]> = {
  CONFIRMED: ['Код сознался.', 'Спорить больше не о чем.', 'Так и запишем.'],
  REFUTED: ['По этой статье код невиновен.', 'Обвинение рассыпалось.', 'Отпустите его.'],
  INSUFFICIENT_EVIDENCE: ['Без улик не сужу.', 'Догадку к делу не подошьёшь.', 'Принесёте больше, вернёмся.'],
  CONTESTED: ['И я в сомнениях.', 'Ответа пока нет.'],
  BLOCKED: ['Гадать не стану.', 'Врать, что проверил, не буду.'],
};

export const RAVEN = {
  open: (id: string, project: string) => `Дело ${id} открыто. Проект ${project}. Тишина в зале.`,
  fixed: ['Исправление проверено. Держится.', 'Исправление проверено. Можно выдохнуть.'],
  unread: 'Опыт и тесты пройдены, но второй участник исправление не смотрел. Имейте в виду.',
  refused: 'Исправление отклонено.',
  paused: 'Заседание приостановлено. Жду решения владельца.',
  resumed: 'Продолжаем. Я всё помню.',
  stopped: 'Проверка остановлена. Дело полежит у меня.',
  closed: 'Заседание закрыто. Молоток отдыхает.',
} as const;

/** Пока участники молчат. О чём они думают, ворон не знает и не говорит. */
export const RAVEN_WAIT = {
  first: 'Первая работа сдана. Вскрою, когда сдадут все.',
  lull: [
    'Тихо. Торопить следствие не стану.', 'Новых файлов не берут. Подождём.', 'Молчание к делу не подшиваю.', 'Сижу. Смазываю шестерёнки.',
    'Долго. Спешка ещё ни одного дела не украсила.', 'Молоток подождёт. Он железный.', 'Скрипит не дверь. Это я.', 'Часы идут. Я тоже на заводе.',
  ],
} as const;

/** Этапы, где суд ждёт всех сразу. */
const TOGETHER = ['investigate', 'cross', 'rebuttal'];

/** Строка ворона под участниками: пауза, первая сданная работа, итог тестов проекта или начало этапа. */
export function ravenWaits(view: Pick<CaseView, 'stage' | 'providers' | 'suite' | 'claims'>, watch: { lull: boolean; pause: number } | null): string {
  if (watch?.lull) return RAVEN_WAIT.lull[watch.pause % RAVEN_WAIT.lull.length]!;
  if (TOGETHER.includes(view.stage) && Object.values(view.providers).some((p) => p.state === 'done' && p.stage === view.stage)) return RAVEN_WAIT.first;
  const suite = view.stage === 'investigate' ? view.suite.at(-1) : undefined;
  if (suite && !suite.running && suite.total > 0)
    return `Тесты проекта: ${suite.passed} из ${suite.total}. ${suite.passed === suite.total ? 'Это ещё не оправдание.' : suite.outcome === 'ASSERTION_FAILED' ? 'Запомним.' : ''}`.trim();
  return RAVEN_STAGE[view.stage] ?? 'Жду.';
}
