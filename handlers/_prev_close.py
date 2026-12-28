"""Previous close from the exchange's own end-of-day file.

WHY THIS EXISTS

Yahoo's 5-day chart sometimes leaves a whole session's bar empty (close =
None) and, for our IPs, omits meta.regularMarketPreviousClose. The fallback
then walks back to the last non-null bar, which is TWO sessions old. Measured
13 Oct 2026: the 12 Oct bar was null for 63MOONS, TCS and most of the market,
so 1,541 of 1,994 cached quotes carried Friday's close as "previous close" and
every "today %" was a two-day move (63MOONS +18.0% instead of +9.8%).

nse_eod_prices is ingested nightly from NSE's bhavcopy, so its latest row dated
before the price's own session is the official previous close. Yahoo's value
is only used when NSE has no row.

That answer is fixed for a whole session, so it is memoised per instance. On
16 Oct 2026 this lookup ran on every quote request (~26k Supabase calls a day)
while the org was over its egress quota. Entries expire so a bhavcopy ingested
late in the morning still replaces an older close within the TTL.

THE MORNING OF A SPLIT OR BONUS (settle)

Until the first trade of that day the price source still sends the last close,
sometimes for the old share and sometimes already divided. Neither is handed
on: the price is NSE's own close of the last session, divided by the factor of
the event, as the exchange's adjusted base price is. The quote then carries
size_day, the day whose share size it is in, so the page need not guess.
"""

import json
import math
import os
import threading
import time
import urllib.parse
from datetime import datetime, timedelta, timezone

import _share_events as ev
import _supa_http

_IST = timezone(timedelta(hours=5, minutes=30))
# An NSE row further back than this from the price's session is not "the
# previous close" (suspension, long holiday gap in our data): keep Yahoo's.
_MAX_GAP_DAYS = 7

# (symbol, session_date) -> (prev_close_rupees or None, expires_monotonic). The
# close is in the share size of session_date.
_MEMO = {}
_MEMO_LOCK = threading.Lock()
_HIT_TTL_S = 30 * 60
_MISS_TTL_S = 10 * 60
_MEMO_MAX = 20000


def _ist_date(ts_ms):
    ms = ts_ms or int(time.time() * 1000)
    return datetime.fromtimestamp(ms / 1000, tz=_IST).date()


def eod_prev_closes(quotes, timeout=2.5):
    """{symbol: prev_close_rupees} for quotes = {symbol: {"ts_ms": ...}}.

    At most one REST call, and none when every symbol is memoised. Returns {}
    on any failure, so callers keep their own value.
    """
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
           or os.environ.get("SUPABASE_ANON_KEY", "").strip())
    syms = [s for s in quotes if s and not s.startswith("MF_")]
    if not url or not key or not syms:
        return {}
    session = {s: _ist_date((quotes[s] or {}).get("ts_ms")) for s in syms}

    out = {}
    now = time.monotonic()
    with _MEMO_LOCK:
        for s in list(syms):
            hit = _MEMO.get((s, session[s]))
            if hit and hit[1] > now:
                if hit[0] is not None:
                    out[s] = hit[0]
                syms.remove(s)
    if not syms:
        return out

    newest = max(session[s] for s in syms)
    oldest = min(session[s] for s in syms) - timedelta(days=_MAX_GAP_DAYS + 3)
    inlist = ",".join('"%s"' % s.replace('"', "") for s in syms)
    q = ("/rest/v1/nse_eod_prices?select=symbol,trade_date,close_paise"
         "&symbol=in.(" + urllib.parse.quote(inlist, safe=",") + ")"
         "&trade_date=gte." + oldest.isoformat() +
         "&trade_date=lt." + newest.isoformat() +
         "&order=trade_date.desc&limit=" + str(len(syms) * 12))
    try:
        status, body = _supa_http.request("GET", q, headers={
            "apikey": key, "Authorization": "Bearer " + key}, timeout=timeout)
        if status != 200:
            return out
        rows = json.loads(body)
    except Exception:
        return out
    fetched = {}
    for row in rows if isinstance(rows, list) else []:
        s = row.get("symbol")
        if s not in syms or s in fetched:
            continue
        try:
            d = datetime.strptime(row["trade_date"], "%Y-%m-%d").date()
        except Exception:
            continue
        # Rows are newest-first: the first one before this quote's session wins.
        if d >= session[s] or (session[s] - d).days > _MAX_GAP_DAYS:
            continue
        cp = row.get("close_paise") or 0
        if cp > 0:
            fetched[s] = ev.divided(cp, ev.factor(s, d.isoformat(), session[s].isoformat())) / 100.0
    # A truncated result (limit hit) could hide a symbol's row: only memoise
    # "no NSE row" when the reply was complete.
    complete = isinstance(rows, list) and len(rows) < len(syms) * 12
    now = time.monotonic()
    with _MEMO_LOCK:
        if len(_MEMO) > _MEMO_MAX:
            _MEMO.clear()
        for s in syms:
            if s in fetched:
                _MEMO[(s, session[s])] = (fetched[s], now + _HIT_TTL_S)
            elif complete:
                _MEMO[(s, session[s])] = (None, now + _MISS_TTL_S)
    out.update(fetched)
    return out


