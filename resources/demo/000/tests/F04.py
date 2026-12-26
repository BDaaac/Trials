import unittest

from kassa.hall import Hall

TEN = 10 * 60


class CourtF04(unittest.TestCase):
    def test_hold_expires(self):
        hall = Hall(["1-1"], starts_at=12 * 60)
        hall.hold("1-1", TEN)
        self.assertEqual(hall.free_seats(TEN + 19), [])
        free = hall.free_seats(TEN + 21)
        print(f"COURT_STEP Через 21 минуту свободно место: {', '.join(free) or 'нет'}, ожидалось 1-1")
        self.assertEqual(free, ["1-1"], f"COURT F04: ожидалось свободно место 1-1, получено {free}")
