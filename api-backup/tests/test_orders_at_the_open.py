"""An order that waited for the open gets the opening price of the day.

Until 28 December 2026 it got the price of the moment the matcher looked: a
share opened at 100.00, two minutes later it stood at 100.80, and 10 shares
cost 1,008.00 instead of 1,000.00. Orders placed from 09:00 to 09:10 take part
in the opening price too. Limit orders of shares that only BSE has get an
evening check. No network, no database.
"""
import importlib.util
import json
import pathlib
import sys
import time
import urllib.error
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))
import _order_lookback as lb  # noqa: E402
import _price_source as ps  # noqa: E402

IST = ZoneInfo("Asia/Kolkata")
spec = importlib.util.spec_from_file_location("mo_open", ROOT / "handlers" / "match-orders.py")
mo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mo)

NOW = datetime.now(tz=IST)
OPENED = int(NOW.replace(hour=9, minute=15, second=0, microsecond=0).timestamp() * 1000)
MINUTE = 60_000


def chart(days, price, at, **meta):
    """A daily chart as Yahoo sends it. days = [(date, open, high, low, close)]"""
    ts = [int(d.replace(hour=9, minute=15, second=0, microsecond=0).timestamp()) for d, *_ in days]
    cols = {k: [r[i + 1] for r in days] for i, k in enumerate(("open", "high", "low", "close"))}
    return {"meta": dict(regularMarketPrice=price, regularMarketTime=int(at / 1000), currency="INR", **meta),
            "timestamp": ts, "indicators": {"quote": [cols]}}


def quote_of(days, price=100.8, at=OPENED + 2 * MINUTE):
    return ps._quote_of(chart(days, price, at), "A.NS")[0]


EVE = NOW - timedelta(days=1)


def test_the_opening_price_comes_with_the_price():
    q = quote_of([(EVE, 97.0, 99.0, 96.0, 98.0), (NOW, 100.0, 101.0, 99.5, 100.8)])
    assert (q["price"], q["day_open"]) == (100.8, 100.0)


@pytest.mark.parametrize("days, at", [
    ([(EVE, 97.0, 99.0, 96.0, 98.0)], OPENED + 2 * MINUTE),                                      # no bar for today yet
    ([(EVE, 97.0, 99.0, 96.0, 98.0), (NOW, None, 101.0, 99.5, 100.8)], OPENED + 2 * MINUTE),     # today's has none
    ([(NOW, 0, 101.0, 99.5, 100.8)], OPENED + 2 * MINUTE),
    ([(NOW, 120.0, 101.0, 99.5, 100.8)], OPENED + 2 * MINUTE),                                   # outside the day's own range
    ([(NOW, 100.0, None, None, 100.8)], OPENED + 2 * MINUTE),
    ([(NOW, 100.0, 101.0, 99.5, 100.8)], OPENED - 86_400_000),                                   # the price is from another day
])
def test_no_opening_price_is_none(days, at):
    assert quote_of(days, at=at)["day_open"] is None


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, tz=ZoneInfo("UTC")).isoformat()


def order(oid, side="BUY", limit=10000, kind="AMO_MARKET", placed=OPENED - 90 * MINUTE, symbol="A"):
    return dict(id=oid, symbol=symbol, side=side, limit_price_paise=limit, order_type=kind, created_at=iso(placed))


@pytest.fixture
def run(monkeypatch):
    """run(orders, price, opening) -> (answer, calls). cached: the price comes
    from the saved row, which has no opening price."""
    def go(orders, price=10080, opening=100.0, cached=False, answer=None, traded=OPENED + 2 * MINUTE, times=1):
        calls, asked = [], []

        def rpc(name, p, timeout=10):
            if name == "admin_pending_orders":
                return True, orders
            calls.append((name, p["p_order_id"], p.get("p_open_paise")))
            return answer(name) if answer else (True, {"ok": True, "fill_price": p.get("p_open_paise") or price})

        class Lq:
            @staticmethod
            def read_cache(symbols, ttl_ms=None):
                return {s: {"price_paise": price, "ts_ms": traded} for s in symbols} if cached else {}
            fetch_dhan_ltp = staticmethod(lambda s: {})

            @staticmethod
            def fetch_yahoo_batch(symbols, timeout_s=None):
                asked.extend(symbols)
                return {s: {"symbol": s, "price": price / 100, "ts_ms": traded, "day_open": opening} for s in symbols}
            settle = staticmethod(lambda q: q)
            size_unsure = staticmethod(lambda q: True)
        monkeypatch.setattr(mo, "market_state", lambda: ("open", ""))
        monkeypatch.setattr(mo, "_rpc", rpc)
        monkeypatch.setattr(mo, "_load_live_quote", lambda: Lq)
        getattr(mo, "_OPENS", {}).clear()
        for _ in range(times):
            r = mo.run_match()
        return r, calls, asked
    return go


