// «Проверить, исправлено ли»: те же опыты на свежем снимке. Модели не участвуют, журнал дела не меняется.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import type { CaseRequest, Recheck, RecheckItem } from '../shared/api.ts';
import { isJsx, probeName, runtimeOf } from '../shared/languages.ts';
import type { ClaimView } from '../shared/view.ts';
import type { Lab } from './case.ts';
import { detectToolchain, failedAsClaimed, prepareImage, probePlan, runTests, type Files, type TestRun } from './runners.ts';
import type { Runtime, Sandbox } from './sandbox.ts';
import { createSnapshot, inspectRepo, type Snapshot } from './snapshot.ts';

const REPEATS = 3;
type Ruling = Omit<RecheckItem, 'claim'>;
const short = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n - 1)}…` : s).replace(/\s+/g, ' ').trim();

/** Что говорят сами запуски. «Исправлено» здесь ещё предварительное: его проверяет confirmFixed. */
export function judgeRuns(runs: readonly TestRun[], claimId: string): Ruling {
  const bad = runs.filter((r) => failedAsClaimed(r, claimId)).length;
  if (bad) return { outcome: 'still', reason: bad === runs.length ? 'Опыт падает на той же проверке.' : `Опыт падает на той же проверке, но не каждый раз: ${bad} из ${runs.length}.` };
  const odd = runs.find((r) => r.outcome !== 'PASSED');
  if (!runs.length) return { outcome: 'unknown', reason: 'Опыт не запускался.' };
  if (!odd) {
    return runs.every((r) => r.log.includes('COURT_STEP')) ? { outcome: 'fixed', reason: `Опыт прошёл ${runs.length} раза подряд.` }
      : { outcome: 'unknown', reason: 'Опыт прошёл, но не показал своих шагов: неизвестно, дошёл ли он до проверки.' };
  }
  if (odd.outcome === 'COLLECTION_ERROR') return { outcome: 'stale', reason: `Опыт не загрузился: ${short(odd.detail)}` };
  if (odd.outcome === 'ASSERTION_FAILED') return { outcome: 'stale', reason: `Опыт упал на другом месте: ${short(odd.detail)}` };
  return { outcome: 'unknown', reason: short(odd.detail) || 'Среда не позволила выполнить опыт.' };
}

const ID = '[\\p{L}_$][\\p{L}\\p{N}_$]*';
const DEFINED = [
  `^[ \\t]*(?:export[ \\t]+)?(?:default[ \\t]+)?(?:abstract[ \\t]+)?(?:async[ \\t]+)?(?:def|class|function\\*?)[ \\t]+(${ID})`,
  `^(?:export[ \\t]+)?(?:const|let|var|enum)[ \\t]+(${ID})`,
  `^(${ID})[ \\t]*(?::[^=\\n]+)?=(?!=)`,
  `\\bexports\\.(${ID})[ \\t]*=`,
  `^[ \\t]+(?:(?:public|static|async|get|set)[ \\t]+)*(${ID})[ \\t]*\\([^)\\n]*\\)[^{;\\n]*\\{`,
].map((r) => new RegExp(r, 'gmu'));
const NOT_NAMES = /^(if|for|while|switch|catch|with|return|function|__\w+__)$/;

function definedIn(files: Files): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [file, data] of files) {
    if (!runtimeOf(file)) continue;
    const text = data.toString('utf8');
    const names = new Set(DEFINED.flatMap((r) => [...text.matchAll(r)].map((m) => m[1]!)).filter((x) => !NOT_NAMES.test(x)));
    for (const x of names) out.set(x, [...(out.get(x) ?? []), file]);
  }
  return out;
}

/**
 * Имена проекта, на которые опирается опыт и которых больше нет. Тест вида «должно быть исключение»
 * прошёл бы и на переименованной функции. Перенос в другой файл потерей не считаем.
 */
export function lostNames(test: string, before: Files, after: Files, file: string): string[] {
  const used = new Set(test.match(new RegExp(ID, 'gu')) ?? []);
  const now = definedIn(after);
  return [...definedIn(before)].filter(([x, was]) => {
    const left = now.get(x)?.length ?? 0;
    return used.has(x) && (left === 0 || (was.includes(file) && !now.get(x)!.includes(file) && left < was.length));
  }).map(([x]) => x);
}

/** Отдельная проверка, что файл вообще собирается: тест, который ждёт любую ошибку, этого не заметит. */
const SYNTAX: Record<Runtime, (file: string) => string> = {
  python: (f) => `import unittest
class T(unittest.TestCase):
    def test_syntax(self):
        p = ${JSON.stringify(`/work/${f}`)}
        with open(p, 'rb') as f: compile(f.read(), p, 'exec')
`,
  node: (f) => `import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
test('syntax', () => {
  const f = ${JSON.stringify(`./${f}`)};
  if (f.endsWith('x')) globalThis[Symbol.for('court.compile')](readFileSync(f, 'utf8'), f);
  else if (f.endsWith('ts')) stripTypeScriptTypes(readFileSync(f, 'utf8'));
  else execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
});
`,
};

export interface RecheckInput {
  dir: string;
  caseId: string;
  request: CaseRequest;
  /** Подтверждённые обвинения дела. */
  claims: readonly ClaimView[];
  lab: Lab;
  signal: AbortSignal;
}

const load = (dir: string, files: readonly string[]): Files => new Map(files.map((f) => [f, readFileSync(join(dir, f))]));

export async function recheck(o: RecheckInput): Promise<Recheck> {
  const { request: r, lab, signal } = o;
  const base = { at: new Date().toISOString(), ref: r.ref };
  const nothing = (reason: string): Recheck =>
    ({ ...base, baseSha: null, dirty: 0, elsewhere: null, items: o.claims.map((c) => ({ claim: c.id, outcome: 'unknown', reason })) });

  const st = await lab.status();
  if (!st.ok) return nothing(st.detail);

  let where: Pick<Recheck, 'baseSha' | 'dirty' | 'elsewhere'>;
  let now: Files;
  const tmp = mkdtempSync(join(tmpdir(), 'court-recheck-'));
  try {
    const repo = inspectRepo(r.repo);
    // Несохранённые правки лежат поверх открытой ветки. Наружу они не уходят: участников здесь нет.
    const here = repo.branch === r.ref || repo.head === r.ref;
    const snap = createSnapshot({ repo: r.repo, ref: r.ref, dest: join(tmp, 's'), includeDirty: here, privatePaths: r.privatePaths });
    now = load(snap.dir, snap.files);
    where = { baseSha: snap.baseSha, dirty: here ? repo.dirty.length : 0, elsewhere: here ? null : repo.branch ?? repo.head.slice(0, 7) };
  } catch (e) {
    return nothing(`Свежий снимок не собрался: ${short((e as Error).message)}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  const meta = JSON.parse(readFileSync(join(o.dir, 'snapshot.json'), 'utf8')) as Snapshot;
  const old = load(join(o.dir, 'snapshot'), meta.files);

  const name = (id: string) => `${o.caseId}-re-${id}-${randomBytes(3).toString('hex')}`.replace(/[^\w-]/g, '-').toLowerCase();
  const images = new Map<string, ReturnType<typeof prepareImage>>();
  const image = (runtime: Runtime, files: Files) => {
    const key = `${runtime}:${files === old}`;
    if (!images.has(key)) images.set(key, prepareImage(lab, files, runtime, r.allowDeps, name('deps'), signal));
    return images.get(key)!;
  };
  const shot = (img: string, runtime: Runtime, files: Files, file: string, code: string, about: string) =>
    runTests(lab as Sandbox, img, probePlan(runtime, file, files, about), new Map(files).set(file, Buffer.from(code, 'utf8')), name(extname(file).slice(1)), 60, signal);

  const one = async (c: ClaimView): Promise<Ruling> => {
    const runtime = runtimeOf(c.file);
    const file = runtime && probeName(runtime, c.id);
    const saved = file && join(o.dir, 'tests', `${c.id}${extname(file)}`);
    if (!runtime || !file || !saved || !existsSync(saved)) return { outcome: 'unknown', reason: 'Текст опыта в деле не сохранился.' };
    const code = readFileSync(saved, 'utf8');
    if (!now.has(c.file)) return { outcome: 'stale', reason: `Файла ${c.file} в проекте больше нет.` };
    const env = await image(runtime, now);
    if (!env.image) return { outcome: 'unknown', reason: env.notes.at(-1)?.text ?? 'Нет изолированной среды.' };
    // Компонент собирает компилятор проекта: без него падение опыта ничего не говорит о коде.
    const unfit = isJsx(c.file) ? detectToolchain(now, runtime)!.noJsx ?? env.failed : null;
    if (unfit) return { outcome: 'unknown', reason: unfit };

    const runs: TestRun[] = [];
    while (runs.length < REPEATS && !signal.aborted) {
      runs.push(await shot(env.image, runtime, now, file, code, c.file));
      if (!['PASSED', 'ASSERTION_FAILED'].includes(runs[0]!.outcome)) break;
    }
    const said = judgeRuns(runs, c.id);
    // Опыт мог не загрузиться из-за среды, а не из-за кода.
    if (said.outcome === 'stale' && env.failed) return { outcome: 'unknown', reason: env.failed };
    return said.outcome === 'fixed' ? confirmFixed(c, said, { runtime, file, code, img: env.image }) : said;
  };

  /** Зелёного опыта мало: файл собирается, имена на месте, а на старом коде тот же опыт по-прежнему падает. */
  const confirmFixed = async (c: ClaimView, said: Ruling, p: { runtime: Runtime; file: string; code: string; img: string }): Promise<Ruling> => {
    const lost = lostNames(p.code, old, now, c.file);
    if (lost.length) return { outcome: 'stale', reason: `В проекте больше нет имени ${lost.slice(0, 3).join(', ')}: опыт проверял именно его.` };
    const syntax = await shot(p.img, p.runtime, now, probeName(p.runtime, 'syntax'), SYNTAX[p.runtime](c.file), c.file);
    if (syntax.outcome !== 'PASSED') {
      return syntax.outcome === 'COLLECTION_ERROR' ? { outcome: 'stale', reason: `Файл ${c.file} не собирается.` }
        : { outcome: 'unknown', reason: short(syntax.detail) || 'Не удалось проверить, что файл собирается.' };
    }
    const was = await image(p.runtime, old);
    const control = was.image ? await shot(was.image, p.runtime, old, p.file, p.code, c.file) : null;
    if (!control || !failedAsClaimed(control, c.id)) return { outcome: 'unknown', reason: 'На прежнем коде опыт больше не падает: сравнивать не с чем.' };
    return said;
  };

  const items: RecheckItem[] = [];
  for (const c of o.claims) if (!signal.aborted) items.push({ claim: c.id, ...(await one(c)) });
  return { ...base, ...where, items };
}

const FILE = /^\d+\.json$/;
const listOf = (dir: string) => (existsSync(join(dir, 'rechecks')) ? readdirSync(join(dir, 'rechecks')).filter((f) => FILE.test(f)).sort() : []);

export function saveRecheck(dir: string, result: Recheck): void {
  const path = join(dir, 'rechecks', `${String(parseInt(listOf(dir).at(-1) ?? '0', 10) + 1).padStart(4, '0')}.json`);
  mkdirSync(join(dir, 'rechecks'), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(result, null, 2));
  renameSync(`${path}.tmp`, path);
}

/** Повреждённая запись не должна мешать открыть само дело. */
export function lastRecheck(dir: string): Recheck | null {
  for (const f of listOf(dir).reverse()) {
    try {
      const r = JSON.parse(readFileSync(join(dir, 'rechecks', f), 'utf8')) as Recheck;
      if (Array.isArray(r.items)) return r;
    } catch {
      // Берём предыдущую.
    }
  }
  return null;
}
