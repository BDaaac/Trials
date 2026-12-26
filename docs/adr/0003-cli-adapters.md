# ADR 0003. Подключение CLI

**Решение.** Один адаптер на CLI, запуск без оболочки, запрос через stdin, вывод сразу в файл. Проверено вживую 24–25 декабря 2026 года.

| CLI | Версия | Ключевые параметры |
|---|---|---|
| claude | 2.1.356 | `-p --output-format stream-json --restricted --strict-mcp-config --tools Read,Grep,Glob --permission-prompts none --json-schema` |
| codex | 0.179.0 | `exec --json --output-schema -s read-only --ignore-user-config --ignore-rules -c approval_policy="never" -c windows.sandbox="elevated"` |
| agy | 1.6.4 | `--input-format stream-json --output-format stream-json --json-schema --mode plan --sandbox --settings <запреты на сеанс>` |

**Чего мы не ожидали.**
- Codex без `windows.sandbox` молча не читает файлы и отвечает «ошибок нет» с кодом 0. Поэтому расследование без следов чтения не принимается (`NO_COVERAGE`).
- agy угадывает имена файлов, если не дать список. Список файлов входит в запрос.
- Переменные `ANTHROPIC_API_KEY` и подобные переключают CLI с подписки на оплату по ключу. Дочерний процесс получает окружение по белому списку.

**Правила.** Проверки разрешений CLI не отключаются. Файлы с токенами не читаются: вход и лимиты спрашиваем у самих CLI. Неизвестная версия не блокируется, но показывается рядом с проверенной. Участник никогда не подменяется молча: замена поручения видна в журнале.
