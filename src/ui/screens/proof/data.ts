// Общие данные экранов доказательств: улика, прогоны, файлы дела. Ничего не додумывает: нет записи — null.
import { useEffect, useState } from 'react';
import type { ArtifactKind } from '../../../shared/api.ts';
import type { CaseView, ClaimView, ReplyView, RunView } from '../../../shared/view.ts';
import { api } from '../../api.ts';
import { neverRan } from '../../hud/exhibits.ts';
import { act, useApp, useCaseNow } from '../../store.ts';

export function useProof(prefer?: (c: ClaimView) => boolean): { id: string; view: CaseView; claim: ClaimView | null } {
  const { file, claimId } = useApp();
  const view = useCaseNow();
  const claim = view.claims.find((c) => c.id === claimId) ?? (prefer && view.claims.find(prefer)) ?? view.claims[0] ?? null;
  return { id: file?.summary.id ?? '', view, claim };
}

/** Файл дела. undefined: ещё читаем, null: файла нет. Пока дело идёт, отсутствующий файл перечитывается. */
export function useArtifact(kind: ArtifactKind, name: string | null | undefined): string | null | undefined {
  const { file } = useApp();
  const id = file?.summary.id;
  const key = id && name ? `${id}|${kind}|${name}` : null;
  const [got, setGot] = useState<{ key: string; text: string | null } | null>(null);
  const live = file?.summary.status === 'running' && !(got?.key === key && got?.text != null);
  const tick = live ? file.events.length : 0;
  useEffect(() => {
    if (!id || !name || !key) return;
    let stale = false;
    void act.run(() => api.artifact(id, kind, name)).then((text) => {
      if (!stale) setGot({ key, text: text ?? null });
    });
    return () => { stale = true; };
  }, [key, tick]);
  if (!key) return null;
  return got?.key === key ? got.text : undefined;
}

/** Номер улики. Снятым обвинениям журнал демонстрации своего номера не даёт: показываем номер обвинения. */
export function numberOf(c: ClaimView, all: readonly ClaimView[]): string {
  const first = all.find((o) => o.evidence === c.evidence) === c;
  return first && /^\d{1,3}$/.test(c.evidence) ? c.evidence : c.id;
}

export interface ClaimRuns {
  before: RunView | null;
  after: RunView | null;
  suiteBefore: RunView | null;
  suiteAfter: RunView | null;
}

export function runsOf(view: CaseView, c: ClaimView): ClaimRuns {
  const last = (list: RunView[], phase: RunView['phase']) => list.findLast((r) => r.phase === phase) ?? null;
  const suiteAfter = last(c.runs, 'suite');
  // В смешанном проекте наборов несколько: сравниваем запуски одного языка.
  const pair = suiteAfter && view.suite.findLast((r) => r.runId === suiteAfter.runId.replace(`after-${c.id}`, 'before'));
  return {
    before: last(c.runs, 'before'), after: last(c.runs, 'after'), suiteBefore: pair || last(view.suite, 'suite'), suiteAfter,
  };
}

const OUTCOME: Record<string, string> = {
  PASSED: 'Прошёл', ASSERTION_FAILED: 'Не прошёл', SETUP_ERROR: 'Сбой подготовки', COLLECTION_ERROR: 'Тест не загрузился',
  TIMEOUT: 'Истекло время', OOM: 'Не хватило памяти', NO_SANDBOX: 'Нет изолированной среды',
};
export const outcomeLabel = (r: RunView): string => (r.running ? 'Идёт' : OUTCOME[r.outcome] ?? r.outcome);
/** Причина, по которой опыта не было: вид сбоя и слова программы. */
export const failure = (r: RunView): string => [outcomeLabel(r), r.detail.trim()].filter(Boolean).join('. ');
export const passed = (r: RunView): boolean => !r.running && r.outcome === 'PASSED';

export const plural = (n: number, one: string, few: string, many: string): string => {
  const d = n % 10, h = n % 100;
  return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
};

/** «Повторов: 3, не прошли: 3». Пусто, если опыт гоняли один раз или повторы не записаны. */
export function repeatsNote(r: RunView): string {
  if (r.repeats.length < 2) return '';
  const ok = r.repeats.filter((x) => x === 'PASSED').length;
  const n = r.repeats.length;
  const lost = r.repeats.filter((outcome) => neverRan({ running: false, outcome })).length;
  if (lost) return lost === n ? `${n} ${plural(n, 'повтор', 'повтора', 'повторов')}, ни один не состоялся` : `Из ${n} повторов прошли ${ok}, не состоялись ${lost}`;
  return ok === n ? `${n} ${plural(n, 'повтор', 'повтора', 'повторов')}, все прошли`
    : ok === 0 ? `${n} ${plural(n, 'повтор', 'повтора', 'повторов')}, все не прошли` : `Из ${n} повторов прошли ${ok}`;
}

/** Опыт кита считает операции на сервере и пишет голое число. Единицу берём из того же журнала. */
export function amount(c: ClaimView, value: string): string {
  if (!/^\d+$/.test(value) || !c.steps.some((s) => s.kind === 'ACCEPTED')) return value;
  return `${value} ${plural(Number(value), 'операция', 'операции', 'операций')}`;
}

export const lines = (c: Pick<ClaimView, 'line' | 'endLine'>): string =>
  !c.line ? '' : c.endLine > c.line ? `${c.line}–${c.endLine}` : String(c.line);

export const place = (c: ClaimView): string => (c.line ? `${c.file} : ${lines(c)}` : c.file);

export const clock = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${p(Math.floor(s / 60))}:${p(s % 60)}`;
};

export const REPLY: Record<ReplyView['verdict'], { word: string; tone: 'ok' | 'bad' | 'warn' | 'off' }> = {
  confirmed: { word: 'Поддержка', tone: 'ok' },
  refuted: { word: 'Возражение', tone: 'bad' },
  unfounded: { word: 'Нет основания', tone: 'bad' },
  not_established: { word: 'Сомнение', tone: 'warn' },
  concede: { word: 'Уступка', tone: 'off' },
  maintain: { word: 'Обвинение настаивает', tone: 'warn' },
};

export const branchNote = (v: CaseView): string => (v.branch ? `Ветка ${v.branch} не изменена` : 'Исходный код не изменён');

/** Сохранение через системное окно. Отмена возвращает null, это не ошибка. */
export async function savePatch(id: string, claimId: string): Promise<void> {
  const path = await act.run(() => api.savePatch(id, claimId));
  if (path) act.toast(`Патч сохранён: ${path}`);
}
export async function saveReport(id: string, format: 'md' | 'sarif'): Promise<void> {
  const path = await act.run(() => api.saveReport(id, format));
  if (path) act.toast(`Отчёт сохранён: ${path}`);
}
