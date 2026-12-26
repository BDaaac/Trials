"""Постраничный вывод."""


def page_count(items: int, size: int) -> int:
    """Число страниц. Для пустого списка страниц нет."""
    if size < 1:
        raise ValueError("размер страницы должен быть положительным")
    return (items + size - 1) // size


def page(items: list, number: int, size: int) -> list:
    """Страница с номером number, нумерация с единицы. За последней страницей — пустой список."""
    if number < 1:
        raise ValueError("номера страниц начинаются с единицы")
    start = (number - 1) * size
    return items[start:start + size]
