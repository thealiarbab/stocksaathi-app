"""The morning of a split: one price, in the new share size, from 09:13 on.

At 09:14 the database divides the saved price of a share that splits today.
Until its first trade the price source still sends yesterday's close, for the
old share or already divided. Every place that hands out a price gives NSE's
own close divided by the factor, as the exchange's adjusted base price is, and
saves nothing that would undo the division.
"""

import importlib.util
import json
import pathlib
import re
import sys
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))
import _prev_close as pc  # noqa: E402
import _share_events as ev  # noqa: E402
import _supa_http  # noqa: E402

IST = timezone(timedelta(hours=5, minutes=30))
DAY, NEXT, EVE = "2026-12-23", "2026-12-24", "2026-12-22"


def ms(day, hhmm):
    fmt = "%Y-%m-%d %H:%M:%S" if hhmm.count(":") == 2 else "%Y-%m-%d %H:%M"
    return int(datetime.strptime(f"{day} {hhmm}", fmt).replace(tzinfo=IST).timestamp() * 1000)


CLOSE = ms(EVE, "15:30")


class Db:
    """Supabase REST: the tables these handlers read and write on that morning."""

    def __init__(self):
        self.eod = {("SPLIT", EVE): 100000, ("SPLIT", "2026-12-21"): 98000, ("TCS", EVE): 300000}
        self.done, self.cache, self.reads, self.down = False, {}, [], False

    def request(self, method, path, body=None, headers=None, timeout=3.0):
        if self.down:
            raise OSError("down")
        path = unquote(path)
        syms = re.findall(r'"([^"]+)"', path) or re.findall(r"symbol=eq\.([^&]+)", path)
        if method == "GET":
            self.reads.append(path)
        rows = []
        if "nse_eod_prices" in path:
            last, hi = re.search(r"trade_date=(lte?)\.([\d-]+)", path).groups()
            lo = re.search(r"trade_date=gte\.([\d-]+)", path)[1]
            rows = [{"symbol": s, "trade_date": d, "close_paise": c, "high_paise": c + 1000, "low_paise": c - 1000, "volume": 700}
                    for (s, d), c in sorted(self.eod.items(), key=lambda x: x[0][1], reverse=True) if s in syms and (lo <= d < hi or last == "lte" and d == hi)]
        elif "share_events" in path:
            rows = [{"symbol": s, "orders_done_at": "2026-12-23T03:44:02Z" if self.done else None} for s in syms]
        elif "quote_cache" in path and method == "GET":
            before = re.search(r"ts_ms=lt\.(\d+)", path)
            rows = [self.cache[s] for s in syms if s in self.cache and (not before or self.cache[s]["ts_ms"] < int(before[1]))]
        elif method == "POST":
            got = json.loads(body)
            for r in got if isinstance(got, list) else [got]:
                if "ignore-duplicates" not in headers["Prefer"] or r["symbol"] not in self.cache:
                    self.cache[r["symbol"]] = r
            return 201, b""
        elif method == "PATCH":
            before = int(re.search(r"ts_ms=lt\.(\d+)", path)[1])
            for s in syms:
                if s in self.cache and self.cache[s]["ts_ms"] < before:
                    self.cache[s] = json.loads(body)
            return 204, b""
        return 200, json.dumps(rows).encode()

    def job(self, factor):
        """share-events at 09:14."""
        row = self.cache.get("SPLIT")
        if row and row["ts_ms"] < ev.opens(DAY):
            row["price_paise"] = ev.divided(row["price_paise"], factor)
        self.done = True


