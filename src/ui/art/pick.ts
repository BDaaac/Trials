// Какой из вариантов рисунка показать. Только номер дела и журнал до текущей реплики: старое дело всегда выглядит одинаково.
import type { ProviderId } from '../../core/events.ts';
import type { CaseView, Line, Pose } from '../../shared/view.ts';
import { ART, type Art } from './manifest.ts';

export type Gallery = Readonly<Record<string, Art>>;
export const FILE: Record<ProviderId, string> = { claude: 'reina', codex: 'akira', agy: 'iris' };

/** Рисунок и его варианты: reina-speak, reina-speak-b, reina-speak-c. Только те, что есть в списке. */
export const family = (path: string, art: Gallery = ART): string[] =>
  [path, ...[...'bcdefghijklm'].map((x) => `${path}-${x}`)].filter((p) => p in art);

/** Пронумерованная серия: archive-1, archive-2. */
export const series = (path: string, art: Gallery = ART): string[] =>
  Object.keys(art).filter((p) => p.startsWith(`${path}-`) && /^\d+$/.test(p.slice(path.length + 1)));

function seed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Начало серии зависит от key, дальше по кругу: два соседних n никогда не дают один рисунок, если их больше одного. */
export const turn = (list: readonly string[], key: string, n: number): string | null =>
  list.length ? list[(seed(key) + n) % list.length]! : null;

/** Слушают и ждут подолгу: рисунок меняется после собственной реплики, а не после чужой. */
const WAITING = new Set<Pose>(['idle', 'think']);

/** Файл позы из cast без папки. upTo: seq показанной реплики; 0 — вне показа, выбор только по номеру дела. */
export function heroArt(view: Pick<CaseView, 'caseId' | 'lines'>, who: ProviderId, pose: Pose, upTo: number, art: Gallery = ART): string {
  const name = `${FILE[who]}-${pose}`;
  const own = view.lines.filter((l) => l.actor === who && l.seq <= upTo);
  const n = WAITING.has(pose) ? own.length : own.filter((l) => l.pose === pose).length;
  return turn(family(`cast/${name}`, art), `${view.caseId}:${name}`, n)?.slice(5) ?? name;
}

/** Поза судьи. Молоток над головой (raven-wait) перед ударом, крылья в конце дела. */
function judgeArt(view: CaseView, line: Line | null, art: Gallery): string {
  const n = view.lines.filter((l) => l.actor === 'court' && l.seq <= (line?.seq ?? 0)).length;
  const want = line?.actor !== 'court' ? ['raven', 'raven-tilt']
    : line.kind === 'verdict' ? ['raven-wait']
      : line.kind === 'problem' ? ['raven-tilt']
        : view.status === 'done' && line === view.lines.at(-1) ? ['raven-wings'] : ['raven-speak', 'raven'];
  return turn(want.map((w) => `cast/${w}`).filter((p) => p in art), `${view.caseId}:raven`, n)?.slice(5) ?? 'raven';
}

/** Рисунки всех, кто в кадре: добавка к мизансцене. */
export const castArt = (view: CaseView, line: Line | null, poses: Record<ProviderId, Pose>, art: Gallery = ART) => ({
  art: Object.fromEntries(Object.entries(poses).map(([id, pose]) => [id, heroArt(view, id as ProviderId, pose, line?.seq ?? 0, art)])) as Record<ProviderId, string>,
  judge: judgeArt(view, line, art),
});

/** Освещение зала по номеру дела: соседние дела всегда разные, демонстрация 001 в основном зале. */
export function hallArt(caseId: string, art: Gallery = ART): string {
  const list = ['bg/hall-back', ...series('bg/hall-back', art)].filter((p) => p in art);
  const n = Number.parseInt(caseId, 10);
  return (Number.isFinite(n) && list[(n - 1 + list.length) % list.length]) || 'bg/hall-back';
}

/** Крупный план глаз для врезки: другой на каждой следующей врезке этого героя. */
export const eyesArt = (view: Pick<CaseView, 'caseId' | 'lines'>, who: ProviderId, upTo: number, art: Gallery = ART): string | null =>
  turn(['a', 'b', 'c', 'd'].map((x) => `scene/eyes-${who}-${x}`).filter((p) => p in art), `${view.caseId}:eyes-${who}`,
    view.lines.filter((l) => l.kind === 'objection' && l.seq <= upTo).length);

/** Варианты сцены (closed, closed-b, closed-c) с того, что положен этому n: соседние n начинают с разных. */
export function sceneFamily(name: string, n: number, art: Gallery = ART): string[] {
  const list = family(`scene/${name}`, art);
  const from = list.length ? (seed(name) + n) % list.length : 0;
  return [...list.slice(from), ...list.slice(0, from)];
}

export const caseNo = (caseId: string): number => Number.parseInt(caseId, 10) || 0;

/** Рисунок сцены, если он есть: у каждого дела свой вариант. Имена без папки, по порядку желательности. */
export const sceneArt = (caseId: string, ...names: string[]): string | null =>
  names.map((n) => sceneFamily(n, caseNo(caseId))[0]).find((p) => p !== undefined) ?? null;

const VERDICT: Record<string, string> = {
  CONFIRMED: 'verdict-confirmed', REFUTED: 'verdict-refuted', INSUFFICIENT_EVIDENCE: 'verdict-insufficient', CONTESTED: 'verdict-contested', BLOCKED: 'verdict-blocked',
};
/** Рисунок ровно этого статуса. Нет решения или нет файла — ничего, соседний статус не подставляем. */
export const verdictArt = (status: string | undefined, n = 0, art: Gallery = ART): string | null => {
  const name = status && VERDICT[status];
  return (name && sceneFamily(name, n, art)[0]) || null;
};
/** Исправленную ошибку показывает тот, кто её исправил. Нет автора — нет рисунка. */
export const fixedArt = (caseId: string, by: ProviderId | undefined): string | null => (by ? sceneArt(caseId, `verdict-fixed-${by}`) : null);

/** Рисунок решения по улике: соседние улики одного дела и соседние дела получают разные варианты. */
export const claimArt = (view: Pick<CaseView, 'caseId' | 'claims'>, claim: CaseView['claims'][number] | null | undefined): string | null =>
  verdictArt(claim?.status, caseNo(view.caseId) + (claim ? view.claims.findIndex((c) => c.id === claim.id) : 0));
