"""Короткие адреса страниц."""
import re


def slugify(title: str) -> str:
    """Латиница и цифры в нижнем регистре, остальное превращается в один дефис.

    По краям дефисов нет. Если букв и цифр не осталось, результат — пустая строка.
    """
    return re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")


def unique_slug(title: str, taken: set[str]) -> str:
    """Добавляет -2, -3 и так далее, пока адрес не станет свободным. Множество taken не изменяется."""
    base = slugify(title) or "page"
    slug, n = base, 2
    while slug in taken:
        slug = f"{base}-{n}"
        n += 1
    return slug