def apply_eod_prev(quotes):
    """Overwrite prev_close / change_pct in place on fetched quote dicts."""
    live = {s: q for s, q in quotes.items() if q and q.get("price")}
    prevs = eod_prev_closes(live)
    for s, prev in prevs.items():
        q = live[s]
        q["prev_close"] = prev
        q["change_pct"] = (q["price"] - prev) / prev if prev else 0.0
    return settle(quotes)


# ---------------------------------------------------------------------------
# The morning of a split or bonus
# ---------------------------------------------------------------------------

_BASE_GAP_DAYS = 60          # a share can stand still for weeks before its event
_ROWS = {}                   # (symbol, day before which) -> (rows newest first, expires)
_DONE = {}                   # (symbol, ex-date) -> (has the database changed it, expires)
_NOT_DONE_TTL_S = 5


def _rest(path, timeout=2.5):
    """Rows of one REST read, or None when it failed."""
    url = os.environ.get("SUPABASE_URL", "").strip()
    key = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
           or os.environ.get("SUPABASE_ANON_KEY", "").strip())
    if not url or not key:
        return None
    try:
        status, body = _supa_http.request("GET", path, headers={
            "apikey": key, "Authorization": "Bearer " + key}, timeout=timeout)
        rows = json.loads(body) if status == 200 else None
        return rows if isinstance(rows, list) else None
    except Exception:
        return None


def _in(symbols):
    return "in.(" + urllib.parse.quote(",".join('"%s"' % s for s in sorted(symbols)), safe=",") + ")"


def _newest_rows(symbols, before):
    """{symbol: its last two NSE days before that date, newest first}."""
    now, out, ask = time.monotonic(), {}, []
    with _MEMO_LOCK:
        for s in symbols:
            hit = _ROWS.get((s, before))
            if hit and hit[1] > now:
                out[s] = hit[0]
            else:
                ask.append(s)
    # One read for each share: it has a split about once in years, and one
    # shared read could be cut off in the middle.
    for s in ask:
        got = _rest("/rest/v1/nse_eod_prices?select=symbol,trade_date,close_paise,high_paise,low_paise,volume"
                    "&symbol=" + _in([s]) + "&close_paise=gt.0"
                    "&trade_date=lt." + before +
                    "&trade_date=gte." + ev.day_of(ev.at(before, 0) - _BASE_GAP_DAYS * ev.DAY) +
                    "&order=trade_date.desc&limit=2")
        if got is None:
            break                  # no answer: the others would only wait as long again
        rows = sorted((r for r in got if r.get("symbol") == s and r.get("trade_date", "") < before
                       and (r.get("close_paise") or 0) > 0), key=lambda r: r["trade_date"], reverse=True)[:2]
        with _MEMO_LOCK:
            if len(_ROWS) > 2000:
                _ROWS.clear()
            _ROWS[(s, before)] = (rows, now + (_HIT_TTL_S if rows else _MISS_TTL_S))
        out[s] = rows
    return out


