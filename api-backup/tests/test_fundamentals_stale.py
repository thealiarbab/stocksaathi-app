"""/api/fundamentals: when every live source fails, a saved row up to 7 days
old is served (marked stale, never written back) instead of a 502. The daily
refresh (allow_cache=False) still sees the failure.
"""

import importlib.util
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))
_spec = importlib.util.spec_from_file_location("fundamentals_handler", ROOT / "handlers" / "fundamentals.py")
fund = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fund)

ROW = {"market_cap": 1.0e11, "pe_ratio": 20.0, "dividend_yield": 0.01, "source_tiers": ["cache"]}


def _all_fail(monkeypatch, cache_for):
    for name in ("fetch_tickertape", "fetch_v10", "fetch_v7", "fetch_v8_chart"):
        monkeypatch.setattr(fund, name, lambda *a, **k: None)
    writes = []
    monkeypatch.setattr(fund, "write_cache", lambda s, d: writes.append(s))
    monkeypatch.setattr(fund, "read_cache", lambda s, max_age_ms=None: dict(cache_for(max_age_ms)) if cache_for(max_age_ms) else None)
    return writes


def test_stale_row_served_when_all_sources_fail(monkeypatch):
    # Fresh read (default TTL) finds nothing; the 7-day read finds the row.
    writes = _all_fail(monkeypatch, lambda age: ROW if age == fund.STALE_MAX_AGE_MS else None)
    r = fund.fetch_fundamentals("ABC")
    assert r.get("stale") is True and r["source"] == "cache_stale"
    assert r["pe_ratio"] == 20.0
    assert writes == []


def test_no_row_still_502(monkeypatch):
    _all_fail(monkeypatch, lambda age: None)
    assert fund.fetch_fundamentals("ABC") == {"error": "all_sources_failed"}


def test_refresh_cron_sees_failure(monkeypatch):
    _all_fail(monkeypatch, lambda age: ROW)
    assert fund.fetch_fundamentals("ABC", allow_cache=False) == {"error": "all_sources_failed"}


# A symbol Yahoo answers 404 for (on .NS and .BO) and nothing else carries
# has no data: 404 no_data, as /api/history answers. Real failures keep 502.
import io
import urllib.error


def _v8_raises(monkeypatch, exc_for):
    for name in ("fetch_tickertape", "fetch_v10", "fetch_v7"):
        monkeypatch.setattr(fund, name, lambda *a, **k: None)
    monkeypatch.setattr(fund, "write_cache", lambda s, d: None)
    monkeypatch.setattr(fund, "read_cache", lambda s, max_age_ms=None: None)
    calls = []

    def fake_urlopen(req, timeout=None):
        calls.append(req.full_url)
        raise exc_for(req.full_url)
    monkeypatch.setattr(fund.urllib.request, "urlopen", fake_urlopen)
    return calls


def _http(code):
    return lambda url: urllib.error.HTTPError(url, code, "x", {}, io.BytesIO(b""))


def test_yahoo_404_everywhere_is_no_data(monkeypatch):
    calls = _v8_raises(monkeypatch, _http(404))
    assert fund.fetch_fundamentals("ABC-RE") == {"error": "no_data"}
    assert any("ABC-RE.NS" in u for u in calls) and any("ABC-RE.BO" in u for u in calls)


def test_yahoo_5xx_stays_502(monkeypatch):
    _v8_raises(monkeypatch, _http(503))
    assert fund.fetch_fundamentals("ABC") == {"error": "all_sources_failed"}


def test_yahoo_timeout_stays_502(monkeypatch):
    _v8_raises(monkeypatch, lambda url: TimeoutError("timed out"))
    assert fund.fetch_fundamentals("ABC") == {"error": "all_sources_failed"}


def test_one_host_fails_stays_502(monkeypatch):
    _v8_raises(monkeypatch, lambda url: (TimeoutError("t") if "query2" in url else _http(404)(url)))
    assert fund.fetch_fundamentals("ABC") == {"error": "all_sources_failed"}


def test_the_share_price_is_no_profit_per_share(monkeypatch):
    answer = {"quoteSummary": {"result": [{"price": {"regularMarketPrice": {"raw": 250.0}, "currency": "INR"},
                                          "financialData": {"currentPrice": {"raw": 250.0}}, "defaultKeyStatistics": {}}]}}
    got = []

    def crumbed(*a, **k):
        got.append(a)
        return answer
    monkeypatch.setattr(fund, "_yahoo_authed_fetch", crumbed, raising=False)
    r = fund.fetch_v10("ABC.NS")
    assert got and r["price"] == 250.0 and r["eps"] is None
    answer["quoteSummary"]["result"][0]["defaultKeyStatistics"] = {"trailingEps": {"raw": 12.5}}
    assert fund.fetch_v10("ABC.NS")["eps"] == 12.5
