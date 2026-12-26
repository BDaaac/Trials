// Состояние экрана «Новое дело»: черновик в сторе, предпросмотр снимка, причина, по которой суд начать нельзя.
import { useEffect, useState } from 'react';
import type { ProviderId } from '../../../core/events.ts';
import type { CaseRequest, CaseSummary, ProviderInfo, RepoInfo, ScopeKind, SnapshotPreview } from '../../../shared/api.ts';
import { CAST } from '../../../shared/view.ts';
import { api } from '../../api.ts';
import { act, getApp, useApp } from '../../store.ts';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');

/** Точно не сможет работать. «Не удалось узнать про вход» сюда не входит: это не отказ. */
export const isBlocked = (p: ProviderInfo): boolean => !p.installed || !p.version || p.loggedIn === false || p.quota.some((q) => q.usedFraction >= 0.995);

/** Правка ложится на свежий черновик, а не на тот, что был при отрисовке. */
export const patchRequest = (p: Partial<CaseRequest>) => act.setDraft({ request: { ...getApp().draft.request, ...p } });

/** С чем сравнивать изменения: основная ветка, а если она и есть текущая, то её последняя сохранённая версия. */
function defaultAgainst(repo: RepoInfo, ref: string): string {
  return ['main', 'master', 'develop'].find((b) => b !== ref && repo.branches.includes(b)) ?? repo.branches.find((b) => b !== ref) ?? ref;
}

export function withScope(req: CaseRequest, repo: RepoInfo, kind: ScopeKind): Partial<CaseRequest> {
  if (kind === 'changes') return { scope: { kind, against: req.scope.against ?? defaultAgainst(repo, req.ref), path: req.scope.path } };
  return { scope: { ...req.scope, kind } };
}

export function useRepo() {
  const { draft } = useApp();
  const { repo, request } = draft;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async () => {
    setError(null);
    const path = await act.run(() => api.pickRepo());
    if (!path) return;
    setBusy(true);
    try {
      const info = await api.inspectRepo(path);
      const same = info.root === repo?.root;
      act.setDraft({
        repo: info,
        request: same ? request : { ...request, repo: info.root, ref: info.branch ?? info.head, scope: { kind: 'project' }, includeDirty: false, privatePaths: [] },
      });
    } catch (e) {
      setError(/not a git repository/i.test(message(e)) ? 'В этой папке нет проекта Git. Выберите другую.' : `Папка не открылась. ${message(e)}`);
    }
    setBusy(false);
  };

  // Пока нас не было, в проекте могли появиться новые правки и ветки. Смотрим и при возврате в окно.
  useEffect(() => {
    let stale = false;
    const look = () => {
      const root = getApp().draft.repo?.root;
      if (root) api.inspectRepo(root).then((info) => { if (!stale && getApp().draft.repo?.root === root) act.setDraft({ repo: info }); }, () => {});
    };
    look();
    window.addEventListener('focus', look);
    return () => { stale = true; window.removeEventListener('focus', look); };
  }, []);
  return { repo, request, busy, error, pick };
}

export type Preview = { state: 'none' | 'busy' } | { state: 'error'; error: string } | { state: 'ready'; data: SnapshotPreview };
let cached: { key: string; data: SnapshotPreview } | null = null;

/** Предпросмотр снимка. Считается через 400 мс после последней правки, прошлый ответ не пропадает при уходе на 02. */
export function usePreview(repo: RepoInfo | null, req: CaseRequest): Preview & { retry: () => void } {
  const key = JSON.stringify([req.repo, req.ref, req.scope, req.includeDirty, req.privatePaths, repo?.head, repo?.dirty]);
  const [got, setGot] = useState<{ key: string; error?: string; data?: SnapshotPreview } | null>(cached);
  const [turn, setTurn] = useState(0);
  const ready = !!repo && !!req.ref && !(req.scope.kind === 'changes' && !req.scope.against);
  useEffect(() => {
    if (!ready || cached?.key === key) return void (ready && setGot(cached));
    let stale = false;
    const t = setTimeout(() => {
      api.previewSnapshot(req).then((data) => {
        cached = { key, data };
        if (!stale) setGot(cached);
      }, (e) => { if (!stale) setGot({ key, error: message(e) }); });
    }, 400);
    return () => { stale = true; clearTimeout(t); };
  }, [key, ready, turn]);
  const retry = () => { setGot(null); setTurn((n) => n + 1); };
  if (!ready) return { state: 'none', retry };
  if (got?.key !== key) return { state: 'busy', retry };
  return got.data ? { state: 'ready', data: got.data, retry } : { state: 'error', error: got.error ?? '', retry };
}

