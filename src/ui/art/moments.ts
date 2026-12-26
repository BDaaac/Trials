// Когда показать полнокадровый рисунок. Чистая функция журнала: только записанное событие и только его настоящие участники.
import { isMisquote, PROVIDERS, type CourtEvent, type ProviderId } from '../../core/events.ts';
import { buildView } from '../../shared/view.ts';
import { beatMs } from '../player.ts';
import { cueFor } from '../scene/director.ts';
import { ART } from './manifest.ts';
import { caseNo, eyesArt, sceneFamily, type Gallery } from './pick.ts';

/** Длительность показа и наименьший промежуток между началами двух показов при обычной скорости. */
export const SCENE_MS = 1900;
const GAP_MS = 4000;
/** Согласие звучит часто: ему полнокадровый рисунок положен реже, чем спору. */
const QUIET_GAP_MS = 9000;
/** Второй раз за дело тот же повод показываем другим рисунком и не раньше, чем через столько. */
const AGAIN_MS = 15000;

/** Пара спора ровно та, что стоит в кадре у режиссёра. Мягкое сомнение без врезки сценой не становится. */
function pairOf(events: readonly CourtEvent[], i: number): string | null {
  const view = buildView(events.slice(0, i + 1));
  const { shot, speaker, against } = cueFor(view, view.lines.at(-1) ?? null, 'court');
  if (shot !== 'objection' || !against || !PROVIDERS.includes(speaker as ProviderId)) return null;
  return PROVIDERS.filter((id) => id === speaker || id === against).join('-');
}

/** Исход опыта одним словом. Повторы разошлись или опыт не запустился — слова нет. */
function outcomeOf(d: Record<string, unknown>): string | null {
  const all = new Set([d.outcome, ...(Array.isArray(d.repeats) ? d.repeats : [])]);
  return all.size !== 1 ? null : all.has('ASSERTION_FAILED') ? 'probe-failed' : all.has('PASSED') ? 'probe-passed' : null;
}

/** Номер события -> рисунок. Каждый рисунок не больше одного раза за дело, вариант выбирает номер дела; продолжение журнала прошлых решений не меняет. */
export function scenesOf(events: readonly CourtEvent[], art: Gallery = ART): ReadonlyMap<number, string> {
  const show = new Map<number, string>();
  const used = new Set<string>();
  const shownAt = new Map<string, number>();
  const n = caseNo(events[0]?.caseId ?? '');
  const accused = new Set<string>();
  const members = events[0]?.type === 'CASE_OPENED' ? events[0].data.providers : null;
  const team = new Set<string>(Array.isArray(members) ? members : PROVIDERS);
  const fixers = new Map<unknown, string>();
  let at = 0, last = -Infinity;
  events.forEach((e, i) => {
    const d = e.data;
    const player = PROVIDERS.includes(e.actor as ProviderId);
    let want: string[] = [];
    let gap = GAP_MS;
    switch (e.type) {
      case 'CASE_OPENED': {
        const all = PROVIDERS.filter((id) => team.has(id));
        want = all.length === 3 ? ['open-trio'] : all.length === 2 ? [`open-${all.join('-')}`] : [];
        break;
      }
      case 'CLAIM_DROPPED': if (isMisquote(e)) want = ['misquote']; break;
      case 'CLAIM':
        if (player && !accused.has(e.actor)) want = [`claim-${e.actor}`];
        accused.add(e.actor);
        break;
      case 'OBJECTION': {
        const pair = pairOf(events, i);
        if (pair) want = [`clash-${pair}`];
        break;
      }
      case 'SUPPORT':
        if (player) want = [`${d.verdict === 'maintain' ? 'maintain' : 'agree'}-${e.actor}`];
        if (d.verdict !== 'maintain') gap = QUIET_GAP_MS;
        break;
      case 'CONCESSION': if (player) want = [`concede-${e.actor}`]; break;
      // Ирис на рисунке, только если опыт в журнале начала она сама. Иначе лаборатория без людей.
      case 'NOTE': if (e.actor === 'agy' && e.key?.startsWith('note:probe:')) want = ['lab-1']; break;
      case 'TEST_STARTED':
        if (d.phase !== 'suite' && d.phase !== 'after') want = e.actor === 'agy' ? ['lab-1', 'lab-2'] : ['lab-2'];
        break;
      // Опыт на исходном коде. Повтор с исправлением покажет PATCH_VERIFIED.
      case 'TEST_FINISHED': {
        const result = (d.phase ?? 'before') === 'before' && d.claim ? outcomeOf(d) : null;
        if (result) want = [result];
        break;
      }
      case 'PATCH_CREATED': if (player) fixers.set(d.claim, e.actor); break;
      // На рисунке тот, кто исправил. Автор неизвестен — рисунка нет.
      case 'PATCH_VERIFIED': {
        const by = fixers.get(d.claim) ?? [...fixers.values()].at(-1);
        if (by) want = [...(by === 'agy' ? ['patch-verified'] : []), `verdict-fixed-${by}`];
        break;
      }
      case 'CASE_PAUSED': want = team.size === 3 && n % 2 ? ['recess-trio', 'recess'] : ['recess']; break;
      case 'PROVIDER_WAIVED': team.delete(String(d.provider)); want = [`lost-seat-${String(d.provider)}`, 'lost-seat']; break;
      // Последний кадр дела: ждать нечего, достаточно, чтобы прошлый рисунок успел уйти.
      case 'CASE_COMPLETED': want = team.size === 3 ? ['closed'] : ['recess']; gap = SCENE_MS; break;
    }
    const ready = want.filter((w) => at - (shownAt.get(w) ?? -Infinity) >= AGAIN_MS)
      .map((w) => [w, sceneFamily(w, n, art).find((p) => !used.has(p))] as const).find(([, p]) => p);
    const name = ready?.[1];
    if (ready && name && at - last >= gap) {
      shownAt.set(ready[0], at);
      show.set(e.seq, name);
      used.add(name);
      last = at;
    }
    at += beatMs(e);
  });
  return show;
}

export interface Ahead { cast: string[]; pictures: string[] }

/** Что понадобится сейчас и на ближайших репликах: остальное из памяти можно отпустить. */
export function aheadOf(events: readonly CourtEvent[], shown: number, scenes: ReadonlyMap<number, string>, art: Gallery = ART): Ahead {
  const cast = new Set<string>(), pictures = new Set<string>();
  let lines = 0, seen = -1;
  for (let i = Math.max(1, shown); i <= events.length && lines < 3; i++) {
    if (i > shown && beatMs(events[i - 1]!) === 0) continue;
    const view = buildView(events.slice(0, i));
    const line = view.lines.at(-1);
    if (!line || line.seq === seen) continue;
    seen = line.seq;
    lines++;
    const cue = cueFor(view, line, 'court');
    for (const id of PROVIDERS) if (!cue.absent.includes(id) && cue.art) cast.add(cue.art[id]);
    if (cue.judge) cast.add(cue.judge);
    if (cue.shot === 'gavel') cast.add('raven-gavel');
    if (cue.shot === 'objection') {
      for (const id of [cue.speaker, cue.against]) {
        const eyes = PROVIDERS.includes(id as ProviderId) && eyesArt(view, id as ProviderId, line.seq, art);
        if (eyes) pictures.add(eyes);
      }
    }
    const scene = scenes.get(line.seq);
    if (scene) pictures.add(scene);
  }
  return { cast: [...cast], pictures: [...pictures] };
}
