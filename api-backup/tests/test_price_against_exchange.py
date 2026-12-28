"""Every price from outside is compared with the exchange's own closes before it
is shown, saved or traded at (handlers/_prev_close.py)."""

import importlib.util
import json
import pathlib
import socket
import sys
import urllib.error
from datetime import datetime

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))

import _prev_close as pc  # noqa: E402
import _price_source as ps  # noqa: E402
import _share_events as ev  # noqa: E402

NOON = int(datetime(2026, 12, 28, 12, 0, tzinfo=pc._IST).timestamp() * 1000)   # Monday
LAST = "2026-12-24"


def _row(symbol, day, close, high=None, low=None, volume=500):
    return {"symbol": symbol, "trade_date": day, "close_paise": close, "high_paise": high or close,
            "low_paise": low or close, "volume": volume}


@pytest.fixture
def db(monkeypatch):
    """db.rows = {table: [rows]}, newest first; db.asked = the tables read."""
    class Db:
        rows, asked, status = {}, [], 200
    monkeypatch.setenv("SUPABASE_URL", "https://db.test")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "k")
    monkeypatch.setattr(pc, "_MEMO", {})
    monkeypatch.setattr(pc, "_QUIET", {})
    monkeypatch.setattr(pc, "_ROWS", {})
    monkeypatch.setattr(ev, "_events", {"BOSCHLTD": [("2026-12-23", 20.0)]})
    monkeypatch.setattr(pc.time, "time", lambda: NOON / 1000)
    me = Db()
    me.rows, me.asked = {}, []

    def request(method, path, **kw):
        table = path.split("/rest/v1/")[1].split("?")[0]
        me.asked.append(table)
        return me.status, json.dumps(me.rows.get(table, [])).encode()
    monkeypatch.setattr(pc._supa_http, "request", request)
    return me


def _go(symbol, price, ticker=None, ts=NOON):
    q = {symbol: {"symbol": symbol, "ticker": ticker or symbol + ".NS", "price": price, "prev_close": price,
                  "change_pct": 0.0, "day_high": price, "day_low": price, "volume": 1, "ts_ms": ts}}
    return pc.apply_eod_prev(q).get(symbol)


@pytest.mark.parametrize("price, stays", [(12352.75, False), (0.02, False), (14.6, True), (9.5, True), (22.0, True), (26.0, False)])
def test_a_price_far_from_the_last_close_is_taken_out(db, price, stays):
    db.rows["nse_eod_prices"] = [_row("NV20", LAST, 1452)]
    got = _go("NV20", price)
    assert bool(got) is stays
    if stays:
        assert got["prev_close"] == 14.52 and got["change_pct"] == pytest.approx(price / 14.52 - 1)


def test_a_split_is_no_wrong_price(db):
    db.rows["nse_eod_prices"] = [_row("BOSCHLTD", "2026-12-22", 5473500)]
    on = lambda d: int(datetime(2026, 12, d, 12, 0, tzinfo=pc._IST).timestamp() * 1000)
    assert _go("BOSCHLTD", 2750.0, ts=on(23))["prev_close"] == 2736.75      # 54,735.00 for the old share
    db.rows["nse_eod_prices"] = [_row("OTHER", "2026-12-22", 5473500)]
    assert not _go("OTHER", 2750.0, ts=on(23))


def test_one_step_of_a_penny_share_is_no_wrong_price(db):
    db.rows["nse_eod_prices"] = [_row("PENNY", LAST, 5)]
    assert _go("PENNY", 0.10) and not _go("PENNY", 0.30)


def test_the_official_close_replaces_the_last_trade(db):
    # GPECO, 24 December: last trade 285.00, official close 278.30.
    db.rows["nse_eod_prices"] = [_row("GPECO", "2026-12-28", 27830, 28605, 27500), _row("GPECO", LAST, 28000)]
    got = _go("GPECO", 285.0, ts=NOON + 4 * 3600 * 1000)
    assert (got["price"], got["day_high"], got["day_low"], got["prev_close"], got["volume"]) == (278.3, 286.05, 275.0, 280.0, 500)
    assert got["change_pct"] == pytest.approx(278.3 / 280 - 1)