/** Номер будущего дела и дело, которое уже идёт: одновременно работает только одно. */
export function useCaseList() {
  const [list, setList] = useState<CaseSummary[] | null>(null);
  useEffect(() => {
    let stale = false;
    api.listCases().then((l) => { if (!stale) setList(l); }, () => {});
    return () => { stale = true; };
  }, []);
  const last = list?.map((c) => Number(c.id)).filter(Number.isInteger).reduce((a, b) => Math.max(a, b), 1);
  return { next: last === undefined ? null : String(last + 1).padStart(3, '0'), running: list?.find((c) => c.status === 'running') ?? null };
}

export type Tab = 'area' | 'rules' | 'models' | 'snapshot';
/** Почему суд нельзя начать, и где это исправить. */
export interface Block { why: string; tab?: Tab; go?: 'providers' }

export function findBlock(o: {
  repo: RepoInfo | null; picking: boolean; request: CaseRequest; preview: Preview; providers: ProviderInfo[] | null; running: CaseSummary | null;
}): Block | null {
  const { repo, request: r, preview, providers } = o;
  if (o.running) return { why: `Уже идёт дело ${o.running.id}. Дождитесь конца или остановите его.` };
  if (o.picking) return { why: 'Читаю проект.', tab: 'area' };
  if (!repo) return { why: 'Выберите папку проекта.', tab: 'area' };
  if (r.scope.kind === 'folder' && !r.scope.path?.trim()) return { why: 'Укажите папку внутри проекта.', tab: 'area' };
  if (!r.providers.length) return { why: 'Возьмите в дело хотя бы одного участника.' };
  if (r.mode === 'lead' && r.providers.length < 2) return { why: 'Проверять находки некому. Возьмите в дело ещё одного участника.' };
  if (!providers) return { why: 'Проверяю программы участников.' };
  const bad = r.providers.filter((id: ProviderId) => { const p = providers.find((x) => x.id === id); return !p || isBlocked(p); });
  if (bad.length) {
    const names = bad.map((id) => CAST[id].name).join(', ');
    return { why: `${names}: нет связи с программой. Подключите или снимите с дела.`, go: 'providers' };
  }
  if (preview.state === 'busy') return { why: 'Собираю предпросмотр снимка.', tab: 'snapshot' };
  if (preview.state === 'error') return { why: `Снимок не собрался. ${preview.error}`, tab: 'snapshot' };
  if (preview.state === 'ready' && !preview.data.inScope.length) return { why: 'В выбранной области нет файлов для проверки.', tab: 'area' };
  return null;
}

const REASON: Record<string, string> = {
  private: 'Секреты и личные файлы', 'agent-instructions': 'Инструкции для ИИ', 'too-large': 'Больше 1 МБ', link: 'Ссылки на другие файлы',
  submodule: 'Вложенные репозитории', 'unsafe-path': 'Небезопасные имена', binary: 'Не текст', lfs: 'Хранятся в Git LFS',
};
/** Исключённые файлы по причинам, самые частые первыми. */
export function groupExcluded(list: SnapshotPreview['excluded']): { reason: string; paths: string[] }[] {
  const by = new Map<string, string[]>();
  for (const e of list) {
    const reason = REASON[e.reason] ?? e.reason;
    by.set(reason, [...(by.get(reason) ?? []), e.path]);
  }
  return [...by].map(([reason, paths]) => ({ reason, paths })).sort((a, b) => b.paths.length - a.paths.length);
}

const plural = new Intl.PluralRules('ru');
export const count = (n: number, one: string, few: string, many: string) => `${n.toLocaleString('ru')} ${{ one, few, many, other: many, zero: many, two: few }[plural.select(n)]}`;
export const files = (n: number) => count(n, 'файл', 'файла', 'файлов');
export const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} КБ` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`);
