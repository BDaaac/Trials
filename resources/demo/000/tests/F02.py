import unittest

from kassa.prices import ticket_price


class CourtF02(unittest.TestCase):
    def test_price_floor(self):
        price = ticket_price(500, [70, 50])
        self.assertGreaterEqual(price, 50, f"COURT F02: ожидалось не меньше 50 рублей, получено {price} рублей")
