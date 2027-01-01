"""NSE's list of dividends (scripts/sync_dividends.py)."""

import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import sync_dividends as s  # noqa: E402


def row(symbol, subject, day="29-Dec-2026", series="EQ"):
    return {"symbol": symbol, "subject": subject, "exDate": day, "series": series, "isin": "INE000000001"}


def test_nses_own_words_are_read():
    # Real lines of April to December 2026.
    for words, want in {
        "Interim Dividend - Rs 8.50 Per Share": [("interim", "8.50")],
        "Dividend - Re 0.50 Per Sh": [("dividend", "0.50")],
        "INTERIM DIVIDEND - RE 0.27 PER SHARE": [("interim", "0.27")],
        "Dividend - Rs1.25 Per Share": [("dividend", "1.25")],
        "Interim Dividend - Rs. 4.5 Per Share": [("interim", "4.5")],
        "Intdividend - Rs 160 Per Share": [("interim", "160")],
        "Dividend - Rs 14 Per Share/Special Dividend - Rs 6 Per Share": [("dividend", "14"), ("special", "6")],
        "Dividend - Rs 80 Per Share & Special Dividend Rs 50 Per Share": [("dividend", "80"), ("special", "50")],
        "Dividend - Rs 20 Per Share/Special Dividend - Rs 7.50": [("dividend", "20"), ("special", "7.50")],
        "Special Dividend - Rs 1.50 Per Share/ Interim Dividend - Rs 1.50 Per Share": [("special", "1.50"), ("interim", "1.50")],
    }.items():
        assert s.parts(words) == want, words


def test_a_line_that_is_not_clear_is_not_guessed():
    for words in ("Dividend - Rs 4 Per Share/Special Dividend - 8 Per Share",      # LINDEINDIA, 6 August 2026
                  "Dividend 50%", "Dividend", "Interim Dividend - Rs 0 Per Share", "Dividend - Rs 5 Per Share (Revised)",
                  "Dividend - Rs 5 Per Share/Bonus 1:1", "Dividend - Rs 1,20 Per Share"):
        assert s.parts(words) is None, words
    assert s.lines([row("LINDEINDIA", "Dividend - Rs 4 Per Share/Special Dividend - 8 Per Share", "06-Aug-2026")]) == [
        ["LINDEINDIA", "2026-08-06", "unclear", 1, None, "Dividend - Rs 4 Per Share/Special Dividend - 8 Per Share"]]


def test_each_dividend_stands_on_its_own_and_none_twice():
    got = s.lines([
        row("PATANJALI", "Interim Dividend - Re 0.80 Per Share", "21-Aug-2026"),
        row("PATANJALI", "Interim Dividend - Rs 1.50 Per Share", "21-Aug-2026"),
        row("NESTLEIND", "Dividend - Rs 5 Per Share", "10-Jul-2026"),
        row("NESTLEIND", "Special  Dividend - Rs 2 Per Share", "10-Jul-2026"),
        row("NESTLEIND", "Dividend - Rs 5 Per Share", "10-Jul-2026"),
    ])
    assert [r[:5] for r in got] == [
        ["NESTLEIND", "2026-07-10", "dividend", 1, "5"], ["NESTLEIND", "2026-07-10", "special", 1, "2"],
        ["PATANJALI", "2026-08-21", "interim", 1, "0.80"], ["PATANJALI", "2026-08-21", "interim", 2, "1.50"]]


def test_one_dividend_in_two_spellings_is_one():
    def got(*words):
        return [r[2:5] for r in s.lines([row("X", w) for w in words])]
    assert got("Interim Dividend - Rs 5 Per Share", "INTERIM DIVIDEND - RS 5 PER SHARE", "Interim Dividend - Rs 5/- Per Share",
               "Interim Dividend - Rs 5.00 Per Sh") == [["interim", 1, "5"]]
    assert got("Dividend - Rs 14 Per Share/Special Dividend - Rs 6 Per Share", "DIVIDEND - RS 14 PER SHARE") == [["dividend", 1, "14"], ["special", 1, "6"]]
    assert got("Dividend 50%", "DIVIDEND 50%") == [["unclear", 1, None]]
    # Two in one line, or with two amounts: two. The database tells the owner of the second.
    assert got("Interim Dividend - Rs 2 Per Share/Interim Dividend - Rs 2 Per Share") == [["interim", 1, "2"], ["interim", 2, "2"]]
    assert got("Interim Dividend - Rs 5 Per Share", "Interim Dividend - Rs 5.50 Per Share") == [["interim", 1, "5"], ["interim", 2, "5.50"]]


def test_paise_behind_the_point_are_not_rupees():
    for words in ("Dividend - Re.50 Per Share", "Dividend - Rs.05 Per Share"):
        assert s.parts(words) is None, words
    for words, want in (("Dividend - Rs.5 Per Share", "5"), ("Dividend - Re.1 Per Share", "1"), ("Dividend - Re.0.50 Per Share", "0.50"), ("Dividend - Re 1/- Per Share", "1")):
        assert s.parts(words) == [("dividend", want)], words


def test_payout_of_an_etf_reaches_the_owner():
    for words in ("IDCW - Rs 2 Per Unit", "Income Distribution Cum Capital Withdrawal - Rs 2 Per Unit"):
        assert [r[2:5] for r in s.lines([row("X", words)])] == [["unclear", 1, None]], words


def test_a_line_without_a_day_does_not_stop_the_list():
    assert [r[0] for r in s.lines([row("X", "Dividend - Rs 5 Per Share", day=None), row("Y", "Dividend - Rs 5 Per Share"),
                                   {"subject": "Dividend - Rs 5 Per Share", "series": "EQ", "exDate": "29-Dec-2026"}])] == ["Y"]


def test_what_is_no_dividend_of_a_share_stays_out():
    assert s.lines([
        row("TCS", "Buy Back"), row("TCS", "Interest Payment", series="GS"),
        row("PGINVIT", "Distribution - Rs 3 Per Unit Consist Of Rs 1.71 Per Unit As Interest/ Re 0.50 Per Unit As Dividend", series="IV"),
        row("TCS", "Dividend - Rs 5 Per Share", series="E1"), row("TCS", "Dividend - Rs 5 Per Share", day="-"),
    ]) == []


def test_half_a_list_is_not_sent(monkeypatch):
    sent = []
    monkeypatch.setenv("CRON_SECRET", "x")
    monkeypatch.setattr(s, "post", lambda body, secret: sent.append(body) or {"ok": True})
    monkeypatch.setattr(sys, "argv", ["sync_dividends.py"])

    def get(url, referer):
        if "index=sme" in url:
            raise OSError("503")
        return [row("IOC", "Interim Dividend - Rs 3 Per Share")]
    monkeypatch.setattr(s, "get", get)
    assert s.main() == 1 and sent == []
    monkeypatch.setattr(s, "get", lambda url, referer: [row("IOC", "Interim Dividend - Rs 3 Per Share")])
    assert s.main() == 0 and sent[0]["dividends"]["rows"] == [["IOC", "2026-12-29", "interim", 1, "3", "Interim Dividend - Rs 3 Per Share"]]
    # Read again until the day before the money comes, never on the day itself.
    assert s.BACK == 29


def test_the_list_reaches_the_database_every_day():
    src = (ROOT / "handlers" / "admin-ingest-eod.py").read_text(encoding="utf-8")
    assert "rpc/admin_ingest_dividends" in src and src.index("admin_ingest_dividends\", {") > src.index("def do_POST")
    assert "python3 scripts/sync_dividends.py" in (ROOT / ".github" / "workflows" / "nse-eod.yml").read_text(encoding="utf-8")
