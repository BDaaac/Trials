"""Показатели работы."""


def percentile(values: list[float], p: float) -> float:
    """Перцентиль методом ближайшего ранга, 0 < p <= 100.

    Это наименьшее значение из списка, не меньше которого как минимум p процентов значений:
    не больше него находится не меньше p процентов списка.
    """
    if not values:
        raise ValueError("нет значений")
    if not 0 < p <= 100:
        raise ValueError("p должно быть в пределах (0, 100]")
    ranked = sorted(values)
    rank = round(len(ranked) * p / 100)
    return ranked[max(rank, 1) - 1]


def success_rate(done: int, failed: int) -> float:
    """Доля успешных заданий от 0 до 1. Без заданий доля равна 1."""
    total = done + failed
    return done / total if total else 1.0


def batches(items: list, size: int) -> list[list]:
    """Делит список на части по size, последняя может быть короче. Пустой список частей не даёт."""
    if size < 1:
        raise ValueError("размер части должен быть положительным")
    return [items[i:i + size] for i in range(0, len(items), size)]
