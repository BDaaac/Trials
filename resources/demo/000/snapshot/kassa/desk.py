"""Расчёты со зрителями. Суммы в рублях."""


class Order:
    def __init__(self, price):
        self.price = price
        self.status = "новый"


class Desk:
    def __init__(self):
        self.cash = 0

    def pay(self, order):
        self.cash += order.price
        order.status = "оплачен"

    def refund(self, order):
        """Возвращает деньги за билет и сообщает, сколько отдано."""
        self.cash -= order.price
        order.status = "возвращён"
        return order.price
