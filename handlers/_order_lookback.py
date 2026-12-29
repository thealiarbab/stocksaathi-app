"""After the close: did the price reach an order AFTER it was placed?

WHY THIS EXISTS
---------------
The minute matcher sees one price a minute. A short touch between two looks,
or a minute in which the feed did not answer, is left to the evening check
(admin_eod_sweep). That one knew only the day's high and low, so an order
placed at 14:00 could fill on a price from 10:00. A real order never does:
it is time stamped and meets only what comes after it.

After the close match-orders.py calls look_back(). It reads the day's minute
prices for the orders placed that day that still wait, and saves the first
price that was the limit or better after the order (limit_order_touches,
migration 2026-12-25d). It fills nothing. The evening check does that, and
never outside NSE's own high and low.

WHAT COUNTS
-----------
 * Only minutes that START at or after the order. The minute the order was
   placed in may hold earlier prices.
 * The minute opened at the limit or better: that opening price. Else the limit.
 * The minute 09:15 never counts: it can start with the opening price, which was
   already fixed in the session before the open, so before an order from 09:10.
   Orders from before 09:10 are not asked for here, they take part in it.
 * A minute without shares traded that only repeats the last price is no trade.
 * A bar that cannot be true (a price of 0, an opening price outside the bar's
   own high and low) is left out.
 * NSE SME shares are at Yahoo as "GOLDSTAR-SM.NS". Plain "GOLDSTAR.NS" is an
   old entry with one bar for the whole day, or is not there at all. Both names
   are asked. Only when both have nothing but whole days, "no minute prices" is
   saved. Every other gap is asked again next minute. Without an answer the
   evening check leaves the order waiting.
 * A share that only BSE has is asked as "SYMBOL.BO". The evening check goes by
   BSE's own list for it.
 * Yahoo writes NSE's closing price into the last bar. For shares without the
   closing auction that is the AVERAGE of 15:00 to 15:30, not a trade (TECHERA,
   24 Dec 2026: last trade 111.50, bar low and close 109.00). An order from
   before 15:00 may use it: somebody traded at that average or better after the
   order. For a later one only what is surely a trade counts. A last bar
   without shares that starts at the price before it has nothing sure.
"""

import concurrent.futures
import json
from datetime import datetime
from urllib.parse import quote as url_quote

from _prev_close import only_at_bse
from _yahoo_price import is_index, yahoo_get

HOSTS = ("https://query1.finance.yahoo.com/v8/finance/chart",
         "https://query2.finance.yahoo.com/v8/finance/chart")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36")

# The closing auction ends at 15:45 (since 7 Dec 2026). The matcher's cron job
# ticks until 16:29, so a share that did not answer is asked again each minute.
START_MIN = 15 * 60 + 50
MAX_SYMBOLS = 80
DEADLINE_S = 25.0
FIRST_MIN = 9 * 60 + 16
LAST_HALF_HOUR = 15 * 60
NO_MINUTES = "no minute prices"


def parse_minutes(result):
    """chart.result[0] -> [(start_ms, open, high, low)] in paise, only minutes
    with a trade, from 09:16. NO_MINUTES = Yahoo says it has only the whole day.
    None = empty, broken or not complete yet, ask again.
    The last bar has a fifth part when it may hold the average of the last half
    hour: (open, high, low) of what is surely a trade, or () for nothing."""
    meta = result.get("meta") or {}
    gran = meta.get("dataGranularity")
    if gran == "1d" or is_index(meta):
        return NO_MINUTES
    stamps = result.get("timestamp") or []
    if gran != "1m" or not stamps:
        return None
    if _minute_of_day(stamps[-1]) < 15 * 60 + 25:
        return None
    q = ((result.get("indicators") or {}).get("quote") or [None])[0] or {}
    cols = [q.get(k) or [] for k in ("open", "high", "low", "close", "volume")]
    out, last, usable = [], set(), False
    for i, t in enumerate(stamps):
        o, h, l, c, v = (col[i] if i < len(col) else None for col in cols)
        if None in (o, h, l, c):
            continue
        o, h, l, c = (int(round(x * 100)) for x in (o, h, l, c))
        if not (0 < l <= o <= h and l <= c <= h):
            last.add(c)  # its closing price may be repeated later, that is no trade
            continue
        usable = True
        repeat = not v and o == h == l == c and c in last
        old_open = not v and o in last
        last = {c}
        if not repeat and _minute_of_day(t) >= FIRST_MIN:
            out.append((int(t) * 1000, o, h, l))
            end = (o, h, l, c, v, old_open)
    if out and _may_be_average(meta, out[-1][0], end[3]):
        o, h, l, c, v, old_open = end
        # The average only moves the close, and high or low along with it.
        # An open that only repeats the price before it can be from before the order.
        sure = () if old_open or (not v and o == h == l == c) else (o, h if h > c else o, l if l < c else o)
        out[-1] += (sure,)
    return out if usable else None


