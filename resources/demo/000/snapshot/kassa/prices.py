"""Цены билетов. Суммы в рублях, скидки в процентах."""


def ticket_price(base, discounts):
    """Цена билета со всеми скидками."""
    total = sum(discounts)
    return base * (100 - total) // 100
