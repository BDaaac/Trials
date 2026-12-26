import { PROVIDERS, type ProviderId } from '../../core/events.ts';
import type { ProviderInfo } from '../../shared/api.ts';
import { CAST } from '../../shared/view.ts';
import { act, isCaseRoute, useApp, useCaseNow, type Route } from '../store.ts';
import { Kin } from './Display.tsx';
import { GearIcon } from './icons.tsx';
import { DemoMark } from './Stamp.tsx';
import './TopBar.css';

type Section = 'case' | 'court' | 'evidence' | 'result';
const SECTION: Partial<Record<Route, Section>> = {
  new: 'case', providers: 'case', cast: 'case', board: 'case', progress: 'case', recovery: 'case',
  arena: 'court', court: 'court', evidence: 'evidence', reconstruction: 'evidence', patch: 'evidence', summary: 'result', verdict: 'result',
};

export const isReady = (p: ProviderInfo): boolean => p.installed && p.loggedIn !== false && !p.problem;

/** Кто в строю: в открытом деле по журналу, иначе по проверке программ. null, пока проверка идёт. */
export function useRoster(): Record<ProviderId, boolean> | null {
  const { providers, file, route } = useApp();
  const now = useCaseNow();
  if (file && isCaseRoute(route)) {
    return Object.fromEntries(PROVIDERS.map((id) => [id, !['failed', 'waived', 'absent'].includes(now.providers[id].state)])) as Record<ProviderId, boolean>;
  }
  return providers && (Object.fromEntries(PROVIDERS.map((id) => [id, providers.some((p) => p.id === id && isReady(p))])) as Record<ProviderId, boolean>);
}

export function TopBar() {
  const { route, file, claimId } = useApp();
  const now = useCaseNow();
  const roster = useRoster();
  const here = SECTION[route];
  const ready = roster ? PROVIDERS.filter((id) => roster[id]).length : null;
  const claim = now.claims.find((c) => c.id === claimId) ?? now.claims[0];
  const tabs: { id: Section; label: string; open: (() => void) | null; why: string }[] = [
    { id: 'case', label: 'Дело', open: () => act.go(file ? 'board' : 'new'), why: '' },
    { id: 'court', label: 'Зал суда', open: file ? () => act.go('court') : null, why: 'Сначала откройте дело' },
    { id: 'evidence', label: 'Улики', open: claim ? () => act.go('evidence', { claimId: claim.id }) : null, why: file ? 'Улик пока нет' : 'Сначала откройте дело' },
    { id: 'result', label: 'Итог', open: file ? () => act.go('summary') : null, why: 'Сначала откройте дело' },
  ];
  const names = roster && PROVIDERS.map((id) => `${CAST[id].name}: ${roster[id] ? 'в строю' : 'вне строя'}`).join(', ');
  return (
    <header className="bar">
      <button type="button" className="bar__logo" onClick={() => act.go('title')} aria-label="THE COURT, на главную">
        <img src={`${import.meta.env.BASE_URL}cast/raven.webp`} alt="" draggable={false} />
        <span className="bar__name"><Kin>The Court</Kin></span>
      </button>
      {file?.summary.demo && isCaseRoute(route) && <DemoMark className="bar__demo" />}
      <nav className="bar__tabs" aria-label="Разделы дела">
        {tabs.map((t) => (
          <button key={t.id} type="button" className="bar__tab" aria-current={here === t.id ? 'page' : undefined} aria-disabled={!t.open || undefined}
            title={t.open ? undefined : t.why} onClick={() => t.open?.()}>
            <span><Kin>{t.label}</Kin></span>
          </button>
        ))}
      </nav>
      <button type="button" className="bar__cast" onClick={() => act.go('cast')} title={names || 'Проверяю программы'}
        aria-label={ready === null ? 'Состав суда, идёт проверка программ' : `Состав суда. В строю ${ready} из 3. ${names}`}>
        <span className="bar__dots" aria-hidden="true">{PROVIDERS.map((id) => <i key={id} className={!roster ? 'is-wait' : roster[id] ? 'is-on' : 'is-off'} />)}</span>
        <b>{ready ?? '…'}/3</b>
      </button>
      <button type="button" className="bar__gear" aria-label="Настройки" title="Настройки" aria-current={route === 'settings' ? 'page' : undefined} onClick={() => act.go('settings')}><GearIcon /></button>
    </header>
  );
}
