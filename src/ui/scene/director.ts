// Режиссёр: по состоянию дела и текущей реплике выбирает мизансцену.
// Чистая функция: один и тот же журнал всегда даёт один и тот же показ.
import { PROVIDERS, type Actor, type ProviderId } from '../../core/events.ts';
import type { CaseView, Line, LineKind, Pose } from '../../shared/view.ts';
import { castArt } from '../art/pick.ts';
import type { Cue, Shot } from './types.ts';

/** Реплики, из которых складывается спор. Тесты и протокол спор не продолжают. */
const DISPUTE = new Set<LineKind>(['claim', 'objection', 'doubt', 'support', 'maintain', 'concession']);

const asProvider = (a: Actor): ProviderId | null => (a === 'court' || a === 'runner' ? null : a);

/** Возражают автору обвинения, а не тому, кто говорил последним. Сам автор и участники дуэли отвечают прошлому собеседнику. */
function opponent(view: CaseView, line: Line, prev: Line | undefined): ProviderId | null {
  const last = prev && prev.actor !== line.actor ? asProvider(prev.actor) : null;
  const author = view.claims.find((c) => c.id === line.claimId)?.author ?? null;
  const other = author !== line.actor ? author : null;
  return line.kind === 'objection' ? other ?? last : last ?? other;
}

function shotFor(line: Line, prev: Line | undefined): Shot {
  if (line.kind === 'verdict') return 'gavel';
  if (line.actor === 'runner') return 'arena';
  // Ход заседания объявляется на общем плане, решения и остановки — с кафедры.
  if (line.actor === 'court') return line.kind === 'info' ? 'arena' : 'judge';
  if (line.kind === 'objection' && !line.weak) return 'objection';
  if (line.kind === 'doubt') return 'speaker';
  if (DISPUTE.has(line.kind) && prev?.kind === 'objection' && prev.actor !== line.actor) return 'duel';
  return 'speaker';
}

/**
 * Лица на вердикте. Правым и неправым участника делает только записанный исход и его собственные слова
 * до вердикта; согласие и несогласие берутся из строк журнала, последнее слово отменяет прежние.
 */
function verdictPoses(view: CaseView, line: Line): Record<ProviderId, Pose> {
  const poses: Record<ProviderId, Pose> = { claude: 'think', codex: 'think', agy: 'think' };
  if (line.status !== 'CONFIRMED' && line.status !== 'REFUTED') return poses;
  const talk = view.lines.filter((l) => l.seq < line.seq && l.claimId === line.claimId);
  // Автор — тот, кто произнёс обвинение. Нет такой строки, значит и автора суд не знает.
  const author = talk.find((l) => l.kind === 'claim')?.actor;
  const also = author ? view.claims.find((c) => c.id === line.claimId)?.alsoFoundBy ?? [] : [];
  for (const id of PROVIDERS) {
    const last = talk.findLast((l) => l.actor === id && DISPUTE.has(l.kind));
    const withdrew = last?.kind === 'concession';
    const proved = line.status === 'CONFIRMED';
    if (id === author && !withdrew) poses[id] = proved ? 'object' : 'shock';
    else if (last ? last.kind === 'support' : also.includes(id)) poses[id] = proved ? 'speak' : 'concede';
    else if (withdrew) poses[id] = proved ? 'shock' : 'concede';
    else if (last?.kind === 'objection' && !last.weak) poses[id] = proved ? 'shock' : 'object';
    // Сомнение — не опровержение: ни победы, ни поражения. Молчавший просто слушает.
    else poses[id] = last ? 'think' : 'idle';
  }
  return poses;
}

export function cueFor(view: CaseView, line: Line | null, base: 'arena' | 'court' | 'title'): Cue {
  const speaker = line?.actor ?? null;
  // Прошлая реплика того же спора. Строк после line может быть сколько угодно: они не влияют.
  const before = line?.claimId ? view.lines.filter((l) => l.seq < line.seq && l.claimId === line.claimId && DISPUTE.has(l.kind)) : [];
  // Автор отвечает тому, кто опровергал, даже если после него успели высказаться другие.
  const answers = line?.kind === 'maintain' || line?.kind === 'concession';
  const prev = (answers && before.findLast((l) => l.kind === 'objection' && !l.weak)) || before.at(-1);
  const shot: Shot = base === 'title' ? 'title' : base === 'arena' || !line ? 'arena' : shotFor(line, prev);
  const against = line && (shot === 'objection' || shot === 'duel') ? opponent(view, line, prev) : null;
  const claim = view.claims.find((c) => c.id === line?.claimId);
  const author = claim?.author;

  const poses = {} as Record<ProviderId, Pose>;
  for (const id of PROVIDERS) {
    const busy = view.providers[id].state === 'working' || id === against || id === author;
    const agrees = line?.kind === 'claim' && claim?.alsoFoundBy.includes(id);
    poses[id] = line && id === speaker ? line.pose : agrees ? 'speak' : busy ? 'think' : 'idle';
  }
  const faces = line?.kind === 'verdict' && base !== 'title' ? verdictPoses(view, line) : poses;
  return {
    key: line ? `${base}:${view.caseId}:${line.seq}` : `${base}:${view.caseId}`,
    shot,
    speaker: base === 'title' ? null : speaker,
    against,
    poses: faces,
    // Сорвавшийся участник успевает сказать об этом, и только потом его место пустеет.
    absent: PROVIDERS.filter((id) => id !== speaker && ['absent', 'waived', 'failed'].includes(view.providers[id].state)),
    ...castArt(view, line, faces),
  };
}
