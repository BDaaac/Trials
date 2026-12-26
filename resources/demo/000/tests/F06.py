import unittest
from unittest import mock

from kassa import printer


class CourtF06(unittest.TestCase):
    def test_printer_closes_after_failure(self):
        with mock.patch.object(printer, "win32print") as api:
            api.WritePrinter.side_effect = OSError("нет бумаги")
            with self.assertRaises(OSError):
                printer.print_ticket("касса", "Ряд 1, место 1")
            closed = api.ClosePrinter.call_count
        print(f"COURT_STEP Бумага кончилась, закрытий принтера: {closed}")
        self.assertEqual(closed, 1, f"COURT F06: ожидалось 1 закрытие, получено {closed}")
