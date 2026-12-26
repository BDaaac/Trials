// Полка готовых картинок: каждый экран держит только свои ближайшие, остальное освобождается.
export const artUrl = (path: string): string => `${import.meta.env.BASE_URL}${path}.webp`;

const shelf = new Map<string, { img: HTMLImageElement; ok: Promise<boolean> }>();
const wanted = new Map<string, readonly string[]>();

function put(path: string): Promise<boolean> {
  const have = shelf.get(path);
  if (have) return have.ok;
  const img = new Image();
  img.src = artUrl(path);
  const ok = img.decode().then(() => true, () => false);
  shelf.set(path, { img, ok });
  return ok;
}

/** owner держит ровно эти рисунки. Прошлый список того же владельца отпускается. */
export function hold(owner: string, paths: readonly string[]): void {
  if (paths.length) wanted.set(owner, paths); else wanted.delete(owner);
  const keep = new Set([...wanted.values()].flat());
  for (const [path, { img }] of shelf) {
    if (keep.has(path)) continue;
    img.src = '';
    shelf.delete(path);
  }
  for (const path of paths) void put(path);
}

/** Готов ли рисунок; ещё не заказанный начинает загружаться. false: файла нет, показывать нечего. */
export const ready = (path: string): Promise<boolean> => put(path);
