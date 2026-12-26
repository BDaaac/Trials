// Что должно звучать. Чистые функции от журнала: одно и то же дело звучит одинаково.
import type { CourtEvent } from '../../core/events.ts';

/** Музыка сцены. Тема держится всю сцену, а не одну реплику: частая смена звучит рвано. */
export type Mood = 'title' | 'archive' | 'close' | 'inquiry' | 'hearing' | 'dispute' | 'trial' | 'repair' | 'hush';

/** Сцены дела по порядку. Назад музыка не возвращается: поддержка после спора не снимает накал. */
const ACTS: readonly Mood[] = ['inquiry', 'hearing', 'dispute', 'hush', 'trial', 'repair', 'close'];
const [OPEN, HEARING, DISPUTE, WAIT, TRIAL, REPAIR, DONE] = [0, 1, 2, 3, 4, 5, 6];
const STAGE: Record<string, number> = {
  open: OPEN, investigate: OPEN, cross: HEARING, rebuttal: DISPUTE, repro: WAIT, relevance: WAIT, test: TRIAL, verdict: TRIAL, patch: REPAIR, review: REPAIR,
};

const isSuite = (e: CourtEvent) => e.data.phase === 'suite';

/** Музыка после первых shown событий. Читает только показанное. */
export function moodAt(events: readonly CourtEvent[], shown: number): Mood {
  let act = OPEN;
  let halted = false;
  const reach = (n: number) => { act = Math.max(act, n); };
  const end = Math.min(shown, events.length);
  for (let i = 0; i < end; i++) {
    const e = events[i]!;
    switch (e.type) {
      case 'STAGE': reach(STAGE[String(e.data.stage)] ?? OPEN); break;
      case 'CLAIM': case 'SUPPORT': case 'CONCESSION': reach(HEARING); break;
      case 'OBJECTION': reach(DISPUTE); break;
      // Собственные тесты проекта идут фоном: сцена из-за них не меняется
      case 'TEST_STARTED': if (!isSuite(e)) reach(TRIAL); break;
      case 'PATCH_CREATED': reach(REPAIR); break;
      case 'CASE_PAUSED': case 'CASE_STOPPED': halted = true; break;
      case 'CASE_RESUMED': halted = false; break;
      case 'CASE_COMPLETED': halted = false; act = DONE; break;
      default: break;
    }
  }
  return halted ? 'hush' : ACTS[act]!;
}

/** Дыхание музыки на показанном событии: итог опыта она пропускает вперёд, перед приговором замирает. */
export function breathAt(e: CourtEvent | undefined): 'open' | 'hold' | 'verdict' {
  if (e?.type === 'VERDICT') return 'verdict';
  return e?.type === 'TEST_FINISHED' && !isSuite(e) ? 'hold' : 'open';
}

const passed = (d: CourtEvent['data']) => (d.outcome === undefined ? d.passed === d.total : d.outcome === 'PASSED');

/** Звук события из bank.json. null: событие беззвучно. Приговор звучит отдельно, вместе с ударом молотка. */
export function soundOf(e: CourtEvent): string | null {
  const d = e.data;
  switch (e.type) {
    case 'CASE_OPENED': return 'open';
    case 'STAGE': return d.stage === 'done' ? null : 'stage';
    case 'CLAIM': return 'claim';
    case 'CLAIM_DROPPED': return 'dropped';
    case 'OBJECTION': return 'objection';
    case 'SUPPORT': return 'support';
    case 'CONCESSION': return 'concession';
    case 'TEST_STARTED': return isSuite(e) ? 'step' : 'trial';
    case 'REQUEST': case 'ACCEPTED': case 'STEP': return 'step';
    case 'TIMEOUT': return 'lost';
    case 'TEST_FINISHED': return passed(d) ? 'passed' : d.outcome === undefined || d.outcome === 'ASSERTION_FAILED' ? 'failed' : 'lost';
    case 'PATCH_CREATED': return 'patch';
    case 'PATCH_REVIEWED': return d.approved === false ? 'rejected' : 'support';
    case 'PATCH_VERIFIED': return 'verified';
    case 'PATCH_REJECTED': return d.pending ? 'stage' : 'rejected';
    // Отказ участника. Остановку просил человек, о ней скажет сам суд
    case 'ATTEMPT_FINISHED': return d.ok === true || d.kind === 'STOPPED' ? null : 'lost';
    case 'CASE_PAUSED': case 'CASE_STOPPED': return 'halt';
    case 'CASE_RESUMED': return 'resume';
    case 'CASE_COMPLETED': return 'closing';
    default: return null;
  }
}

/** Боёк касается подставки, когда камера долетела до кафедры, а кадр раскалывается ещё через 1050 мс (scene/actors.ts, scene/loop.ts). */
export const STRIKE_MS = 1200;
export const SPLIT_MS = 1050;

/** План приговора, если сцена о своих моментах не сообщает. hold: сколько событие стоит на экране. */
export function verdictPlan(hold: number, still: boolean, trio: boolean): { strike: number; split: number | null } {
  const strike = still ? 60 : Math.max(60, Math.min(STRIKE_MS, hold - 120));
  const split = strike + SPLIT_MS;
  return { strike, split: !still && trio && split + 300 < hold ? split : null };
}

/** Все ли трое на месте к этому событию: только тогда кадр делится на три. */
export function trioAt(events: readonly CourtEvent[], shown: number): boolean {
  const gone = new Set<string>();
  for (const e of events.slice(0, shown)) {
    if (e.type === 'CASE_OPENED' && Array.isArray(e.data.providers)) {
      for (const id of ['claude', 'codex', 'agy']) if (!e.data.providers.includes(id)) gone.add(id);
    } else if (e.type === 'ATTEMPT_FINISHED' && e.data.ok !== true) gone.add(e.actor);
    else if (e.type === 'ATTEMPT_STARTED') gone.delete(e.actor);
    else if (e.type === 'PROVIDER_WAIVED') gone.add(String(e.data.provider));
    else if (e.type === 'RETRY_APPROVED') gone.delete(String(e.data.provider));
  }
  return gone.size === 0;
}
