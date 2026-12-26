"""Исполнение заданий."""
from collections.abc import Callable
from dataclasses import dataclass, field

from .backoff import delay
from .jobs import Job, JobQueue


@dataclass
class Report:
    done: list[str] = field(default_factory=list)
    failed: list[str] = field(default_factory=list)
    waited: float = 0.0


def run_all(queue: JobQueue, handler: Callable[[Job], None], max_attempts: int = 3) -> Report:
    """Выполняет очередь до конца.

    Задание, которое бросило исключение, возвращается в очередь после паузы.
    Одно задание запускается не больше max_attempts раз, затем попадает в failed.
    """
    report = Report()
    while len(queue):
        job = queue.pop()
        try:
            handler(job)
        except Exception:
            if job.attempts >= max_attempts:
                report.failed.append(job.name)
                continue
            job.attempts += 1
            report.waited += delay(job.attempts)
            queue.requeue(job)
        else:
            report.done.append(job.name)
    return report
