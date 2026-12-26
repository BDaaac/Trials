"""Ежемесячные запуски."""
import calendar
from datetime import date


def _next_month(day: date) -> date:
    year, month = (day.year + 1, 1) if day.month == 12 else (day.year, day.month + 1)
    last = calendar.monthrange(year, month)[1]
    return date(year, month, min(day.day, last))


def monthly(first: date, count: int) -> list[date]:
    """Даты count ежемесячных запусков, начиная с first.

    Запуск идёт в тот же день месяца, что и first. Если такого дня в месяце нет,
    берётся последний день этого месяца, на следующие месяцы это не влияет.
    """
    runs: list[date] = []
    day = first
    for _ in range(count):
        runs.append(day)
        day = _next_month(day)
    return runs


def is_last_day(day: date) -> bool:
    """Последний ли это день месяца."""
    return day.day == calendar.monthrange(day.year, day.month)[1]
