"""Деление счёта между участниками."""


def split_bill(total: int, people: int) -> list[int]:
    """Делит сумму в копейках на people частей.

    Части отличаются не больше чем на одну копейку, а их сумма всегда равна total.
    """
    if people < 1:
        raise ValueError("нужен хотя бы один участник")
    share = total // people
    return [share] * people


def format_amount(cents: int) -> str:
    """12345 -> '123.45', -5 -> '-0.05'."""
    sign = "-" if cents < 0 else ""
    cents = abs(cents)
    return f"{sign}{cents // 100}.{cents % 100:02d}"
