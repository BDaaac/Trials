// Что именно сейчас на сцене: реплика, обвинение, тишина ожидания. Только выводы из журнала и курсора.
import { useEffect, useMemo, useState } from 'react';
import { PROVIDERS, type Actor, type CourtEvent, type ProviderId } from '../../core/events.ts';
import type { CaseStatus } from '../../shared/api.ts';
import { activityOf, CAST, failureLabel, STAGE_LABEL, type CaseView, type ClaimView, type Line, type LineKind, type ProviderView } from '../../shared/view.ts';
import { watchOf, type Watch } from '../art/watch.ts';
import type { MarkTone } from '../kit/index.ts';
import { getApp, player, useApp, useCaseNow, useCaseShown, usePlayer } from '../store.ts';

export interface Moment {
  now: CaseView;
  shown: CaseView;
  line: Line | null;
  claim: ClaimView | null;
  status: CaseStatus;
  /** Дело ещё пополняется: есть куда догонять. */
  open: boolean;
  /** Сколько реплик и фактов появилось после показанного места. */
  missed: number;
  atEnd: boolean;
  /** Говорить некому: участники работают, а последняя запись уже прочитана. */
  quiet: boolean;
}

export function useMoment(): Moment {
  const { file } = useApp();
  const now = useCaseNow();
  const shown = useCaseShown();
  usePlayer();
  const status = file?.summary.status ?? 'done';
  const line = shown.lines.at(-1) ?? null;
  const working = PROVIDERS.some((id) => shown.providers[id].state === 'working');
  const stale = !!line && shown.lastSeq > line.seq;
  const missed = now.lines.length - shown.lines.length;
  return {
    now, shown, line, status, missed,
    claim: shown.claims.find((c) => c.id === line?.claimId) ?? null,
    open: status === 'running' || status === 'paused',
    atEnd: missed === 0,
    quiet: working && (!line || stale || (line.kind === 'info' && line.actor === 'court')
      // Тесты проекта идут рядом с чтением: их итог назовёт ворон, а картину они не прерывают
      || (line.actor === 'runner' && !line.claimId)),
  };
}

/** Переносит показ к событию журнала. */
export function seekTo(seqs: readonly { seq: number }[], seq: number): void {
  const i = seqs.findIndex((e) => e.seq === seq);
  if (i >= 0) player.seek(i + 1);
}

const atJournalEnd = () => player.state.shown >= (getApp().file?.events.length ?? 0);

/** Пауза и пуск. Идущее дело с последней записи продолжается эфиром, а не повтором с начала. */
export function toggleShow(): void {
  const status = getApp().file?.summary.status;
  if (!player.state.playing && (status === 'running' || status === 'paused') && atJournalEnd()) player.toLive();
  else player.toggle();
}

/** Показ догнал идущее дело: дальше он следует за эфиром сам. */
export function useCatchUp(running: boolean): void {
  const { playing, live, shown } = usePlayer();
  useEffect(() => { if (running && playing && !live && atJournalEnd()) player.toLive(); }, [running, playing, live, shown]);
}

let held: { id: string; live: boolean } | null = null;

/** Показ идёт, только пока зал на экране. Уход на улику запоминает место и ход, возврат их восстанавливает. */
export function useHoldPlace(caseId: string | undefined): void {
  const total = useApp().file?.events.length ?? 0;
  useEffect(() => {
    if (held && held.id === caseId) {
      if (player.state.shown < total) player.play();
      else if (held.live) player.toLive();
    }
    held = null;
    return () => {
      if (!caseId || !player.state.playing) return;
      held = { id: caseId, live: player.state.live };
      player.pause();
    };
    // Только вход и выход: рост журнала показ не трогает
  }, [caseId]);
}

export { KIND } from '../../shared/view.ts';

const TOPIC: Partial<Record<LineKind, string>> = {
  claim: 'Обвинение по улике', objection: 'Обсуждение улики', doubt: 'Обсуждение улики', support: 'Обсуждение улики', maintain: 'Обсуждение улики',
  concession: 'Обсуждение улики', note: 'Испытание улики',
  test: 'Испытание улики', step: 'Испытание улики', verdict: 'Вердикт по улике', patch: 'Исправление по улике',
};

/** Чем занят суд одной строкой: «Обсуждение улики 03» или название этапа. */
export function topic({ shown, line, claim, quiet }: Pick<Moment, 'shown' | 'line' | 'claim' | 'quiet'>): string {
  const t = line && !quiet && TOPIC[line.kind];
  return t && claim ? `${t} ${claim.evidence}` : STAGE_LABEL[shown.stage] ?? shown.stage;
}

export const SPEAKER: Record<Exclude<Actor, ProviderId>, { name: string; note: string }> = {
  court: { name: 'Ворон', note: 'Судья' },
  runner: { name: 'Испытание', note: 'Программа' },
};
export const isProvider = (a: Actor): a is ProviderId => a !== 'court' && a !== 'runner';

/** Состояние участника словами. Берётся из журнала, ничего не додумывает. */
export function presence(p: ProviderView, closed: boolean, now: number): { tone: MarkTone; text: string } {
  switch (p.state) {
    case 'working': return { tone: 'wait', text: activityOf(p, now) };
    case 'done': return { tone: 'ok', text: 'готово' };
    case 'failed': return { tone: 'bad', text: `недоступен: ${failureLabel(p.problem?.kind ?? '')}` };
    case 'waived': return { tone: 'off', text: 'выбывает из дела' };
    case 'absent': return { tone: 'off', text: 'в деле не участвует' };
    default: return closed ? { tone: 'ok', text: 'заседание закрыто' } : { tone: 'wait', text: p.waits || 'ждёт слова' };
  }
}

/** Хватает имени файла: полный путь стоит в ходе проверки. */
export const brief = (text: string): string => text.replace(/(?:[^\s/]+\/)+(?=[^\s/])/, '');

/** Часы дела: в эфире настоящее время, в записи время показанного события. */
export function useCaseClock(view: CaseView, first: CourtEvent | undefined, live: boolean): number {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    setTick(Date.now());
    const t = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  return live && first?.utc ? Math.max(view.tMs, tick - Date.parse(first.utc) + first.tMs) : view.tMs;
}

/** Чья картина на экране в этот миг дела. */
export function useWatch(events: readonly CourtEvent[], upTo: number, time: number): Watch | null {
  const seen = useMemo(() => events.filter((e) => e.seq <= upTo), [events, upTo]);
  return useMemo(() => watchOf(seen, time), [seen, time]);
}

export const clock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const speakerName = (a: Actor): string => (isProvider(a) ? CAST[a].name : SPEAKER[a].name);