def _load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_") + "_split", ROOT / "handlers" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class World:
    """One day under a clock of our own, for every handler that gives prices."""

    def __init__(self, monkeypatch):
        self.mp, self.db, self.source = monkeypatch, Db(), {}
        monkeypatch.setenv("SUPABASE_URL", "https://db.test")
        monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "k")
        monkeypatch.setattr(_supa_http, "request", self.db.request)
        monkeypatch.setattr(ev, "_events", {"SPLIT": [(DAY, 5.0)]})
        self.live, self.quote, self.quotes, self.uni = (_load(n) for n in ("live-quote", "quote", "quotes", "universe-quotes"))
        monkeypatch.setattr(self.live, "SUPA_URL", "https://db.test")
        monkeypatch.setattr(self.live, "SUPA_SRV", "k")
        monkeypatch.setattr(self.live, "fetch_yahoo_one", self.sent)
        monkeypatch.setattr(self.quote, "fetch_one", lambda s: self.sent(s) or {"error": "no_data", "symbol": s})
        monkeypatch.setattr(self.quotes, "fetch_one", self.sent)
        monkeypatch.setattr(self.uni, "read_cache_bulk", lambda syms: {s: self.db.cache[s] for s in syms if s in self.db.cache})
        self.forget()

    def forget(self):
        """Another function instance: nothing remembered."""
        for memo in (pc._MEMO, pc._QUIET, pc._ROWS, pc._DONE, self.live._MEM, self.live._kept):
            memo.clear()

    def split(self, factor, day=DAY):
        self.mp.setattr(ev, "_events", {"SPLIT": [(day, factor)]})

    def at(self, day, hhmm):
        self.now = ms(day, hhmm)
        self.mp.setattr(pc.time, "time", lambda: self.now / 1000)
        pc._DONE.clear()

    def sent(self, sym):
        px = self.source.get(sym)
        if not px:
            return None
        price, ts = px
        return {"symbol": sym, "price": price, "prev_close": 980.0, "change_pct": price / 980.0 - 1, "day_high": price,
                "day_low": price, "volume": 5, "ts_ms": ts, "currency": "INR", "source": "yahoo"}

    def ask(self, mod, path, body=None):
        class Req:
            sent = None

            def _json(self, code, obj, **kw):
                self.sent = (code, obj, kw)
        r = Req()
        r.path = path
        if body is None:
            mod.handler.do_GET(r)
        else:
            raw = json.dumps(body).encode()
            r.headers, r.rfile = {"Content-Length": str(len(raw))}, type("F", (), {"read": lambda self, n: raw})()
            mod.handler.do_POST(r)
        return r.sent

    def everywhere(self, sym="SPLIT"):
        """The same question to every endpoint."""
        code, one, _ = self.ask(self.quote, "/api/quote?symbol=" + sym)
        return {
            "live": self.ask(self.live, "/api/live-quote?symbols=" + sym)[1]["quotes"][sym],
            "live, refresh": self.ask(self.live, "/api/live-quote?nocache=1&symbols=" + sym)[1]["quotes"][sym],
            "quotes": self.ask(self.quotes, "/api/quotes?symbols=" + sym)[1]["quotes"][sym],
            "quote": one if code == 200 else None,
        }


@pytest.fixture
def w(monkeypatch):
    return World(monkeypatch)


OLD, EARLY = (1000.0, CLOSE), (200.0, CLOSE)      # yesterday's close, for the old share and already divided


@pytest.mark.parametrize("sent", [OLD, EARLY, None, (1003.0, CLOSE), (201.5, ms(DAY, "09:07"))])
@pytest.mark.parametrize("hhmm", ["09:13", "09:14:30", "09:15:03", "12:00", "23:59"])
def test_until_the_first_trade_every_place_says_the_divided_close(w, sent, hhmm):
    w.source["SPLIT"] = sent
    w.at(DAY, hhmm)
    for where, q in w.everywhere().items():
        assert (q["price"], q["prev_close"], q["change_pct"], q["ts_ms"], q["size_day"]) == (200.0, 200.0, 0.0, CLOSE, DAY), where
        assert (q["day_high"], q["day_low"], q["volume"], q["source"]) == (202.0, 198.0, 3500, "nse_eod"), where


@pytest.mark.parametrize("factor,close,want", [
    (2.0, 100000, 500.0), (20.0, 5704000, 2852.0), (1.4, 100000, 714.29), (2.5, 123455, 493.82),
    (1.333333, 100000, 750.0), (1.2, 100000, 833.33), (2.0, 12345, 61.73),
])
def test_factors_and_whole_paise(w, factor, close, want):
    w.split(factor)
    w.db.eod[("SPLIT", EVE)] = close
    w.source["SPLIT"] = (close / 100, CLOSE)
    w.at(DAY, "09:13")
    assert {q["price"] for q in w.everywhere().values()} == {want}


def test_the_source_changes_its_mind_every_minute(w):
    for i, hhmm in enumerate(("09:13", "09:14", "09:15", "09:16", "09:17")):
        w.source["SPLIT"] = (OLD, EARLY)[i % 2]
        w.at(DAY, hhmm)
        assert {q["price"] for q in w.everywhere().values()} == {200.0}


