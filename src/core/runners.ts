import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { isJsx, runtimeOf } from '../shared/languages.ts';
import { JSX_LOADER } from './jsx-loader.ts';
import { BASE_IMAGES, type Runtime, type Sandbox, type SandboxResult } from './sandbox.ts';
import type { RunOutcome } from './verdict.ts';

export type Files = ReadonlyMap<string, Buffer>;

export interface TestCase {
  name: string;
  status: 'passed' | 'failed' | 'error' | 'skipped';
  message: string;
}

export interface SuitePlan {
  runtime: Runtime;
  kind: 'pytest' | 'unittest' | 'node' | 'vitest' | 'jest';
  argv: string[];
  /** Опыт с компонентом: его собирали мы, и браузера у него нет. Такие сбои — не ошибка проекта. */
  jsx?: true;
}

export interface Toolchain {
  runtime: Runtime;
  suite: SuitePlan | null;
  /** Тесты в проекте есть, но их раннер мы запускать не умеем. Здесь его название. */
  unknownSuite: string | null;
  /** Что нужно установить до запуска. null — достаточно базового образа. */
  deps: { manifests: Files; argv: string[] } | null;
  /** Что из объявленных зависимостей не устанавливаем и почему. */
  depsNote: string | null;
  /** Почему файлы .tsx и .jsx этого проекта исполнить нельзя. null — можно. */
  noJsx: string | null;
}

const UNITTEST_HARNESS = `
import json, sys, unittest, io, traceback
class R(unittest.TestResult):
    def __init__(s): super().__init__(); s.rows = []
    def add(s, t, st, m=''): s.rows.append({'name': t.id(), 'status': st, 'message': m[:4000]})
    def addSuccess(s, t): super().addSuccess(t); s.add(t, 'passed')
    def addFailure(s, t, e): super().addFailure(t, e); s.add(t, 'failed', str(e[1]))
    def addError(s, t, e): super().addError(t, e); s.add(t, 'error', ''.join(traceback.format_exception_only(e[0], e[1])))
    def addSkip(s, t, r): super().addSkip(t, r); s.add(t, 'skipped', r)
    def addSubTest(s, t, sub, e):
        super().addSubTest(t, sub, e)
        if e: s.add(sub, 'failed' if issubclass(e[0], t.failureException) else 'error', str(e[1]))
def strict(s, method):
    r = method()
    if r is not None:
        if hasattr(r, 'close'): r.close()
        raise TypeError('Тест вернул значение и не выполнился. Для async нужен IsolatedAsyncioTestCase.')
unittest.TestCase._callTestMethod = strict
sys.path.insert(0, '/work')
mode, target = sys.argv[1], sys.argv[2]
loader = unittest.TestLoader()
if mode == 'file':
    import importlib.util
    try:
        spec = importlib.util.spec_from_file_location('court_probe', target)
        m = importlib.util.module_from_spec(spec); sys.modules['court_probe'] = m; spec.loader.exec_module(m)
        suite = loader.loadTestsFromModule(m)
    except BaseException as e:
        json.dump([{'name': target, 'status': 'error', 'message': ''.join(traceback.format_exception_only(type(e), e))}], open('/out/report.json', 'w')); sys.exit(1)
else:
    suite = unittest.TestSuite(unittest.TestLoader().discover(d, top_level_dir=d) for d in sys.argv[2:])
r = R(); suite.run(r)
json.dump(r.rows, open('/out/report.json', 'w'))
sys.exit(0 if r.wasSuccessful() else 1)
`;

/**
 * Папки, откуда проект берёт свои пакеты, попадают в PYTHONPATH раньше зависимостей: иначе опыт проверил бы
 * одноимённый пакет из PyPI. Папка с модулем вроде types.py заслонила бы стандартную библиотеку, такая идёт последней.
 */
