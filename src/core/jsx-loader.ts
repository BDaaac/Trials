/**
 * Загрузчик для опытов с .tsx и .jsx. Исполняется только в контейнере, через node --import.
 * Своего компилятора у суда нет: берём тот, что уже стоит у проекта, и собираем им файлы проекта на лету.
 * Файл опыта остаётся обычным .mjs на node:test, поэтому отчёт и метка COURT разбираются как всегда.
 */
export const JSX_LOADER = String.raw`
import { createRequire, registerHooks } from 'node:module';
import { readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve as at } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = '/work/';
const req = createRequire(ROOT + 'court.js');
const text = (f) => readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
const isFile = (f) => statSync(f, { throwIfNoEntry: false })?.isFile() ?? false;
const attempt = (fn) => { try { return fn(); } catch { return null; } };

// tsconfig пишут с комментариями и лишними запятыми.
const settings = (f) => attempt(() => JSON.parse(text(ROOT + f)
  .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '$1').replace(/,(?=\s*[}\]])/g, '')))?.compilerOptions;
const opts = Object.assign({}, ...['jsconfig.json', 'tsconfig.base.json', 'tsconfig.json', 'tsconfig.app.json'].map(settings));
const source = opts.jsxImportSource ?? (attempt(() => req.resolve('react')) ? 'react' : 'preact');
const automatic = !opts.jsxFactory && !!attempt(() => req.resolve(source + '/jsx-runtime'));
const kept = Object.fromEntries(['experimentalDecorators', 'emitDecoratorMetadata', 'useDefineForClassFields', 'verbatimModuleSyntax', 'jsxFactory', 'jsxFragmentFactory']
  .filter((k) => k in opts).map((k) => [k, opts[k]]));

const hosts = [req];
for (const p of ['vitest', 'vite', 'tsx']) for (const h of [...hosts]) attempt(() => hosts.push(createRequire(h.resolve(p + '/package.json'))));
const tool = (...names) => { for (const h of hosts) for (const n of names) { const m = attempt(() => h(n)); if (m) return m; } };

function compiler() {
  const es = tool('esbuild');
  if (es?.transformSync) return (code, file, auto) => es.transformSync(code, {
    loader: extname(file).slice(1).replace(/^[cm]ts$/, 'ts'), sourcefile: file, target: 'es2022', logLevel: 'silent',
    tsconfigRaw: { compilerOptions: { ...kept, ...(auto ? { jsxImportSource: source } : {}), jsx: auto ? 'react-jsx' : 'react' } },
  }).code;
  const ts = tool('typescript');
  if (ts?.transpileModule) return (code, file, auto) => {
    const r = ts.transpileModule(code, { fileName: file, reportDiagnostics: true, compilerOptions: {
      ...kept, ...(auto ? { jsxImportSource: source } : {}), target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: auto ? ts.JsxEmit.ReactJSX : ts.JsxEmit.React } });
    const bad = r.diagnostics?.find((d) => d.category === ts.DiagnosticCategory.Error);
    if (bad) throw new SyntaxError(file + ': ' + ts.flattenDiagnosticMessageText(bad.messageText, ' '));
    return r.outputText;
  };
  // Vite 8 собирает через rolldown, esbuild у него больше нет.
  const rd = tool('rolldown/utils', 'rolldown/experimental');
  if (rd?.transformSync) return (code, file, auto) => {
    const r = rd.transformSync(file, code, { tsconfig: false, target: 'es2022',
      jsx: auto ? { runtime: 'automatic', importSource: source } : { runtime: 'classic', pragma: kept.jsxFactory, pragmaFrag: kept.jsxFragmentFactory },
      typescript: { onlyRemoveTypeImports: !!kept.verbatimModuleSyntax }, ...(kept.experimentalDecorators ? { decorator: { legacy: true } } : {}) });
    if (r.errors?.length) throw new SyntaxError(file + ': ' + (r.errors[0].message ?? r.errors[0]));
    return r.code;
  };
  throw new Error('Среда опыта: среди установленных зависимостей нет esbuild, rolldown или typescript до версии 7.');
}
const build = compiler();
// Файл на require собираем по-старому, через React.createElement: дописанный компилятором import сделал бы его модулем ES.
const isCjs = (code) => !/^\s*(import|export)\b/m.test(code) && /\bmodule\.exports\b|\bexports\.|\brequire\s*\(/.test(code);
const compile = (code, file) => build(code, file, automatic && !isCjs(code));
globalThis[Symbol.for('court.compile')] = compile;

const EXT = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];
const found = (p) => [p, ...EXT.map((e) => p + e), ...(/\.[cm]?jsx?$/.test(p) ? EXT.map((e) => p.replace(/\.[cm]?jsx?$/, e)) : []), ...EXT.map((e) => join(p, 'index' + e))].find(isFile);

/** Где искать имя, которое сборщик проекта понял бы, а Node нет: без расширения, через paths, от корня сайта. */
function places(name, parent) {
  if (/^\.\.?(\/|$)/.test(name)) return [at(dirname(parent), name)];
  if (name.startsWith('/')) return [join(ROOT, 'public', name), join(ROOT, name)];
  const base = join(ROOT, opts.baseUrl ?? '.');
  const out = [];
  for (const [mask, targets] of Object.entries(opts.paths ?? {})) {
    const [head, tail] = mask.split('*');
    if (tail === undefined ? name !== mask : !(name.startsWith(head) && name.endsWith(tail))) continue;
    const middle = tail === undefined ? '' : name.slice(head.length, name.length - tail.length);
    out.push(...targets.map((t) => join(base, t.replace('*', () => middle))));
  }
  if (opts.baseUrl) out.push(join(base, name));
  // Псевдоним @ часто описан только в vite.config. Пакета с таким именем быть не может.
  if (name.startsWith('@/')) out.push(join(ROOT, 'src', name.slice(2)), join(ROOT, name.slice(2)));
  return out;
}

const module = (code) => ({ format: 'module', source: code, shortCircuit: true });
const STYLE = /\.(css|scss|sass|less|styl)$/i;
const ASSET = /\.(svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|ogg|wav|pdf)$/i;

registerHooks({
  resolve(spec, ctx, next) {
    if (!ctx.parentURL?.startsWith('file://' + ROOT) || spec.startsWith('node:') || spec.startsWith('file:')) return next(spec, ctx);
    const [name, query] = spec.split('?');
    for (const p of places(name, fileURLToPath(ctx.parentURL))) {
      const file = found(p);
      if (file) return { url: pathToFileURL(file).href + (query === undefined ? '' : '?' + query), shortCircuit: true };
    }
    try {
      return next(spec, ctx);
    } catch (e) {
      const file = attempt(() => createRequire(ctx.parentURL).resolve(name));
      if (file?.startsWith('/')) return { url: pathToFileURL(file).href, shortCircuit: true };
      throw e;
    }
  },
  load(url, ctx, next) {
    if (!url.startsWith('file:')) return next(url, ctx);
    const file = fileURLToPath(url.split('?')[0]);
    const query = url.split('?')[1];
    if (query === 'raw') return module('export default ' + JSON.stringify(text(file)));
    // Настоящие имена классов: опечатка в стилях должна остаться опечаткой.
    if (STYLE.test(file)) return module('export default ' + JSON.stringify(Object.fromEntries([...text(file).matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => [m[1], m[1]]))));
    if (ASSET.test(file)) {
      if (query === 'react') throw new Error('Среда опыта: картинку как компонент (' + file + ') собрать нельзя.');
      return module('export default ' + JSON.stringify(file.replace(/^\/work(\/public)?/, '')));
    }
    if (!file.startsWith(ROOT) || file.includes('/node_modules/')) return next(url, ctx);
    if (file.endsWith('.json') && ctx.importAttributes?.type !== 'json' && !ctx.conditions?.includes('require')) return module('export default ' + text(file));
    if (!/\.([cm]?ts|tsx|jsx)$/.test(file)) return next(url, ctx);
    const code = compile(text(file), file);
    if (isCjs(code)) return { format: 'commonjs', source: code, shortCircuit: true };
    return module((code.includes('import.meta.env') ? 'import.meta.env ??= { MODE: "test", DEV: true, PROD: false, SSR: true, BASE_URL: "/" }; ' : '') + code);
  },
});
`;
