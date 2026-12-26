import unittest

from ledger.periods import merge_periods


class CourtF02Test(unittest.TestCase):
    def setUp(self):
        self.periods = [(1, 3), (3, 5)]
        self.expected = [(1, 5)]

    def test_merge_touching_periods(self):
        print(f"COURT_STEP вызван merge_periods({self.periods!r})")
        result = merge_periods(self.periods)
        print(f"COURT_STEP получен результат: {result!r}")
        print(f"COURT_STEP число периодов: {len(result)}, ожидалось: {len(self.expected)}")
        self.assertEqual(
            result,
            self.expected,
            f"COURT F02: ожидалось {self.expected}, получено {result}",
        )
