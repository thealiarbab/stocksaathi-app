"""Splits of shares that trade only at BSE: what Yahoo's answer is turned into, and the
price of the new share on the morning it was found. The decision is the database's
(migration 2027-01-06a)."""

import importlib.util
import json
import pathlib
import sys
import time
import urllib.error
from datetime import datetime, timedelta, timezone

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))
import _prev_close as pc  # noqa: E402
import _share_events as ev  # noqa: E402

_spec = importlib.util.spec_from_file_location("admin_split_watch", ROOT / "handlers" / "admin-split-watch.py")
sw = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sw)

IST = timezone(timedelta(hours=5, minutes=30))


def ts(day, clock="09:15"):
    return int(datetime.fromisoformat(f"{day}T{clock}:00+05:30").timestamp())


def chart(day, before, price, opened, clock="09:16", split=None):
    """Yahoo's chart answer: the bar of the last session and the one of the day."""
    eve = (datetime.fromisoformat(day) - timedelta(days=1)).date().isoformat()
    out = {"meta": {"currency": "INR", "regularMarketPrice": price, "regularMarketTime": ts(day, clock), "instrumentType": "EQUITY"},
           "timestamp": [ts(eve), ts(day)],
           "indicators": {"quote": [{"open": [before, opened], "high": [before, max(opened, price)], "low": [before, min(opened, price)], "close": [before, price]}]}}
    if split:
        n, d = split
        out["events"] = {"splits": {str(ts(day)): {"date": ts(day), "numerator": n, "denominator": d, "splitRatio": f"{n}:{d}"}}}
    return out


def raw(result):
    return json.dumps({"chart": {"result": [result]}}).encode()


def test_the_real_cases():
    jojo = sw.answer_of("JOJO", chart("2026-12-11", 28.79, 28.80, 29.0, split=(5, 1)))
    assert jojo == {"symbol": "JOJO", "ok": True, "splits": [["2026-12-11", 1, 5, "5:1"]], "price": 2880, "open": 2900, "at": ts("2026-12-11", "09:16") * 1000}
    assert sw.answer_of("INDUSFINL", chart("2026-12-01", 300.3, 306.40, 300.0, split=(14, 9)))["splits"] == [["2026-12-01", 9, 14, "14:9"]]
    for name, a, b, c in (("CUPID", 100.0, 68.0, 99.0), ("VOLKAI", 100.0, 50.0, 50.0)):
        assert sw.answer_of(name, chart("2026-12-31", a, b, c))["splits"] == []


@pytest.mark.parametrize("before, after, want", [
    (1, 5, (1, 5)), (9, 14, (9, 14)), (1, 1.555556, (9, 14)), (1.0, 1.333333, (3, 4)), (10, 1, (10, 1)), (1, 0.1, (10, 1)), (10, 11, (10, 11)),
    (1000, 1277, (None, None)), (1000, 1250, (None, None)), (1000, 1100, (None, None)), (100, 150, (None, None)), (4, 5, (4, 5)), (1, 1.25, (4, 5)),
    (1, 1.0345, (None, None)), (1, 1, (None, None)), (0, 5, (None, None)), (1, 0, (None, None)), (None, 5, (None, None)), ("x", 5, (None, None))])
def test_only_ratios_of_small_whole_numbers(before, after, want):
    assert sw.whole(before, after) == want


def test_an_odd_ratio_goes_on_without_numbers():
    assert sw.answer_of("DEMERGED", chart("2026-12-11", 127.7, 100, 100, split=(1277, 1000)))["splits"] == [["2026-12-11", None, None, "1277:1000"]]


def test_no_price_and_another_currency():
    assert sw.answer_of("X", {}) == {"symbol": "X", "ok": True, "splits": [], "price": None, "open": None, "at": None}
    usd = chart("2026-12-11", 10, 10, 10)
    usd["meta"]["currency"] = "USD"
    assert sw.answer_of("X", usd)["price"] is None


def _http(code):
    return urllib.error.HTTPError("u", code, "x", {}, None)


