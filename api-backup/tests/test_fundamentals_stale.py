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
