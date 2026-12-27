"""The morning of a split: the shared price stays in the new share size.

At 09:14 the database divides the saved price of a share that splits today.
Until its first trade the price source still sends yesterday's close, for the
old share. Saved again, it would undo the division for every student. The
Vercel functions, the backup host and the order matcher all save through this
one write_cache().
"""

import importlib.util
import json
import pathlib
import sys
from datetime import datetime, timedelta, timezone

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))
IST = timezone(timedelta(hours=5, minutes=30))
DAY = "2026-12-23"


def ms(day, hhmm):
    return int(datetime.strptime(f"{day} {hhmm}", "%Y-%m-%d %H:%M").replace(tzinfo=IST).timestamp() * 1000)


@pytest.fixture
def live(monkeypatch):
    spec = importlib.util.spec_from_file_location("live_quote_split", ROOT / "handlers" / "live-quote.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    monkeypatch.setattr(mod, "SUPA_URL", "http://db.test")
    monkeypatch.setattr(mod, "SUPA_SRV", "k")
    mod.saved = []

    def request(method, path, body=None, headers=None, timeout=3.0):
        if method == "POST":
            mod.saved.extend(json.loads(body))
            return 201, b""
        return 200, b"[]"
    monkeypatch.setattr(mod._supa_http, "request", request)
    monkeypatch.setattr(mod, "_events", {"SPLIT": [DAY]}, raising=False)
    mod.at = lambda day, hhmm: monkeypatch.setattr(mod.time, "time", lambda: ms(day, hhmm) / 1000)
    return mod


def row(symbol, ts_ms, price=1000):
    return {"symbol": symbol, "price_paise": price * 100, "ts_ms": ts_ms, "cached_at_ms": ts_ms}


def saved(live, day, hhmm, ts_ms, symbol="SPLIT"):
    live.at(day, hhmm)
    live.saved.clear()
    live.write_cache([row(symbol, ts_ms), row("TCS", ts_ms)])
    names = [r["symbol"] for r in live.saved]
    assert "TCS" in names          # another share in the same batch is always saved
    return symbol in names


CLOSE = ms("2026-12-22", "15:30")


@pytest.mark.parametrize("hhmm", ["09:13", "09:14", "09:15", "09:40", "15:45", "23:59"])
def test_yesterdays_close_is_not_saved_after_the_change(live, hhmm):
    assert saved(live, DAY, hhmm, CLOSE) is False


def test_a_price_without_a_time_is_not_saved_either(live):
    assert saved(live, DAY, "09:20", 0) is False


def test_before_the_change_the_old_price_is_saved(live):
    # The 09:14 job then divides exactly this row.
    assert saved(live, "2026-12-22", "18:00", CLOSE) is True
    assert saved(live, DAY, "09:12", CLOSE) is True


def test_from_the_first_trade_on_everything_is_saved(live):
    assert saved(live, DAY, "09:15", ms(DAY, "09:15")) is True
    assert saved(live, "2026-12-24", "09:20", ms(DAY, "15:30")) is True


def test_no_trade_on_the_day_itself_keeps_the_divided_price(live):
    assert saved(live, "2026-12-24", "10:00", CLOSE) is False


def test_weeks_later_the_source_is_believed_again(live):
    assert saved(live, "2027-01-20", "10:00", CLOSE) is True


def test_only_split_shares_in_a_batch_sends_nothing(live):
    live.at(DAY, "09:20")
    live.write_cache([row("SPLIT", CLOSE)])
    assert live.saved == []


def test_the_page_request_does_not_save_it(live, monkeypatch):
    """The whole way: a visitor opens the share at 09:14:30."""
    live.at(DAY, "09:14")
    quote = {"symbol": "SPLIT", "price": 1000.0, "prev_close": 990.0, "day_high": 1000.0, "day_low": 980.0, "ts_ms": CLOSE}
    monkeypatch.setattr(live, "fetch_yahoo_batch", lambda s, timeout_s=None: {"SPLIT": dict(quote)})
    monkeypatch.setattr(live, "apply_eod_prev", lambda q: q)

    class Req:
        path = "/api/live-quote?symbols=SPLIT"

        def _json(self, code, obj, **_):
            self.sent = (code, obj)
    r = Req()
    live.handler.do_GET(r)
    assert r.sent[0] == 200 and r.sent[1]["quotes"]["SPLIT"]["ts_ms"] == CLOSE
    assert live.saved == []


def test_the_events_come_from_the_list_the_pages_use(live, monkeypatch):
    monkeypatch.setattr(live, "_events", None)
    ev = live.split_days()
    assert ev["BOSCHLTD"] == ["2026-12-23"]
    assert len(ev) > 60


def test_without_the_list_prices_are_saved_as_before(live, monkeypatch):
    monkeypatch.setattr(live, "_events", None)
    monkeypatch.setattr(live, "_JS_DATA", ["/nowhere"])
    assert saved(live, DAY, "09:20", CLOSE) is True
