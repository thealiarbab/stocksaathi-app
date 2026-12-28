"""python test_order_lookback.py <folder of the website's handlers>
Tests _order_lookback.py and the changed match-orders.py. No network, no database.
For the website: api-backup/tests/test_order_lookback.py, without the folder argument
the handlers folder of the repo is taken."""
import importlib.util
import json
import pathlib
import subprocess
import sys
import tempfile
import time
import shutil
import unittest
import urllib.error
from datetime import datetime
from zoneinfo import ZoneInfo

HERE = pathlib.Path(__file__).resolve().parent
DRAFT = HERE.parent / "website"
SITE = pathlib.Path(sys.argv.pop(1)) if __name__ == "__main__" and len(sys.argv) > 1 else HERE.parents[1] / "handlers"
IST = ZoneInfo("Asia/Kolkata")
WORK = pathlib.Path(tempfile.mkdtemp())
if DRAFT.is_dir():  # the draft: website files plus our two
    (WORK / "handlers").mkdir()
    for f in ("_yahoo_price.py", "_prev_close.py", "_supa_http.py", "live-quote.py", "match-orders.py"):
        (WORK / "handlers" / f).write_bytes((SITE / f).read_bytes().replace(b"\r\n", b"\n"))
    shutil.copy(DRAFT / "handlers" / "_order_lookback.py", WORK / "handlers")
    for f in ("live-quote.patch", "match-orders.patch"):
        subprocess.run(["git", "apply", "--unsafe-paths", str(DRAFT / f)], cwd=WORK, check=True)
    SITE = WORK / "handlers"
sys.path.insert(0, str(SITE))
import _order_lookback as lb  # noqa: E402
import _price_source as ps  # noqa: E402

spec = importlib.util.spec_from_file_location("mo", SITE / "match-orders.py")
mo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mo)

spec = importlib.util.spec_from_file_location("lq", SITE / "live-quote.py")
lq = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lq)

DAY = datetime(2026, 12, 24, tzinfo=IST)


def at(h, m, s=0):
    return DAY.replace(hour=h, minute=m, second=s)


def ms(h, m, s=0):
    return int(at(h, m, s).timestamp() * 1000)


def chart(changes=None, until=375, gran="1m", base=100.0, vol=10, **meta):
    """A full day at `base`; changes = {(h, m): (o, h, l, c, v) or None}."""
    rows = {}
    for (h, m), v in (changes or {}).items():
        rows[h * 60 + m - 555] = v
    o, hi, lo, c, v = [], [], [], [], []
    for i in range(until):
        r = rows.get(i, (base, base, base, base, vol)) or (None,) * 5
        for col, x in zip((o, hi, lo, c, v), r):
            col.append(x)
    t0 = int(at(9, 15).timestamp())
    return {"meta": dict(dataGranularity=gran, **meta), "timestamp": [t0 + 60 * i for i in range(until)],
            "indicators": {"quote": [{"open": o, "high": hi, "low": lo, "close": c, "volume": v}]}}


