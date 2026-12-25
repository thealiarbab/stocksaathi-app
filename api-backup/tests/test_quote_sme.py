"""NSE SME shares in /api/quote (the refresh button) and /api/quotes: Yahoo has
them as "GOLDSTAR-SM.NS". Same order as live-quote.py."""

import importlib.util
import json
import pathlib
import socket
import sys
import urllib.error

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))


def _load(name):
    spec = importlib.util.spec_from_file_location(name + "_sme", ROOT / "handlers" / (name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _chart(price, kind="EQUITY"):
    return json.dumps({"chart": {"result": [{
        "meta": {"regularMarketPrice": price, "regularMarketTime": 1796700000, "currency": "INR", "instrumentType": kind},
        "timestamp": [1796613600, 1796700000],
        "indicators": {"quote": [{"close": [price - 1, price]}]},
    }]}}).encode()


class _Resp:
    def __init__(self, body):
        self._body = body

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture(params=["quote", "quotes"])
def ask(request, monkeypatch):
    mod = _load(request.param)

    def run(yahoo, symbol="GOLDSTAR"):
        """yahoo: {ticker: bytes or an exception}; anything else is a 404."""
        asked = []

        def answer(url):
            ticker = url.split("/")[-1].split("?")[0]
            asked.append(ticker)
            got = yahoo.get(ticker, urllib.error.HTTPError("u", 404, "x", {}, None))
            if isinstance(got, Exception):
                raise got
            return got
        if request.param == "quote":
            monkeypatch.setattr(mod, "yahoo_get", lambda u, h, t: answer(u))
        else:
            monkeypatch.setattr(mod.urllib.request, "urlopen", lambda req, timeout=None: _Resp(answer(req.full_url)))
        got = mod.fetch_one(symbol)
        return (got.get("price") if isinstance(got, dict) else got), asked
    return run


def test_a_share_that_is_only_there_as_sme(ask):
    assert ask({"GOLDSTAR-SM.NS": _chart(13.2)})[0] == 13.2


def test_the_old_entry_gives_way(ask):
    price, asked = ask({"GOLDSTAR.NS": _chart(9.0, "MUTUALFUND"), "GOLDSTAR-SM.NS": _chart(13.2)})
    assert price == 13.2 and asked == ["GOLDSTAR.NS", "GOLDSTAR-SM.NS"]


def test_the_old_entry_is_the_last_resort_and_never_the_other_exchange(ask):
    price, asked = ask({"GOLDSTAR.NS": _chart(9.0, "MUTUALFUND"), "GOLDSTAR.BO": _chart(5.0)})
    assert price == 9.0 and "GOLDSTAR.BO" not in asked


def test_no_old_price_when_yahoo_did_not_answer(ask):
    price, _ = ask({"GOLDSTAR.NS": _chart(9.0, "MUTUALFUND"), "GOLDSTAR-SM.NS": socket.timeout()})
    assert price in (None, "failed")


def test_a_normal_share_costs_one_request(ask):
    assert ask({"TCS.NS": _chart(2474.9)}, "TCS") == (2474.9, ["TCS.NS"])


def test_a_bse_share_still_has_its_price(ask):
    assert ask({"XYZ.BO": _chart(42.0)}, "XYZ")[0] == 42.0


def test_a_timeout_never_asks_for_the_sme_entry(ask):
    assert "TCS-SM.NS" not in ask({"TCS.NS": socket.timeout()}, "TCS")[1]
