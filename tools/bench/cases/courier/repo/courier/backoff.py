"""Паузы между повторами."""


def delay(attempt: int, base: float = 1.0, cap: float = 60.0) -> float:
    """Пауза после неудачной попытки номер attempt (с единицы).

    Первая пауза равна base, каждая следующая вдвое больше, но не больше cap.
    """
    if attempt < 1:
        raise ValueError("попытки считаются с единицы")
    # Большая степень двойки не помещается в float, а cap достигается намного раньше.
    return min(cap, base * 2 ** min(attempt - 1, 64))


def spread(delays: list[float], budget: float) -> list[float]:
    """Сколько пауз подряд, с начала списка, укладывается в budget секунд вместе."""
    kept: list[float] = []
    for pause in delays:
        if sum(kept) + pause > budget:
            break
        kept.append(pause)
    return kept
