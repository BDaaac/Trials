import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ClaimView } from '../../shared/view.ts';
import {
  ArrowUpRightIcon, Backdrop, Button, ChevronIcon, ChevronsIcon, Display, Hero, IconButton, Kin, Paper, Plate, Screen, useHotkeys,
} from '../kit/index.ts';
import { neverRan } from '../hud/exhibits.ts';
import { act, useApp } from '../store.ts';
import { amount, failure, numberOf, passed, runsOf, useProof } from './proof/data.ts';
import { MangaPanel, MonoFilter } from './proof/MangaPanel.tsx';
import { memory, openEvidence, showMoment, useHoldPlayback } from './proof/nav.ts';
import { ClaimTabs, NoClaims } from './proof/parts.tsx';
import { spreads, storyboard } from './proof/scenes.ts';
import './Reconstruction.css';

export default function Reconstruction() {
  const { file, settings } = useApp();
  const { view, claim } = useProof((c) => c.steps.length > 0);
  useHoldPlayback();
  const [at, setAt] = useState(memory.step);
  const list = useRef<HTMLElement>(null);
  const panels = useMemo(() => (claim ? storyboard(claim, file?.events ?? []) : []), [claim, file?.events]);
  const step = Math.min(at, Math.max(0, panels.length - 1));
  const pages = spreads(panels.length, settings.textScale === 1 ? 5 : settings.textScale === 1.25 ? 4 : 3);
  const page = pages.findIndex((p) => p.includes(step));
  const pick = (i: number, focus = false) => {
    const next = Math.max(0, Math.min(panels.length - 1, i));
    memory.step = next;
    setAt(next);
    if (focus) requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-step="${next}"]`)?.focus());
  };
  useHotkeys({ ArrowRight: () => pick(step + 1), ArrowLeft: () => pick(step - 1) });
  if (!claim) return <Screen label="Реконструкция" backdrop={<Backdrop seed={11} />}><NoClaims title="Восстанавливать нечего" view={view} /></Screen>;

  const { before } = runsOf(view, claim);
  const number = numberOf(claim, view.claims);
  const lost = before && neverRan(before);
  const done = before && !before.running && panels.length ? before : null;
  const value = done?.actual ? amount(claim, done.actual) : '';
  const outcome = done && { ok: passed(done), text: passed(done) ? 'Всё как ожидалось' : neverRan(done) ? 'Опыт не состоялся' : value && value.length <= 10 ? `Итог: ${value}` : 'Ожидание нарушено' };
  // Стрелки на самих кадрах и точках: useHotkeys на кнопках молчит.
  const onKeyDown = (e: KeyboardEvent) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    pick(step + d, true);
  };
  const choose = (c: ClaimView) => {
    pick(0);
    act.go('reconstruction', { claimId: c.id });
  };

  return (
    <Screen label={`Реконструкция, улика ${number}`} className="rc" scroll backdrop={<Backdrop seed={11} focus={[930, 160]} splats={8} />}>
      <MonoFilter />
      <header className="rc-head">
        <Display as="h1" size="xl" slab="yellow" bolt under>Реконструкция</Display>
        <div className="rc-head__case">
          <Display as="p" size="lg" slab="paper">{`Улика ${number}`}</Display>
          <Plate tone="ink" size="lg" className="rc-head__title">{claim.title}</Plate>
        </div>
        <ClaimTabs claims={view.claims} value={claim} onPick={choose} className="rc-head__tabs" />
      </header>

      {panels.length === 0 ? (
        <section className="rc-none">
          <Hero who="agy" pose="concede" className="rc-none__hero" />
          <Paper torn className="rc-none__paper">
            <Display as="h2" size="lg">{lost ? 'Опыт не состоялся' : 'Шагов нет'}</Display>
            <p>{lost ? `${failure(before)}. Восстанавливать нечего.` : before ? 'Опыт запускали, но промежуточных шагов он не записал. Рисовать здесь было бы выдумкой.' : 'Опыт по этой улике не запускали, поэтому восстанавливать нечего.'}</p>
            <Button tone="pink" size="lg" slashes onClick={() => openEvidence(claim.id, 'test')}>Открыть тест</Button>
          </Paper>
        </section>
      ) : (
        <>
          <ol className="rc-row" key={`${claim.id}-${page}`} onKeyDown={onKeyDown}>
            {pages[page]!.map((i) => (
              <li key={i} className={i === step ? 'is-on' : ''}>
                <MangaPanel panel={panels[i]!} index={i} active={i === step} outcome={i === panels.length - 1 ? outcome : null} onPick={() => pick(i)} />
              </li>
            ))}
          </ol>
          <footer className="rc-foot">
            {pages.length > 1 && <IconButton label="Прошлый разворот" tone="ink" className="rc-foot__prev" disabled={page === 0} onClick={() => pick(pages[page - 1]![0]!)}><ChevronIcon /></IconButton>}
            <nav className="rc-line" aria-label={`Шаги опыта, всего ${panels.length}`} ref={list} onKeyDown={onKeyDown}>
              {panels.map((p, i) => {
                // Подписи только там, где они помещаются целым словом. Полный текст стоит в самом кадре.
                const named = panels.length <= (settings.textScale === 1 ? 6 : settings.textScale === 1.25 ? 5 : 4);
                return (
                  <button key={p.seq} type="button" data-step={i} tabIndex={i === step ? 0 : -1} className="rc-dot" aria-current={i === step ? 'step' : undefined}
                    title={p.text} aria-label={`Шаг ${i + 1}. ${p.text}`} onClick={() => pick(i)}>
                    <i aria-hidden="true" />
                    <span className="rc-dot__tag"><b><Kin>{String(i + 1).padStart(2, '0')}</Kin></b>{named && <span>{p.short}</span>}</span>
                  </button>
                );
              })}
            </nav>
            {pages.length > 1 && <IconButton label="Следующий разворот" tone="ink" disabled={page === pages.length - 1} onClick={() => pick(pages[page + 1]![0]!)}><ChevronIcon /></IconButton>}
            <div className="rc-foot__go">
              <Button tone="paper" size="sm" icon={<ArrowUpRightIcon />} onClick={() => showMoment(file?.events ?? [], panels[step]!.seq)}>Этот миг в зале</Button>
              <Button tone="pink" className="rc-foot__test" icon={<ChevronsIcon />} onClick={() => openEvidence(claim.id, 'test')}>К тесту</Button>
            </div>
          </footer>
        </>
      )}
    </Screen>
  );
}