def test_an_order_for_the_open_gets_the_opening_price(run):
    r, calls, asked = run([order("a"), order("b", side="SELL")])
    assert calls == [("admin_fill_order_at_open", "a", 10000), ("admin_fill_order_at_open", "b", 10000)]
    assert (r["filled"], r["fills"][0]["fill_price"], asked) == (2, 10000, ["A"])


def test_a_saved_price_has_no_opening_price_so_the_source_is_asked_once(run):
    _, calls, asked = run([order("a")], cached=True)
    assert calls == [("admin_fill_order_at_open", "a", 10000)] and asked == ["A"]
    # A limit order that is not reached is no reason to ask, and what is known is kept for the day.
    _, calls, asked = run([order("a", kind="LIMIT", limit=9000)], cached=True, times=3)
    assert (calls, asked) == ([], [])
    _, _, asked = run([order("a")], cached=True, answer=lambda n: (False, "slow"), times=3)
    assert asked == ["A"]


def test_without_an_opening_price_the_order_waits(run):
    r, calls, _ = run([order("a")], opening=None)
    assert calls == [] and r["no_price_symbols"] == ["A"] and r["errors"] == []


def test_without_an_opening_price_a_limit_order_waits_too(run):
    # Limit 100.00 since the evening, opened at 95.00, now 99.00: 950.00, not 990.00.
    limit = lambda oid, side, at, **k: order(oid, side=side, limit=at, kind="LIMIT", **k)  # noqa: E731
    r, calls, _ = run([limit("buy", "BUY", 10000), limit("sell", "SELL", 9000), limit("away", "BUY", 9000)], price=9900, opening=None)
    assert calls == [] and r["no_price_symbols"] == ["A"] and r["waiting"] == 1
    # Placed while the market is open: the price of now, as before.
    _, calls, _ = run([limit("today", "BUY", 10000, placed=OPENED + MINUTE)], price=9900, opening=None)
    assert calls == [("admin_fill_limit_order", "today", None)]


def test_an_order_held_back_for_a_split_waits(run):
    r, _, _ = run([order("a")], answer=lambda n: (True, {"ok": False, "waiting": True, "reason": "split_not_on_file"}))
    assert (r["filled"], r["closed"], r["errors"], r["no_price_symbols"]) == (0, [], [], ["A"])


def test_a_price_from_before_the_open_says_nothing_about_the_opening_price():
    # At 09:08 the exchange still collects orders: the bar of that minute can
    # hold a price nobody trades at in the end.
    mo._OPENS.clear()
    day = NOW.date()
    mo._keep_open("A", {"ts_ms": OPENED - 7 * MINUTE, "day_open": 97.0})
    assert mo.opening_price("A", day) == 0
    mo._keep_open("A", {"ts_ms": OPENED, "day_open": 100.0})
    assert mo.opening_price("A", day) == 10000


@pytest.mark.parametrize("opening, kept", [(833.0, 83300), (790.0, 79000), (1000.0, 0), (980.0, 0)])
def test_on_the_day_of_a_small_bonus_the_opening_price_is_in_the_new_size(monkeypatch, opening, kept):
    # 6 new shares for 5 old are a factor of 1.2: 1,000.00 before is 833.33 now.
    # The database only notices a price that is twice too high.
    import _share_events as ev
    day = NOW.date().isoformat()
    monkeypatch.setattr(ev, "_events", {"A": [(day, 1.2)]})
    mo._OPENS.clear()
    mo._keep_open("A", {"ts_ms": OPENED + MINUTE, "day_open": opening, "prev_close": 833.33})
    assert mo.opening_price("A", NOW.date()) == kept