@pytest.mark.parametrize("sent", [OLD, EARLY, (201.5, ms(DAY, "09:07"))])
def test_before_0913_all_is_in_the_old_size(w, sent):
    w.source["SPLIT"] = sent
    w.at(DAY, "09:12:59")
    for where, q in w.everywhere().items():
        assert q["price"] == 1000.0 and q["size_day"] < DAY, where
    # The 09:14 job divides exactly this row, once.
    assert w.db.cache["SPLIT"]["price_paise"] == 100000


def test_the_evening_before_with_the_close_not_in_yet(w):
    del w.db.eod[("SPLIT", EVE)]
    w.source["SPLIT"] = OLD
    w.at(EVE, "16:00")
    q = w.everywhere()["live"]
    assert q["price"] == 1000.0 and "size_day" not in q


def test_from_the_first_trade_on_the_trade_counts(w):
    w.at(DAY, "09:15:05")
    w.source["SPLIT"] = (202.0, ms(DAY, "09:15:04"))
    for where, q in w.everywhere().items():
        assert (q["price"], q["prev_close"], q["size_day"]) == (202.0, 200.0, DAY), where
        assert abs(q["change_pct"] - 0.01) < 1e-9, where
    assert w.db.cache["SPLIT"]["price_paise"] == 20200 and w.db.cache["SPLIT"]["prev_close_paise"] == 20000


def test_after_a_trade_an_old_answer_changes_nothing(w):
    w.db.job(5)
    w.at(DAY, "09:16")
    w.source["SPLIT"] = (202.0, ms(DAY, "09:15:04"))
    w.everywhere()
    w.at(DAY, "09:20")
    w.source["SPLIT"] = OLD
    assert w.ask(w.live, "/api/live-quote?symbols=SPLIT")[1]["quotes"]["SPLIT"]["price"] == 202.0
    w.forget()                                    # an instance that has not seen the trade
    w.everywhere()
    assert w.db.cache["SPLIT"]["price_paise"] == 20200


@pytest.mark.parametrize("move", [0.8, 0.96, 1.0, 1.05, 1.2])
def test_a_small_bonus_on_a_day_with_a_big_move(w, move):
    """5 for 6 and a close divided already: the day's move is not divided again."""
    w.split(1.2)
    w.at(DAY, "11:00")
    px = round(833.33 * move, 2)
    w.source["SPLIT"] = (px, ms(DAY, "10:59"))
    for where, q in w.everywhere().items():
        assert q["prev_close"] == 833.33 and abs(q["change_pct"] - (px / 833.33 - 1)) < 1e-9, where


@pytest.mark.parametrize("hhmm,price", [("09:12", 1000.0), ("09:13:30", 200.0), ("11:00", 200.0)])
@pytest.mark.parametrize("sent", [(12352.75, CLOSE), (12352.75, ms(DAY, "09:07")), (3.0, CLOSE)])
def test_another_companys_price_is_refused_on_that_morning_too(w, hhmm, price, sent):
    """It fits the last close in neither size. NSE's own close stands, or no price."""
    w.source["SPLIT"] = sent
    w.at(DAY, hhmm)
    got = {q and q["price"] for q in w.everywhere().values()}
    no_close = hhmm == "09:12" and sent[1] > CLOSE     # a session NSE has no close of yet
    assert got == ({None} if no_close else {price})
    assert w.db.cache.get("SPLIT", {}).get("price_paise") in (None, 100000)


def test_a_trade_in_the_old_size_is_refused(w):
    w.source["SPLIT"] = (1005.0, ms(DAY, "10:59"))
    w.at(DAY, "11:00")
    assert {q["price"] for q in w.everywhere().values()} == {200.0}


def test_the_official_close_of_the_day_itself(w):
    w.db.eod[("SPLIT", DAY)] = 21000
    w.source["SPLIT"] = (212.0, ms(DAY, "15:29"))
    w.at(DAY, "19:00")
    for where, q in w.everywhere().items():
        assert (q["price"], q["prev_close"], q["size_day"]) == (210.0, 200.0, DAY), where
        assert abs(q["change_pct"] - 0.05) < 1e-9, where


def test_no_trade_all_day_and_the_day_after(w):
    w.source["SPLIT"] = OLD
    for day, hhmm in ((DAY, "18:00"), (NEXT, "09:05"), (NEXT, "10:00")):
        w.at(day, hhmm)
        assert {q["price"] for q in w.everywhere().values()} == {200.0}