const PY_PATHS = `
import os, sys
roots = sys.argv[1].split(':')
late = [r for r in roots if any(n.split('.')[0] in sys.stdlib_module_names for n in os.listdir(r))]
os.environ['PYTHONPATH'] = ':'.join([r for r in roots if r not in late] + [os.environ['PYTHONPATH']])
if late:
    import site
    os.makedirs(site.getusersitepackages(), exist_ok=True)
    open(site.getusersitepackages() + '/court.pth', 'w').write('\\n'.join(late))
os.execv(sys.executable, ['python', *sys.argv[2:]])
`;

const text = (f: Files, p: string) => f.get(p)?.toString('utf8') ?? '';
const NODE_TEST = /\.(test|spec)\.(mjs|cjs|js|mts|cts|ts)$/;
/** То же для node --test. Список имён не передаём: сотни файлов не влезают в командную строку Windows, а [id] в имени node читает как шаблон. Папки с точкой шаблон пропускает. */
const NODE_TEST_GLOB = '**/*.{test,spec}.{mjs,cjs,js,mts,cts,ts}';

/** Тесты и зависимости одного языка. В смешанном проекте язык называет вызывающий: чужие тесты исправление не проверяют. */
export function detectToolchain(files: Files, prefer?: Runtime): Toolchain | null {
  const names = [...files.keys()];
  const has = (r: RegExp) => names.some((n) => r.test(n));
  const pkg = files.has('package.json');
  const py = has(/\.py$/);
  const js = pkg || has(/\.(m|c)?[jt]s$/);
  const runtime: Runtime | null = prefer ?? (py && !pkg ? 'python' : js ? 'node' : py ? 'python' : null);
  return runtime === 'python' ? python(files, names) : runtime === 'node' ? node(files, names) : null;
}

