"""Места в зале. Время в минутах от полуночи."""

HOLD_MINUTES = 20
LATE_MINUTES = 15


class Hall:
    def __init__(self, seats, starts_at):
        self.free = set(seats)
        self.starts_at = starts_at
        self.holds = {}

    def hold(self, seat, now):
        """Бронирует место на HOLD_MINUTES."""
        self._take(seat, now)
        self.holds[seat] = now + HOLD_MINUTES

    def release(self, seat):
        """Снимает бронь: зритель пришёл за билетом или передумал."""
        if self.holds.pop(seat, None) is not None:
            self.free.add(seat)

    def sell(self, seat, now):
        """Продаёт свободное место."""
        if now > self.starts_at + LATE_MINUTES:
            raise ValueError("продажа закрыта")
        self._take(seat, now)

    def free_seats(self, now):
        self._sweep(now)
        return sorted(self.free)

    def _take(self, seat, now):
        self._sweep(now)
        if seat not in self.free:
            raise ValueError("место занято")
        self.free.remove(seat)

    def _sweep(self, now):
        """Освобождает места, у которых вышел срок брони."""
        for seat, until in list(self.holds.items()):
            if now >= until:
                self.release(seat)
