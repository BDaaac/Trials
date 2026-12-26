"""Очередь заданий с приоритетами."""
import heapq
import itertools
from dataclasses import dataclass


@dataclass
class Job:
    name: str
    priority: int = 0
    attempts: int = 0
    ticket: int = -1


class JobQueue:
    """Меньшее число priority означает более срочное задание.

    Задания с одинаковым приоритетом выдаются в порядке постановки в очередь.
    Задание, которое вернули через requeue, встаёт в конец заданий своего приоритета.
    """

    def __init__(self) -> None:
        self._heap: list[tuple[int, int, Job]] = []
        self._tickets = itertools.count()

    def __len__(self) -> int:
        return len(self._heap)

    def push(self, job: Job) -> None:
        if job.ticket < 0:
            job.ticket = next(self._tickets)
        heapq.heappush(self._heap, (job.priority, job.ticket, job))

    def pop(self) -> Job:
        """Самое срочное задание. Из пустой очереди — IndexError."""
        return heapq.heappop(self._heap)[2]

    def requeue(self, job: Job) -> None:
        self.push(job)

    def drain(self, limit: int) -> list[Job]:
        """Не больше limit заданий в порядке выдачи."""
        return [self.pop() for _ in range(min(limit, len(self._heap)))]