def test_bse_shares_are_compared_with_bse(db):
    db.rows["bse_eod_prices"] = [_row("SMALL", LAST, 1000)]
    assert _go("SMALL.BO", 10.4, "SMALL.BO")["prev_close"] == 10.0
    assert not _go("SMALL.BO", 104.0, "SMALL.BO")
    # An order asks without the ending; NSE does not know the share.
    assert _go("SMALL", 10.4, "SMALL.BO")["prev_close"] == 10.0
    assert not _go("SMALL", 104.0, "SMALL.BO")


def test_the_same_letters_at_bse_are_not_the_nse_share(db):
    db.rows = {"nse_eod_prices": [_row("RAJPUTANA", LAST, 21080)], "bse_eod_prices": [_row("RAJPUTANA", LAST, 2950)]}
    assert not _go("RAJPUTANA", 29.5, "RAJPUTANA.BO")
    assert _go("RAJPUTANA", 212.0, "RAJPUTANA.BO")


def test_without_an_answer_from_the_database_the_price_stays(db):
    db.status = 500
    assert _go("TCS", 2470.0)["price"] == 2470.0
    assert _go("TCS", 2470.0) and db.asked == ["nse_eod_prices"]     # not asked again at once
    db.status, db.rows["nse_eod_prices"] = 200, [_row("TCS", LAST, 247490)]
    pc._QUIET.clear()     # 20 seconds later
    assert _go("TCS", 2470.0)["prev_close"] == 2474.9      # the failure was not remembered


def test_known_closes_are_not_read_again(db):
    db.rows["nse_eod_prices"] = [_row("TCS", LAST, 247490)]
    for _ in range(3):
        _go("TCS", 2470.0)
    assert db.asked == ["nse_eod_prices"]


def _load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_") + "_against", ROOT / "handlers" / (name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _chart(price, currency="INR"):
    return json.dumps({"chart": {"result": [{
        "meta": {"regularMarketPrice": price, "regularMarketTime": NOON // 1000, "currency": currency, "instrumentType": "EQUITY"},
        "timestamp": [NOON // 1000], "indicators": {"quote": [{"close": [price]}]}}]}}).encode()


def test_the_order_job_gets_only_compared_prices(db, monkeypatch):
    """match-orders.py and the evening snapshot take fetch_yahoo_batch() and save it."""
    live = _load("live-quote")
    db.rows["nse_eod_prices"] = [_row("NV20", LAST, 1452), _row("TCS", LAST, 247490)]
    monkeypatch.setattr(ps, "_OTHER_TICKER", {})
    monkeypatch.setattr(live, "yahoo_get", lambda url, h, t: _chart(12352.75 if "NV20" in url else 2470.0))
    got = live.fetch_yahoo_batch(["NV20", "TCS"])
    assert set(got) == {"TCS"} and got["TCS"]["prev_close"] == 2474.9


@pytest.mark.parametrize("currency", ["USD", "GBp"])
def test_no_route_takes_another_currency(monkeypatch, currency):
    assert ps.yahoo_quote("VOD", lambda *a: _chart(70.0, currency)) == (None, False)


def test_a_timeout_at_nse_never_brings_the_bse_price(monkeypatch):
    asked = []

    def get(url, headers, timeout):
        asked.append(url.split("/")[-1].split("?")[0])
        if asked[-1].endswith(".BO"):
            return _chart(100.0)
        raise urllib.error.HTTPError(url, 404, "x", {}, None) if quiet else socket.timeout()
    monkeypatch.setattr(ps, "_OTHER_TICKER", {})
    quiet = False
    assert ps.yahoo_quote("ABC", get) == (None, True) and asked == ["ABC.NS"]
    quiet = True
    assert ps.yahoo_quote("ABC", get)[0]["ticker"] == "ABC.BO"

@pytest.mark.parametrize("exchange, stays", [("NSE_SME", False), ("NSE", False), ("BSE", True)])
def test_a_bse_price_nobody_can_confirm_is_only_for_bse_shares(db, monkeypatch, exchange, stays):
    monkeypatch.setattr(pc, "_bse_names", {"KEL": exchange})
    assert bool(_go("KEL", 20.89, "KEL.BO")) is stays
    db.status = 500            # the database is silent: nothing is known, nothing is refused
    pc._MEMO.clear()
    assert _go("KEL", 20.89, "KEL.BO")


def test_the_list_of_shares_is_readable():
    pc._bse_names = None
    assert not pc._listed_at_bse("KEL") and pc._listed_at_bse("SPICEJET") and pc._listed_at_bse("NOT-IN-THE-LIST")
