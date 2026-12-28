"""Which shares can no longer be traded (scripts/listing_status.py)."""

import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "scripts"))

import listing_status as ls  # noqa: E402


def row(symbol, exchange="NSE", isin="", code=None, gone=None, kind="EQUITY"):
    r = {"symbol": symbol, "exchange": exchange, "isin": isin, "kind": kind}
    if code:
        r["bseScripCd"] = code
    if gone:
        r.update(listed=False, unlistedSince=gone)
    return r


NEW = [
    row("TCS", isin="INE467B01029"), row("EDUCOMP", isin="INE216H01027", code="532696"),
    row("HITECHCORP", isin="INE120D01012", code="526217", gone="2026-12-22"),
    row("ICICIPRULI", isin="INE726G01019", gone="2026-10-23"), row("ICICILIFE", isin="INE726G01019"),
    row("SETFNIFBK", gone="2026-10-30", kind="ETF"),
    row("BONLON-RE", isin="INE0B9A20018", gone="2026-12-11"),
    row("ONLYBSE", isin="INE000A01011", code="500001", gone="2026-12-20"),
    row("OTHERLIST", isin="INE000A01029", gone="2026-12-20"),
    row("QUADRANT", exchange="BSE", isin="INE527B01020", gone="2026-12-21"),
]
OLD = [{k: v for k, v in r.items() if k not in ("listed", "unlistedSince")} for r in NEW]
NSE, BSE = {"TCS", "EDUCOMP", "ICICILIFE", "OTHERLIST"}, {"INE000A01011", "INE216H01027"}
blocked = lambda out: {r["symbol"]: r["effective_date"] for r in out if r["status"] != "active"}


def test_a_share_that_left_the_list_is_marked_with_its_day():
    out = ls.status_rows(NEW, OLD, NSE, BSE)
    # HITECHCORP trades nowhere any more. Not marked: a new name (ICICIPRULI), a rights
    # entitlement (it ends by its own rule), one that still trades at BSE or in another
    # series, an ETF (no ISIN to look for a new name with), one that BSE alone had.
    assert blocked(out) == {"HITECHCORP": "2026-12-22"}
    # On NSE's list and traded every day at 0.92: EDUCOMP stays open.
    active = {r["symbol"] for r in out if r["status"] == "active"}
    assert active == {"TCS", "EDUCOMP", "ICICILIFE"}


def test_the_second_run_sends_the_same():
    assert ls.status_rows(NEW, NEW, NSE, BSE) == ls.status_rows(NEW, OLD, NSE, BSE)


def test_without_the_closes_nobody_is_marked():
    assert blocked(ls.status_rows(NEW, OLD, None, BSE)) == {}
    # BSE's file missing: one that may still trade there waits for the next run.
    assert blocked(ls.status_rows(NEW, OLD, NSE, None)) == {}


def test_a_list_cut_off_marks_nobody():
    many = [row("X%d" % i, isin="INE%09d" % i, gone="2026-12-28") for i in range(61)]
    before = [row("X%d" % i, isin="INE%09d" % i) for i in range(61)]
    assert blocked(ls.status_rows(NEW + many, NEW + before, NSE, BSE)) == {"HITECHCORP": "2026-12-22"}


def test_bse_says_it_itself():
    bse = {"QUADRANT": "suspended"}
    out = ls.status_rows(NEW, OLD, NSE, BSE, bse)
    assert blocked(out)["QUADRANT"] == ls.today()
    assert [r for r in out if r["symbol"] == "QUADRANT"][0]["source"] == "bse_suspended_list"
