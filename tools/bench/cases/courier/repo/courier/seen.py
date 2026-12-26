"""Память о выполненных ключах: защита от повторного запуска."""
import heapq


class SeenKeys:
    """Помнит ключ ttl секунд после последнего вызова add.

    Ровно через ttl секунд ключ уже забыт. Повторный add продлевает память.
    """

    def __init__(self, ttl: float) -> None:
        if ttl <= 0:
            raise ValueError("ttl должен быть положительным")
        self.ttl = ttl
        self._until: dict[str, float] = {}
        self._order: list[tuple[float, str]] = []

    def add(self, key: str, now: float) -> None:
        self._purge(now)
        self._until[key] = now + self.ttl
        heapq.heappush(self._order, (now + self.ttl, key))

    def has(self, key: str, now: float) -> bool:
        self._purge(now)
        return key in self._until

    def __len__(self) -> int:
        return len(self._until)

    def _purge(self, now: float) -> None:
        while self._order and self._order[0][0] <= now:
            _, key = heapq.heappop(self._order)
            self._until.pop(key, None)
