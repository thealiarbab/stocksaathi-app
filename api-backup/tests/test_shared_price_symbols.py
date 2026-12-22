"""Only Indian listings in rupees are saved as shared prices and ratios.

/api/live-quote and /api/fundamentals are open to everyone and save what they
fetch for every student; orders are priced from the saved quote. So a ticker
from another market, or an answer in another currency, is never asked for or
never saved. BSE symbols (.BO) keep working.
"""

import importlib.util
import json
import pathlib
import sys

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))


def _load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_") + "_symbols", ROOT / "handlers" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


live = _load("live-quote")
fund = _load("fundamentals")


def _chart(currency):
    return json.dumps({"chart": {"result": [{
        "meta": {"regularMarketPrice": 100.0, "regularMarketTime": 1796700000, "currency": currency},
        "timestamp": [1796613600, 1796700000],
        "indicators": {"quote": [{"close": [98.0, 100.0]}]},
    }]}}).encode()


class _Req:
    """Just enough of a request for do_GET."""

    def __init__(self, path):
        self.path, self.sent = path, None

    def _json(self, code, obj, **_):
        self.sent = (code, obj)


@pytest.mark.parametrize("sym,ok", [
    ("TCS", True), ("M&M", True), ("BAJAJ-AUTO", True), ("BMW.BO", True), ("500325.BO", True),
    ("VOD.L", False), ("7203.T", False), ("BRK.B", False), ("TCS.NS", False), ("X.BO.L", False), ("<x>", False),
])
def test_live_quote_asks_for_indian_symbols_only(monkeypatch, sym, ok):
    asked = []
    monkeypatch.setattr(live, "read_cache", lambda *a, **k: {})
    monkeypatch.setattr(live, "write_cache", lambda rows: None)
    monkeypatch.setattr(live, "fetch_yahoo_batch", lambda s, timeout_s=None: asked.extend(s) or {})
    r = _Req("/api/live-quote?nocache=1&symbols=" + sym.replace("&", "%26"))
    live.handler.do_GET(r)
    assert (asked == [sym]) is ok
    assert r.sent[0] == (200 if ok else 400)


@pytest.mark.parametrize("currency,ok", [("INR", True), ("USD", False), ("GBp", False)])
def test_live_quote_keeps_rupee_prices_only(monkeypatch, currency, ok):
    monkeypatch.setattr(live, "yahoo_get", lambda *a, **k: _chart(currency))
    assert (live.fetch_yahoo_one("TCS") is not None) is ok


@pytest.mark.parametrize("sym,ok", [("TCS", True), ("BMW.BO", True), ("VOD.L", False), ("BRK.B", False)])
def test_fundamentals_symbols(monkeypatch, sym, ok):
    asked = []
    monkeypatch.setattr(fund, "fetch_fundamentals", lambda s, **k: asked.append((s, k)) or {"symbol": s})
    r = _Req(f"/api/fundamentals?symbol={sym}&nocache=1")
    fund.handler.do_GET(r)
    assert asked == ([(sym, {})] if ok else [])   # a visitor cannot skip the saved copy
    assert r.sent[0] == (200 if ok else 400)


@pytest.mark.parametrize("currency,ok", [("INR", True), ("USD", False)])
def test_fundamentals_saves_rupee_figures_only(monkeypatch, currency, ok):
    saved = []
    monkeypatch.setattr(fund, "read_cache", lambda *a, **k: None)
    monkeypatch.setattr(fund, "fetch_tickertape", lambda s: None)
    monkeypatch.setattr(fund, "fetch_v10", lambda t: None)
    monkeypatch.setattr(fund, "fetch_v7", lambda t: None)
    monkeypatch.setattr(fund, "fetch_v8_chart", lambda t, s=None: {"currency": currency, "source_tiers": ["yahoo_v8_chart"]})
    monkeypatch.setattr(fund, "write_cache", lambda s, r: saved.append(s))
    fund.fetch_fundamentals("TCS")
    assert (saved == ["TCS"]) is ok