def split_done(symbol, day):
    """Has the database changed the shares, orders and saved price for this event?"""
    now = time.monotonic()
    hit = _DONE.get((symbol, day))
    if hit and hit[1] > now:
        return hit[0]
    got = _rest("/rest/v1/share_events?select=symbol,orders_done_at&symbol=" + _in([symbol]) + "&ex_date=eq." + day)
    done = bool(got and got[0].get("orders_done_at"))
    _DONE[(symbol, day)] = (done, math.inf if done else now + _NOT_DONE_TTL_S)
    return done


def _saved_row(symbol, day, now):
    """The saved price from before the event, when it is in the size of now: until
    09:13 as it was, later once the database has divided it."""
    if now >= ev.turns(day) and not split_done(symbol, day):
        return None
    key, clock = (symbol, day, now >= ev.turns(day)), time.monotonic()
    hit = _DONE.get(key)
    if hit and hit[1] > clock:
        return hit[0]
    got = _rest("/rest/v1/quote_cache?select=price_paise,prev_close_paise,day_high_paise,day_low_paise,volume,ts_ms"
                "&symbol=" + _in([symbol]) + "&ts_ms=lt." + str(ev.at(day, 0)))
    row = got[0] if got else None
    row = row if row and (row.get("price_paise") or 0) > 0 and (row.get("ts_ms") or 0) > 0 else None
    _DONE[key] = (row, clock + _NOT_DONE_TTL_S)
    return row


def _halfway(step, by):
    """A price step of 1 or of the factor? 1, by, or None when it is neither for sure."""
    one, other = abs(step), abs(step - math.log(by))
    return 1 if one < other / 2 else by if other < one / 2 else None


def _follows(symbol, r, saved, size, day):
    """Is the saved price from a later session than this NSE close, and in the size of
    now? One saved in the new size before the event has been divided a second time."""
    step = math.log(r["close_paise"] / saved["price_paise"]) - math.log(ev.factor(symbol, r["trade_date"], size))
    return (ev.day_of(saved["ts_ms"]) > r["trade_date"]
            and abs(step) < abs(math.log(ev.factor(symbol, r["trade_date"], day))) / 2)


def _base(symbol, rows, q, now, day=None):
    """The last close in the share size of now, as a quote, or None.
    day: the event it is brought over, or the next one before 09:13. Until a trade
    of that day there is no move."""
    size, ts = ev.size_day(now), (q or {}).get("ts_ms") or 0
    r = rows[0] if rows else None
    seen = ev.day_of(ts) if ts else ""
    # The source has seen a later session than NSE's list has: that list is behind.
    behind = bool(day and r and r["trade_date"] < seen < day)
    # Unless the source agrees which session was the last one, the saved price can be newer.
    if day and (not r or seen != r["trade_date"] < day):
        saved = _saved_row(symbol, day, now)
        if saved and (not r or _follows(symbol, r, saved, size, day)):
            px = prev = saved["price_paise"] / 100.0
            if now < ev.turns(day) and (saved.get("prev_close_paise") or 0) > 0:
                prev = saved["prev_close_paise"] / 100.0
            return _quote(symbol, px, prev, saved.get("day_high_paise"), saved.get("day_low_paise"), 1,
                          saved.get("volume"), saved["ts_ms"], size)
    if behind:
        by = ev.factor(symbol, r["trade_date"], size)
        in_new = _halfway(math.log(r["close_paise"] / 100.0 / q["price"]), by)
        if not in_new:
            return None
        px = ev.divided(q["price"] * 100, by / in_new) / 100.0
        return _quote(symbol, px, px, None, None, 1, q.get("volume"), ts, size)
    if not r:
        return None
    by = ev.factor(symbol, r["trade_date"], size)
    px = prev = ev.divided(r["close_paise"], by) / 100.0
    if by == 1 and len(rows) > 1:
        prev = ev.divided(rows[1]["close_paise"], ev.factor(symbol, rows[1]["trade_date"], size)) / 100.0
    return _quote(symbol, px, prev, r.get("high_paise"), r.get("low_paise"), by, r.get("volume"),
                  ev.at(r["trade_date"], 15 * 60 + 30), size)