def _may_be_average(meta, start_ms, close):
    if _minute_of_day(start_ms // 1000) < LAST_HALF_HOUR:
        return False
    # A price from after 15:30 comes out of the closing auction, a real trade
    # (24 Dec 2026: 15:38:07 for ten of ten shares with futures, none of the others).
    traded = meta.get("regularMarketTime")
    if traded and _minute_of_day(traded) > 15 * 60 + 30 and _minute_of_day(start_ms // 1000) >= 15 * 60 + 30:
        return False
    price = meta.get("regularMarketPrice")
    return not price or int(round(price * 100)) == close


def first_touch(minutes, side, limit, created_ms):
    """(price, start_ms) of the first minute after the order that reached the
    limit, or None."""
    late = _minute_of_day(created_ms // 1000) >= LAST_HALF_HOUR
    for t, o, h, l, *sure in minutes:
        if t < created_ms:
            continue
        if sure and late:
            if not sure[0]:
                continue
            o, h, l = sure[0]
        if side == "BUY" and l <= limit:
            return min(limit, o), t
        if side == "SELL" and h >= limit:
            return max(limit, o), t
    return None


def _ist():
    from zoneinfo import ZoneInfo
    return ZoneInfo("Asia/Kolkata")


def _minute_of_day(ts):
    d = datetime.fromtimestamp(ts, tz=_ist())
    return d.hour * 60 + d.minute


def fetch_minutes(symbol, day):
    """Same answers as parse_minutes. `day` is a date. An empty answer or a 404
    can be a hiccup: the other name and address are tried, then the next minute
    asks again."""
    if "." in symbol:
        return NO_MINUTES
    p1 = int(datetime(day.year, day.month, day.day, 9, 0, tzinfo=_ist()).timestamp())
    whole_days = 0
    names = (symbol + ".BO",) if only_at_bse(symbol) else (symbol + ".NS", symbol + "-SM.NS")
    for ticker in names:
        for base in HOSTS:
            url = (f"{base}/{url_quote(ticker, safe='.')}?interval=1m"
                   f"&period1={p1}&period2={p1 + 8 * 3600}")
            try:
                data = json.loads(yahoo_get(url, {"User-Agent": UA, "Accept": "application/json"}, 6))
                result = ((data.get("chart") or {}).get("result") or [None])[0]
                minutes = parse_minutes(result) if result else None
            except Exception:
                continue
            if minutes == NO_MINUTES:
                whole_days += 1
                break
            if minutes is not None:
                return minutes
    return NO_MINUTES if whole_days == len(names) else None


def answers(orders, minutes):
    """Rows for admin_save_order_touches. An order whose share gave no answer
    (None) is left out and asked again next minute."""
    rows = []
    for o in orders:
        m = minutes.get(o["symbol"])
        if m is None:
            continue
        known = m != NO_MINUTES
        hit = first_touch(m, o["side"], int(o["limit_paise"]), int(o["created_ms"])) if known else None
        rows.append({"order_id": o["order_id"], "minute_data": known,
                     "touch_paise": hit[0] if hit else None, "touch_ms": hit[1] if hit else None})
    return rows


def look_back(rpc, now, fetch=fetch_minutes):
    """Called by match-orders.py on ticks after the close of a trading day."""
    if now.hour * 60 + now.minute < START_MIN:
        return None
    day = now.date()
    ok, orders = rpc("admin_orders_to_look_back", {"p_date": day.isoformat()})
    if not ok:
        return {"error": str(orders)[:160]}
    if not orders:
        return {"orders": 0}
    symbols = sorted({o["symbol"] for o in orders})
    # Another part of the list each minute, so shares that never answer
    # cannot keep the rest from being asked.
    start = (now.minute * MAX_SYMBOLS) % len(symbols) if len(symbols) > MAX_SYMBOLS else 0
    symbols = (symbols[start:] + symbols[:start])[:MAX_SYMBOLS]
    minutes = {}
    ex = concurrent.futures.ThreadPoolExecutor(max_workers=8)
    try:
        jobs = {ex.submit(fetch, s, day): s for s in symbols}
        done, _ = concurrent.futures.wait(jobs, timeout=DEADLINE_S)
        for f in done:
            try:
                minutes[jobs[f]] = f.result()
            except Exception:
                pass
    finally:
        ex.shutdown(wait=False, cancel_futures=True)
    rows = answers(orders, minutes)
    saved = 0
    if rows:
        ok, saved = rpc("admin_save_order_touches", {"p_date": day.isoformat(), "p_rows": rows})
        if not ok:
            return {"orders": len(orders), "error": str(saved)[:160]}
    return {"orders": len(orders), "saved": saved,
            "touched": sum(1 for r in rows if r["touch_paise"]),
            "no_minute_data": sum(1 for r in rows if not r["minute_data"])}