const PIP_NAME = /^[A-Za-z0-9][\w.-]*(\s*\[[\w\s,.-]*\])?\s*((===|==|~=|!=|<=|>=|<|>)\s*[\w.*+!-]+\s*(,\s*)?)*(;[\w\s.<>=!'"()~-]*)?$/;

/**
 * Оставляем только «имя и версия». Параметры файла (--index-url, --no-binary), адреса и пути
 * позволили бы проекту выполнить свой код на единственном шаге с сетью.
 */
export function pipRequirements(files: Files, roots: readonly string[], direct: readonly string[] = []): { lines: string[]; skipped: number } {
  const lines = new Set<string>();
  const seen = new Set<string>();
  let skipped = 0;
  const take = (raw: string) => (PIP_NAME.test(raw) ? void lines.add(raw) : void skipped++);
  const read = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const l of text(files, name).replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
      const line = l.replace(/(^|\s)#.*$/, '').replace(/\s--hash=\S+/g, '').trim();
      const more = /^(?:-r|--requirement)[\s=]+(\S+)$/.exec(line)?.[1];
      const next = more && (name.includes('/') ? `${name.slice(0, name.lastIndexOf('/'))}/${more}` : more.replace(/^\.\//, ''));
      if (next && files.has(next)) read(next);
      else if (line) take(line);
    }
  };
  roots.forEach(read);
  direct.forEach(take);
  return { lines: [...lines], skipped };
}

/** Оформление кода, проверка типов, сборка документации и выпусков: опытам не нужны, а ставятся минутами и чаще всего ломают установку. */
const PIP_CHORES = /^(black|mypy|types-[\w-]+|flake8[\w-]*|pytest-(flake8|black|mypy|pylint|isort|ruff)|pylint|ruff|isort|autopep8|yapf|pre-commit|sphinx[\w-]*|mkdocs[\w-]*|twine|build|tox|coveralls|codecov|bump2version)$/i;

/** Имя пакета, если это служебная программа и ни код, ни настройки тестов проекта на неё не ссылаются. */
function chore(line: string, files: Files, names: readonly string[]): string | null {
  const name = /^[\w.-]+/.exec(line)?.[0] ?? '';
  if (!PIP_CHORES.test(name)) return null;
  const module = name.toLowerCase().replaceAll('-', '_');
  const used = new RegExp(`^\\s*(?:import|from)\\s+${module.replaceAll('.', '\\.')}\\b`, 'mi');
  const plugin = /^pytest-(.+)$/i.exec(name)?.[1];
  const flags = plugin && ['pytest.ini', 'setup.cfg', 'tox.ini', 'pyproject.toml'].some((f) => text(files, f).includes(`--${plugin}`));
  return flags || names.some((n) => n.endsWith('.py') && used.test(text(files, n))) ? null : name;
}

/**
 * Откуда, кроме корня, импортируется код: папки src и вложенные проекты. about — файл, о котором спорят:
 * его папка идёт первой, чтобы одноимённый модуль соседнего пакета не подменил его.
 */
export function pythonRoots(files: Files, about = ''): string[] {
  const roots = new Set<string>();
  const nested = [...files.keys()].flatMap((n) => /^(.+)\/(?:pyproject\.toml|setup\.py|setup\.cfg)$/.exec(n)?.[1] ?? []);
  const hasSrc = (d: string) => [...files.keys()].some((n) => n.startsWith(`${d}/src/`) && n.endsWith('.py'));
  const flat = nested.filter((d) => !hasSrc(d)).sort((a, b) => b.length - a.length);
  for (const n of files.keys()) {
    if (!n.endsWith('.py') || n.includes(':') || /(^|\/)(\.[^/]*|tests?|fixtures|examples?|vendor|node_modules|__pycache__)\//.test(n)) continue;
    const root = /^((?:.+?\/)??src)\//.exec(n)?.[1] ?? flat.find((d) => n.startsWith(`${d}/`));
    if (root && !files.has(`${root}/__init__.py`)) roots.add(root);
  }
  const own = (r: string) => (about.startsWith(`${r}/`) ? 0 : 1);
  return [...roots].sort((a, b) => own(a) - own(b) || (a < b ? -1 : 1));
}

const withRoots = (argv: string[], roots: readonly string[]): string[] =>
  (roots.length ? ['python', '-c', PY_PATHS, roots.map((r) => `/work/${r}`).join(':'), ...argv.slice(1)] : argv);

function python(files: Files, names: string[]): Toolchain {
  const manifests = new Map<string, Buffer>();
  for (const n of names) if (/^(requirements[^/]*\.txt|requirements\/[^/]+\.txt)$/.test(n)) manifests.set(n, files.get(n)!);
  const cfg = text(files, 'pyproject.toml') + text(files, 'setup.cfg') + text(files, 'tox.ini');
  const tests = names.filter((n) => /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(n));
  const usesPytest = files.has('pytest.ini') || names.some((n) => n.endsWith('conftest.py')) || /pytest/.test(cfg)
    || [...manifests.values()].some((b) => /^pytest/im.test(b.toString('utf8')))
    || tests.some((t) => /^\s*(import|from) pytest\b/m.test(text(files, t)) || /^(async )?def test_/m.test(text(files, t)));
  // Обход unittest не заходит в папки без __init__.py, поэтому такие папки с тестами называем сами.
  const above = (d: string): string => (d && files.has(`${d}/__init__.py`) ? above(d.slice(0, Math.max(0, d.lastIndexOf('/')))) : d);
  const loose = new Set(tests.filter((t) => /(^|\/)test[^/]*$/.test(t)).map((t) => above(t.slice(0, Math.max(0, t.lastIndexOf('/'))))).filter(Boolean));
  const suite: SuitePlan | null = !tests.length ? null : { runtime: 'python', ...(usesPytest
    ? { kind: 'pytest' as const, argv: withRoots(['python', '-m', 'pytest', '-q', '-p', 'no:cacheprovider', '--junitxml=/out/report.xml'], pythonRoots(files)) }
    : { kind: 'unittest' as const, argv: withRoots(['python', '-c', UNITTEST_HARNESS, 'discover', '.', ...loose], pythonRoots(files)) }) };

  const reqs = [...manifests.keys()].filter((n) => /^requirements([-_.](dev|test|tests))?\.txt$/.test(n));
  // Зависимости из pyproject берём как список требований: сам проект на этапе с сетью не собираем.
  // Скобка внутри кавычек, как в "uvicorn[standard]", список не закрывает.
  const listed = /^dependencies\s*=\s*\[((?:[\s,]|#[^\n]*|"[^"\n]*"|'[^'\n]*')*)\]/m.exec(text(files, 'pyproject.toml'))?.[1] ?? '';
  const direct = [...listed.matchAll(/#[^\n]*|"([^"\n]*)"|'([^'\n]*)'/g)].flatMap((m) => (m[1] ?? m[2])?.trim() || []);
  const { lines: wanted, skipped } = pipRequirements(files, reqs, reqs.length ? [] : direct);
  const chores = wanted.flatMap((l) => chore(l, files, names) ?? []);
  const lines = wanted.filter((l) => !chore(l, files, names));
  if (suite?.kind === 'pytest' && !lines.some((l) => /^pytest\b(?!-)/i.test(l))) lines.push('pytest');
  const deps = lines.length
    ? { manifests: new Map([['requirements.txt', Buffer.from(`${lines.join('\n')}\n`)]]), argv: ['python', '-m', 'pip', 'install', '--no-cache-dir', '--disable-pip-version-check',
      '--index-url', 'https://pypi.org/simple', '--target', '/var/tmp/deps/py', '--only-binary', ':all:', '-r', 'requirements.txt'] }
    : null;
  const unread = !suite && names.some((n) => /(^|\/)tests?(\.py$|\/.*\.py$)/.test(n) && !n.endsWith('__init__.py'));
  const unknownSuite = !unread ? null : files.has('manage.py') ? 'Django' : 'раннер не распознан';
  return { runtime: 'python', suite, unknownSuite, deps, noJsx: null, depsNote: [
    skipped ? `Из требований pip пропущено строк: ${skipped}. Адреса, пути и параметры установки не поддерживаются.` : '',
    chores.length ? `Не ставились программы, которые опытам не нужны: ${chores.join(', ')}.` : '',
  ].filter(Boolean).join(' ') || null };
}

function node(files: Files, names: string[]): Toolchain {
  let pkg: Partial<Record<'dependencies' | 'devDependencies' | 'optionalDependencies' | 'peerDependencies' | 'overrides' | 'scripts', Record<string, unknown>>> = {};
  try {
    pkg = JSON.parse(text(files, 'package.json') || '{}');
  } catch {
    // Повреждённый package.json — забота проверяемого проекта, а не наша.
  }
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  const tests = names.filter((n) => NODE_TEST.test(n));
  const bin = (b: string) => `/work/node_modules/.bin/${b}`;
  const suite: SuitePlan | null = 'vitest' in all
    ? { runtime: 'node', kind: 'vitest', argv: [bin('vitest'), 'run', '--reporter=json', '--outputFile=/out/report.json'] }
    : 'jest' in all
      ? { runtime: 'node', kind: 'jest', argv: [bin('jest'), '--ci', '--json', '--outputFile=/out/report.json', '--cacheDirectory=/tmp/jest-cache'] }
      : tests.some((t) => text(files, t).includes('node:test'))
        ? { runtime: 'node', kind: 'node', argv: nodeTest([NODE_TEST_GLOB, ...tests.filter((t) => /(^|\/)\./.test(t))]) }
        : null;
  const script = String(pkg.scripts?.test ?? '');
  const unread = !suite && ((script && !script.includes('no test specified'))
    || names.some((n) => /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)(tests?|__tests__)\/.*\.[cm]?[jt]sx?$/.test(n)));
  const unknownSuite = !unread ? null
    : ['mocha', 'ava', 'jasmine', 'karma', 'tap', 'uvu', '@playwright/test', 'cypress'].find((r) => r in all || script.split(/\s+/).includes(r)) ?? 'раннер не распознан';
  const manifests = new Map<string, Buffer>();
  for (const n of ['package.json', 'package-lock.json', 'npm-shrinkwrap.json']) if (files.has(n)) manifests.set(n, files.get(n)!);
  const locked = manifests.size > 1;
  // Пакеты берём только из общего реестра: адрес из проекта мог бы вести на службы этого компьютера.
  const specs = [all, pkg.optionalDependencies, pkg.peerDependencies].flatMap((d) => Object.values(d ?? {}).map(String));
  const foreign = specs.find((s) => /[:/]/.test(s) && !/^npm:[\w@./-]+$/.test(s))
    ?? /:\/\/|git[+@]|file:/.exec(JSON.stringify(pkg.overrides ?? {}))?.[0]
    ?? [...manifests].filter(([n]) => n !== 'package.json').flatMap(([, b]) => [...b.toString('utf8').matchAll(/"resolved"\s*:\s*"([^"]*)"/g)].map((m) => m[1]!))
      .find((u) => !u.startsWith('https://registry.npmjs.org/'));
  const deps = Object.keys(all).length && !foreign
    ? { manifests, argv: ['npm', locked ? 'ci' : 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--registry', 'https://registry.npmjs.org/', '--cache', '/tmp/npm'] }
    : null;
  const depsNote = foreign ? `Зависимости не устанавливались: одна из них берётся не из реестра npm (${foreign.slice(0, 80)}).` : null;
  // TypeScript 7 — отдельная программа, собрать ею один файл из кода нельзя.
  const compiler = ['esbuild', 'tsx', 'vite', 'vitest'].some((c) => c in all) || /^\D*[3-6]\b/.test(String(all.typescript ?? ''));
  const noJsx = depsNote ?? (!['react', 'preact'].some((r) => r in all || r in (pkg.peerDependencies ?? {})) ? 'Файлы .tsx и .jsx суд исполняет только в проектах на React или Preact, а в package.json в корне их нет.'
    : !compiler ? 'Файл .tsx или .jsx нечем собрать: в package.json в корне нет esbuild, tsx, vite, vitest или typescript до версии 7.' : null);
  return { runtime: 'node', suite, unknownSuite, deps, depsNote, noJsx };
}

const nodeTest = (files: string[]) =>
  // Второй отчёт идёт в журнал: в junit не попадает то, что напечатал сам тест.
  ['node', '--test', '--test-reporter=spec', '--test-reporter-destination=stdout',
    '--test-reporter=junit', '--test-reporter-destination=/out/report.xml', ...files];

/**
 * Файл воспроизведения всегда на встроенном раннере языка: ему не нужны зависимости проекта.
 * Исключение — .tsx и .jsx: их собирает компилятор проекта. about — файл проекта, о котором спорят.
 */
export function probePlan(runtime: Runtime, file: string, files: Files = new Map(), about = ''): SuitePlan {
  if (runtime === 'python') return { runtime, kind: 'unittest', argv: withRoots(['python', '-c', UNITTEST_HARNESS, 'file', `/work/${file}`], pythonRoots(files, about)) };
  const [node, ...rest] = nodeTest([file]);
  return !isJsx(about) ? { runtime, kind: 'node', argv: [node!, ...rest] }
    : { runtime, kind: 'node', jsx: true, argv: [node!, '--import', `data:text/javascript;base64,${Buffer.from(JSX_LOADER).toString('base64')}`, ...rest] };
}

/** Что автору опыта надо знать об этом проекте сверх общего формата. Пусто — ничего особенного. */
export function probeHint(files: Files, about: string): string {
  if (about.endsWith('.py')) {
    const roots = pythonRoots(files, about);
    return roots.length ? `Кроме корня в sys.path уже есть ${roots.slice(0, 8).join(', ')}: импортируй пакет так же, как это делает сам код проекта.` : '';
  }
  if (!isJsx(about)) return '';
  const pkg = JSON.parse(text(files, 'package.json')) as Record<string, Record<string, string> | undefined>;
  const has = (d: string) => ['dependencies', 'devDependencies', 'peerDependencies'].some((k) => pkg[k] && d in pkg[k]);
  const [lib, draw] = has('react') ? ['react', has('react-dom') ? 'renderToStaticMarkup из react-dom/server' : ''] : ['preact', has('preact-render-to-string') ? 'renderToString из preact-render-to-string' : ''];
  return `Файлы .tsx, .jsx и .ts этого проекта перед запуском собирает его же компилятор, их импорты без расширения и через paths из tsconfig работают. Сам опыт остаётся .mjs: разметку JSX в нём писать нельзя, используй createElement из ${lib}. `
    + (draw ? `Для отрисовки есть ${draw}: импортировать ${lib} и его разрешено. ` : `Отрисовать компонент нечем, проверяй его функции и то, что возвращает createElement из ${lib}. `)
    + 'Браузера нет: window и document не определены, useEffect и щелчки не выполняются, стили и картинки заменены именами. Если обвинение без этого не проверить, верни possible=false. '
    + 'Сбой отрисовки лови сам и проверяй текст ошибки: assert.doesNotThrow примет за ошибку проекта и отсутствие браузера.';
}

const unxml = (s: string) => s.replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-f]+));/gi, (_, n, d, x) =>
  d ? String.fromCodePoint(+d) : x ? String.fromCodePoint(parseInt(x, 16))
    : ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[n.toLowerCase()]!);

function attrs(s: string): Record<string, string> {
  return Object.fromEntries([...s.matchAll(/([\w:.-]+)="([^"]*)"/g)].map((m) => [m[1]!, unxml(m[2]!)]));
}

// Node не экранирует «>» в атрибутах, поэтому границу тега ищем с учётом кавычек.
const ATTRS = String.raw`((?:\s+[\w:.-]+="[^"]*")*)\s*`;
const TESTCASE = new RegExp(String.raw`<testcase\b${ATTRS}(?:\/>|>([\s\S]*?)<\/testcase>)`, 'g');
const RESULT = new RegExp(String.raw`<(failure|error|skipped)\b${ATTRS}\/?>?([\s\S]*)`);

export function parseJUnit(xml: string, kind: SuitePlan['kind']): TestCase[] {
  const cases: TestCase[] = [];
  for (const m of xml.matchAll(TESTCASE)) {
    const a = attrs(m[1]!);
    const body = m[2] ?? '';
    const tag = RESULT.exec(body);
    const inner = tag ? unxml(tag[3]!.replace(/<\/(failure|error)>[\s\S]*/, '').replace(/<!\[CDATA\[|\]\]>/g, '')) : '';
    const message = tag ? `${attrs(tag[2]!).message ?? ''}\n${inner}`.trim() : '';
    let status: TestCase['status'] = tag ? ({ failure: 'failed', error: 'error', skipped: 'skipped' } as const)[tag[1] as 'failure'] : 'passed';
    // node:test помечает ошибку импорта файла как обычное падение: отличаем по виду исключения.
    if (kind === 'node' && status === 'failed' && !/AssertionError|ERR_ASSERTION/.test(message)) status = 'error';
    const name = [a.classname, a.name].filter((x) => x && x !== 'test').join('.');
    // Пустой файл node:test показывает как один пройденный тест с именем файла.
    if (kind === 'node' && status === 'passed' && /[\\/]|\.(test|spec)\.\w+$/.test(name) && NODE_TEST.test(name)) continue;
    const file = kind === 'node' && a.file ? `${a.file.replace(/^\/work\//, '')} › ` : '';
    cases.push({ name: file + name, status, message: message.slice(0, 4000) });
  }
  return cases;
}

function parseJestJson(raw: string): TestCase[] {
  const r = JSON.parse(raw);
  return (r.testResults ?? []).flatMap((f: any) => {
    const file = String(f.name ?? '').replace(/^\/work\//, '');
    if (!f.assertionResults?.length) return [{ name: file, status: 'error', message: String(f.message ?? '').slice(0, 4000) }];
    return f.assertionResults.map((t: any) => ({
      name: `${file} › ${t.fullName}`,
      status: t.status === 'passed' || t.status === 'failed' ? t.status : 'skipped',
      message: (t.failureMessages ?? []).join('\n').slice(0, 4000),
    }));
  });
}

/** Чего нет в самой среде опыта: браузера, пакета, сборки. В обёртке doesNotThrow такое выглядит как падение на проверке. */
const NO_ENV = /\b(window|document|navigator|location|localStorage|sessionStorage|self|matchMedia|HTML\w*Element|\w+Observer|requestAnimationFrame) is not defined\b|Cannot find (module|package) |Среда опыта:/;

export function parseReport(plan: SuitePlan, out: ReadonlyMap<string, Buffer>): TestCase[] | null {
  const json = out.get('report.json')?.toString('utf8');
  const xml = out.get('report.xml')?.toString('utf8');
  try {
    if (json) return plan.kind === 'unittest' ? JSON.parse(json) : parseJestJson(json);
    if (xml) return parseJUnit(xml, plan.kind);
  } catch {
    return null;
  }
  return null;
}

export interface TestRun {
  outcome: RunOutcome;
  detail: string;
  cases: TestCase[];
  log: string;
  ms: number;
}

/** Первое подходящее правило решает. Код возврата сам по себе ничего не доказывает. */
export function classifyRun(plan: SuitePlan, r: SandboxResult): TestRun {
  const base = { log: r.log, ms: r.ms, cases: [] as TestCase[] };
  if (r.trouble) {
    const outcome = r.trouble === 'OUTPUT_LIMIT' ? 'SETUP_ERROR' : r.trouble;
    return { ...base, outcome, detail: r.detail };
  }
  const cases = parseReport(plan, r.out)?.map((c) => (plan.jsx && c.status === 'failed' && NO_ENV.test(c.message) ? { ...c, status: 'error' as const } : c));
  if (!cases) return { ...base, outcome: 'SETUP_ERROR', detail: `Раннер не оставил отчёт, код ${r.code}.` };
  const error = cases.find((c) => c.status === 'error');
  const failed = cases.find((c) => c.status === 'failed');
  const ran = cases.filter((c) => c.status !== 'skipped').length;
  if (error && !failed) return { ...base, cases, outcome: 'COLLECTION_ERROR', detail: error.message.slice(0, 600) };
  if (ran === 0) return { ...base, cases, outcome: 'COLLECTION_ERROR', detail: 'Не выполнено ни одного теста.' };
  if (failed) return { ...base, cases, outcome: 'ASSERTION_FAILED', detail: failed.message.slice(0, 600) };
  if (r.code !== 0) return { ...base, cases, outcome: 'SETUP_ERROR', detail: `Отчёт зелёный, но код ${r.code}.` };
  return { ...base, cases, outcome: 'PASSED', detail: '' };
}

export async function runTests(sb: Sandbox, image: string, plan: SuitePlan, files: Files, runId: string, timeoutSec = 120, signal?: AbortSignal): Promise<TestRun> {
  return classifyRun(plan, await sb.run({ image, files, argv: plan.argv, timeoutSec, runId, ...(signal ? { signal } : {}) }));
}

export interface Prepared {
  /** null — изолированно исполнить не получится. */
  image: string | null;
  notes: { key: 'image' | 'deps-skip' | 'deps'; text: string }[];
  /** Почему среда получилась без зависимостей проекта. */
  failed: string | null;
}

/** Список требований без того, которого pip не нашёл. null — в ошибке другое или убирать нечего. */
function withoutMissing(manifests: Files, error: string): { manifests: Files; name: string } | null {
  const name = /No matching distribution found for ([^\s(]+)/.exec(error)?.[1];
  const lines = manifests.get('requirements.txt')?.toString('utf8').split('\n').filter(Boolean) ?? [];
  const bare = (l: string) => l.split(';')[0]!.replace(/\s+/g, '').toLowerCase();
  const kept = name ? lines.filter((l) => bare(l) !== name.toLowerCase()) : lines;
  return name && kept.length && kept.length < lines.length ? { name, manifests: new Map([['requirements.txt', Buffer.from(`${kept.join('\n')}\n`)]]) } : null;
}

/** Образ для опытов: базовый или с зависимостями проекта, если их можно ставить. */
export async function prepareImage(lab: Pick<Sandbox, 'imageId' | 'pullBase' | 'prepareDeps'>, files: Files, runtime: Runtime, allowDeps: boolean, runId: string, signal: AbortSignal): Promise<Prepared> {
  const notes: Prepared['notes'] = [];
  const base = (await lab.imageId(BASE_IMAGES[runtime])) ?? (await lab.pullBase(runtime, signal));
  if (!base) return { image: null, notes: [{ key: 'image', text: `Не удалось скачать образ ${BASE_IMAGES[runtime]}.` }], failed: null };
  const tools = detectToolchain(files, runtime);
  if (tools?.depsNote && allowDeps) notes.push({ key: 'deps-skip', text: tools.depsNote });
  if (!tools?.deps) return { image: base, notes, failed: null };
  if (!allowDeps) {
    const text = 'Зависимости проекта не устанавливались: это запрещено в настройках дела.';
    return { image: base, notes: [...notes, { key: 'deps', text }], failed: text };
  }
  let manifests = tools.deps.manifests;
  const missing: string[] = [];
  let made = await lab.prepareDeps(runtime, manifests, tools.deps.argv, runId, signal);
  // Одно требование без готового пакета роняет всю установку. pip называет его сам: убираем и ставим остальные.
  while ('error' in made && runtime === 'python' && missing.length < 5 && !signal.aborted) {
    const next = withoutMissing(manifests, made.error);
    if (!next) break;
    manifests = next.manifests;
    missing.push(next.name);
    made = await lab.prepareDeps(runtime, manifests, tools.deps.argv, `${runId}-${missing.length}`, signal);
  }
  if ('image' in made) {
    if (missing.length) notes.push({ key: 'deps', text: `Встали не все зависимости проекта: нет готового пакета для ${missing.join(', ')}. Остальные установлены.` });
    return { image: made.image, notes, failed: null };
  }
  const why = made.error.length > 200 ? `${made.error.slice(0, 199)}…` : made.error;
  const text = `Зависимости не установились: ${why}`;
  return { image: base, notes: [...notes, { key: 'deps', text }], failed: text };
}

export const testMarker = (claimId: string) => `COURT ${claimId}`;

/** Упал ли тест на проверке из обвинения: метка стоит только в сообщении нужного assert. */
export const failedAsClaimed = (run: TestRun, claimId: string): boolean =>
  run.outcome === 'ASSERTION_FAILED'
  && run.cases.every((c) => c.status !== 'error')
  && run.cases.filter((c) => c.status === 'failed').every((c) => c.message.includes(testMarker(claimId)));

/**
 * Обращается ли опыт к коду проекта. Проверка простая: она отсекает тест, который падает сам по себе.
 * Тот ли это код и то ли условие, решает рецензент.
 */
export function reachesProject(code: string, runtime: Runtime, files: Files): boolean {
  const own = [...files.keys()].filter((f) => runtimeOf(f) === runtime).map((f) => `/${f}`);
  const known = (path: string) => !!path && own.some((f) => f.endsWith(`/${path}`) || f.includes(`/${path}.`) || f.includes(`/${path}/`));
  const src = runtime === 'python' ? code.replace(/^\s*#.*$/gm, '') : code.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const dotted = (name: string) => known(name.replace(/^\.+/, '').replaceAll('.', '/'));
  if (runtime === 'python') {
    for (const m of src.matchAll(/^[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import\b|import[ \t]+(.+))/gm)) {
      if ((m[1] ? [m[1]] : m[2]!.split(',')).some((x) => dotted(x.trim().split(/\s/)[0]!))) return true;
    }
  }
  // Загрузка по имени или пути: import_module('app.core'), run_path('retry.py'), import('./src/cache.js').
  const loads = /import_module|__import__|run_module|subprocess|child_process/.test(src);
  return [...src.matchAll(/["'`]([\w@.\/\\-]+)["'`]/g)].some(([, s]) => {
    const path = posix.normalize(s!.replaceAll('\\', '/')).replace(/^(\.\.\/|\/work\/|\.\/)+/, '');
    return /[./]/.test(s!) ? known(path) || (loads && dotted(s!)) : loads && known(path);
  });
}

export const digestOf = (files: Files): string => {
  const h = createHash('sha256');
  for (const k of [...files.keys()].sort()) h.update(k).update('\0').update(files.get(k)!).update('\0');
  return h.digest('hex');
};
