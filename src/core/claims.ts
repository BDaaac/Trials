import type { ProviderId } from './events.ts';
import type { Files } from './runners.ts';

export interface Finding {
  title: string;
  /** Короткая публичная реплика персонажа. */
  speech: string;
  file: string;
  line: number;
  quote: string;
  trigger: string;
  expected: string;
  expected_source: string;
  observed: string;
  consequence: string;
  falsifier: string;
  severity: 'high' | 'medium' | 'low';
}

export interface Claim extends Finding {
  id: string;
  evidence: string;
  author: ProviderId;
  alsoFoundBy: ProviderId[];
  endLine: number;
}

export interface Anchor {
  start: number;
  end: number;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Одно короткое слово вроде return есть в любом файле и ничего не подтверждает. Вызов по имени уже говорит о месте. */
function distinctive(quote: string): boolean {
  const found = quote.match(/[\p{L}\p{N}_$]+/gu) ?? [];
  return quote.length >= 4 && (found.length > 1 || (found[0]?.length ?? 0) >= 8 || /[\p{L}_$][\p{L}\p{N}_$]{3,}\(/u.test(quote));
}

/**
 * Ищет цитату в файле. Модель может ошибиться номером строки, но не может
 * сослаться на код, которого нет: такая находка до суда не доходит.
 */
export function locateQuote(source: string, quote: string, near: number): Anchor | null {
  const want = quote.split('\n').map(squash).filter(Boolean);
  if (!distinctive(want.join(' '))) return null;
  const lines = source.split('\n').map(squash);
  const hits: Anchor[] = [];
  for (let i = 0; i < lines.length; i++) {
    let row = i;
    let k = 0;
    while (row < lines.length && k < want.length) {
      if (lines[row] === '' && k > 0) row++;
      else if (lines[row]!.includes(want[k]!)) {
        row++;
        k++;
      } else break;
    }
    if (k === want.length) hits.push({ start: i + 1, end: row });
  }
  return hits.sort((a, b) => Math.abs(a.start - near) - Math.abs(b.start - near))[0] ?? null;
}

// Слова, с которых описывают любую ошибку: их совпадение ни о чём не говорит. Сравниваем по первым четырём буквам.
const COMMON = new Set(('возв функ вмес вызо вызы вызв резу знач полу прои ошиб пров быть этот того кото если когд посл пере долж ожид факт толь '
  + 'коде стро мето така таки тако даже боль один одна одно перв втор числ поэт зате true fals none null').split(' '));

/** Начала слов без имён из самого файла: на одной строке они совпадут и у разных ошибок. */
const words = (s: string, source: string) =>
  new Set((s.toLowerCase().replaceAll('ё', 'е').match(/[\p{L}_][\p{L}\p{N}_]{3,}/gu) ?? [])
    .filter((w) => !/^\w+$/.test(w) || !source.includes(w))
    .map((w) => (/^\w+$/.test(w) ? w : w.slice(0, 4))).filter((w) => !COMMON.has(w.slice(0, 4))));

function alike(a: string, b: string, source: string): { common: number; share: number } {
  const [x, y] = [words(a, source), words(b, source)];
  const common = [...x].filter((w) => y.has(w)).length;
  return { common, share: common / Math.max(1, Math.min(x.size, y.size)) };
}

/** Числа и строки из условия: одинаковый набор означает один и тот же пример. */
const example = (s: string) => [...new Set(s.match(/-?\d+(\.\d+)?|"[^"]*"|'[^']*'/g) ?? [])].map((x) => x.replace(/["']/g, '')).sort().join('|');

/** Вызовы из условия, дословно и без пробелов: every(0).seconds.do(…). Вызов без единого числа или строки примером не считаем. */
const calls = (s: string) => new Set((s.match(/[A-Za-z_][\w.]*(?:\((?:[^()\n]|\([^()\n]*\))*\)[\w.]*)+/g) ?? [])
  .map((x) => x.replace(/\s+/g, '').replace(/\.$/, '')).filter((x) => x.length >= 10 && /\((?:[^)]*[=,])?-?\d|["']/.test(x)));

const RANK = { high: 0, medium: 1, low: 2 };

export interface Docket {
  claims: Claim[];
  dropped: { provider: ProviderId; title: string; reason: string }[];
  /** Находки, вошедшие в чужое обвинение (into — его номер). В делах прежних версий списка нет. */
  merged?: { into: string; provider: ProviderId; finding: Finding }[];
}

/** Нашёл ли участник эту ошибку сам: первым или вместе с автором. */
export const foundBy = (c: Pick<Claim, 'author' | 'alsoFoundBy'>, p: ProviderId): boolean => c.author === p || c.alsoFoundBy.includes(p);

/**
 * Одна ошибка у двух участников. Общих строк мало: на одной строке бывают разные ошибки. Нужны общие слова в сути
 * или тот же пример с тем же ожиданием, или весь пример одного целиком входит в пример другого. Пороги подобраны на пересказах из настоящих дел.
 * Соседние строки и вторая находка того же участника объединяются, только если почти дословны.
 */
function sameBug(m: Omit<Claim, 'id' | 'evidence'>, f: Finding, at: Anchor, provider: ProviderId, source: string): boolean {
  if (m.line > at.end + 1 || at.start > m.endLine + 1) return false;
  const [one, two] = [`${m.title} ${m.observed}`, `${f.title} ${f.observed}`];
  if (squash(one) === squash(two)) return true;
  const gist = alike(one, two, source);
  if (foundBy(m, provider) || m.line > at.end || at.start > m.endLine) return gist.common >= 3 && gist.share >= 0.6;
  // Короткая находка целиком повторяет суть другой или совпала заметная часть длинной.
  if ((gist.common >= 2 && gist.share === 1) || (gist.common >= 3 && gist.share >= 0.35)) return true;
  const [mine, theirs] = [calls(m.trigger), calls(f.trigger)];
  const [few, many] = mine.size <= theirs.size ? [mine, theirs] : [theirs, mine];
  const covered = (x: string) => [...many].some((y) => y.includes(x) || x.includes(y));
  if (few.size && [...few].every(covered) && alike(`${one} ${m.consequence}`, `${two} ${f.consequence}`, source).common >= 2) return true;
  const wanted = alike(m.expected, f.expected, source);
  return !!example(m.trigger) && example(m.trigger) === example(f.trigger) && wanted.common >= 2 && wanted.share >= 0.4;
}

/** Собирает обвинения из независимых находок. При сомнении находки остаются раздельными. */
export function buildDocket(found: ReadonlyMap<ProviderId, readonly Finding[]>, files: Files): Docket {
  const dropped: Docket['dropped'] = [];
  const merged: Omit<Claim, 'id' | 'evidence'>[] = [];
  const joined: { twin: (typeof merged)[number]; provider: ProviderId; finding: Finding }[] = [];
  for (const [provider, list] of found) {
    for (const f of list) {
      const file = f.file.replaceAll('\\', '/').replace(/^\.\//, '');
      const src = files.get(file)?.toString('utf8');
      const at = src === undefined ? null : locateQuote(src, f.quote, f.line);
      if (!at) {
        dropped.push({ provider, title: f.title, reason: src === undefined ? 'Файла нет в снимке.' : 'Процитированного кода нет в файле.' });
        continue;
      }
      const twin = merged.find((m) => m.file === file && sameBug(m, f, at, provider, src!.toLowerCase()));
      if (twin) {
        joined.push({ twin, provider, finding: { ...f, file, line: at.start } });
        if (twin.author !== provider && !twin.alsoFoundBy.includes(provider)) twin.alsoFoundBy.push(provider);
        if (RANK[f.severity] < RANK[twin.severity]) twin.severity = f.severity;
      } else {
        merged.push({ ...f, file, line: at.start, endLine: at.end, author: provider, alsoFoundBy: [] });
      }
    }
  }
  // Предел обвинений режет список с конца: при равной тяжести вперёд идёт то, что независимо увидели несколько участников.
  merged.sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.alsoFoundBy.length - a.alsoFoundBy.length || a.file.localeCompare(b.file) || a.line - b.line);
  return {
    dropped,
    merged: joined.map(({ twin, provider, finding }) => ({ into: `F${String(merged.indexOf(twin) + 1).padStart(2, '0')}`, provider, finding })),
    claims: merged.map((m, i) => {
      const n = String(i + 1).padStart(2, '0');
      return { ...m, id: `F${n}`, evidence: n };
    }),
  };
}

export interface Edit {
  file: string;
  old: string;
  new: string;
}

/** Применяет правки к копии файлов в памяти. Неточное совпадение — отказ, а не догадка. */
export function applyEdits(files: Files, edits: readonly Edit[]): { files: Map<string, Buffer>; touched: string[] } | { error: string } {
  if (!edits.length) return { error: 'Исправление пустое.' };
  const next = new Map(files);
  const touched = new Set<string>();
  for (const e of edits) {
    const file = e.file.replaceAll('\\', '/').replace(/^\.\//, '');
    const src = next.get(file)?.toString('utf8');
    if (src === undefined) return { error: `Файла ${file} нет в снимке.` };
    const crlf = src.includes('\r\n');
    const fit = (s: string) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s.replaceAll('\r\n', '\n'));
    const count = e.old ? src.split(fit(e.old)).length - 1 : 0;
    if (count !== 1) return { error: `Фрагмент в ${file} найден ${count} раз, нужен ровно один.` };
    next.set(file, Buffer.from(src.replace(fit(e.old), () => fit(e.new)), 'utf8'));
    touched.add(file);
  }
  return { files: next, touched: [...touched].sort() };
}

const TEST_PATH = /(^|\/)(tests?|__tests__|__snapshots__|testdata|spec|\.github)\//i;
const TEST_FILE = /(^|\/)(conftest\.py|pytest\.ini|tox\.ini|test_[^/]*\.py|[^/]*_test\.(py|go)|tests?\.py|pyproject\.toml|setup\.cfg|[^/]*\.(test|spec)\.[cm]?[jt]sx?|(jest|vitest|vite)\.(config|setup|workspace)\.[^/]+|package(-lock)?\.json)$/i;

/** Файлы, которыми исправление могло бы ослабить проверку. */
export const isProtected = (path: string): boolean => TEST_PATH.test(path) || TEST_FILE.test(path);
