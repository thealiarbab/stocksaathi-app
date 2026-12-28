"""NSE's list of new names (scripts/sync_share_events.py)."""

import datetime as dt
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "scripts"))

import sync_share_events as s  # noqa: E402

TEXT = """NAME OF THE COMPANY,OLD SYMBOL,NEW SYMBOL,EFFECTIVE DATE
ICICI Life Insurance Limited,ICICIPRULI,ICICILIFE,23-OCT-2026
"A, B and Company",TAJGVK, KRISHNAGVK ,17-DEC-2026
Mitsu,MITSU,MITSU,20-NOV-2026
Old one,HERO,HEROHONDA,24-NOV-2015
Soon,SOONOLD,SOONNEW,05-JAN-2027
"""


def test_new_names_are_read():
    assert s.name_changes(TEXT, dt.date(2026, 12, 28)) == [
        ["ICICIPRULI", "ICICILIFE", "2026-10-23"], ["TAJGVK", "KRISHNAGVK", "2026-12-17"], ["SOONOLD", "SOONNEW", "2027-01-05"]]


def test_a_failed_list_is_an_error(monkeypatch):
    def gone(*a, **k):
        raise OSError("403")
    monkeypatch.setattr(s.urllib.request, "urlopen", gone)
    assert s.sync_names(dt.date(2026, 12, 28), "") is False
