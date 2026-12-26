// Раскадровка: какой рисунок поставить к шагу опыта. Рисунок выбирается по виду события и словам шага,
// все надписи на предметах взяты из самой записи.
import type { CourtEvent, ProviderId } from '../../../core/events.ts';
import type { ClaimView, Pose } from '../../../shared/view.ts';

export type Scene =
  | { prop: 'letter'; who: ProviderId; pose: Pose; key: string }
  | { prop: 'screen'; label: string; value: string; accepted: boolean }
  | { prop: 'sign'; who: ProviderId; pose: Pose; text: string }
  | { prop: 'tickets'; who: ProviderId; pose: Pose; keys: string[] }
  | { prop: 'slip'; who: ProviderId; pose: Pose; code: string }
  | { prop: 'pair'; who: ProviderId; pose: Pose; label: string; got: string; want: string }
  | { prop: 'none'; who: ProviderId; pose: Pose };

export interface Panel { seq: number; text: string; short: string; scene: Scene }

const SHORT: Record<string, string> = { REQUEST: 'Запрос', ACCEPTED: 'Принят', TIMEOUT: 'Тайм-аут' };
const TURN: [ProviderId, Pose][] = [['claude', 'think'], ['agy', 'speak'], ['codex', 'think'], ['claude', 'speak'], ['agy', 'think'], ['codex', 'speak']];

/** Подпись под точкой ленты: первые слова шага, без обрыва посреди слова. */
function shorten(text: string): string {
  const head = text.split(/[:,.]/)[0]!.trim();
  const base = head.length >= 4 ? head : text;
  let out = '';
  for (const w of base.split(/\s+/)) {
    if (out && out.length + w.length > 15) break;
    out += (out ? ' ' : '') + w;
  }
  return out.length > 18 ? `${out.slice(0, 17)}…` : out;
}

export function storyboard(c: ClaimView, events: readonly CourtEvent[]): Panel[] {
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const accepted: string[] = [];
  let pairs = 0, plain = 0, asked = 0;
  return c.steps.map((s): Panel => {
    const d = bySeq.get(s.seq)?.data ?? {};
    const key = typeof d.key === 'string' ? d.key : '';
    const panel = (scene: Scene): Panel => ({ seq: s.seq, text: s.text, short: SHORT[s.kind] ? `${SHORT[s.kind]} ${key}`.trim() : scene.prop === 'slip' ? 'Вызов' : scene.prop === 'screen' ? 'Результат' : shorten(s.text), scene });
    if (s.kind === 'REQUEST') return panel({ prop: 'letter', who: 'claude', pose: asked++ ? 'speak' : 'object', key });
    if (s.kind === 'TIMEOUT') return panel({ prop: 'sign', who: 'codex', pose: 'shock', text: 'Тайм-аут' });
    if (s.kind === 'ACCEPTED') {
      accepted.push(key);
      if (accepted.length > 1) return panel({ prop: 'tickets', who: 'agy', pose: 'shock', keys: [...accepted] });
      return panel({ prop: 'screen', label: `запрос ${key}`, value: d.operations === undefined ? '' : `операций: ${String(d.operations)}`, accepted: true });
    }
    const pair = /^(.+?):\s*(.+?)[,;]\s*(?:а\s+)?ожидал(?:ось|ся|ась|ись):?\s*(.+)$/i.exec(s.text);
    if (pair) return panel({ prop: 'pair', who: pairs++ % 2 ? 'claude' : 'codex', pose: pair[2] === pair[3] ? 'think' : pairs % 2 ? 'shock' : 'object', label: pair[1]!, got: pair[2]!, want: pair[3]! });
    const call = /^(?:вызван[аоы]?|вызываем|вызов|запущен[аоы]?|выполнен[аоы]?)\s+(.+)$/i.exec(s.text);
    if (call) return panel({ prop: 'slip', who: 'agy', pose: 'speak', code: call[1]! });
    const result = /^(.*(?:результат|ответ|вернул|получен|вывод|исключени)[^:]*):\s*(.+)$/i.exec(s.text);
    if (result) return panel({ prop: 'screen', label: result[1]!, value: result[2]!, accepted: false });
    const [who, pose] = TURN[plain++ % TURN.length]!;
    return panel({ prop: 'none', who, pose });
  });
}

/** Развороты: не больше per панелей, без одинокой последней. 5 → 5, 6 → 3+3, 9 → 5+4, 12 → 4+4+4. */
export function spreads(n: number, per: number): number[][] {
  const pages = Math.max(1, Math.ceil(n / per));
  const out: number[][] = [];
  let at = 0;
  for (let p = 0; p < pages; p++) {
    const size = Math.ceil((n - at) / (pages - p));
    out.push(Array.from({ length: size }, (_, i) => at + i));
    at += size;
  }
  return out;
}
