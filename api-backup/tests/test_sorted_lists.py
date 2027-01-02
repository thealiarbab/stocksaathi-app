"""/api/screener: Ask Saathi's sorted lists come from last night's figures, with
the limits the search list has, and say which day they are from."""

import importlib.util
import io
import json
import pathlib
import sys

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))
_spec = importlib.util.spec_from_file_location("screener_handler", ROOT / "handlers" / "screener.py")
sc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sc)

COLS = ["s", "p", "d", "r2w", "mc", "pe", "dy", "roe", "de", "b", "hi", "lo", "sk"]
ROWS = [
    ["INDIGO", 5000.0, 1, 1, 190000, 30.5, 0.2, 127.7, 6.1, 0.9, 6000, 4000, "0z"],
    ["TCS", 2500.0, 1, 1, 900000, 18.2, 2.1, 52.0, 0.1, 0.6, 4000, 2450, "0z"],
    ["COALINDIA", 400.0, 1, 1, 250000, 7.1, 6.4, 38.0, 0.45, 0.8, 500, 350, "0z"],
    ["ETERNAL", 300.0, 1, 1, 280000, 1200.0, 0, 1.2, 0.02, 1.4, 360, 200, "0z"],
    ["IDEA", 8.0, 1, 1, 85000, None, 0, None, None, 1.8, 11, 6, "0z"],
    ["WIPRO", 40.0, 1, 1, 90000, 15.0, 4.0, -120.0, 0.0, 0.7, 60, 39.8, "0z"],
    ["20MICRONS", 200.0, 1, 1, 590, 2.0, 9.0, 300.0, 0.0, 0.1, 300, 199, "0z"],   # too small for a ranked list
    ["NOSUCHCO", 10.0, 1, 1, 990000, 1.0, 9.9, 900.0, 0.0, 0.1, 11, 9, "0z"],     # not in our list
    ["SBIN", None, None, None, 800000, 0.5, 9.0, 500.0, 0.0, 0.1, 900, 600, None], # no close on file
]
EXTRA = {
    "eps": [("GSPL", 58140.0), ("TCS", 137.4), ("INDIGO", 5000.0), ("COALINDIA", 56.0), ("IDEA", -4.0), ("WIPRO", 2.6)],
    "pb_ratio": [("TCS", 12.5), ("COALINDIA", 2.4), ("WIPRO", 3.1)],
}


@pytest.fixture(autouse=True)
def _figures(monkeypatch):
    asked = []

    def fetch(url, headers=None, body=None, timeout=6):
        asked.append(url)
        if "search-snapshot" in url:
            return {"asOf": "2026-12-24", "cols": COLS, "rows": ROWS}
        col = "eps" if "select=symbol,eps" in url else "pb_ratio"
        return [{"symbol": s, col: v} for s, v in EXTRA[col]]
    monkeypatch.setattr(sc, "_fetch_json", fetch, raising=False)
    monkeypatch.setattr(sc, "_night", None, raising=False)
    monkeypatch.setattr(sc, "SUPA_URL", "https://db.test")
    monkeypatch.setattr(sc, "SUPA_KEY", "k")
    return asked


def ask(query):
    h = sc.handler.__new__(sc.handler)
    h.path, h.headers, h.wfile, h.status = "/api/screener?" + query, {}, io.BytesIO(), None
    h.send_response = lambda code: setattr(h, "status", code)
    h.send_header = lambda *a: None
    h.end_headers = lambda: None
    h.do_GET()
    return h.status, json.loads(h.wfile.getvalue())


def matches(query):
    status, d = ask(query)
    assert status == 200, d
    return d["matches"]


def test_shares_are_sorted_by_last_nights_figures_whatever_the_kind():
    for kind in ("", "&kind=STOCK"):
        status, d = ask("metric=pe_ratio&order=desc" + kind)
        assert status == 200 and d["matches"] == ["ETERNAL", "INDIGO", "TCS", "WIPRO", "COALINDIA"]
        assert d["as_of"] == "2026-12-24" and "Figures of 24 December 2026." in d["rationale"]
        assert "8718223749690932" not in json.dumps(d)


