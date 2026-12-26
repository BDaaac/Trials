import unittest

from ledger.money import split_bill


class CourtF01Test(unittest.TestCase):
    def setUp(self):
        self.total = 100
        self.people = 3

    def test_split_bill_preserves_total(self):
        print(f"COURT_STEP вызван split_bill({self.total}, {self.people})")
        parts = split_bill(self.total, self.people)
        print(f"COURT_STEP получен результат: {parts!r}")
        actual_sum = sum(parts)
        spread = max(parts) - min(parts) if parts else 0
        print(f"COURT_STEP сумма частей: {actual_sum}, ожидалось: {self.total}")
        print(f"COURT_STEP число частей: {len(parts)}, разброс: {spread}")
        self.assertEqual(len(parts), self.people)
        self.assertLessEqual(spread, 1)
        self.assertEqual(
            actual_sum,
            self.total,
            f"COURT F01: ожидалось {self.total} в сумме, получено {actual_sum} (части {parts})",
        )