def test_a_source_that_lags_a_day_gets_the_close_of_the_day_itself(w):
    w.db.eod[("SPLIT", DAY)] = 21000
    w.source["SPLIT"] = OLD
    w.at(NEXT, "10:00")
    q = w.everywhere()["live"]
    assert (q["price"], q["prev_close"], q["ts_ms"]) == (210.0, 200.0, ms(DAY, "15:30")) and abs(q["change_pct"] - 0.05) < 1e-9


def test_after_a_weekend_and_a_holiday(w):
    w.split(5.0, "2026-12-28")                    # a Monday; Friday the 25th is a holiday
    w.db.eod = {("SPLIT", NEXT): 100000}
    w.source["SPLIT"] = (1000.0, ms(NEXT, "15:30"))
    w.at("2026-12-28", "09:13")
    assert {(q["price"], q["ts_ms"]) for q in w.everywhere().values()} == {(200.0, ms(NEXT, "15:30"))}


def test_two_events_between_the_close_and_now(w):
    w.mp.setattr(ev, "_events", {"SPLIT": [(DAY, 5.0), (NEXT, 2.0)]})
    w.source["SPLIT"] = OLD
    w.at(DAY, "10:00")
    assert w.everywhere()["live"]["price"] == 200.0
    w.at(NEXT, "09:13")
    assert w.everywhere()["live"]["price"] == 100.0


def test_a_share_that_stood_still_for_weeks(w):
    w.db.eod = {("SPLIT", "2026-11-20"): 100000}
    w.source["SPLIT"] = (1000.0, ms("2026-11-20", "15:30"))
    w.at(DAY, "09:14")
    assert w.everywhere()["live"]["price"] == 200.0


def test_without_a_close_the_saved_price_only_once_it_is_divided(w):
    w.db.eod = {}
    w.db.cache["SPLIT"] = {"symbol": "SPLIT", "price_paise": 100000, "ts_ms": CLOSE, "cached_at_ms": CLOSE}
    w.source["SPLIT"] = OLD
    w.at(DAY, "09:13:30")
    assert "size_day" not in w.everywhere()["live"]          # nobody can tell: the page decides
    w.db.job(5)
    w.at(DAY, "09:14:20")
    assert {(q["price"], q["size_day"]) for q in w.everywhere().values()} == {(200.0, DAY)}


def test_the_list_of_closes_is_a_day_behind(w):
    del w.db.eod[("SPLIT", EVE)]                  # its newest close is 980.00, of the day before
    for sent in (OLD, EARLY):
        w.source["SPLIT"] = sent
        w.at(DAY, "09:13:30")
        assert {q["price"] for q in w.everywhere().values()} == {200.0}


@pytest.mark.parametrize("eod", [{}, {("SPLIT", "2026-12-21"): 98000}])
@pytest.mark.parametrize("sent", [EARLY, (201.5, ms(DAY, "09:07"))])
def test_a_source_that_divided_early_is_not_divided_again(w, eod, sent):
    """NSE's list is a day behind or empty, and the source sends the new size before 09:13."""
    w.db.eod = dict(eod)
    w.db.cache["SPLIT"] = {"symbol": "SPLIT", "price_paise": 100000, "ts_ms": CLOSE, "cached_at_ms": 1}
    for hhmm, early in (("08:00", EARLY), ("09:12", sent)):
        w.source["SPLIT"] = early
        w.at(DAY, hhmm)
        w.everywhere()
    assert w.db.cache["SPLIT"]["price_paise"] == 100000     # what the job divides is in the old size
    w.source["SPLIT"] = sent
    w.db.job(5)
    for hhmm in ("09:14:20", "09:15:03", "11:00"):
        w.at(DAY, hhmm)
        assert {(q["price"], q["size_day"]) for q in w.everywhere().values()} == {(200.0, DAY)}


@pytest.mark.parametrize("eod", [{}, {("SPLIT", "2026-12-21"): 98000}])
@pytest.mark.parametrize("sent", [OLD, EARLY, (201.5, ms(DAY, "09:07"))])
def test_before_0913_the_saved_close_tells_a_source_that_divided_early(w, eod, sent):
    w.db.eod = dict(eod)
    w.db.cache["SPLIT"] = {"symbol": "SPLIT", "price_paise": 99900, "prev_close_paise": 98000, "ts_ms": CLOSE, "cached_at_ms": 1}
    w.source["SPLIT"] = sent
    w.at(DAY, "09:12")
    want = 1000.0 if sent == OLD else 999.0
    for where, q in w.everywhere().items():
        assert q["price"] == want and q["size_day"] < DAY, where