def test_limit_orders_from_before_the_open(run):
    limit = lambda oid, side, at, **k: order(oid, side=side, limit=at, kind="LIMIT", **k)  # noqa: E731
    _, calls, _ = run([limit("better", "BUY", 10200), limit("now away", "BUY", 10050), limit("later", "SELL", 10050),
                       limit("no", "BUY", 9900), limit("sold better", "SELL", 9900)])
    assert calls == [("admin_fill_order_at_open", "better", 10000), ("admin_fill_order_at_open", "now away", 10000),
                     ("admin_fill_limit_order", "later", None), ("admin_fill_order_at_open", "sold better", 10000)]


def test_orders_placed_until_ten_past_nine_take_part(run):
    m = OPENED - 5 * MINUTE
    _, calls, _ = run([order("0909", placed=m - 1000), order("0910", placed=m), order("1000", placed=OPENED + MINUTE, kind="LIMIT", limit=10100)])
    assert calls == [("admin_fill_order_at_open", "0909", 10000), ("admin_fill_limit_order", "0910", None),
                     ("admin_fill_limit_order", "1000", None)]


def test_a_buy_that_opens_too_high_is_reported_as_closed(run):
    r, _, _ = run([order("a")], price=12600, opening=125.0,
                  answer=lambda n: (True, {"ok": False, "cancelled": True, "reason": "opened_too_high"}))
    assert (r["filled"], r["closed"], r["errors"]) == (0, [{"order_id": "a", "symbol": "A", "reason": "opened_too_high"}], [])


@pytest.mark.parametrize("said", [
    '{"code":"PGRST202","message":"Could not find the function public.admin_fill_order_at_open(p_open_paise, p_order_id) in the schema cache"}',
    '{"code":"42501","message":"permission denied for function admin_fill_order_at_open"}'])
def test_a_database_without_the_new_function_fills_as_before(run, said):
    r, calls, _ = run([order("a")], answer=lambda n: (False, said) if n.endswith("at_open") else (True, {"ok": True, "fill_price": 10080}))
    assert [c[0] for c in calls] == ["admin_fill_order_at_open", "admin_fill_limit_order"] and r["filled"] == 1


def test_the_minutes_of_a_share_that_only_bse_has(monkeypatch):
    urls = []

    def get(url, headers, timeout):
        urls.append(url.split("/chart/")[1].split("?")[0])
        raise urllib.error.HTTPError(url, 404, "x", {}, None)
    monkeypatch.setattr(lb, "yahoo_get", get)
    uni = json.loads((ROOT / "js" / "data" / "universeFull.json").read_text(encoding="utf-8"))
    only = next(r["symbol"] for r in uni if r["exchange"] == "BSE" and r["symbol"].isalpha())
    assert lb.fetch_minutes(only, NOW.date()) is None and set(urls) == {only + ".BO"}
    urls.clear()
    assert lb.fetch_minutes("RELIANCE", NOW.date()) is None and set(urls) == {"RELIANCE.NS", "RELIANCE-SM.NS"}


def test_a_bse_file_is_followed_by_the_evening_check(monkeypatch):
    s = importlib.util.spec_from_file_location("ingest_open", ROOT / "handlers" / "admin-ingest-eod.py")
    ing = importlib.util.module_from_spec(s)
    s.loader.exec_module(ing)
    posts = []
    monkeypatch.setattr(ing, "_post", lambda path, payload, **k: posts.append((path.split("?")[0], payload)) or {"ok": True})
    out = ing.ingest_bse("2026-12-28", [["X", 500001, "A", 98, 100, 95, 99, 97, 10]])
    names = [p[0] for p in posts]
    assert names.index("rpc/admin_eod_sweep") > names.index("bse_eod_prices")
    assert posts[names.index("rpc/admin_eod_sweep")][1] == {"p_trade_date": "2026-12-28"} and out["eod_sweep"] == {"ok": True}


def test_the_database_side():
    sql = (ROOT / "supabase" / "migrations" / "2026-12-31e_orders_at_the_open.sql").read_text(encoding="utf-8")
    assert "revoke execute on function public.admin_fill_order_at_open(uuid, bigint) from public, anon, authenticated" in sql
    assert "opened_too_high" in sql and "bse_eod_prices" in sql
    assert time.strptime("09:10", "%H:%M") and sql.count("time '09:10'") == 3