def _quote(symbol, px, prev, high, low, by, volume, ts, size):
    return {
        "symbol": symbol, "price": px, "prev_close": prev, "change_pct": (px - prev) / prev,
        "day_high": max(px, ev.divided(high, by) / 100.0) if high else px,
        "day_low": min(px, ev.divided(low, by) / 100.0) if low else px,
        "volume": int(round((volume or 0) * by)), "ts_ms": ts, "currency": "INR",
        "source": "nse_eod", "size_day": size,
    }


def _changed_early(q, rows, symbol, day, now):
    """Before 09:13: has the source divided its close already? None: cannot be told."""
    ts = q.get("ts_ms") or 0
    if ts >= ev.at(day, 0):
        return True                # the call auction of the morning, in the new size
    last = ev.day_of(ts)
    close = rows[0]["close_paise"] if rows and rows[0]["trade_date"] == last else None
    if not close and last < ev.day_of(now):
        saved = _saved_row(symbol, day, now)      # NSE's list is behind
        close = saved["price_paise"] if saved and ev.day_of(saved["ts_ms"]) == last else None
    if not close:
        return None
    step = math.log(close / 100.0 / q["price"])
    return abs(step - math.log(ev.factor(symbol, last, day))) < abs(step)


def size_unsure(q, now_ms=None):
    """A price of a share about to split that may be in the new size already: a close
    from an earlier day, or the call auction of the morning itself. Not to be saved:
    at 09:14 the database divides what is there."""
    now, ts = now_ms or int(time.time() * 1000), q.get("ts_ms") or 0
    old = ev.day_of(ts) < ev.day_of(now)
    return not q.get("size_day") and any(
        now < ev.turns(d) and (old or ts >= ev.at(d, 0)) for d, _ in ev.near(q["symbol"], now))


def settle(quotes, now_ms=None):
    """Bring the shares with a split or bonus near now to one size, in place.

    quotes: {symbol: quote or None}. No read at all for other shares. A quote
    whose size is certain afterwards carries size_day; on the morning itself
    split_done says whether the database has changed the shares and orders.
    """
    now = now_ms or int(time.time() * 1000)
    todo = {s: ev.near(s, now) for s in quotes}
    todo = {s: e for s, e in todo.items() if e}
    if not todo:
        return quotes
    rows = _newest_rows(list(todo), ev.day_of(now + ev.DAY))
    for s, near in todo.items():
        q = quotes[s] if quotes[s] and quotes[s].get("price") else None
        ts = (q.get("ts_ms") or 0) if q else 0
        past = [d for d, _ in near if ev.turns(d) <= now]
        if past and ts < ev.opens(past[-1]):
            day = past[-1]
            base = _base(s, rows.get(s), q, now, day)
            if base:
                base["split_done"] = split_done(s, day)
                quotes[s] = {**(q or {}), **base}
        elif past and ev.day_of(ts) in past:
            # Traded on the day of the event: the close before it, divided.
            prev = eod_prev_closes({s: q}).get(s)
            if prev:
                q.update(prev_close=prev, change_pct=(q["price"] - prev) / prev, size_day=ev.day_of(ts))
        if q and len(past) < len(near):
            early = _changed_early(q, rows.get(s), s, near[len(past)][0], now)
            if early is False:
                q["size_day"] = ev.day_of(ts)
            elif early:
                quotes[s] = {**q, **(_base(s, rows.get(s), q, now, near[len(past)][0]) or {})}
    return quotes