def test_a_saved_price_that_was_divided_twice_is_not_believed(w):
    del w.db.eod[("SPLIT", EVE)]
    w.db.cache["SPLIT"] = {"symbol": "SPLIT", "price_paise": 20000, "ts_ms": CLOSE, "cached_at_ms": 1}
    w.db.job(5)
    assert w.db.cache["SPLIT"]["price_paise"] == 4000
    for sent in (OLD, EARLY):
        w.source["SPLIT"] = sent
        w.at(DAY, "09:14:20")
        assert {q["price"] for q in w.everywhere().values()} == {200.0}


def test_without_the_source_the_saved_close_is_newer_than_a_list_behind(w):
    del w.db.eod[("SPLIT", EVE)]
    w.db.cache["SPLIT"] = {"symbol": "SPLIT", "price_paise": 100000, "ts_ms": CLOSE, "cached_at_ms": 1}
    w.db.job(5)
    w.at(DAY, "09:14:20")
    assert {(q["price"], q["ts_ms"]) for q in w.everywhere().values()} == {(200.0, CLOSE)}


def test_the_other_writers_do_not_save_a_size_nobody_can_tell(w):
    match = _load("match-orders")
    w.mp.setattr(match, "_load_live_quote", lambda: w.live)
    w.db.eod = {}
    w.db.cache["SPLIT"] = {"symbol": "SPLIT", "price_paise": 100000, "ts_ms": CLOSE, "cached_at_ms": 1}
    w.split(5.0, NEXT)
    w.source["SPLIT"] = EARLY
    w.mp.setattr(w.live, "read_cache", lambda *a, **k: {})
    w.at(DAY, "09:15:05")
    match.equity_prices(["SPLIT"])
    assert w.db.cache["SPLIT"]["price_paise"] == 100000
    w.source["SPLIT"] = (1010.0, ms(DAY, "09:15:30"))      # a trade of today is in today's size
    w.at(DAY, "09:16")
    match.equity_prices(["SPLIT"])
    assert w.db.cache["SPLIT"]["price_paise"] == 101000


def test_a_database_that_does_not_answer_is_asked_once(w):
    w.mp.setattr(ev, "_events", {s: [(DAY, 5.0)] for s in ("A", "B", "C", "D")})
    asked = []
    w.mp.setattr(_supa_http, "request", lambda *a, **k: asked.append(a) or (_ for _ in ()).throw(OSError("down")))
    w.at(DAY, "10:00")
    pc._newest_rows(["A", "B", "C", "D"], NEXT)
    assert len(asked) == 1


def test_a_failed_read_leaves_the_answer_as_it_came(w):
    w.db.down = True
    w.source["SPLIT"] = OLD
    w.at(DAY, "09:14")
    q = w.everywhere()["live"]
    assert q["price"] == 1000.0 and "size_day" not in q


def test_other_shares_cost_no_read_and_stay_as_they_are(w):
    w.source["TCS"] = (3030.0, ms(DAY, "10:00"))
    w.at(DAY, "10:00")
    q = w.everywhere("TCS")["live"]
    assert q["price"] == 3030.0 and q["prev_close"] == 3000.0 and "size_day" not in q
    assert not [r for r in w.db.reads if "share_events" in r or r.endswith("&limit=2")]


def test_the_close_is_read_once(w):
    w.source["SPLIT"] = OLD
    w.db.done = True
    w.at(DAY, "09:14:30")
    for _ in range(4):
        w.everywhere()
    assert len([r for r in w.db.reads if "nse_eod_prices" in r and r.endswith("&limit=2")]) == 1


# ---- what is saved for orders, notes and lists ---------------------------------

def test_nothing_is_saved_between_0913_and_the_job(w):
    w.db.cache["SPLIT"] = {"symbol": "SPLIT", "price_paise": 100300, "ts_ms": CLOSE, "cached_at_ms": 1}
    w.source["SPLIT"] = OLD
    w.at(DAY, "09:13:30")
    assert w.everywhere()["live"]["split_done"] is False
    assert w.db.cache["SPLIT"]["price_paise"] == 100300
    w.db.job(5)
    assert w.db.cache["SPLIT"]["price_paise"] == 20060
    w.at(DAY, "09:14:20")
    assert w.everywhere()["live"]["split_done"] is True
    assert w.db.cache["SPLIT"]["price_paise"] == 20000      # the number the page shows, to the paisa
    q = w.ask(w.uni, "/api/universe-quotes", {"symbols": ["SPLIT", "NONE"]})[1]["quotes"]
    assert q["SPLIT"]["price"] == 200.0 and q["NONE"] is None


