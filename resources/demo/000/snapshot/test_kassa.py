import unittest

from kassa.codes import new_code
from kassa.desk import Desk, Order
from kassa.hall import Hall
from kassa.prices import ticket_price


class Kassa(unittest.TestCase):
    def test_code(self):
        self.assertRegex(new_code(), r"^\d{3}$")

    def test_full_price(self):
        self.assertEqual(ticket_price(500, []), 500)

    def test_hold(self):
        hall = Hall(["1-1", "1-2"], starts_at=720)
        hall.hold("1-1", 600)
        self.assertEqual(hall.free_seats(610), ["1-2"])

    def test_promo(self):
        self.assertEqual(ticket_price(500, [70]), 150)

    def test_refund(self):
        desk, order = Desk(), Order(500)
        desk.pay(order)
        self.assertEqual(desk.refund(order), 500)
        self.assertEqual(desk.cash, 0)

    def test_sale_closes(self):
        with self.assertRaises(ValueError):
            Hall(["1-1"], starts_at=720).sell("1-1", 736)


if __name__ == "__main__":
    unittest.main()
