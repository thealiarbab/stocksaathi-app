"""The saved total of the day prices every held share.

It read one page of holdings (the database gives 1,000 rows a call) and priced
400 symbols, so a share further down got an older price or what was paid for it.
"""

import importlib.util
import json
import pathlib
import sys
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, unquote, urlsplit

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))
IST = timezone(timedelta(hours=5, minutes=30))
MONDAY = datetime(2026, 12, 28, 16, 0, tzinfo=IST)


def _load(name):
    spec = importlib.util.spec_from_file_location("snap_test_" + name.replace("-", "_"), ROOT / "handlers" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class Source:
    """live-quote.py as the snapshot uses it."""

    def __init__(self, cached=()):
        self.cached, self.asked, self.saved = dict(cached), [], []

    def read_cache(self, symbols, ttl_ms=None):
        self.ttl_ms = ttl_ms
        return {s: {"symbol": s, "price_paise": self.cached[s], "source": "yahoo"} for s in symbols if s in self.cached}

    def fetch_yahoo_batch(self, symbols, timeout_s=None):
        self.asked.append(list(symbols))
        return {s: {"symbol": s, "price": 140.0} for s in symbols}

    def settle(self, quotes):
        return quotes

    def size_unsure(self, q):
        return False

    def _to_cache_row(self, q):
        return {"symbol": q["symbol"]}

    def write_cache(self, rows):
        self.saved += rows


class Answer:
    def __init__(self, obj):
        self.body = json.dumps(obj).encode()

    def read(self):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture
def world(monkeypatch):
    snap = _load("admin-snapshot-portfolios")
    snap.SUPA_URL, snap.SUPA_SRV = "https://db.test", "k"

    class W:
        source, sent, now, clock = Source(), None, MONDAY, [0.0]
        # Five holders of each of 450 shares, one fund: 2,251 rows.
        rows = [{"id": f"{i:05d}", "symbol": f"S{i % 450:03d}"} for i in range(2250)] + [{"id": "99999", "symbol": "MF_118718"}]

    w = W()

    def urlopen(req, timeout=None):
        u = urlsplit(req.full_url)
        if u.path.endswith("/rpc/admin_portfolio_snapshot_mtm"):
            w.sent = json.loads(req.data)["p_prices"]
            return Answer({"ok": True, "traders": 1, "snapshots_written": 1})
        q = {k: v[0] for k, v in parse_qs(unquote(u.query)).items()}
        after = q.get("id", "gt.")[3:]
        got = [r for r in w.rows if r["id"] > after]
        return Answer(got[: min(1000, int(q.get("limit", 1000)))])      # never more, as the live database

    class Now(datetime):
        @classmethod
        def now(cls, tz=None):
            return w.now

    monkeypatch.setattr(snap.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(snap, "_live_quote_module", lambda: w.source)
    monkeypatch.setattr(snap, "datetime", Now, raising=False)
    w.run, w.snap = snap.run_snapshot, snap
    return w


def test_share_number_401_is_priced(world):
    """100 shares bought at 100.00 and worth 140.00: 14,000.00, not 10,000.00."""
    got = world.run()
    assert len(world.sent) == 450 and set(world.sent.values()) == {14000}
    assert [len(g) for g in world.source.asked] == [400, 50]
    assert got["symbols_held"] == 451 and got["symbols_mf_nav"] == 1 and got["unpriced"] == []
    assert len(world.source.saved) == 450


def test_every_page_of_holdings_is_read(world):
    world.rows = [{"id": f"{i:05d}", "symbol": "TCS"} for i in range(1000)] + [{"id": "01000", "symbol": "LAST"}]
    world.run()
    assert set(world.sent) == {"TCS", "LAST"}


def test_a_price_from_after_the_close_is_not_asked_again(world):
    world.source = Source({f"S{i:03d}": 15000 for i in range(420)})
    got = world.run()
    assert [len(g) for g in world.source.asked] == [30]
    assert world.sent["S000"] == 15000 and world.sent["S449"] == 14000
    assert got["symbols_from_cache"] == 420 and got["symbols_priced"] == 450
    assert world.source.ttl_ms == 20 * 60 * 1000        # saved since 15:40


@pytest.mark.parametrize("now", [MONDAY.replace(hour=15, minute=35), MONDAY - timedelta(days=1)])
def test_before_the_close_and_on_sunday_all_are_asked(world, now):
    world.now, world.source = now, Source({"S000": 15000})
    world.run()
    assert sum(len(g) for g in world.source.asked) == 450


def test_it_stops_asking_in_time_and_says_what_is_left(world, monkeypatch):
    """The most held shares come first; the rest takes the last saved price in the database."""
    world.rows += [{"id": f"a{i:04d}", "symbol": "S449"} for i in range(3)]
    slow = [0.0]
    ask = world.source.fetch_yahoo_batch

    def slowly(symbols, timeout_s=None):
        slow[0] += 21
        return ask(symbols)

    world.source.fetch_yahoo_batch = slowly
    monkeypatch.setattr(world.snap.Budget, "elapsed", lambda self: slow[0])
    got = world.run()
    assert len(world.source.asked) == 1 and world.source.asked[0][0] == "S449"
    assert got["symbols_not_asked"] == 50 and len(got["unpriced"]) == 50 and len(world.sent) == 400


def test_a_page_that_fails_writes_nothing(world, monkeypatch):
    monkeypatch.setattr(world.snap, "_get", lambda path: (_ for _ in ()).throw(OSError("down")), raising=False)
    with pytest.raises(OSError):
        world.run()
    assert world.sent is None
