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


def test_the_site_leads_an_old_name_to_the_new_one(tmp_path, monkeypatch):
    companies = [{"symbol": "ICICILIFE"}, {"symbol": "ICICIPRULI", "listed": False}, {"symbol": "DRL"}, {"symbol": "C"}, {"symbol": "SOONOLD"}]
    changes = [["ICICIPRULI", "ICICILIFE", "2026-10-23"], ["DRL", "DIRL", "2026-01-02"], ["B", "C", "2026-05-01"], ["A", "B", "2026-02-01"],
               ["768SIDBI27", "768SID27", "2026-09-11"], ["SOONOLD", "SOONNEW", "2099-01-05"]]
    names = s.names_for_site(changes, companies)
    # DRL is another company now, a bond is not on the site, a coming change is known before its day.
    assert names == {"ICICIPRULI": ["ICICILIFE", "2026-10-23"], "A": ["B", "2026-02-01"], "B": ["C", "2026-05-01"], "SOONOLD": ["SOONNEW", "2099-01-05"]}
    f = tmp_path / "newNames.js"
    f.write_text("// top\n%s\nexport const NEW_NAMES = {\n  \"C\": [\"X\", \"2024-01-01\"],\n  \"OLD\": [\"C\", \"2025-01-01\"],\n};\n%s\n// rest\n" % (s.NAMES_START, s.NAMES_END), encoding="utf-8")
    monkeypatch.setattr(s, "NAMES_FILE", f)
    assert s.write_names(names, companies) == ["A", "B", "C", "ICICIPRULI", "SOONOLD"]
    text = f.read_text(encoding="utf-8")
    assert '"OLD": ["C", "2025-01-01"],' in text and '  "C": [' not in text and text.startswith("// top") and text.endswith("// rest\n")
    assert s.write_names(names, companies) == []          # the second run changes nothing


def test_the_old_company_name_is_kept_beside_the_new_ticker(tmp_path, monkeypatch):
    f = tmp_path / "newNames.js"
    f.write_text("%s\nexport const NEW_NAMES = {\n  \"GUJGASLTD\": [\"GUJENERGY\", \"2026-07-01\", \"Gujarat Gas Limited\"],\n};\n%s\n" % (s.NAMES_START, s.NAMES_END), encoding="utf-8")
    monkeypatch.setattr(s, "NAMES_FILE", f)
    companies = [{"symbol": "GUJENERGY", "kind": "EQUITY", "name": "Gujarat Energy Limited"},
                 {"symbol": "ROML", "kind": "EQUITY", "name": "Raj Oil Mills Limited", "listed": False}, {"symbol": "RAJCC", "kind": "EQUITY", "name": "Raj Consumer Care Ltd"},
                 {"symbol": "TCIEXP", "kind": "EQUITY", "name": "TCI Express Limited", "listed": False}, {"symbol": "TCIEXG", "kind": "EQUITY", "name": "TCI Express Ltd"}]
    names = {"GUJGASLTD": ["GUJENERGY", "2026-07-01"], "ROML": ["RAJCC", "2026-12-07"], "TCIEXP": ["TCIEXG", "2026-12-31"]}
    assert s.write_names(names, companies) == ["ROML", "TCIEXP"]
    text = f.read_text(encoding="utf-8")
    assert '"GUJGASLTD": ["GUJENERGY", "2026-07-01", "Gujarat Gas Limited"],' in text      # the old row left the list long ago
    assert '"ROML": ["RAJCC", "2026-12-07", "Raj Oil Mills Limited"],' in text
    assert '"TCIEXP": ["TCIEXG", "2026-12-31"],' in text                                  # only the ticker is new
    assert s.write_names(names, companies) == []


def test_a_failed_list_is_an_error(monkeypatch):
    def gone(*a, **k):
        raise OSError("403")
    monkeypatch.setattr(s.urllib.request, "urlopen", gone)
    assert s.sync_names(dt.date(2026, 12, 28), "") is False