def test_the_lowest_comes_first_and_a_loss_is_no_low_pe():
    assert matches("metric=pe_ratio&order=asc") == ["COALINDIA", "WIPRO", "TCS", "INDIGO", "ETERNAL"]
    assert matches("metric=beta&order=asc")[0] == "TCS"


def test_a_number_is_a_limit():
    assert matches("metric=pe_ratio&order=asc&max_pe=20") == ["COALINDIA", "WIPRO", "TCS"]
    assert matches("metric=dividend_yield&order=desc&min_dy=3&max_p=100") == ["WIPRO"]
    assert matches("metric=debt_to_equity&order=asc&max_de=0.05") == ["WIPRO", "ETERNAL"]
    assert "P/E up to 20" in ask("metric=pe_ratio&order=asc&max_pe=20")[1]["rationale"]


def test_return_on_equity_over_100_percent_is_printed_in_full():
    d = ask("metric=roe&order=desc")[1]
    assert d["matches"][0] == "INDIGO" and "127.7%" in d["rationale"] and "1.3%" not in d["rationale"]
    assert "-120.0%" in ask("metric=roe&order=asc")[1]["rationale"]


def test_debt_is_in_times_the_companys_own_money():
    d = ask("metric=debt_to_equity&order=desc")[1]
    assert d["matches"][:2] == ["INDIGO", "COALINDIA"] and "(0.45)" in d["rationale"] and "45.0" not in d["rationale"]


def test_near_the_low_goes_by_the_distance_in_percent():
    d = ask("metric=fifty_two_week_low&order=asc&near=1")[1]
    assert d["matches"][:3] == ["WIPRO", "TCS", "COALINDIA"] and "0.5% above" in d["rationale"]
    assert ask("metric=fifty_two_week_high&order=desc")[1]["matches"][0] == "INDIGO"


def test_profit_per_share_must_fit_the_price():
    # INDIGO's is its share price (another fault), WIPRO's fits, GSPL is not in the nightly file.
    d = ask("metric=eps&order=desc")[1]
    assert d["matches"] == ["TCS", "COALINDIA", "WIPRO", "IDEA"] and "₹137.40" in d["rationale"]
    assert matches("metric=eps&order=asc")[0] == "IDEA"
    assert matches("metric=pb_ratio&order=asc") == ["COALINDIA", "WIPRO", "TCS"]


def test_etfs_have_three_figures_of_april_and_no_dividend():
    d = ask("metric=expense_ratio&order=asc")[1]
    assert len(d["matches"]) == 12 and "Figures of 26 April 2026." in d["rationale"]
    d = ask("metric=dividend_yield&order=desc&kind=ETF")[1]
    assert d["matches"] == [] and "not the dividend" in d["rationale"]


def test_without_the_nightly_file_there_is_no_old_list(monkeypatch):
    def broken(*a, **k):
        raise OSError("down")
    monkeypatch.setattr(sc, "_fetch_json", broken)
    assert ask("metric=pe_ratio&order=desc&kind=STOCK")[0] == 502


def test_what_is_asked_wrongly_is_refused():
    assert ask("metric=password")[0] == 400 and ask("metric=roe&order=up")[0] == 400 and ask("metric=roe&kind=MF")[0] == 400
    assert matches("metric=roe&order=desc&max_roe=abc&limit=1") == ["INDIGO"]


def test_an_etf_with_a_new_ticker_is_followed():
    # The file of April calls them SETFNIF50 and SETFGOLD; both were missing until 2 January 2027.
    got = matches("metric=aum&order=desc&kind=ETF&limit=50")
    assert got[0] == "SBINIFTY50" and "SBIGOLD" in got and "SETFNIF50" not in got
    assert len(got) == len(set(got)) == 50
    assert sc._ticker_now("RELIANCE") == "RELIANCE" and sc._ticker_now("NOSUCH") == "NOSUCH"
