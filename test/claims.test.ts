// Сборка обвинений: цитата обязана существовать, одна ошибка не слушается дважды, разные не склеиваются.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDocket, locateQuote, type Finding } from '../src/core/claims.ts';
import type { ProviderId } from '../src/core/events.ts';

const seen = `def _purge(self, now):
    while self._order and self._order[0][0] <= now:
        _, key = heapq.heappop(self._order)
        self._until.pop(key, None)

def add(self, key, now):
    self._until[key] = now + self.ttl
`;
const files = new Map([['seen.py', Buffer.from(seen)]]);
const pop = '_, key = heapq.heappop(self._order)\nself._until.pop(key, None)';
const finding = (f: Partial<Finding>): Finding => ({
  title: '', speech: '', file: 'seen.py', line: 3, quote: pop, trigger: '', expected: '', expected_source: '',
  observed: '', consequence: '', falsifier: '', severity: 'medium', ...f,
});
const docket = (...found: [ProviderId, Finding[]][]) => buildDocket(new Map(found), files);

// Дословно из прогона courier: два участника описали одну ошибку разными словами.
const byClaude = finding({
  title: 'Повторный add не продлевает память о ключе',
  observed: 'В куче остаётся старая запись (10, "k"). При now=10 _purge извлекает её и удаляет ключ из _until, не сверяясь с актуальным сроком 15. Возвращается False.',
});
const byCodex = finding({
  title: 'Повторное добавление ключа не сохраняет продлённый срок действия', severity: 'high',
  observed: 'has возвращает False. При извлечении старой записи из кучи текущий срок ключа не проверяется.',
});

test('одна ошибка у двух участников становится одним обвинением с общей поддержкой', () => {
  const { claims } = docket(['claude', [byClaude]], ['codex', [byCodex]]);
  assert.equal(claims.length, 1);
  assert.deepEqual([claims[0]!.author, claims[0]!.alsoFoundBy, claims[0]!.severity], ['claude', ['codex'], 'high']);
});

test('разные находки одного участника на тех же строках остаются раздельными', () => {
  assert.equal(docket(['claude', [byClaude, byCodex]]).claims.length, 2);
});

// Дословно из дела о проекте schedule: agy и Codex нашли одно зависание.
const byAgy = finding({
  title: 'Бесконечный цикл в _schedule_next_run() при interval <= 0', severity: 'high',
  trigger: 'schedule.every(0).seconds.do(lambda: None) или schedule.every(-1).seconds.do(lambda: None) (а также schedule.every(0).to(5).seconds.do(lambda: None), когда random.randint возвращает 0).',
  observed: 'В Job._schedule_next_run() цикл while next_run <= now: next_run += period выполняется бесконечно при interval == 0 (next_run не меняется) и до переполнения минимальной даты (OverflowError) при interval < 0.',
  consequence: 'При interval == 0 вызов .do() бесконечно зависает (100% CPU), так как period равен нулю и условие while next_run <= now всегда истинно.',
});
const zero = finding({
  title: 'Нулевой интервал навсегда блокирует регистрацию задачи', severity: 'high',
  trigger: 'Вызвать schedule.every(0).seconds.do(lambda: None).',
  observed: 'next_run изначально равен now. При нулевом интервале period равен нулю, поэтому условие цикла всегда истинно.',
  consequence: 'Поток приложения зависает ещё до начала выполнения задач и расходует процессорное время.',
});

test('пример одного целиком входит в пример другого: ошибка одна', () => {
  assert.equal(docket(['codex', [zero]], ['agy', [byAgy]]).claims.length, 1);
  const other = finding({ ...zero, title: 'Задача теряет часовой пояс', observed: 'Пояс не сохраняется.', consequence: 'Письма уходят ночью.' });
  assert.equal(docket(['codex', [other]], ['agy', [byAgy]]).claims.length, 2);
});

test('тот же вызов с приставкой и хвостом: ошибка одна', () => {
  // Дословно из второго дела о schedule.
  const a = finding({
    title: 'После весеннего перевода часов ежедневная задача на 02:30 назначается на 01:30 следующего дня',
    trigger: 'Задача every().day.at("02:30", "Europe/Berlin"). 26.03.2023 она срабатывает в 03:30 (UTC+2), и сразу после выполнения вызывается _schedule_next_run().',
    observed: '_move_to_at_time ставит 02:30+02:00, normalize превращает это в 01:30+01:00, offset_diff = -1 час. Сдвиг даёт 02:30+01:00, это время в разрыве, и строка 816 прибавляет отрицательный offset_diff: снова 01:30+01:00. Цикл прибавляет сутки: 27.03 01:30+01:00.',
  });
  const b = finding({
    title: 'Неверный знак сдвига в _correct_utc_offset после перехода на летнее время',
    trigger: 'В часовом поясе Europe/Berlin (TZ_BERLIN) при текущем времени 2023-03-26 03:30:00 (после пропуска 02:00–03:00) вызвать schedule.every().day.at("02:30", "Europe/Berlin").do(job) или выполнить job.run() для задачи, созданной до перевода часов.',
    observed: 'pytz.normalize переводит её в 01:30:00+01:00, поэтому offset_diff = -1 час. После moment -= offset_diff получаем несуществующие 02:30+01:00, и ветка moment += offset_diff откатывает время назад к 2023-03-26 01:30:00+01:00 вместо 03:30:00+02:00. Далее while next_run <= now прибавляет сутки до 2023-03-27 01:30:00+01:00.',
  });
  assert.equal(docket(['claude', [a]], ['agy', [b]]).claims.length, 1);
});

test('при равной тяжести вперёд идёт находка, которую увидели двое', () => {
  const alone = finding({ title: 'Другая беда', severity: 'high', line: 1, quote: 'def _purge(self, now):' });
  const { claims } = docket(['claude', [alone, byClaude]], ['codex', [byCodex]]);
  assert.deepEqual(claims.map((c) => c.alsoFoundBy.length), [1, 0]);
});

test('находки в разных местах файла остаются раздельными, даже если слова похожи', () => {
  const far = { ...byCodex, line: 7, quote: 'self._until[key] = now + self.ttl' };
  assert.equal(docket(['claude', [byClaude]], ['codex', [far]]).claims.length, 2);
});

test('находка без настоящей цитаты до суда не доходит', () => {
  const { claims, dropped } = docket(['agy', [finding({ title: 'выдумка', quote: 'self._until.clear()' }), finding({ file: 'нет.py' })]]);
  assert.equal(claims.length, 0);
  assert.deepEqual(dropped.map((d) => d.reason), ['Процитированного кода нет в файле.', 'Файла нет в снимке.']);
});

test('цитата находится при другом отступе и неверном номере строки', () => {
  assert.deepEqual(locateQuote(seen, pop, 40), { start: 3, end: 4 });
});