def test_asks_each_share_once_at_bse_and_stops_when_yahoo_has_enough(monkeypatch):
    urls = []

    def get(url, headers, timeout):
        urls.append(url)
        if "GONE" in url:
            raise _http(404)
        if "SLOW" in url:
            raise TimeoutError()
        return raw(chart("2026-12-11", 28.79, 28.80, 29.0))
    out = sw.ask(["JOJO", "M&M", "GONE", "SLOW"], get)
    assert [(a["symbol"], a["ok"]) for a in out] == [("JOJO", True), ("M&M", True), ("GONE", True), ("SLOW", False)]
    assert len(urls) == 4 and any("/JOJO.BO?" in u and "events=split" in u for u in urls) and any("/M%26M.BO?" in u for u in urls)

    asked = []
    monkeypatch.setattr(sw, "AT_ONCE", 1)

    def refuse(url, headers, timeout):
        asked.append(url)
        raise _http(429)
    out = sw.ask([f"S{i}" for i in range(20)], refuse)
    assert len(asked) == 1 and len(out) == 20 and not any(a["ok"] for a in out)


def test_the_call_is_over_in_time(monkeypatch):
    monkeypatch.setattr(sw, "ASK_S", 0.6)
    t0 = time.monotonic()
    out = sw.ask([f"S{i}" for i in range(20)], lambda *_: time.sleep(5))
    assert time.monotonic() - t0 < 2 and len(out) == 20 and not any(a["ok"] for a in out)


def test_watch_hands_the_answers_to_the_database(monkeypatch):
    calls = []

    def request(method, path, body=None, headers=None, timeout=3.0):
        calls.append((path.rsplit("/", 1)[1], json.loads(body)))
        return 200, json.dumps(["JOJO"] if "to_ask" in path else {"ok": True, "taken": ["JOJO"]}).encode()
    monkeypatch.setattr(sw._supa_http, "request", request)
    monkeypatch.setattr(sw, "ask", lambda s: [{"symbol": "JOJO", "ok": True, "splits": [["2026-12-11", 1, 5, "5:1"]]}])
    assert sw.watch() == {"ok": True, "asked": 1, "named": 1, "silent": 0, "taken": ["JOJO"]}
    assert [c[0] for c in calls] == ["admin_splits_to_ask", "admin_splits_answer"] and calls[1][1]["p"][0]["symbol"] == "JOJO"
    monkeypatch.setattr(sw._supa_http, "request", lambda *a, **k: (200, b"[]"))
    assert sw.watch() == {"ok": True, "asked": 0}


# ------------------------------------------------------------- the price on that morning

def _prices(monkeypatch, known, filed=None):
    """JOJO closed at 143.95 yesterday; known: what the database has in share_events."""
    now = int(time.time() * 1000)
    today, eve = ev.day_of(now), ev.day_of(now - ev.DAY)
    reads = []

    def request(method, path, body=None, headers=None, timeout=3.0):
        reads.append(path)
        rows = []
        if "bse_eod_prices" in path:
            rows = [{"symbol": "JOJO", "trade_date": eve, "close_paise": 14395, "high_paise": 14400, "low_paise": 14300, "volume": 5}]
        elif "share_events" in path and "by_hand" in path:
            if known is None:
                raise OSError("down")
            rows = [{"symbol": "JOJO", "ex_date": today, "factor": f} for f in known]
        return 200, json.dumps(rows).encode()
    for key in ("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"):
        monkeypatch.setenv(key, "https://db.invalid")
    monkeypatch.setattr(pc._supa_http, "request", request)
    monkeypatch.setattr(pc, "_MEMO", {})
    monkeypatch.setattr(pc, "_QUIET", {})
    monkeypatch.setattr(pc, "_found_until", 0.0)
    monkeypatch.setattr(ev, "found", {})
    monkeypatch.setattr(ev, "_events", filed or {"TCS": []})
    return now, today, reads


def _quote(now, ticker="JOJO.BO"):
    return {"symbol": "JOJO", "ticker": ticker, "price": 28.80, "prev_close": 143.95, "ts_ms": now, "source": "yahoo"}


