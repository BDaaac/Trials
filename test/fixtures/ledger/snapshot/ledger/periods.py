"""Периоды аренды: пары (начало, конец) в днях, конец не входит в период."""


def merge_periods(periods: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Объединяет пересекающиеся и соприкасающиеся периоды.

    (1, 3) и (3, 5) соприкасаются, результат — один период (1, 5).
    Порядок входных периодов не важен, входной список не изменяется.
    """
    merged: list[tuple[int, int]] = []
    for start, end in sorted(periods):
        if merged and start < merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def total_days(periods: list[tuple[int, int]]) -> int:
    """Сколько разных дней покрывают периоды."""
    return sum(end - start for start, end in merge_periods(periods))