def test_a_share_nobody_had_saved_gets_its_row_after_the_job(w):
    w.db.job(5)
    w.at(DAY, "09:14:20")
    w.everywhere()                                # the source has no answer either
    row = w.db.cache["SPLIT"]
    assert row["price_paise"] == 20000 and not {"size_day", "split_done"} & set(row)


def test_an_old_price_is_never_saved_after_the_change(w):
    w.at(DAY, "09:20")
    rows = [{"symbol": s, "price_paise": 100000, "ts_ms": ts, "cached_at_ms": 1} for s, ts in (("SPLIT", CLOSE), ("TCS", CLOSE))]
    w.live.write_cache(rows)
    assert list(w.db.cache) == ["TCS"]
    w.live.write_cache([{**rows[0], "ts_ms": 0}])
    assert list(w.db.cache) == ["TCS"]
    w.at("2027-01-20", "10:00")
    w.live.write_cache(rows)
    assert "SPLIT" in w.db.cache                  # weeks later the source is believed again


@pytest.mark.parametrize("hhmm,most", [("09:09", 240), ("09:12:55", 5), ("09:13:10", 5), ("16:00", 300)])
def test_no_copy_of_an_answer_lives_past_the_change(w, hhmm, most):
    w.source["SPLIT"], w.source["TCS"] = OLD, (3000.0, CLOSE)
    w.at(DAY, hhmm)
    assert 0 < w.ask(w.live, "/api/live-quote?symbols=SPLIT")[2]["ttl_ms"] <= most * 1000
    left = ms(DAY, "09:15") - w.now
    assert w.ask(w.live, "/api/live-quote?symbols=TCS")[2]["ttl_ms"] == min(w.live.current_ttl_ms(), left if left > 0 else 300000)


@pytest.mark.parametrize("day,hhmm,most", [(DAY, "09:14:30", 30), (DAY, "09:14:59", 1), (DAY, "09:00", 300), (DAY, "15:31", 300), ("2026-12-26", "09:14", 300)])
def test_no_answer_from_before_the_open_is_kept_past_it(w, day, hhmm, most):
    w.source["TCS"] = (3000.0, CLOSE)
    w.at(day, hhmm)
    assert w.ask(w.live, "/api/live-quote?symbols=TCS")[2]["ttl_ms"] == most * 1000


def test_the_evening_snapshot_of_every_portfolio(w):
    snap = _load("admin-snapshot-portfolios")
    w.mp.setattr(snap, "_live_quote_module", lambda: w.live)
    w.source["SPLIT"], w.source["TCS"] = OLD, (3030.0, ms(DAY, "15:30"))
    w.at(DAY, "15:45")
    assert snap._price_symbols(["SPLIT", "TCS"])[0] == {"SPLIT": 20000, "TCS": 303000}


def test_waiting_orders_do_not_fill_on_the_base_price(w):
    match = _load("match-orders")
    w.mp.setattr(match, "_load_live_quote", lambda: w.live)
    w.source["SPLIT"] = OLD
    w.at(DAY, "09:15:02")
    at = {}
    assert match.equity_prices(["SPLIT"], at) == {"SPLIT": 20000}
    assert at["SPLIT"] < match.first_price_ms("2026-12-22T20:00:00+05:30", ms(DAY, "09:15"))
    w.source["SPLIT"] = (199.0, ms(DAY, "09:15:04"))
    w.at(DAY, "09:16")
    assert match.equity_prices(["SPLIT"], at) == {"SPLIT": 19900} and at["SPLIT"] == ms(DAY, "09:15:04")


def test_the_events_come_from_the_list_the_pages_use(monkeypatch):
    monkeypatch.setattr(ev, "_events", None)
    assert ev.events()["BOSCHLTD"] == [("2026-12-23", 20.0)] and len(ev.events()) > 60
    monkeypatch.setattr(ev, "_events", None)
    monkeypatch.setattr(ev, "_DIRS", ["/nowhere"])
    assert ev.events() == {}
