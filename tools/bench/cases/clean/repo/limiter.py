"""Ограничитель частоты: ведро с жетонами."""


class TokenBucket:
    """До capacity обращений подряд, затем восстановление со скоростью rate жетонов в секунду.

    clock возвращает секунды и никогда не идёт назад. Объект предназначен для одного потока.
    """

    def __init__(self, capacity: int, rate: float, clock):
        if capacity < 1 or rate <= 0:
            raise ValueError("capacity и rate должны быть положительными")
        self._capacity = capacity
        self._rate = rate
        self._clock = clock
        self._tokens = float(capacity)
        self._updated = clock()

    def allow(self) -> bool:
        """True, если обращение разрешено. Отказ не расходует жетоны."""
        now = self._clock()
        self._tokens = min(self._capacity, self._tokens + (now - self._updated) * self._rate)
        self._updated = now
        if self._tokens < 1:
            return False
        self._tokens -= 1
        return True
