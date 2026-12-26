import unittest

from kassa.codes import new_code


class CourtF03(unittest.TestCase):
    def test_codes_differ(self):
        different = len({new_code() for _ in range(40)})
        print(f"COURT_STEP Разных кодов на 40 билетах: {different}, ожидалось 40")
        self.assertEqual(different, 40, f"COURT F03: ожидалось 40 разных кодов, получено {different}")
