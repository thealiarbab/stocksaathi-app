"""Yahoo has something else under our symbol: "NV20.NS" is the index NIFTY50
VALUE 20, not the fund, and "RAJPUTANA.BO" is another company than the small
share RAJPUTANA at NSE. Neither may become a price or a chart."""

import importlib.util
import io
import json
import pathlib
import sys
import urllib.error
import urllib.parse

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))

import _order_lookback  # noqa: E402
import _prev_close  # noqa: E402
from _yahoo_price import pick_price  # noqa: E402

DAY = 86400
T = 1798434558  # 28 Dec 2026, 10:39 IST


def _load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_") + "_other", ROOT / "handlers" / (name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _chart(ticker, closes, kind="EQUITY", **meta):
    bars = {k: closes for k in ("open", "high", "low", "close")}
    return {"meta": {"symbol": ticker, "regularMarketPrice": closes[-1], "regularMarketTime": T, "currency": "INR",
                     "instrumentType": kind, **meta},
            "timestamp": [T - DAY * i for i in range(len(closes) - 1, -1, -1)],
            "indicators": {"quote": [{**bars, "volume": [0] * len(closes)}]}}


def _bytes(result):
    return json.dumps({"chart": {"result": [result]}}).encode()


def _yahoo(answers, asked):
    def get(url):
        ticker = urllib.parse.unquote(url.split("/")[-1].split("?")[0])
        asked.append(ticker)
        if ticker not in answers:
            raise urllib.error.HTTPError(url, 404, "x", {}, None)
        return _bytes(answers[ticker])
    return get


NV20 = _chart("NV20.NS", [14.63, 14.58, 14.52, 12352.75], "INDEX")


def test_an_index_is_no_price_for_a_fund():
    assert pick_price(NV20) == (None, None, None)


def test_an_index_asked_for_by_its_own_name_stays():
    assert pick_price(_chart("^NSEI", [24000.0, 24100.0], "INDEX"))[0] == 24100.0


@pytest.mark.parametrize("name", ["live-quote", "quote", "quotes"])
def test_no_price_route_gives_the_index(name, monkeypatch):
    mod, asked = _load(name), []
    get = _yahoo({"NV20.NS": NV20, "NV20.BO": _chart("NV20.BO", [0.0], "INDEX")}, asked)
    if name == "quotes":
        monkeypatch.setattr(mod.urllib.request, "urlopen", lambda req, timeout=None: io.BytesIO(get(req.full_url)))
    else:
        monkeypatch.setattr(mod, "yahoo_get", lambda u, h, t: get(u))
    got = (mod.fetch_yahoo_one if name == "live-quote" else mod.fetch_one)("NV20")
    assert asked and not (isinstance(got, dict) and got.get("price"))


def test_the_look_back_takes_no_minute_of_an_index():
    r = _chart("NV20.NS", [12350.0, 12351.0], "INDEX", dataGranularity="1m")
    assert _order_lookback.parse_minutes(r) == _order_lookback.NO_MINUTES


def _history(monkeypatch, answers, symbol, interval):
    mod, asked = _load("history"), []
    get = _yahoo(answers, asked)
    monkeypatch.setattr(mod.urllib.request, "urlopen", lambda req, timeout=None: io.BytesIO(get(req.full_url)))
    return mod.fetch_yahoo(symbol, "1mo", interval), asked


def test_the_chart_of_the_fund_ends_before_the_index(monkeypatch):
    got, _ = _history(monkeypatch, {"NV20.NS": NV20}, "NV20", "1d")
    assert [b["c"] for b in got["ohlc"]] == [1463, 1458, 1452]


def test_no_day_chart_out_of_index_points(monkeypatch):
    got, _ = _history(monkeypatch, {"NV20.NS": _chart("NV20.NS", [12350.0, 12351.0], "INDEX")}, "NV20", "5m")
    assert got == {"error": "no_data"}


def test_the_index_itself_keeps_its_chart(monkeypatch):
    got, asked = _history(monkeypatch, {"^NSEI": _chart("^NSEI", [100.0, 24100.0], "INDEX")}, "^NSEI", "5m")
    assert len(got["ohlc"]) == 2 and set(asked) == {"^NSEI"}


def test_the_chart_of_a_small_share_is_its_own(monkeypatch):
    two = {"RAJPUTANA-SM.NS": _chart("RAJPUTANA-SM.NS", [210.0]), "RAJPUTANA.BO": _chart("RAJPUTANA.BO", [29.5, 29.5])}
    got, _ = _history(monkeypatch, two, "RAJPUTANA", "1d")
    assert got["ticker"] == "RAJPUTANA-SM.NS" and [b["c"] for b in got["ohlc"]] == [21000]


def test_a_normal_share_is_asked_once_and_a_bse_one_is_still_found(monkeypatch):
    got, asked = _history(monkeypatch, {"TCS.NS": _chart("TCS.NS", [3000.0, 3010.0])}, "TCS", "1d")
    assert asked == ["TCS.NS"] and got["ticker"] == "TCS.NS"
    got, _ = _history(monkeypatch, {"BOSCHLTD.BO": _chart("BOSCHLTD.BO", [2900.0, 2901.0])}, "BOSCHLTD", "1d")
    assert got["ticker"] == "BOSCHLTD.BO"


@pytest.mark.parametrize("ticker, price, stays", [
    ("RAJPUTANA.BO", 29.5, False),       # another company
    ("RAJPUTANA.BO", 212.0, True),       # the same one, a moment without NSE
    ("RAJPUTANA-SM.NS", 29.5, True),     # NSE itself: a split nobody told us about
])
def test_a_bse_price_far_from_the_nse_close_is_taken_out(monkeypatch, ticker, price, stays):
    monkeypatch.setattr(_prev_close, "eod_prev_closes", lambda q: {"RAJPUTANA": 210.8})
    quotes = {"RAJPUTANA": {"ticker": ticker, "price": price, "ts_ms": T * 1000}, "TCS": None}
    _prev_close.apply_eod_prev(quotes)
    assert ("RAJPUTANA" in quotes) is stays and "TCS" in quotes
