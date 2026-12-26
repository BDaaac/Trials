// Разбор патча для экранов 14 и 15: файлы, счёт строк, короткая выжимка и честное имя состояния.
import type { CaseView, ClaimView, PatchView } from '../../../shared/view.ts';
import { parseDiff, type DiffRow, type MarkTone } from '../../kit/index.ts';

export interface DiffFile { file: string; note: string; added: number; removed: number; text: string }

/** Делит unified diff по файлам. Счётчик строк куска нужен, чтобы удалённая строка «-- x» не сошла за заголовок. */
export function splitDiff(patch: string): DiffFile[] {
  const out: DiffFile[] = [];
  let cur: DiffFile | null = null;
  let left = 0, right = 0;
  const open = (): DiffFile => {
    out.push({ file: '', note: '', added: 0, removed: 0, text: '' });
    return out.at(-1)!;
  };
  for (const line of patch.replace(/\r\n?/g, '\n').split('\n')) {
    if (left > 0 || right > 0) {
      if (line[0] === '+') { right--; cur!.added++; } else if (line[0] === '-') { left--; cur!.removed++; } else if (line[0] !== '\\') { left--; right--; }
      cur!.text += `${line}\n`;
      continue;
    }
    const h = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (h) {
      cur ??= open();
      left = Number(h[1] ?? 1); right = Number(h[2] ?? 1);
      cur.text += `${line}\n`;
    } else if (line.startsWith('diff --git ')) {
      cur = open();
      cur.file = / b\/(.+)$/.exec(line)?.[1] ?? '';
    } else if (line.startsWith('--- ')) {
      if (!cur || cur.text) cur = open();
      const name = line.slice(4).split('\t')[0]!.replace(/^a\//, '');
      if (name === '/dev/null') cur.note = 'новый'; else cur.file ||= name;
    } else if (line.startsWith('+++ ') && cur) {
      const name = line.slice(4).split('\t')[0]!.replace(/^b\//, '');
      if (name === '/dev/null') cur.note = 'удалён'; else cur.file = name;
    }
  }
  return out.filter((f) => f.file || f.text);
}

/** Только изменённые строки и по одной вокруг: вердикту хватает сути, весь патч открывает экран 14. */
export function excerpt(text: string, around = 1): string {
  const rows = parseDiff(text).filter((r) => r.kind !== 'file');
  const keep = rows.map((r, i) => r.kind !== 'hunk' && rows.slice(Math.max(0, i - around), i + around + 1).some((x) => x.kind === 'add' || x.kind === 'del'));
  let out = '';
  let group: DiffRow[] = [];
  const flush = () => {
    if (!group.length) return;
    const count = (k: 'old' | 'new') => group.filter((r) => r[k] !== null).length;
    const first = (k: 'old' | 'new') => group.find((r) => r[k] !== null)?.[k] ?? 0;
    out += `@@ -${first('old')},${count('old')} +${first('new')},${count('new')} @@\n`;
    out += group.map((r) => `${r.kind === 'add' ? '+' : r.kind === 'del' ? '-' : ' '}${r.text}\n`).join('');
    group = [];
  };
  rows.forEach((r, i) => (keep[i] ? group.push(r) : flush()));
  flush();
  return out;
}

export interface PatchState { word: string; tone: MarkTone; text: string; save: string }

/** proposed с замечаниями: опыт и тесты прошли, но рецензента не было. Это не отказ. */
export function patchState(p: PatchView, view: CaseView): PatchState {
  if (p.status === 'verified') return { word: 'Проверено', tone: 'ok', text: '', save: 'Сохранить патч' };
  if (p.status === 'rejected') return { word: 'Отклонено', tone: 'bad', text: 'Суд не принял этот патч.', save: 'Сохранить отклонённый' };
  if (p.problems.length) return { word: 'Предложено', tone: 'warn', text: 'Опыт и тесты прошли. Рецензировать было некому.', save: 'Сохранить без рецензии' };
  return { word: 'Предложено', tone: 'wait', text: view.status === 'running' ? 'Проверка ещё идёт.' : 'Проверка не закончена.', save: 'Сохранить без проверки' };
}

/** Почему патча нет. Последняя запись журнала точнее общих слов. */
export function whyNoPatch(c: ClaimView, view: CaseView): string {
  const said = view.lines.findLast((l) => l.kind === 'patch' && l.claimId === c.id);
  if (said) return said.text;
  if (c.status === 'CONFIRMED') return view.status === 'running' ? 'Ошибка подтверждена. Патч ещё не готов.' : 'Ошибка подтверждена, но исправления в журнале нет.';
  return 'Патч готовят только для подтверждённых ошибок.';
}
