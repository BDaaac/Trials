import { useMemo, useSyncExternalStore } from 'react';
import type { CourtEvent } from '../core/events.ts';
import { DEFAULT_SETTINGS, type CaseFile, type CaseRequest, type ProviderInfo, type RepoInfo, type Settings } from '../shared/api.ts';
import { buildView, type CaseView } from '../shared/view.ts';
import { api } from './api.ts';
import { Player } from './player.ts';

export type Route =
  | 'title' | 'providers' | 'cast' | 'new' | 'board' | 'progress' | 'arena' | 'court'
  | 'evidence' | 'reconstruction' | 'recovery' | 'summary' | 'patch' | 'verdict' | 'archive' | 'settings';

/** Черновик нового дела живёт здесь: экран подключений не стирает введённое. */
export interface Draft {
  repo: RepoInfo | null;
  request: CaseRequest;
}

export interface AppState {
  route: Route;
  /** Откуда пришли: для кнопки «Назад» и Esc. */
  back: Route[];
  file: CaseFile | null;
  /** Открытое обвинение на экранах улики, реконструкции и патча. */
  claimId: string | null;
  providers: ProviderInfo[] | null;
  settings: Settings;
  draft: Draft;
  toast: { id: number; text: string; tone: 'ok' | 'error' } | null;
  hostHidden: boolean;
  /** Табличка с текстом в зале убрана: видна вся картина. Помнится до выхода из программы. */
  textOff: boolean;
  /** Дело, чьи опыты сейчас повторяются. */
  rechecking: string | null;
}

const CASE_ROUTES = new Set<Route>(['board', 'progress', 'arena', 'court', 'evidence', 'reconstruction', 'recovery', 'summary', 'patch', 'verdict']);
export const isCaseRoute = (r: Route) => CASE_ROUTES.has(r);

let state: AppState = {
  route: 'title', back: [], file: null, claimId: null, providers: null, settings: DEFAULT_SETTINGS, toast: null, hostHidden: false, textOff: false, rechecking: null,
  draft: {
    repo: null,
    request: {
      repo: '', ref: '', scope: { kind: 'project' }, includeDirty: false, privatePaths: [], providers: ['claude', 'codex', 'agy'],
      mode: 'full', maxClaims: 3, allowDeps: true, onUnavailable: 'ask',
    },
  },
};
const listeners = new Set<() => void>();
const set = (p: Partial<AppState>) => {
  state = { ...state, ...p };
  for (const l of listeners) l();
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};

export const player = new Player();
export const getApp = (): AppState => state;
export const useApp = (): AppState => useSyncExternalStore(subscribe, () => state);
export const usePlayer = () => useSyncExternalStore(player.subscribe, player.get);

const noEvents: CourtEvent[] = [];

/** Всё дело целиком, независимо от позиции просмотра. */
export function useCaseNow(): CaseView {
  const { file } = useApp();
  const events = file?.events ?? noEvents;
  return useMemo(() => buildView(events, file?.supplement), [events, file?.supplement]);
}

/** Дело на позиции проигрывателя. Сцена и титры берут данные отсюда. */
export function useCaseShown(): CaseView {
  const { file } = useApp();
  const { shown } = usePlayer();
  const events = file?.events ?? noEvents;
  return useMemo(() => buildView(events.slice(0, shown), file?.supplement), [events, shown, file?.supplement]);
}

let toastId = 0;
export const act = {
  go(route: Route, opts: { claimId?: string; replace?: boolean } = {}) {
    if (route === state.route && !opts.claimId) return;
    set({
      route, claimId: opts.claimId ?? state.claimId,
      back: opts.replace || route === state.route ? state.back : [...state.back, state.route].slice(-20),
    });
  },
  goBack() {
    const back = [...state.back];
    const route = back.pop() ?? 'title';
    set({ route, back });
  },
  toast(text: string, tone: 'ok' | 'error' = 'ok') {
    const id = ++toastId;
    set({ toast: { id, text, tone } });
    setTimeout(() => state.toast?.id === id && set({ toast: null }), 5000);
  },
  /** Выполняет запрос к приложению и показывает ошибку человеку, а не в консоль. */
  async run<T>(work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (e) {
      act.toast(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : String(e), 'error');
      return undefined;
    }
  },
  showText(on: boolean) {
    set({ textOff: !on });
  },
  setDraft(p: Partial<Draft>) {
    set({ draft: { ...state.draft, ...p } });
  },
  async refreshProviders() {
    set({ providers: null });
    const providers = await act.run(() => api.providers());
    if (providers) set({ providers });
  },
  /** true — настройки записаны на диск. */
  async saveSettings(settings: Settings): Promise<boolean> {
    set({ settings });
    player.setRate(settings.playbackRate);
    return (await act.run(() => api.setSettings(settings).then(() => true))) ?? false;
  },
  /** from: 'start' — повтор с начала, 'end' — сразу итог или эфир. */
  async openCase(id: string, route: Route, from: 'start' | 'end' = 'start') {
    const file = await act.run(() => api.openCase(id));
    if (!file) return;
    const live = file.summary.status === 'running';
    set({ file, claimId: null });
    player.load(file.events, from === 'start' && !live ? 1 : file.events.length, live);
    act.go(route);
    if (from === 'start' && !live) player.play();
  },
  /** Повтор опытов идёт и после ухода с экрана, поэтому его состояние живёт здесь. */
  async recheck(id: string) {
    if (state.rechecking) return;
    set({ rechecking: id });
    const recheck = await act.run(() => api.recheck(id));
    set({ rechecking: null });
    if (recheck === null) act.toast('Повторная проверка остановлена.');
    if (!recheck) return;
    if (state.file?.summary.id === id) set({ file: { ...state.file, recheck } });
    act.toast(`Повторная проверка дела ${id} закончена.`);
  },
};

api.onEvent((e) => {
  const f = state.file;
  const last = f?.events.at(-1)?.seq ?? 0;
  if (!f || f.summary.id !== e.caseId || e.seq <= last) return;
  if (e.seq > last + 1) {
    // Часть событий прошла, пока дело открывалось. Журнал на диске полный, берём его.
    void api.openCase(e.caseId).then((file) => {
      if (state.file?.summary.id !== e.caseId) return;
      set({ file });
      player.grow(file.events);
    });
    return;
  }
  const events = [...f.events, e];
  const status = e.type === 'CASE_COMPLETED' ? 'done' : e.type === 'CASE_PAUSED' ? 'paused' : e.type === 'CASE_STOPPED' ? 'stopped'
    : e.type === 'CASE_RESUMED' ? 'running' : f.summary.status;
  set({ file: { ...f, events, summary: { ...f.summary, status } } });
  player.grow(events);
});
api.onHostHidden((hostHidden) => set({ hostHidden }));
void api.getSettings().then((settings) => {
  set({ settings, draft: { ...state.draft, request: { ...state.draft.request, models: settings.models } } });
  player.setRate(settings.playbackRate);
});
void act.refreshProviders();
