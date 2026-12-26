// Последний рубеж: секрет не должен попасть в журнал, даже если агент его процитировал.
// Основная защита — исключение приватных файлов из снимка (snapshot.ts).

const PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

const NAME = '(?:password|passwd|secret|api[_-]?key|private[_-]?key|(?:access|auth|refresh|bearer)[_-]?token)[\\w-]*';
/** `password = "..."`: сохраняем имя, чтобы находка о секрете осталась понятной. */
const ASSIGNMENT = new RegExp(`(${NAME}["']?\\s*[:=]\\s*)(["'])(?:(?!\\2).){6,}\\2`, 'gi');
/** `DB_PASSWORD=...` и `password: ...` без кавычек. Требуем цифру в значении, чтобы не прятать обычный код. */
const BARE = new RegExp(`(${NAME}(?:=|:[ \\t]*))(?=[^\\s"'()]*\\d)[^\\s"'(),;]{6,}(?=\\s|$)`, 'gi');
const URL_LOGIN = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)[^\s@/]+@/gi;

const MASK = '[СКРЫТО]';

export function redact(text: string): string {
  let out = text;
  for (const p of PATTERNS) out = out.replace(p, MASK);
  return out.replace(ASSIGNMENT, `$1$2${MASK}$2`).replace(BARE, `$1${MASK}`).replace(URL_LOGIN, `$1${MASK}@`);
}

export function redactDeep(value: unknown): unknown {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)]));
  }
  return value;
}