class Touch(unittest.TestCase):
    def go(self, ch, side, limit, created):
        return lb.first_touch(lb.parse_minutes(chart(ch)), side, limit, created)

    def test_before_the_order_never_counts(self):
        dip = {(10, 0): (100, 100, 97, 99, 5)}
        self.assertIsNone(self.go(dip, "BUY", 9800, ms(14, 0)))
        self.assertEqual(self.go(dip, "BUY", 9800, ms(9, 30)), (9800, ms(10, 0)))

    def test_the_minute_of_the_order_does_not_count(self):
        dip = {(14, 0): (100, 100, 97, 99, 5)}
        self.assertIsNone(self.go(dip, "BUY", 9800, ms(14, 0, 1)))
        self.assertEqual(self.go(dip, "BUY", 9800, ms(14, 0, 0)), (9800, ms(14, 0)))

    def test_limit_or_better(self):
        self.assertEqual(self.go({}, "BUY", 11000, ms(14, 0, 20)), (10000, ms(14, 1)))
        self.assertEqual(self.go({}, "SELL", 9000, ms(14, 0, 20)), (10000, ms(14, 1)))
        self.assertEqual(self.go({(14, 5): (97, 98, 96, 97, 5)}, "BUY", 9800, ms(14, 0)), (9700, ms(14, 5)))
        self.assertEqual(self.go({(14, 5): (100, 104, 100, 101, 5)}, "SELL", 10300, ms(14, 0)), (10300, ms(14, 5)))
        self.assertIsNone(self.go({}, "SELL", 10001, ms(14, 0)))

    def test_a_repeated_price_without_shares_is_no_trade(self):
        quiet = {(h, m): None for h in (14, 15) for m in range(60) if h * 60 + m < 930}
        quiet[(14, 30)] = (100, 100, 100, 100, 0)
        self.assertIsNone(self.go(quiet, "BUY", 11000, ms(14, 0)))
        quiet[(14, 30)] = (99, 99, 99, 99, 0)  # a new price, the feed only lost the number
        self.assertEqual(self.go(quiet, "BUY", 11000, ms(14, 0)), (9900, ms(14, 30)))

    def test_closing_auction(self):
        r = chart(until=376, changes={(15, 30): (96.5, 96.5, 96.5, 96.5, 0)},
                  regularMarketPrice=96.5, regularMarketTime=ms(15, 38, 7) // 1000)
        self.assertEqual(lb.first_touch(lb.parse_minutes(r), "BUY", 9700, ms(15, 20)), (9650, ms(15, 30)))

    def closing(self, bar, hm, price, traded, side, limit, created):
        r = chart({hm: bar}, until=376 if hm == (15, 30) else 375,
                  regularMarketPrice=price, regularMarketTime=ms(*traded) // 1000)
        return lb.first_touch(lb.parse_minutes(r), side, limit, created)

    def test_the_average_of_the_last_half_hour_is_no_trade(self):
        # JARO, 24 Dec 2026: 15:30 holds only the official close, the average.
        flat = ((96.5, 96.5, 96.5, 96.5, 0), (15, 30), 96.5, (15, 30, 3))
        self.assertIsNone(self.closing(*flat, "BUY", 9700, ms(15, 0)))
        # From before 15:00: somebody sold at that average or below after the order.
        self.assertEqual(self.closing(*flat, "BUY", 9700, ms(14, 59, 59)), (9650, ms(15, 30)))
        # TECHERA: one trade at 111.50, the average 109.00 written into the same bar.
        mixed = ((111.5, 111.5, 97.0, 97.0, 800), (15, 29), 97.0, (15, 29, 22))
        self.assertIsNone(self.closing(*mixed, "BUY", 9800, ms(15, 20)))
        self.assertEqual(self.closing(*mixed, "BUY", 9800, ms(14, 20)), (9800, ms(15, 29)))
        self.assertEqual(self.closing(*mixed, "SELL", 11000, ms(15, 20)), (11150, ms(15, 29)))
        # Upwards, and a low that is lower than the average was a trade.
        up = ((98.0, 104.0, 97.0, 104.0, 5), (15, 29), 104.0, (15, 29, 22))
        self.assertIsNone(self.closing(*up, "SELL", 10300, ms(15, 20)))
        self.assertEqual(self.closing(*up, "BUY", 9700, ms(15, 20)), (9700, ms(15, 29)))
        # Without a word on price and time it is not believed either.
        r = chart({(15, 29): (96, 96, 96, 96, 0)})
        self.assertIsNone(lb.first_touch(lb.parse_minutes(r), "BUY", 9700, ms(15, 20)))

    def test_a_last_bar_that_starts_with_the_old_price_is_no_trade(self):
        # Last trade 133.17 at 15:25:48. The last bar has 0 shares, repeats it as
        # its open and carries the average 133.12. An order from 15:29 met nobody.
        def go(last_bar, side, limit, created):
            r = chart({(15, 25): (133.17, 133.17, 133.17, 133.17, 5), (15, 26): None, (15, 27): None, (15, 28): None,
                       (15, 29): last_bar}, base=133.0, regularMarketPrice=last_bar[3], regularMarketTime=ms(15, 25, 48) // 1000)
            return lb.first_touch(lb.parse_minutes(r), side, limit, created)
        down, up = (133.17, 133.17, 133.12, 133.12, 0), (133.17, 133.22, 133.17, 133.22, 0)
        self.assertIsNone(go(down, "BUY", 13360, ms(15, 29)))
        self.assertIsNone(go(up, "SELL", 13300, ms(15, 29)))
        # The order was there when somebody traded at 15:25, or before 15:00.
        self.assertEqual(go(down, "BUY", 13360, ms(15, 25)), (13317, ms(15, 25)))
        self.assertEqual(go(down, "BUY", 13312, ms(14, 59)), (13300, ms(14, 59)))
        # With shares, or with a new price as its open (PRATHAM, 24 Dec 2026), it was a trade.
        self.assertEqual(go((133.17, 133.17, 133.12, 133.12, 5), "BUY", 13360, ms(15, 29)), (13317, ms(15, 29)))
        self.assertEqual(go((133.3, 133.3, 133.12, 133.12, 0), "BUY", 13360, ms(15, 29)), (13330, ms(15, 29)))

    def test_a_real_last_trade_counts(self):
        # GOLDSTAR: one trade at 15:26, that is the closing price too.
        one = ((96.5, 96.5, 96.5, 96.5, 11250), (15, 29), 96.5, (15, 29, 2))
        self.assertEqual(self.closing(*one, "BUY", 9700, ms(15, 20)), (9650, ms(15, 29)))
        # Last trade before 15:00: then the closing price is that trade.
        quiet = {(15 if i >= 45 else 14, (15 + i) % 60): None for i in range(75)}
        quiet[(14, 50)] = (96.5, 96.5, 96.5, 96.5, 0)
        r = chart(quiet, regularMarketPrice=96.5, regularMarketTime=ms(14, 50, 37) // 1000)
        self.assertEqual(lb.first_touch(lb.parse_minutes(r), "BUY", 9700, ms(14, 45)), (9650, ms(14, 50)))

    def test_the_opening_minute_does_not_count(self):
        # 98 is the price of the session before the open, fixed before 09:15.
        cheap = {(9, 15): (98, 100, 98, 100, 5)}
        for created in (ms(9, 0), ms(9, 14, 59), ms(9, 15)):
            self.assertIsNone(self.go(cheap, "BUY", 9800, created))
            self.assertEqual(self.go(cheap, "BUY", 11000, created), (10000, ms(9, 16)))

    def test_bars_that_cannot_be_true_are_left_out(self):
        for bar in ((0, 100, 98, 99, 5), (0.5, 100, 0.98, 99, 5), (100, 100, 0, 99, 5), (100, 99, 97, 98, 5),
                    (99, 100, 98, 0, 5), (99, 100, 98, 101, 5), (-1, 100, -1, 99, 5)):
            self.assertIsNone(self.go({(14, 30): bar}, "BUY", 9800, ms(14, 0)), bar)
            self.assertEqual(self.go({(14, 30): bar, (14, 40): (98, 99, 98, 98, 5)}, "BUY", 9800, ms(14, 0)), (9800, ms(14, 40)), bar)
        self.assertIsNone(self.go({(14, 30): (0, 200, 100, 150, 5)}, "SELL", 15000, ms(14, 0)))

    def test_a_repeat_of_a_broken_bar_is_no_trade(self):
        quiet = {(h, m): None for h in (14, 15) for m in range(60) if h * 60 + m < 930}
        quiet[(13, 59)] = (0, 100, 98, 98, 5)
        quiet[(14, 30)] = (98, 98, 98, 98, 0)
        self.assertIsNone(self.go(quiet, "BUY", 9800, ms(14, 0)))


class Parse(unittest.TestCase):
    def test_only_one_bar_for_the_whole_day_is_no_minute_data(self):
        self.assertEqual(lb.parse_minutes(chart(until=1, gran="1d")), lb.NO_MINUTES)

    def test_empty_and_broken_answers_are_asked_again(self):
        none = {(9 + (15 + i) // 60, (15 + i) % 60): None for i in range(375)}
        for r in ({}, {"meta": None}, {"meta": {"dataGranularity": "1m"}}, {"meta": {"dataGranularity": "1m"}, "timestamp": []},
                  chart(gran="5m"), chart(none), chart(base=0), dict(chart(), indicators={}),
                  dict(chart(), indicators={"quote": [None]})):
            self.assertIsNone(lb.parse_minutes(r))

    def test_trades_only_at_the_open_are_an_answer_without_a_touch(self):
        rows = {(9 + (15 + i) // 60, (15 + i) % 60): None for i in range(1, 375)}
        self.assertEqual(lb.parse_minutes(chart(rows)), [])
        o = {"order_id": "a", "symbol": "X", "side": "BUY", "limit_paise": 11000, "created_ms": ms(9, 5)}
        self.assertEqual(lb.answers([o], {"X": []}), [{"order_id": "a", "minute_data": True, "touch_paise": None, "touch_ms": None}])

    def test_an_unfinished_day_is_asked_again(self):
        self.assertIsNone(lb.parse_minutes(chart(until=300)))
        self.assertEqual(lb.answers([{"order_id": "a", "symbol": "X"}], {"X": None}), [])
        self.assertEqual(lb.answers([{"order_id": "a", "symbol": "X"}], {}), [])

    def test_whole_paise(self):
        r = chart({(9, 16): (10.800000190734863, 2474.89990234375, 10.789999961853027, 10.8, 5)})
        self.assertEqual(lb.parse_minutes(r)[0][1:], (1080, 247490, 1079))


class Fetch(unittest.TestCase):
    """What comes back from Yahoo, both addresses in turn."""

    def go(self, *replies, symbol="RELIANCE"):
        urls, left = [], list(replies)

        def get(url, headers, timeout):
            urls.append(url)
            x = left.pop(0)
            if isinstance(x, Exception):
                raise x
            return json.dumps(x).encode()
        old, lb.yahoo_get = lb.yahoo_get, get
        try:
            return lb.fetch_minutes(symbol, DAY.date()), len(urls)
        finally:
            lb.yahoo_get = old

    def test_an_empty_answer_is_never_the_last_word(self):
        gone = urllib.error.HTTPError("u", 404, "x", {}, None)
        empty = [{"chart": {"result": None}}, {"chart": {"result": []}}, {"chart": None}, {},
                 {"chart": {"result": [{"meta": {"dataGranularity": "1m"}}]}}, gone, OSError("slow")]
        full = {"chart": {"result": [chart()]}}
        for e in empty:
            self.assertEqual(self.go(e, e, e, e), (None, 4), e)
            minutes, asked = self.go(e, full)
            self.assertEqual((len(minutes), asked), (374, 2), e)
        self.assertEqual(self.go(full)[1], 1)

    def test_no_minute_prices_only_when_yahoo_says_so(self):
        days, gone = {"chart": {"result": [chart(until=1, gran="1d")]}}, urllib.error.HTTPError("u", 404, "x", {}, None)
        self.assertEqual(self.go(days, days), (lb.NO_MINUTES, 2))
        self.assertEqual(self.go(days, gone, gone), (None, 3))
        self.assertEqual(self.go(gone, gone, days), (None, 3))
        self.assertEqual(self.go(symbol="X.BO"), (lb.NO_MINUTES, 0))


    def test_sme_shares_are_found_under_their_other_name(self):
        days, full = {"chart": {"result": [chart(until=1, gran="1d")]}}, {"chart": {"result": [chart()]}}
        gone = urllib.error.HTTPError("u", 404, "x", {}, None)
        for first in ([days], [gone, gone]):
            minutes, asked = self.go(*first, full, symbol="GOLDSTAR")
            self.assertEqual((len(minutes), asked), (374, len(first) + 1))


class LiveName(unittest.TestCase):
    """live-quote.py: which of Yahoo's names gives the live price."""

    def setUp(self):
        ps._OTHER_TICKER.clear()

    def go(self, symbol, answers):
        """answers = {ticker: price | "old" | error code | exception | whole chart result}"""
        asked = []

        def get(url, headers, timeout):
            t = url.split("/chart/")[1].split("?")[0]
            asked.append(t)
            a = answers.get(t, 404)
            if isinstance(a, Exception):
                raise a
            if a in (404, 429, 502):
                raise urllib.error.HTTPError(url, a, "x", {}, None)
            if isinstance(a, dict):
                return json.dumps({"chart": {"result": [a]}}).encode()
            old = a == "old"
            meta = {"regularMarketPrice": 94.0 if old else a, "regularMarketTime": int(time.time()) - (900 * 86400 if old else 60),
                    "currency": "INR", "instrumentType": "MUTUALFUND" if old else "EQUITY"}
            return json.dumps({"chart": {"result": [{"meta": meta}]}}).encode()
        kept, lq.yahoo_get = lq.yahoo_get, get
        try:
            q = lq.fetch_yahoo_one(symbol)
            self.ts = q and q["ts_ms"]
            return (q["price"] if q else None), asked
        finally:
            lq.yahoo_get = kept

    def test_a_normal_share_is_asked_once(self):
        self.assertEqual(self.go("TCS", {"TCS.NS": 100.0}), (100.0, ["TCS.NS"]))
        self.assertEqual(ps._OTHER_TICKER, {})

    def test_sme_share_and_the_next_poll(self):
        for first, tries in (("old", 1), (404, 2)):
            ps._OTHER_TICKER.clear()
            a = {"G.NS": first, "G-SM.NS": 13.2, "G.BO": 77.0}
            self.assertEqual(self.go("G", a), (13.2, ["G.NS"] * tries + ["G-SM.NS"]))
            self.assertEqual(self.go("G", a), (13.2, ["G-SM.NS"]))
        ps._OTHER_TICKER["G"] = ("G-SM.NS", 1)  # from another day: looked up again
        self.assertEqual(self.go("G", {"G.NS": 20.0, "G-SM.NS": 13.2}), (20.0, ["G.NS"]))

    def test_an_outage_never_brings_another_name_into_the_memory(self):
        for e in (OSError("slow"), 429, 502):
            price, asked = self.go("TCS", {"TCS.NS": e, "TCS-SM.NS": 5.0, "TCS.BO": 100.5})
            # BSE's price is another one: no answer from NSE is no price (28 Dec 2026).
            self.assertEqual((price, set(asked)), (None, {"TCS.NS"}))
            self.assertEqual(ps._OTHER_TICKER, {})

    def test_the_old_entry_is_the_last_resort(self):
        self.assertEqual(self.go("G", {"G.NS": "old", "G-SM.NS": OSError("slow"), "G.BO": 77.0}), (None, ["G.NS", "G-SM.NS", "G-SM.NS"]))
        self.assertEqual(ps._OTHER_TICKER, {})
        self.assertEqual(self.go("G", {"G.NS": "old", "G.BO": 77.0})[0], 94.0)

    def test_bse_only(self):
        self.assertEqual(self.go("B", {"B.BO": 50.0})[0], 50.0)
        # -SM.NS is not asked again that day, .NS is: the same requests as before this change.
        self.assertEqual(self.go("B", {"B.BO": 50.0}), (50.0, ["B.NS", "B.NS", "B.BO"]))
        self.assertEqual(self.go("B", {"B.BO": 502}), (None, ["B.NS", "B.NS", "B.BO", "B.BO"]))
        self.assertEqual(self.go("B", {"B.BO": 50.0})[0], 50.0)
        self.assertEqual(self.go("C.BO", {"C.BO": 50.0}), (50.0, ["C.BO"]))

    def test_one_false_not_found_does_not_change_the_exchange(self):
        self.assertEqual(self.go("TCS", {"TCS.BO": 100.5})[0], 100.5)  # this one poll, as today
        for bo in (101.0, 102.0):
            self.assertEqual(self.go("TCS", {"TCS.NS": 100.0, "TCS.BO": bo}), (100.0, ["TCS.NS"]))
        # .BO is remembered only when Yahoo said "not found" about -SM.NS too.
        ps._OTHER_TICKER.clear()
        self.go("G", {"G-SM.NS": OSError("slow"), "G.BO": 77.0})
        self.assertEqual(ps._OTHER_TICKER, {})
        self.assertEqual(self.go("G", {"G-SM.NS": 13.2, "G.BO": 77.0})[0], 13.2)

    def test_what_is_left_of_a_moved_share_is_not_remembered(self):
        left = {"meta": {"regularMarketPrice": 30.0, "regularMarketTime": int(time.time()) - 90 * 86400, "currency": "INR"}}
        self.go("MOVED", {"MOVED-SM.NS": left})
        self.assertEqual(ps._OTHER_TICKER, {})
        self.assertEqual(self.go("MOVED", {"MOVED.NS": 50.0, "MOVED-SM.NS": left}), (50.0, ["MOVED.NS"]))

    def test_a_price_without_a_time_is_never_stamped_with_now(self):
        t = int(time.time()) - 7200
        for meta_time in ({}, {"regularMarketTime": None}, {"regularMarketTime": 0}):
            meta = dict(regularMarketPrice=50.0, currency="INR", **meta_time)
            bars = {"timestamp": [t - 86400, t, t + 3600], "indicators": {"quote": [{"close": [49.0, 50.0, None]}]}}
            for more, want in ((bars, t * 1000), ({}, 0), ({"indicators": {}}, 0), ({"timestamp": [t], "indicators": {"quote": [{}]}}, 0)):
                self.assertEqual(self.go("X", {"X.NS": dict(meta=meta, **more)})[0], 50.0)
                self.assertEqual(self.ts, want)
        self.go("X", {"X.NS": 50.0})
        self.assertGreater(self.ts, (time.time() - 90) * 1000)


class LookBack(unittest.TestCase):
    ORDERS = [{"order_id": "a", "symbol": "X", "side": "BUY", "limit_paise": 9800, "created_ms": ms(14, 0)},
              {"order_id": "b", "symbol": "Y", "side": "BUY", "limit_paise": 9800, "created_ms": ms(14, 0)},
              {"order_id": "c", "symbol": "Z", "side": "SELL", "limit_paise": 9800, "created_ms": ms(14, 0)}]

    def run_it(self, now, orders=None, ok=True):
        calls = []

        def rpc(name, p, timeout=10):
            calls.append((name, p))
            return (ok, (self.ORDERS if orders is None else orders) if "look_back" in name else len(p["p_rows"]))

        def fetch(s, day):
            if s == "Y":
                raise OSError("no answer")
            return lb.NO_MINUTES if s == "Z" else lb.parse_minutes(chart({(14, 5): (99, 99, 97, 98, 5)}))
        return lb.look_back(rpc, now, fetch), calls

    def test_saves_what_it_knows_and_leaves_the_rest(self):
        out, calls = self.run_it(at(15, 50))
        self.assertEqual(out, {"orders": 3, "saved": 2, "touched": 1, "no_minute_data": 1})
        self.assertEqual(calls[1][1], {"p_date": "2026-12-24", "p_rows": [
            {"order_id": "a", "minute_data": True, "touch_paise": 9800, "touch_ms": ms(14, 5)},
            {"order_id": "c", "minute_data": False, "touch_paise": None, "touch_ms": None}]})

    def test_quiet_before_the_auction_is_over_and_without_orders(self):
        for h, m in ((3, 0), (9, 0), (15, 30), (15, 49)):
            self.assertEqual(self.run_it(at(h, m)), (None, []))
        out, calls = self.run_it(at(16, 0), orders=[])
        self.assertEqual((out, len(calls)), ({"orders": 0}, 1))

    def test_database_without_the_migration_is_harmless(self):
        out, calls = self.run_it(at(16, 0), ok=False)
        self.assertIn("error", out)
        self.assertEqual(len(calls), 1)

    def test_many_shares_all_get_their_turn(self):
        orders = [dict(self.ORDERS[0], order_id=str(i), symbol="S%03d" % i) for i in range(200)]
        seen = set()
        for m in range(50, 60):
            _, calls = self.run_it(at(15, m), orders=orders)
            seen |= {r["order_id"] for r in calls[1][1]["p_rows"]}
        self.assertEqual(len(seen), 200)


class Matcher(unittest.TestCase):
    def test_match_orders_looks_back_only_after_the_close(self):
        got = []
        old = (mo.market_state, lb.look_back)
        try:
            lb.look_back = lambda rpc, now: got.append(now) or {"orders": 0}
            for state in (("closed", "weekend"), ("closed", "holiday"), ("closed", "no_tz")):
                mo.market_state = lambda s=state: s
                self.assertNotIn("look_back", mo.run_match())
            mo.market_state = lambda: ("closed", "outside_hours")
            self.assertNotIn("look_back", mo.run_match(dry=True))
            self.assertEqual(got, [])
            r = mo.run_match()
            self.assertEqual((r["skipped"], r["filled"], r["look_back"]), ("market_closed", 0, {"orders": 0}))

            def boom(rpc, now):
                raise RuntimeError("x")
            lb.look_back = boom
            self.assertEqual(mo.run_match()["look_back"], {"error": "x"})
        finally:
            mo.market_state, lb.look_back = old

    def test_a_live_price_from_before_the_order_never_fills(self):
        o = ms(9, 15)
        first = [("2026-12-24T08:30:00+00:00", ms(14, 0)), ("2026-12-24T08:30:00.5+00:00", ms(14, 0, 1)),
                 ("2026-12-24T08:30:00.123456+00:00", ms(14, 0, 1)), ("2026-12-24 14:00:00+05:30", ms(14, 0)),
                 ("2026-12-24T08:30:00Z", ms(14, 0)), ("2026-12-24 08:30:00+00", ms(14, 0)),
                 # Until 09:10 the exchange collects orders for the opening price.
                 ("2026-12-23T08:30:00+00:00", o), ("2026-12-24T03:39:59.9+00:00", ms(9, 16)), ("2026-12-24T03:39:58+00:00", o),
                 ("2026-12-24T03:30:00+00:00", o), ("2026-12-24T03:40:00+00:00", ms(9, 16)),
                 ("2026-12-24T03:44:00+00:00", ms(9, 16)), (None, o), ("x", o)]
        for created, want in first:
            self.assertEqual(mo.first_price_ms(created, o), want, created)

    def test_matcher_waits_for_a_trade_after_the_order(self):
        now = datetime.now(tz=IST)
        opened = int(now.replace(hour=9, minute=15, second=0, microsecond=0).timestamp() * 1000)
        iso = lambda t: datetime.fromtimestamp(t / 1000, tz=ZoneInfo("UTC")).isoformat()  # noqa: E731
        traded = opened + 30 * 60_000
        rows = [dict(id=k, symbol="G", side="BUY", limit_price_paise=1350, order_type=t, created_at=iso(c)) for k, t, c in (
            ("yesterday", "LIMIT", opened - 86_400_000), ("before", "LIMIT", traded - 60_000), ("after", "LIMIT", traded + 60_000),
            ("dear", "LIMIT", opened - 86_400_000), ("at_open", "AMO_MARKET", opened - 86_400_000))]
        rows[3]["limit_price_paise"] = 1300
        asked = []

        def rpc(name, p, timeout=10):
            if name == "admin_pending_orders":
                return True, rows
            asked.append(p["p_order_id"])
            return True, {"ok": True, "fill_price": 13.2}
        old = (mo.market_state, mo._rpc, mo.equity_prices, mo.ask_opening_prices)
        try:
            mo.market_state, mo._rpc = (lambda: ("open", "")), rpc
            mo.ask_opening_prices = lambda syms, day, until: mo._OPENS.update({(s, day): (1330, 0) for s in syms})
            mo.equity_prices = lambda syms, ts: ts.update(G=traded) or {"G": 1320}
            r = mo.run_match()
            self.assertEqual((asked, r["filled"], r["no_price_symbols"]), (["yesterday", "before", "at_open"], 3, ["G"]))
            asked.clear()  # a price whose time nobody knows fills nothing
            mo.equity_prices = lambda syms, ts: ts.update(G=0) or {"G": 1320}
            self.assertEqual((mo.run_match()["filled"], asked), (0, []))
        finally:
            mo.market_state, mo._rpc, mo.equity_prices, mo.ask_opening_prices = old
            mo._OPENS.clear()


if __name__ == "__main__":
    unittest.main(verbosity=1)
