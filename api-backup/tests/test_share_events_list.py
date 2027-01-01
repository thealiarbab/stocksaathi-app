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


def _nse(monkeypatch, tmp_path, lists):
    def get(url, referer):
        got = lists[url.split("index=")[1].split("&")[0]]
        if isinstance(got, Exception):
            raise got
        return [{"symbol": a, "isin": None, "exDate": d.strftime("%d-%b-%Y"), "subject": w} for a, d, w in got]
    monkeypatch.setattr(s, "get", get)
    (tmp_path / "js" / "data").mkdir(parents=True, exist_ok=True)
    (tmp_path / "js" / "data" / "mfFull.json").write_text("[]", encoding="utf-8")
    f = tmp_path / "js" / "data" / "shareEvents.js"
    f.write_text("%s\nexport const SHARE_EVENTS = {\n  \"MOVES\": [[\"2027-01-08\", 2]],\n};\n%s\n" % (s.START, s.END), encoding="utf-8")
    monkeypatch.setattr(s, "ROOT", tmp_path)
    monkeypatch.setattr(s, "FILE", f)
    monkeypatch.setattr(sys, "argv", ["x"])
    monkeypatch.setenv("CRON_SECRET", "x")
    monkeypatch.delenv("GITHUB_OUTPUT", raising=False)
    return f


def test_a_split_that_is_moved_stands_for_the_new_day_only(tmp_path, monkeypatch):
    sent = []
    lists = {"equities": [("MOVES", dt.date(2027, 1, 15), "Bonus 1:1"), ("ODD", dt.date(2027, 1, 5), "Bonus issue")], "sme": [("X", dt.date(2027, 1, 4), "Dividend - Rs 1 Per Share")], "mf": []}
    f = _nse(monkeypatch, tmp_path, lists)

    def post(body, secret):
        sent.append(body["share_events"])
        return {"ok": True, "by_hand": [], "taken_out": [["MOVES", "2027-01-08"]]}
    monkeypatch.setattr(s, "post", post)
    assert s.main() == 0
    assert '"MOVES": [["2027-01-15", 2]],' in f.read_text(encoding="utf-8")
    today = dt.datetime.now(s.IST).date()
    assert sent[0]["rows"] == [["MOVES", "2027-01-15", 2, "Bonus 1:1"]] and sent[0]["unclear"] == [["ODD", "2027-01-05"]]
    # Not the first day of the window: should NSE leave out its edge, a split that did take place would go.
    assert (sent[0]["from"], sent[0]["to"]) == ((today - dt.timedelta(days=s.BACK - 1)).isoformat(), (today + dt.timedelta(days=s.AHEAD)).isoformat())


def test_who_got_it_before_the_day_was_moved_reaches_the_page(tmp_path, monkeypatch):
    lists = {"equities": [("MOVES", dt.date(2027, 1, 15), "Bonus 1:1")], "sme": [("X", dt.date(2027, 1, 4), "Dividend - Rs 1 Per Share")], "mf": []}
    f = _nse(monkeypatch, tmp_path, lists)
    f.write_text(f.read_text(encoding="utf-8") + "%s\nexport const GIVEN_BEFORE = {\n};\n%s\n// rest\n" % (s.GIVEN_START, s.GIVEN_END), encoding="utf-8")
    answer = {"ok": True, "by_hand": [], "taken_out": [["MOVES", "2027-01-08"]], "given_before": [["MOVES", "2027-01-15", ["2027-01-08"]]]}
    monkeypatch.setattr(s, "post", lambda body, secret: answer)
    assert s.main() == 0
    text = f.read_text(encoding="utf-8")
    assert '"MOVES": [["2027-01-15", 2]],' in text and '  "MOVES": { "2027-01-15": ["2027-01-08"] },' in text and text.endswith("// </given>\n// rest\n")
    assert s.main() == 0 and f.read_text(encoding="utf-8") == text
    del answer["given_before"]                    # the database before 2027-01-04c
    assert s.main() == 0 and f.read_text(encoding="utf-8") == text
    # The prices on the server read the same file: the new block is no event there.
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "handlers"))
    import _share_events
    monkeypatch.setattr(_share_events, "_DIRS", [str(f.parent)])
    monkeypatch.setattr(_share_events, "_events", None)
    assert _share_events.events() == {"MOVES": [("2027-01-15", 2.0)]}
    answer["given_before"] = []
    assert s.main() == 0 and "2027-01-08" not in f.read_text(encoding="utf-8")


def test_one_split_in_two_wordings_counts_once():
    day, warned, seen = dt.date(2027, 1, 8), [], {}
    a, b = "Face Value Split (Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share", "Split From Rs.10 To Rs.2"
    out = s.combine([("TWICE", day, a), ("TWICE", day, b), ("BOTH", day, a), ("BOTH", day, "Bonus 1:1"), ("ODD", day, a), ("ODD", day, "Split From Rs 10 To Re 1")], warned.append, seen)
    assert {k[0]: int(f) for k, (f, _) in out.items()} == {"TWICE": 5, "BOTH": 10}
    assert seen["unclear"] == [["ODD", "2027-01-08"]] and len(warned) == 1


def test_a_list_that_came_in_part_takes_nothing_out(tmp_path, monkeypatch):
    row, sent = [("MOVES", dt.date(2027, 1, 15), "Bonus 1:1")], []
    for lists in ({"equities": row, "sme": [], "mf": []}, {"equities": [], "sme": row, "mf": []}, {"equities": row, "sme": row, "mf": OSError("no answer")}):
        _nse(monkeypatch, tmp_path, lists)
        monkeypatch.setattr(s, "post", lambda body, secret: sent.append(body["share_events"]) or {"ok": True})
        assert s.main() == 0
    assert sent == [[["MOVES", "2027-01-15", 2, "Bonus 1:1"]]] * 3         # rows only, without the days


def test_one_event_under_two_days_stands_once(tmp_path, monkeypatch):
    # The owner entered it for the 29th and it reached holdings; NSE says the 30th.
    f = tmp_path / "shareEvents.js"
    f.write_text("%s\nexport const SHARE_EVENTS = {\n  \"TWODAYS\": [[\"2026-12-29\", 10]],\n};\n%s\n" % (s.START, s.END), encoding="utf-8")
    monkeypatch.setattr(s, "FILE", f)
    s.write_file({("TWODAYS", dt.date(2026, 12, 30)): (s.Fraction(10), "NSE")})
    s.write_file(*s.by_hand({"by_hand": [["TWODAYS", "2026-12-29", 10]], "taken_out": [["TWODAYS", "2026-12-30"]]}))
    assert '"TWODAYS": [["2026-12-29", 10]],' in f.read_text(encoding="utf-8")
