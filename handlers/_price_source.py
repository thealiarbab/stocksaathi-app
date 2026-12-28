"""The one place that asks Yahoo about a share.

WHY THIS EXISTS

Until 28 December 2026 the price, the refresh button, the lists and the chart
each had their own copy of these rules, and a repair in one missed the others:
only one of them refused a price in another currency. From 4 November to 24
December students bought the fund NV20 at the points of an index.

Every answer goes through the same three questions:
 1. Under which name does Yahoo have this share? (ask)
 2. Is the answer about a share or fund, in rupees? (_quote_of, pick_price)
 3. Does it fit the exchange's own last close? (_prev_close.apply_eod_prev)
"""

import json
import socket
import time
import urllib.error
from datetime import datetime, timedelta, timezone
from urllib.parse import quote as url_quote

from _yahoo_price import pick_price, yahoo_get

HOSTS = (
    "https://query1.finance.yahoo.com/v8/finance/chart",
    "https://query2.finance.yahoo.com/v8/finance/chart",
)
HEADERS = {
    "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                   "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"),
    "Accept": "application/json,text/plain,*/*",
    "Accept-Language": "en-US,en;q=0.9",
}

# All Yahoo work for one share shares this limit: the browser drops the answer
# after 7 s (FETCH_TIMEOUT_MS in js/data/marketData.js).
DEADLINE_S = 5.0

# {symbol: (ticker, day)}, per instance: where Yahoo has a share that is not
# under ".NS". "-SM.NS" is then asked alone for the rest of the day. ".BO" only
# means "no -SM.NS here": ".NS" is still asked first every time, because one
# false 404 must not put an NSE share on the other exchange's prices.
_OTHER_TICKER = {}
_SM_MAX_AGE_MS = 7 * 24 * 3600 * 1000


def _timed_out(e):
    return isinstance(e, (socket.timeout, TimeoutError)) or isinstance(getattr(e, "reason", None), (socket.timeout, TimeoutError))


