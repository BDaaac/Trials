import unittest
from datetime import date

from courier.backoff import delay, spread
from courier.calendar import is_last_day, monthly
from courier.config import merge
from courier.jobs import Job, JobQueue
from courier.seen import SeenKeys
from courier.stats import batches, percentile, success_rate
from courier.worker import run_all


class CourierTest(unittest.TestCase):
    def test_delay(self):
        self.assertEqual([delay(n) for n in (1, 2, 3, 7, 5000)], [1, 2, 4, 60, 60])
        self.assertEqual(spread([1, 2, 4], 3), [1, 2])

    def test_priority_and_order(self):
        queue = JobQueue()
        for job in (Job("b", 1), Job("a", 0), Job("c", 1)):
            queue.push(job)
        self.assertEqual([job.name for job in queue.drain(5)], ["a", "b", "c"])

    def test_seen(self):
        seen = SeenKeys(ttl=10)
        seen.add("k", now=0)
        self.assertTrue(seen.has("k", now=9.9))
        self.assertFalse(seen.has("k", now=10))

    def test_worker(self):
        queue = JobQueue()
        queue.push(Job("ok"))
        self.assertEqual(run_all(queue, lambda job: None).done, ["ok"])

    def test_worker_gives_up(self):
        queue = JobQueue()
        queue.push(Job("bad"))

        def handler(job):
            raise RuntimeError

        self.assertEqual(run_all(queue, handler).failed, ["bad"])

    def test_monthly(self):
        self.assertEqual(monthly(date(2026, 11, 15), 3), [date(2026, 11, 15), date(2026, 12, 15), date(2027, 1, 15)])
        self.assertTrue(is_last_day(date(2028, 2, 29)))

    def test_stats(self):
        self.assertEqual(percentile([3, 1, 2, 4], 50), 2)
        self.assertEqual(percentile([3, 1, 2, 4], 100), 4)
        self.assertEqual(success_rate(3, 1), 0.75)
        self.assertEqual(batches([1, 2, 3], 2), [[1, 2], [3]])

    def test_merge(self):
        self.assertEqual(merge({"a": {"x": 1, "y": 2}}, {"a": {"y": 3}}), {"a": {"x": 1, "y": 3}})


if __name__ == "__main__":
    unittest.main()
