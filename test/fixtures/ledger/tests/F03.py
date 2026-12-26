import unittest

from ledger.paging import page


class CourtF03Test(unittest.TestCase):
    def setUp(self):
        self.items = [1, 2, 3]
        self.number = 1
        self.size = -1

    def test_page_rejects_negative_size(self):
        print(f"COURT_STEP вызван page({self.items!r}, {self.number}, {self.size})")
        try:
            result = page(self.items, self.number, self.size)
        except ValueError as exc:
            print(f"COURT_STEP получено исключение ValueError: {exc}")
            return
        print(f"COURT_STEP вместо исключения получен результат: {result!r}")
        self.fail(f"COURT F03: ожидалось ValueError, получено {result!r}")
