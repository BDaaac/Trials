import unittest

from limiter import TokenBucket
from slug import slugify, unique_slug


class LimiterTest(unittest.TestCase):
    def test_bucket(self):
        now = [0.0]
        b = TokenBucket(2, 1.0, lambda: now[0])
        self.assertEqual([b.allow(), b.allow(), b.allow()], [True, True, False])
        now[0] = 1.0
        self.assertEqual([b.allow(), b.allow()], [True, False])

    def test_slug(self):
        self.assertEqual(slugify(" Hello, World! "), "hello-world")
        self.assertEqual(unique_slug("Hello", {"hello", "hello-2"}), "hello-3")


if __name__ == "__main__":
    unittest.main()
