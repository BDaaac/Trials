import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import './style/base.css';
import './App.css';
import { InkDefs } from './kit/Backdrop.tsx';
import { closeTop } from './kit/keys.ts';
import { Toast } from './kit/Layer.tsx';
import { useReducedMotion, WIPE } from './kit/motion.ts';
import { TopBar } from './kit/TopBar.tsx';
import { act, useApp, type Route } from './store.ts';

const SCREENS: Record<Route, () => Promise<{ default: ComponentType }>> = {
  title: () => import('./screens/Title.tsx'),
  providers: () => import('./screens/Providers.tsx'),
  cast: () => import('./screens/Cast.tsx'),
  new: () => import('./screens/NewCase.tsx'),
  board: () => import('./screens/Board.tsx'),
  progress: () => import('./screens/Progress.tsx'),
  arena: () => import('./screens/Arena.tsx'),
  court: () => import('./screens/Court.tsx'),
  evidence: () => import('./screens/Evidence.tsx'),
  reconstruction: () => import('./screens/Reconstruction.tsx'),
  recovery: () => import('./screens/Recovery.tsx'),
  summary: () => import('./screens/Summary.tsx'),
  patch: () => import('./screens/Patch.tsx'),
  verdict: () => import('./screens/Verdict.tsx'),
  archive: () => import('./screens/Archive.tsx'),
  settings: () => import('./screens/Settings.tsx'),
};

const HallStage = lazy(() => import('./hud/Scene.tsx'));
const isHall = (r: Route) => r === 'arena' || r === 'court';
/** Здесь зал не нужен: сцена освобождает видеопамять. */
const NO_HALL: readonly Route[] = ['title', 'providers', 'cast', 'new', 'archive'];

/** Ждём, пока новый экран нарисуется: тяжёлый первый кадр рвал движение шторки. Таймер на случай скрытого окна. */
const painted = () => new Promise<void>((r) => {
  requestAnimationFrame(() => requestAnimationFrame(() => r()));
  setTimeout(r, 160);
});

/** Шторка: наклонное тёмное полотно закрывает кадр, экран меняется под ним, полотно уходит дальше. */
function useScreen(route: Route) {
  const wipe = useRef<HTMLDivElement>(null);
  /** Шторка закрыта или закрывается. Быстрый возврат на тот же экран обязан её открыть. */
  const closing = useRef<Promise<unknown> | null>(null);
  const reduced = useReducedMotion();
  const [shown, setShown] = useState<{ route: Route; Screen: ComponentType } | null>(null);
  useEffect(() => {
    let stale = false;
    const el = wipe.current;
    const move = (from: string, to: string, duration: number) => el!.animate([{ translate: from }, { translate: to }], { duration, easing: WIPE.ease, fill: 'both' });
    if (el && !closing.current && !reduced && !document.hidden && shown && shown.route !== route && !(isHall(shown.route) && isHall(route))) {
      // Полотно ещё уходит с прошлого перехода: возвращаем его с того же места, без скачка
      const from = el.getAnimations().some((a) => a.playState === 'running') ? getComputedStyle(el).translate : '-135% 0';
      // Таймер страхует: если анимация встала, экран всё равно откроется
      closing.current = Promise.race([move(from, '0 0', WIPE.close).finished, new Promise((r) => setTimeout(r, WIPE.close * 2))]);
    }
    void Promise.all([SCREENS[route](), closing.current]).then(async ([m]) => {
      if (stale) return;
      setShown({ route, Screen: m.default });
      if (!closing.current) return;
      await painted();
      if (stale) return;
      closing.current = null;
      move('0 0', '135% 0', WIPE.open);
    }).catch((e: unknown) => {
      if (stale) return;
      closing.current = null;
      el?.getAnimations().forEach((a) => a.cancel());
      act.toast(`Экран не открылся. ${e instanceof Error ? e.message : String(e)}`, 'error');
    });
    return () => { stale = true; };
    // shown намеренно не в зависимостях: переход запускает только смена маршрута
  }, [route]);
  return { shown, wipe };
}

/** Настройки доступности живут атрибутами на корне, их читает base.css. */
function useRootSettings() {
  const { textScale, softFlash } = useApp().settings;
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.motion = reduced ? 'reduced' : 'full';
    root.toggleAttribute('data-soft', softFlash);
    root.style.setProperty('--text', String(textScale));
  }, [reduced, softFlash, textScale]);
}

function useBackKey(route: Route) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || (e.target instanceof HTMLSelectElement && e.target.matches(':open'))) return;
      e.preventDefault();
      if (!closeTop() && route !== 'title') act.goBack();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [route]);
}

export function App() {
  const { route } = useApp();
  useRootSettings();
  useBackKey(route);
  const { shown, wipe } = useScreen(route);
  return (
    <div className={`app ${shown?.route === 'title' ? 'app--bare' : ''}`}>
      <InkDefs />
      {shown && shown.route !== 'title' && <TopBar />}
      <div className="app__stage">{shown && <shown.Screen key={shown.route} />}</div>
      {shown && !NO_HALL.includes(shown.route) && <Suspense><HallStage /></Suspense>}
      <div className="wipe" ref={wipe} aria-hidden="true"><i /><i /></div>
      <Toast />
    </div>
  );
}
