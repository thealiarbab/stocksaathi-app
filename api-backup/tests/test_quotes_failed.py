"""/api/quotes names the symbols Yahoo did not answer for.

A miss used to be a bare null whatever the reason, so the browser asked for
every missing symbol again one by one through /api/quote. In a slow-Yahoo
minute that was 19 more calls from one visit, 11-13 s each on the server and
all dropped by the browser's 7 s limit (8 Dec 2026). "No such symbol" is
still asked again; "did not answer" is listed in `failed` and left alone.
"""

import importlib.util
import json
import pathlib
import socket
import sys
import types
import urllib.error

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))
_spec = importlib.util.spec_from_file_location("quotes_handler", ROOT / "handlers" / "quotes.py")
quotes = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(quotes)

GOOD = json.dumps({"chart": {"result": [{
    "meta": {"regularMarketPrice": 100.0, "regularMarketTime": 1796700000, "currency": "INR"},
    "timestamp": [1796613600, 1796700000],
    "indicators": {"quote": [{"close": [98.0, 100.0]}]},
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


def _http(code):
    return urllib.error.HTTPError("u", code, "x", {}, None)


def _yahoo(monkeypatch, answer):
    """answer(url) -> bytes, or raises."""
    def _open(req, timeout=None):
        return _Resp(answer(req.full_url))
    monkeypatch.setattr(quotes.urllib.request, "urlopen", _open)


def _raise(exc):
    def _answer(url):
        raise exc
    return _answer


def test_no_such_symbol_is_not_a_failure(monkeypatch):
    _yahoo(monkeypatch, _raise(_http(404)))
    assert quotes.fetch_one("NOSUCH") is None


def test_timeout_is_a_failure(monkeypatch):
    _yahoo(monkeypatch, _raise(socket.timeout()))
    assert quotes.fetch_one("RELIANCE") == quotes.FAILED


def test_429_or_5xx_is_a_failure(monkeypatch):
    for code in (429, 500, 503):
        _yahoo(monkeypatch, _raise(_http(code)))
        assert quotes.fetch_one("RELIANCE") == quotes.FAILED


def test_a_price_from_the_second_listing_only_when_nse_has_none(monkeypatch):
    def _answer(url):
        if ".NS" in url:
            raise nse
        return GOOD
    _yahoo(monkeypatch, _answer)
    nse = _http(404)
    assert quotes.fetch_one("BSEONLY")["price"] > 0
    nse = socket.timeout()   # says nothing about the share: no price of the other exchange
    assert quotes.fetch_one("NSESHARE") == quotes.FAILED


def _get(monkeypatch, symbols):
    out = {}
    monkeypatch.setattr(quotes, "apply_eod_prev", lambda q: q)
    stub = types.SimpleNamespace(path=f"/api/quotes?symbols={symbols}",
                                 _json=lambda code, body: out.update(code=code, body=body))
    quotes.handler.do_GET(stub)
    return out


def test_response_lists_only_the_symbols_yahoo_did_not_answer_for(monkeypatch):
    def _answer(url):
        if "SLOW" in url:
            raise socket.timeout()
        if "NOSUCH" in url:
            raise _http(404)
        return GOOD
    _yahoo(monkeypatch, _answer)
    out = _get(monkeypatch, "GOOD,SLOW,NOSUCH")
    assert out["code"] == 200
    body = out["body"]
    assert body["failed"] == ["SLOW"]
    assert body["quotes"]["SLOW"] is None and body["quotes"]["NOSUCH"] is None
    assert body["quotes"]["GOOD"]["price"] > 0
    assert body["hits"] == 1 and body["total"] == 3
