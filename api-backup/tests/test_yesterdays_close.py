"""The move of the day needs the close of the day before. An older close is not
it: without the right one a share has a price and no move."""

import pathlib
import sys

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "handlers"))

import _prev_close  # noqa: E402
import _price_source as source  # noqa: E402

DAY = 86400
NOW = 1766979000


def _chart(closes, **meta):
    stamps = [NOW - DAY * (len(closes) - 1 - i) for i in range(len(closes))]
    return {"meta": {"currency": "INR", "regularMarketPrice": closes[-1], "regularMarketTime": NOW, **meta},
            "timestamp": stamps, "indicators": {"quote": [{"close": closes}]}}


def _quote(closes, **meta):
    return source._quote_of(_chart(closes, **meta), "TCS.NS")[0]


def test_the_close_before_the_whole_chart_is_not_yesterdays():
    q = _quote([None, None, None, None, 110.0], chartPreviousClose=80.0)
    assert (q["price"], q["prev_close"], q["change_pct"]) == (110.0, 0.0, 0.0)


def test_a_missing_day_in_between_is_not_skipped():
    assert _quote([90.0, 95.0, 100.0, None, 110.0], chartPreviousClose=80.0)["prev_close"] == 0.0


def test_yesterdays_close_still_counts():
    q = _quote([90.0, 95.0, 100.0, 105.0, 110.0], chartPreviousClose=80.0)
    assert q["prev_close"] == 105.0 and q["change_pct"] == pytest.approx(110 / 105 - 1)
    assert _quote([None, None, None, None, 110.0], regularMarketPreviousClose=105.0)["prev_close"] == 105.0


def test_the_exchange_fills_the_gap(monkeypatch):
    q = _quote([None, None, None, None, 110.0], chartPreviousClose=80.0)
    key = _prev_close._key("TCS", q["ts_ms"])
    monkeypatch.setattr(_prev_close, "_official", lambda keys: {key: (105.0, _prev_close._ist_date(q["ts_ms"]), None)})
    got = _prev_close.apply_eod_prev({"TCS": q})["TCS"]
    assert got["prev_close"] == 105.0 and got["change_pct"] == pytest.approx(110 / 105 - 1)
