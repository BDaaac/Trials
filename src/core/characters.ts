// Характеры героев лежат в resources/characters/*.md. Файл читается перед каждым запросом: правка действует сразу.
// Характер меняет только слова в зале. Находки, приговоры, цитаты и доводы остаются по прежним правилам.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProviderId } from './events.ts';

export const CHARACTER_FILE: Record<ProviderId, string> = { claude: 'reina.md', codex: 'akira.md', agy: 'iris.md' };
/** Длиннее в запрос не берём: характер не должен вытеснять материалы дела. */
export const CHARACTER_MAX = 6000;

function read(dir: string, p: ProviderId): string {
  try {
    return readFileSync(join(dir, CHARACTER_FILE[p]), 'utf8').replace(/^\uFEFF/, '').trim().slice(0, CHARACTER_MAX);
  } catch {
    return '';
  }
}

/** Добавка к запросу. Пустая строка, если файла нет: дело идёт и без характера. Поле field звучит в зале. */
export function characterNote(dir: string | undefined, p: ProviderId, field: 'speech' | 'reason'): string {
  const who = dir ? read(dir, p) : '';
  if (!who) return '';
  return `

Твой герой в зале суда:
<character>
${who}
</character>

Поле ${field} звучит в зале вслух. Скажи его голосом этого героя, как живой человек, а не как отчёт:
- от одной до трёх коротких фраз, вместе до ${field === 'speech' ? 180 : 200} знаков;
- суть этого случая должна быть понятна без кода: что сломалось и чем это плохо. Имя функции называй, только если без него не ясно;
- образ и шутка годятся, выдуманный факт нет. Не приписывай людям и программе того, чего не видно в материалах;
- не начинай со слов «Я проверил», «Я проверила», «В коде», не пересказывай задание;
- примеры из описания показывают только тон. Не повторяй их и не говори одинаково в разных ответах.
Характер не влияет на сами выводы. ${field === 'speech' ? 'Все остальные поля пиши точно, сухо и по делу.' : 'Причина в reason должна остаться точной.'}`;
}