def test_the_price_of_the_new_share_is_used_as_soon_as_the_database_knows(monkeypatch):
    now, today, reads = _prices(monkeypatch, [5])
    out = pc.apply_eod_prev({"JOJO": _quote(now)})
    assert out["JOJO"]["price"] == 28.80 and out["JOJO"]["prev_close"] == 28.79
    pc.apply_eod_prev({"JOJO": _quote(now)})
    assert sum("by_hand" in r for r in reads) == 1          # once a minute


def test_the_pages_ask_with_the_ending_of_bse(monkeypatch):
    now, today, reads = _prices(monkeypatch, [5])
    out = pc.apply_eod_prev({"JOJO.BO": {**_quote(now), "symbol": "JOJO.BO"}})
    assert out["JOJO.BO"]["price"] == 28.80 and out["JOJO.BO"]["prev_close"] == 28.79


@pytest.mark.parametrize("name", ["JOJO.BO", "JOJO"])
def test_the_close_before_is_divided_once_also_on_the_page(monkeypatch, name):
    """Bonus of 1 for 4, and the price falls by 20% on that day. 143.95 is 115.16 in the new
    size. Without size_day the page cannot tell, divides it again and shows 0.00%."""
    now, today, reads = _prices(monkeypatch, [1.25])
    monkeypatch.setattr(ev, "opens", lambda d: ev.at(d, 0))       # at any hour of the day
    monkeypatch.setattr(ev, "turns", lambda d: ev.at(d, 0))
    fresh = pc.apply_eod_prev({name: {**_quote(now), "symbol": name, "price": 92.13}})[name]
    assert (fresh["prev_close"], fresh["size_day"]) == (115.16, today)
    # The same out of the memory of the server, saved before the split was known.
    kept = pc.settle({name: {"symbol": name, "price": 92.13, "prev_close": 143.95, "ts_ms": now, "cached": True}})[name]
    assert (kept["prev_close"], kept["size_day"]) == (115.16, today) and round(kept["change_pct"], 3) == -0.2


def test_every_answer_to_a_page_names_what_its_file_does_not_have(monkeypatch):
    """Who sold all his JOJO on the day asks for other prices only, and his profit on
    past trades needs the split too. Then once in five minutes is enough."""
    now, today, reads = _prices(monkeypatch, [5])
    pc.learn_bse_events({"TCS": _quote(now, "TCS.NS")}, page=True)
    pc.learn_bse_events({"TCS": _quote(now, "TCS.NS")}, page=True)
    assert len(reads) == 1 and ev.unfiled() == {"JOJO": [[today, 5.0]]}
    monkeypatch.setattr(pc, "_found_until", time.monotonic() - 1)
    pc.learn_bse_events({"TCS": _quote(now, "TCS.NS")}, page=True)
    assert len(reads) == 1
    pc.learn_bse_events({"JOJO.BO": None}, page=True)
    assert len(reads) == 2
    monkeypatch.setattr(ev, "_events", {"JOJO": [(ev.day_of(now - 2 * ev.DAY), 5.0)]})
    assert ev.unfiled() == {}


def test_without_a_split_on_file_the_price_stays_out(monkeypatch):
    now, _, _ = _prices(monkeypatch, [])
    assert pc.apply_eod_prev({"JOJO": _quote(now)}) == {}
    now, _, _ = _prices(monkeypatch, None)                  # the database does not answer
    assert pc.apply_eod_prev({"JOJO": _quote(now)}) == {}


def test_in_the_file_and_in_the_database_counts_once(monkeypatch):
    now, today, _ = _prices(monkeypatch, [5])
    monkeypatch.setattr(ev, "_events", {"JOJO": [(ev.day_of(now - 2 * ev.DAY), 5.0)]})
    ev.found = {"JOJO": [(today, 5.0)]}
    assert ev.factor("JOJO", "2026-01-01", today) == 5


def test_shares_of_nse_cost_no_read(monkeypatch):
    now, _, reads = _prices(monkeypatch, [5])
    pc.learn_bse_events({"TCS": _quote(now, "TCS.NS"), "MF_1": None})
    assert not reads
