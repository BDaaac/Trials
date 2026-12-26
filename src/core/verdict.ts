import type { FactStatus } from './events.ts';

export type RunOutcome =
  | 'PASSED'
  | 'ASSERTION_FAILED'
  | 'SETUP_ERROR'
  | 'COLLECTION_ERROR'
  | 'TIMEOUT'
  | 'OOM'
  | 'NO_SANDBOX';

/**
 * Опыт: тест утверждает ОЖИДАЕМОЕ поведение, поэтому при настоящей ошибке он падает.
 * outcomes — результаты повторных прогонов одного теста на исходной ревизии.
 */
export interface Experiment {
  id: string;
  outcomes: readonly RunOutcome[];
  /** Рецензент проверил: тест проверяет именно это обвинение. null — рецензии не было. */
  relevanceApproved: boolean | null;
  /** Падение произошло на проверке из обвинения, а не по посторонней причине. */
  failedForClaimedReason: boolean;
}

export interface Ruling {
  status: FactStatus;
  reasons: string[];
  decisive: string[];
}

const isEnvironment = (o: RunOutcome) => o !== 'PASSED' && o !== 'ASSERTION_FAILED';

/**
 * Решение по факту. Намеренно не принимает мнения моделей:
 * согласие трёх агентов не является доказательством.
 */
export function ruleOnClaim(experiments: readonly Experiment[]): Ruling {
  if (experiments.length === 0) {
    return { status: 'INSUFFICIENT_EVIDENCE', reasons: ['Проверяемого опыта нет.'], decisive: [] };
  }

  const supports: string[] = [];
  const contradicts: string[] = [];
  const unstable: string[] = [];
  const blocked: string[] = [];
  const irrelevant: string[] = [];
  const unreviewed: string[] = [];

  for (const e of experiments) {
    const useful = e.outcomes.filter((o) => !isEnvironment(o));
    // Повтор без песочницы не дал никакого результата, сравнивать его не с чем.
    if (useful.length === 0 || e.outcomes.includes('NO_SANDBOX')) blocked.push(e.id);
    // Сбой среды среди повторов — тоже разный результат: один удачный проход из трёх ничего не доказывает.
    else if (new Set(e.outcomes).size > 1) unstable.push(e.id);
    else if (e.relevanceApproved === null) unreviewed.push(e.id);
    else if (!e.relevanceApproved) irrelevant.push(e.id);
    else if (useful[0] === 'PASSED') contradicts.push(e.id);
    else if (e.failedForClaimedReason) supports.push(e.id);
    else irrelevant.push(e.id);
  }

  if (unstable.length || (supports.length && contradicts.length)) {
    return {
      status: 'CONTESTED',
      reasons: [unstable.length ? 'Повторы одного опыта дали разный результат.' : 'Опыты противоречат друг другу.'],
      decisive: [...unstable, ...supports, ...contradicts],
    };
  }
  if (supports.length) {
    return { status: 'CONFIRMED', reasons: ['Ошибка воспроизведена, ожидаемое поведение нарушено.'], decisive: supports };
  }
  if (contradicts.length) {
    return { status: 'REFUTED', reasons: ['Опыт в границах обвинения показал ожидаемое поведение.'], decisive: contradicts };
  }
  if (irrelevant.length) {
    return {
      status: 'INSUFFICIENT_EVIDENCE',
      reasons: ['Опыт выполнен, но не принят как доказательство.'],
      decisive: irrelevant,
    };
  }
  if (unreviewed.length) {
    return { status: 'INSUFFICIENT_EVIDENCE', reasons: ['Опыт выполнен, но рецензии не было.'], decisive: unreviewed };
  }
  return { status: 'BLOCKED', reasons: ['Среда не позволила выполнить опыт.'], decisive: blocked };
}

export interface PatchCheck {
  caseBaseSha: string;
  currentBaseSha: string;
  before: RunOutcome;
  beforeFailedForClaimedReason: boolean;
  after: RunOutcome;
  /** Имена тестов, проходивших до и после исправления, в одинаковых условиях. */
  baselinePassed: readonly string[];
  afterPassed: readonly string[];
  /** Почему тесты проекта с исправлением не выполнились. */
  suiteTrouble?: string | null;
  patchedFiles: readonly string[];
  /** Файлы воспроизведения и существующих тестов. */
  protectedTestFiles: readonly string[];
  /** null — рецензировать некому или рецензент не ответил. */
  reviewerApproved: boolean | null;
}

export interface PatchRuling {
  verified: boolean;
  /** Опыт и тесты пройдены, не хватает только рецензии: это не отказ. */
  pending: boolean;
  problems: string[];
}

const norm = (p: string) => p.replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase();

export function ruleOnPatch(c: PatchCheck): PatchRuling {
  const problems: string[] = [];
  if (c.caseBaseSha !== c.currentBaseSha) problems.push('Дело устарело: базовая ревизия изменилась.');
  if (c.before !== 'ASSERTION_FAILED' || !c.beforeFailedForClaimedReason) {
    problems.push('До исправления тест не падал по заявленной причине.');
  }
  if (c.after !== 'PASSED') problems.push('После исправления тест не прошёл.');

  const guarded = new Set(c.protectedTestFiles.map(norm));
  const touched = c.patchedFiles.filter((f) => guarded.has(norm(f)));
  if (touched.length) problems.push(`Исправление меняет тесты: ${touched.join(', ')}.`);

  // Считаем одинаковые имена: иначе второй тест с тем же именем прячет поломку первого.
  const left = new Map<string, number>();
  for (const t of c.afterPassed) left.set(t, (left.get(t) ?? 0) + 1);
  const lost = c.baselinePassed.filter((t) => {
    const n = left.get(t) ?? 0;
    left.set(t, n - 1);
    return n <= 0;
  });
  if (c.suiteTrouble) problems.push(`Тесты проекта с исправлением не выполнились: ${c.suiteTrouble}`);
  else if (lost.length) problems.push(`Регрессии: ${lost.join(', ')}.`);

  const pending = c.reviewerApproved === null && !problems.length;
  if (c.reviewerApproved === null) problems.push('Рецензии второго участника нет.');
  else if (!c.reviewerApproved) problems.push('Второй участник не подтвердил изменение.');
  return { verified: problems.length === 0, pending, problems };
}
