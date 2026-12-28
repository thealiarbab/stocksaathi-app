"""NSE's list of splits, unit splits of ETFs, and the owner's own entries
(scripts/sync_share_events.py)."""

import datetime as dt
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "scripts"))

import sync_share_events as s  # noqa: E402

DAY = dt.date(2026, 8, 28)
SPLIT = "Face Value Split (Sub-Division) - From Rs 10/- Per Unit To Re 1/- Per Unit"
FUNDS = [{"symbol": "MF_151737", "isin_growth": "INF740KA1SW3", "isin_idcw": None}, {"symbol": "MF_1", "isin_growth": None, "isin_idcw": "INF000000001"}]


def test_a_unit_split_counts_for_the_etf_and_for_the_fund(monkeypatch, tmp_path):
    asked = []

    def get(url, referer):
        index = url.split("index=")[1].split("&")[0]
        asked.append(index)
        row = {"symbol": "GOLDADD", "isin": "INF740KA1SW3", "exDate": "28-Aug-2026", "subject": SPLIT}
        # NSE names it twice, for the series EQ and BL.
        return [dict(row, series="EQ"), dict(row, series="BL"), dict(row, symbol="LIQUID", isin="INF000000009", subject="Dividend - Rs 0.01 Per Unit")] if index == "mf" else []
    monkeypatch.setattr(s, "get", get)
    (tmp_path / "js" / "data").mkdir(parents=True)
    (tmp_path / "js" / "data" / "mfFull.json").write_text(json.dumps(FUNDS), encoding="utf-8")
    monkeypatch.setattr(s, "ROOT", tmp_path)
    warned = []
    out = s.fetch(DAY, DAY, warned.append)
    assert asked == ["equities", "sme", "mf"] and not warned
    assert {k: int(f) for k, (f, _) in out.items()} == {("GOLDADD", DAY): 10, ("MF_151737", DAY): 10}


def test_what_the_owner_entered_reaches_the_site(tmp_path, monkeypatch):
    f = tmp_path / "shareEvents.js"
    f.write_text("// top\n%s\nexport const SHARE_EVENTS = {\n  \"CALM\": [[\"2026-12-30\", 3]],\n  \"TCS\": [[\"2026-05-05\", 2]],\n};\n%s\n// rest\n" % (s.START, s.END), encoding="utf-8")
    monkeypatch.setattr(s, "FILE", f)
    events, gone = s.by_hand({"ok": True, "by_hand": [["ONLYBSE", "2026-12-27", 10], ["THIRD", "2026-12-27", 1.3333333333333333]], "taken_out": [["CALM", "2026-12-30"]]})
    assert s.write_file(events, gone) == [("CALM", "2026-12-30"), ("ONLYBSE", "2026-12-27"), ("THIRD", "2026-12-27")]
    text = f.read_text(encoding="utf-8")
    assert '  "ONLYBSE": [["2026-12-27", 10]],' in text and '["2026-12-27", 1.3333333333333333]' in text and "CALM" not in text and "TCS" in text
    assert s.write_file(events, gone) == []
    assert s.by_hand({"ok": True}) == ({}, set())         # the database before 2027-01-02h


def test_a_bonus_of_one_for_three_gives_whole_shares(tmp_path, monkeypatch):
    f = tmp_path / "shareEvents.js"
    f.write_text("%s\nexport const SHARE_EVENTS = {\n  \"OLD\": [[\"2026-12-01\", 1.333333]],\n};\n%s\n" % (s.START, s.END), encoding="utf-8")
    monkeypatch.setattr(s, "FILE", f)
    day = dt.date(2026, 12, 30)
    s.write_file(s.combine([("CUB", day, "Bonus 1:3"), ("OLD", dt.date(2026, 12, 1), "Bonus 1:3")], print))
    have = s.read_file()[3]
    assert 30 * have[("CUB", "2026-12-30")] == 40 and 30 * have[("OLD", "2026-12-01")] == 40
    assert s.write_file(s.combine([("CUB", day, "Bonus 1:3")], print)) == []


def test_one_event_under_two_days_stands_once(tmp_path, monkeypatch):
    # The owner entered it for the 29th and it reached holdings; NSE says the 30th.
    f = tmp_path / "shareEvents.js"
    f.write_text("%s\nexport const SHARE_EVENTS = {\n  \"TWODAYS\": [[\"2026-12-29\", 10]],\n};\n%s\n" % (s.START, s.END), encoding="utf-8")
    monkeypatch.setattr(s, "FILE", f)
    s.write_file({("TWODAYS", dt.date(2026, 12, 30)): (s.Fraction(10), "NSE")})
    s.write_file(*s.by_hand({"by_hand": [["TWODAYS", "2026-12-29", 10]], "taken_out": [["TWODAYS", "2026-12-30"]]}))
    assert '"TWODAYS": [["2026-12-29", 10]],' in f.read_text(encoding="utf-8")
