# Источники графики

| Файлы | Чем сделано | Когда | Основа |
|---|---|---|---|
| `cast/{reina,akira,iris}-*.webp`, `cast/raven*.webp` | встроенный генератор Codex CLI 0.179.0 | 25.12.2026 | PNG 03, 07, 08, 09 из кита владельца |
| `cast/iris-cable.webp`, `cast/iris-loupe.webp`, `cast/raven-verdict.webp` | встроенный генератор Antigravity CLI 1.6.x | 25.12.2026 | PNG 05, 12, 15 из кита и готовые листы героев |
| `cast/*-b.webp`, `cast/*-c.webp`, `cast/raven-{speak,wait}.webp` | встроенный генератор Codex CLI 0.179.0, обработка `art3/finish.py` | 25.12.2026 | готовые листы тех же героев |
| `scene/*.webp` | встроенные генераторы Codex CLI 0.179.0 и Antigravity CLI 1.6.4, с 26.12 также генератор картинок HeyGen | 25–26.12.2026 | готовые листы героев и рисунок зала |
| `scene/concede-*.webp`, `scene/probe-failed*.webp` | рисунки из строки выше, фон заменён скриптом на ровную стену или светлый лист | 26.12.2026 | |
| `bg/*.webp` | встроенный генератор Antigravity CLI 1.6.2 | 25.12.2026 | PNG 01, 07, 08, 10, 11, 15 из кита |
| `bg/hall-back.webp` | рисунок из строки выше, увеличен вдвое скриптом `tools/art/enlarge.py` | 25.12.2026 | |
| `../resources/icon.png` | кадр из `cast/raven.webp`, `tools/art/icon.py` | 25.12.2026 | |

Фон удалён скриптом `tools/art/cut.py`. В старых листах Рейны и Ирис заделаны дырки в воротнике и убраны клочки фона между прядями. Запросы строятся по схеме: стиль, описание героя, поза, кадр, зелёный фон; запуск `node tools/art/gen.mjs codex задание.json папка`. Герои оригинальные, чужих персонажей, логотипов и надписей в картинках нет. Права на результат определяются условиями OpenAI, Google и HeyGen для аккаунта владельца.

# Источники звука

| Файлы | Что это | Лицензия |
|---|---|---|
| `audio/{title,archive,inquiry,hearing,dispute,trial,repair,hush,close}.ogg` | девять тем Eleven Music v2.5: файлы семи передал владелец, repair и archive созданы 26.12.2026 в его аккаунте | условия ElevenLabs для тарифа владельца, сервис назван в настройках программы |
| `audio/fx.ogg` | шесть звуков ElevenLabs, дерево и металл из набора 100 CC0 metal and wood SFX (rubberduck); ноты, кнопки, голоса и пауза посчитаны в `tools/audio/fx.py` | условия ElevenLabs, CC0 и собственный синтез |

Ссылки на страницы записей: [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). Исходные записи получены 25–26.12.2026, лежат у автора в `tools/audio/source` и в репозиторий не входят. Места повтора ищет `tools/audio/loop.py`. Пересборка: `python tools/audio/build.py`, она же пишет `src/ui/sound/bank.json` с точками повтора и местами звуков. Замеры: `python tools/audio/check.py`. Нужны Python с numpy и scipy, а также ffmpeg с libopus.
