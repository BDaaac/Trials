// Мини-подсветка для Python, JavaScript и TypeScript. Один проход регулярным выражением, без разбора синтаксиса.
export type Lang = 'py' | 'js' | 'text';
export interface Token { text: string; kind: '' | 'kw' | 'str' | 'num' | 'com' | 'fn' | 'lit' }

const KW = {
  py: 'and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield',
  js: 'abstract as async await break case catch class const continue debugger declare default delete do else enum export extends finally for from function get if implements import in instanceof interface keyof let namespace new of private protected public readonly return satisfies set static super switch throw try type typeof var void while yield',
};
const LIT = new Set('True False None self cls true false null undefined this NaN Infinity'.split(' '));
const words = { py: new Set(KW.py.split(' ')), js: new Set(KW.js.split(' ')) };
const RE = {
  py: /(#[^\n]*)|([rbfuRBFU]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?))|(\b\d[\w.]*)|([A-Za-zА-Яа-яЁё_$][\wА-Яа-яЁё$]*)|([\s\S])/g,
  js: /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(`(?:\\[\s\S]|[^`\\])*`?|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(\b\d[\w.]*)|([A-Za-zА-Яа-яЁё_$][\wА-Яа-яЁё$]*)|([\s\S])/g,
};

export const langOf = (file: string): Lang =>
  /\.pyi?$/i.test(file) ? 'py' : /\.([cm]?[jt]sx?|json)$/i.test(file) ? 'js' : 'text';

export function tokenize(code: string, lang: Lang): Token[] {
  if (lang === 'text') return [{ text: code, kind: '' }];
  const out: Token[] = [];
  const push = (text: string, kind: Token['kind']) => {
    const last = out.at(-1);
    if (last && last.kind === kind) last.text += text;
    else out.push({ text, kind });
  };
  for (const m of code.matchAll(RE[lang])) {
    const [text, com, str, num, word] = m;
    if (com) push(text, 'com');
    else if (str) push(text, 'str');
    else if (num) push(text, 'num');
    else if (word) push(text, words[lang].has(word) ? 'kw' : LIT.has(word) ? 'lit' : /^\s*\(/.test(code.slice(m.index + text.length, m.index + text.length + 4)) ? 'fn' : '');
    else push(text, '');
  }
  return out;
}

/** Токены по строкам: многострочные строки и комментарии сохраняют цвет. */
export function highlightLines(code: string, lang: Lang): Token[][] {
  const lines: Token[][] = [[]];
  for (const t of tokenize(code.replace(/\r\n?/g, '\n'), lang)) {
    t.text.split('\n').forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines.at(-1)!.push({ text: part, kind: t.kind });
    });
  }
  return lines;
}

export interface DiffRow { kind: 'add' | 'del' | 'ctx' | 'hunk' | 'file'; old: number | null; new: number | null; text: string }

export function parseDiff(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let o = 0, n = 0, left = 0, right = 0;
  for (const line of patch.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line);
    if (h) {
      o = Number(h[1]); n = Number(h[3]); left = Number(h[2] ?? 1); right = Number(h[4] ?? 1);
      rows.push({ kind: 'hunk', old: null, new: null, text: h[5] ? `Строка ${n}: ${h[5]}` : `Строка ${n}` });
    } else if (left > 0 || right > 0) {
      const c = line[0], text = line.slice(1);
      if (c === '+') { rows.push({ kind: 'add', old: null, new: n++, text }); right--; }
      else if (c === '-') { rows.push({ kind: 'del', old: o++, new: null, text }); left--; }
      else if (c !== '\\') { rows.push({ kind: 'ctx', old: o++, new: n++, text }); left--; right--; }
    } else if (line.startsWith('+++ ') || (line.startsWith('--- ') && !line.includes('/dev/null'))) {
      const text = line.slice(4).replace(/^[ab]\//, '').split('\t')[0]!;
      const last = rows.at(-1);
      if (text === '/dev/null') { if (last?.kind === 'file') last.text += ' (удалён)'; } else if (last?.kind === 'file') last.text = text;
      else rows.push({ kind: 'file', old: null, new: null, text });
    }
  }
  return rows;
}
