"""Настройки: значения по умолчанию плюс то, что задал пользователь."""

DEFAULTS = {
    "workers": 2,
    "retry": {"max_attempts": 3, "base": 1.0, "cap": 60.0},
    "seen": {"ttl": 3600.0},
}


def merge(base: dict, extra: dict) -> dict:
    """Глубокое слияние: вложенные словари объединяются, остальное берётся из extra.

    Возвращает новый словарь. Ни base, ни extra не изменяются.
    """
    result = dict(base)
    for key, value in extra.items():
        current = result.get(key)
        if isinstance(current, dict) and isinstance(value, dict):
            current.update(merge(current, value))
        else:
            result[key] = value
    return result


def load(user: dict) -> dict:
    """Полные настройки. Неизвестный раздел верхнего уровня — ошибка."""
    unknown = sorted(set(user) - set(DEFAULTS))
    if unknown:
        raise KeyError(f"неизвестные настройки: {', '.join(unknown)}")
    return merge(DEFAULTS, user)