def ask(symbol, query, parse, get=None, try_s=None, learn=None):
    """(answer, ticker, host, failed) for a share under its own name.

    The order is NSE, then NSE's small companies ("GOLDSTAR-SM.NS"), then BSE.
    The next name is asked only after Yahoo itself said, on both addresses,
    that it has nothing under the one before. A timeout says nothing: the same
    letters can be another company at BSE (RAJPUTANA), and for the same company
    BSE's price is a different one. No answer is better than either.

    parse(result, ticker) -> (answer or None, last_resort). A last resort is
    Yahoo's old entry marked MUTUALFUND: used only when there is no
    "-SM.NS", and never when a request failed.
    failed: a timeout, 429 or 5xx, so "nothing found" may not be true.
    learn(answer): may this name be remembered for today? Without it the
    remembered one is not used either: a chart starts at ".NS", which goes back
    further than "-SM.NS".
    """
    get = get or yahoo_get
    own = "." in symbol or symbol.startswith("^")
    ns, sm, bo = f"{symbol}.NS", f"{symbol}-SM.NS", f"{symbol}.BO"
    today = int(time.time() // 86400)  # a share can move from SME to the main list
    known, day = _OTHER_TICKER.get(symbol, (None, 0))
    known = known if learn and day == today else None
    tickers = [symbol] if own else [sm] if known == sm else [ns, bo] if known == bo else [ns, sm, bo]
    all_no = len(HOSTS)
    said_no = dict.fromkeys(tickers, 0)
    old, failed = None, False
    t0 = time.monotonic()
    for ticker in tickers:
        if not own and ticker == sm and known != sm and not (old or said_no[ns] == all_no):
            continue
        if not own and ticker == bo:
            if old:
                break  # it has a price at NSE, so never the other exchange's
            if known != bo and (said_no[ns] < all_no or said_no[sm] < all_no):
                continue
        for base in HOSTS:
            left = DEADLINE_S - (time.monotonic() - t0)
            if left < 0.5:
                return None, None, None, True
            try:
                raw = get(f"{base}/{url_quote(ticker, safe='.')}?{query}", dict(HEADERS), min(left, try_s or left))
                result = ((json.loads(raw).get("chart") or {}).get("result") or [None])[0]
                answer, last_resort = parse(result, ticker) if result else (None, False)
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    said_no[ticker] += 1
                else:
                    failed = True
                continue
            except Exception as e:
                failed = True
                if _timed_out(e):
                    break  # not again at the other address: that doubled the wait
                continue
            if answer is None:
                said_no[ticker] += 1
                continue
            host = base.split("//")[1].split("/")[0]
            if last_resort and ticker == ns:
                old = (answer, ticker, host)
                break
            if learn and not own and known is None and learn(answer) and (old or said_no[ns] == all_no):
                if ticker == sm or (ticker == bo and said_no[sm] == all_no):
                    _OTHER_TICKER[symbol] = (ticker, today)
            return answer, ticker, host, False
    if learn:
        _OTHER_TICKER.pop(symbol, None)
    if old and not failed:
        return (*old, False)
    return None, None, None, failed


_IST = timezone(timedelta(hours=5, minutes=30))


def _day_open(result, ts):
    """The opening price of the day this price is from, or None. Compared with
    NSE's own files of 24 and 28 December 2026: the same for 82 of 82."""
    day = datetime.fromtimestamp(ts, tz=_IST).date()
    bars = ((result.get("indicators") or {}).get("quote") or [None])[0] or {}
    for t, o, h, l in zip(result.get("timestamp") or [], *(bars.get(k) or [] for k in ("open", "high", "low"))):
        if t and datetime.fromtimestamp(t, tz=_IST).date() == day:
            return float(o) if o and h and l and l - 0.005 <= o <= h + 0.005 else None
    return None


def _close_before(result, price_ts):
    """The close of the session before the price's, out of the chart, or None.
    An empty bar in between means that close is missing: an older one is not it,
    and neither is chartPreviousClose, the close before the whole chart."""
    stamps = result.get("timestamp") or []
    closes = (((result.get("indicators") or {}).get("quote") or [None])[0] or {}).get("close") or []
    bars = [(t, c) for t, c in zip(stamps, closes) if t]
    day = lambda t: (t + 19800) // 86400  # noqa: E731  the day in India
    before = [c for t, c in bars if not price_ts or day(t) < day(price_ts)]
    if not price_ts:
        while before and before[-1] is None:
            before.pop()
        before = before[:-1]
    return before[-1] if before else None


def _quote_of(result, ticker):
    """A price out of a daily chart, or None. Only rupees, never an index."""
    meta = result.get("meta") or {}
    if (meta.get("currency") or "INR") != "INR":
        return None, False
    price, picked_ts, _ = pick_price(result)
    if price is None or not price > 0:
        return None, False
    last_resort = meta.get("instrumentType") == "MUTUALFUND"
    exchange = meta.get("exchangeName") or ""
    if picked_ts is not None and picked_ts != (meta.get("regularMarketTime") or 0):
        meta = {}  # every other field is as old as its price
    if not picked_ts:
        # No time: that of the last bar with a price, else 0. Never "now":
        # orders fill only on a price from after them, and with 0 the matcher
        # and the database both refuse.
        bars = ((result.get("indicators") or {}).get("quote") or [None])[0] or {}
        picked_ts = max((t for t, c in zip(result.get("timestamp") or [], bars.get("close") or [])
                         if t and c is not None), default=0)
    # Yahoo leaves these fields out for our addresses at times. The exchange's
    # own close replaces this one anyway wherever we have it. 0: not known, and
    # then the pages show no move of the day.
    prev = float(meta.get("regularMarketPreviousClose") or meta.get("previousClose")
                 or _close_before(result, picked_ts) or 0)
    return {
        "ticker": ticker,
        "price": price,
        "prev_close": prev,
        "change_pct": (price - prev) / prev if prev else 0.0,
        "day_high": float(meta.get("regularMarketDayHigh") or price),
        "day_low": float(meta.get("regularMarketDayLow") or price),
        "day_open": _day_open(result, picked_ts),
        "volume": int(meta.get("regularMarketVolume") or 0),
        "ts_ms": int(picked_ts) * 1000,
        "currency": "INR",
        "exchange": exchange,
        "source": "yahoo",
    }, last_resort


def yahoo_quote(symbol, get=None, try_s=None):
    """(quote or None, failed). Not compared with the exchange yet: every caller
    gives its quotes to _prev_close.apply_eod_prev."""
    quote, _, host, failed = ask(
        symbol, "interval=1d&range=5d", _quote_of, get, try_s,
        # An SME entry without a price for days may be what is left of a share
        # that moved to the main list: ".NS" is asked again then.
        learn=lambda q: not q["ticker"].endswith("-SM.NS") or q["ts_ms"] > time.time() * 1000 - _SM_MAX_AGE_MS)
    return ({"symbol": symbol, **quote, "host": host} if quote else None), failed
