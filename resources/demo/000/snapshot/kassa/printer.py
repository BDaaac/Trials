"""Печать билетов на принтере кассы, только для Windows."""
import win32print


def print_ticket(printer, text):
    handle = win32print.OpenPrinter(printer)
    win32print.StartDocPrinter(handle, 1, ("Билет", None, "RAW"))
    win32print.WritePrinter(handle, text.encode("cp866"))
    win32print.EndDocPrinter(handle)
    win32print.ClosePrinter(handle)
