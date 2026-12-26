"""Коды билетов: по ним контролёр пускает в зал."""
import random


def new_code():
    """Код нового билета, три цифры."""
    return f"{random.randrange(1000):03d}"
