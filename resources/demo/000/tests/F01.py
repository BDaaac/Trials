import unittest

from kassa.desk import Desk, Order


class CourtF01(unittest.TestCase):
    def test_money_returns_once(self):
        desk, order = Desk(), Order(500)
        desk.pay(order)
        print(f"COURT_STEP Билет оплачен, в кассе {desk.cash} рублей")
        print("COURT_STEP Вызван refund(order) два раза подряд")
        total = desk.refund(order) + desk.refund(order)
        print(f"COURT_STEP Отдано зрителю: {total} рублей, ожидалось 500 рублей")
        self.assertEqual(total, 500, f"COURT F01: ожидалось 500 рублей, получено {total} рублей")
