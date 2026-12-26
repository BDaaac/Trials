import unittest

from ledger.money import format_amount, split_bill
from ledger.paging import page, page_count
from ledger.periods import merge_periods, total_days


class LedgerTest(unittest.TestCase):
    def test_even_split(self):
        self.assertEqual(split_bill(900, 3), [300, 300, 300])

    def test_format(self):
        self.assertEqual(format_amount(12345), "123.45")
        self.assertEqual(format_amount(-5), "-0.05")

    def test_overlap(self):
        self.assertEqual(merge_periods([(4, 8), (1, 5)]), [(1, 8)])
        self.assertEqual(total_days([(1, 3), (10, 12)]), 4)

    def test_pages(self):
        self.assertEqual(page_count(0, 10), 0)
        self.assertEqual(page_count(21, 10), 3)
        self.assertEqual(page([1, 2, 3], 2, 2), [3])


if __name__ == "__main__":
    unittest.main()
