// Единственный список языков: по нему суд решает, ставить ли опыт, а окно предупреждает об этом до старта.
import type { Runtime } from '../core/sandbox.ts';

export interface Language {
  name: string;
  ext: RegExp;
  /** Где исполняется опыт. null — суд разберёт код и поспорит, но запустить его не сможет. */
  runtime: Runtime | null;
  /** Что в этом языке запустить всё же не получится. */
  limit?: string;
}

const JSX = /\.[jt]sx$/;
/** Файл, который без сборки не исполнить. */
export const isJsx = (file: string): boolean => JSX.test(file);

export const LANGUAGES: readonly Language[] = [
  { name: 'Python', ext: /\.py$/, runtime: 'python' },
  { name: 'JavaScript', ext: /\.[cm]?js$/, runtime: 'node' },
  // Node снимает типы сам, но enum и импорт без расширения не понимает: нужна сборка проекта.
  { name: 'TypeScript', ext: /\.[cm]?ts$/, runtime: 'node', limit: 'кроме файлов с enum и импортом без расширения' },
  // Сам Node такие файлы не открывает, их собирает компилятор из зависимостей проекта.
  { name: 'JSX/TSX', ext: JSX, runtime: 'node', limit: 'компоненты React и Preact, если у проекта стоит esbuild, tsx, vite, vitest или typescript до версии 7' },
  { name: 'Go', ext: /\.go$/, runtime: null },
  { name: 'Rust', ext: /\.rs$/, runtime: null },
  { name: 'Java', ext: /\.java$/, runtime: null },
  { name: 'Kotlin', ext: /\.kts?$/, runtime: null },
  { name: 'C#', ext: /\.cs$/, runtime: null },
  { name: 'C/C++', ext: /\.(c|cc|cpp|cxx|h|hpp)$/, runtime: null },
  { name: 'Ruby', ext: /\.rb$/, runtime: null },
  { name: 'PHP', ext: /\.php$/, runtime: null },
  { name: 'Swift', ext: /\.swift$/, runtime: null },
  { name: 'Dart', ext: /\.dart$/, runtime: null },
  { name: 'Vue/Svelte', ext: /\.(vue|svelte)$/, runtime: null },
  { name: 'Shell', ext: /\.(sh|bash|ps1)$/, runtime: null },
  { name: 'SQL', ext: /\.sql$/, runtime: null },
];

export const runtimeOf = (file: string): Runtime | null => LANGUAGES.find((l) => l.ext.test(file))?.runtime ?? null;

/** Языки списка файлов, самые частые первыми. Документы и настройки сюда не входят. */
export const languagesOf = (files: readonly string[]): { language: Language; files: number }[] =>
  LANGUAGES.map((language) => ({ language, files: files.filter((f) => language.ext.test(f)).length }))
    .filter((x) => x.files).sort((a, b) => b.files - a.files);

/** Имя файла опыта в корне проекта. */
export const probeName = (runtime: Runtime, claimId: string): string =>
  `court_${claimId.toLowerCase()}${{ python: '.py', node: '.test.mjs' }[runtime]}`;
