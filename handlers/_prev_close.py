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

SINCE 28 DECEMBER 2026 it does two more things, for every price from outside:
 * A price that does not fit the exchange's last close is taken out. Yahoo gave
   12,352.75 for a fund of Rs 14.52 for seven weeks, and nothing objected.
 * Once the exchange has published the day, its closing price replaces Yahoo's.
   Yahoo often keeps the last trade, the official close is an average of the
   last half hour: 90 of 172 saved prices of 24 December differed, up to 2.4%.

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
# An exchange row further back than this from the price's session is not "the
# previous close" (suspension, long holiday gap in our data): keep Yahoo's.
_MAX_GAP_DAYS = 7

# How far a price may be from the close before. Checked against 222,960 days of
# NSE shares, 1 September to 24 December 2026: 66 moved by more than 34%, nearly
# all of them splits (allowed for below) and shares back after a long pause.
_LOW, _HIGH = 0.6, 1.67
_PENNY = 0.10   # Rs 0.05 to Rs 0.10 is one step, not a doubling

# (table, name, session) -> (prev, prev_day, own_day_row or None, expires)
_MEMO = {}
_MEMO_LOCK = threading.Lock()
_HIT_TTL_S = 30 * 60
_MISS_TTL_S = 10 * 60
_MEMO_MAX = 20000
# {table: when to ask again}: a database that does not answer must not cost
# every price request the full wait.
_QUIET = {}
_QUIET_S = 20


def _ist_date(ts_ms):
    ms = ts_ms or int(time.time() * 1000)
    return datetime.fromtimestamp(ms / 1000, tz=_IST).date()


def _key(symbol, ts_ms):
    """Which row belongs to this symbol. BSE shares have the ending .BO."""
    if symbol.endswith(".BO"):
        return "bse_eod_prices", symbol[:-3], _ist_date(ts_ms)
    return "nse_eod_prices", symbol, _ist_date(ts_ms)


def _official(keys, timeout=1.5):
    """{key: (prev_close, prev_day, own_day_row)} in rupees. One REST call per
    exchange at most, none when all is known. A key that is missing in the
    answer could not be looked up; (None, None, None) means "no such row"."""
    out, ask = {}, {}
    now = time.monotonic()
    with _MEMO_LOCK:
        for k in keys:
            hit = _MEMO.get(k)
            if hit and hit[3] > now:
                out[k] = hit[:3]
            else:
                ask.setdefault(k[0], set()).add(k)
    for table, wanted in ask.items():
        out.update(_read(table, wanted, timeout))
    return out


def _read(table, keys, timeout):
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    secret = (os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
              or os.environ.get("SUPABASE_ANON_KEY", "").strip())
    if not url or not secret or _QUIET.get(table, 0) > time.monotonic():
        return {}
    names = sorted({k[1] for k in keys})
    oldest = min(k[2] for k in keys) - timedelta(days=_MAX_GAP_DAYS + 3)
    limit = len(names) * 14
    q = (f"/rest/v1/{table}?select=symbol,trade_date,close_paise,high_paise,low_paise,volume"
         "&symbol=in.(" + urllib.parse.quote(",".join('"%s"' % n.replace('"', "") for n in names), safe=",") + ")"
         "&trade_date=gte." + oldest.isoformat() +
         "&trade_date=lte." + max(k[2] for k in keys).isoformat() +
         "&order=trade_date.desc&limit=" + str(limit))
    try:
        status, body = _supa_http.request("GET", q, headers={
            "apikey": secret, "Authorization": "Bearer " + secret}, timeout=timeout)
        rows = json.loads(body) if status == 200 else None
    except Exception:
        rows = None
    if not isinstance(rows, list):
        _QUIET[table] = time.monotonic() + _QUIET_S
        return {}
    days = {}
    for r in rows:   # newest first
        try:
            if (r.get("close_paise") or 0) > 0:
                days.setdefault(r["symbol"], []).append((datetime.strptime(r["trade_date"], "%Y-%m-%d").date(), r))
        except Exception:
            continue
    # A cut-off answer (limit hit) could hide a row: "no row" is only
    # remembered when the answer was complete.
    complete = len(rows) < limit
    out, now = {}, time.monotonic()
    with _MEMO_LOCK:
        if len(_MEMO) > _MEMO_MAX:
            _MEMO.clear()
        for k in keys:
            _, name, session = k
            own = next((r for d, r in days.get(name, ()) if d == session), None)
            prev = next(((r["close_paise"] / 100.0, d) for d, r in days.get(name, ())
                         if d < session and (session - d).days <= _MAX_GAP_DAYS), None)
            if prev or own or complete:
                out[k] = (*(prev or (None, None)), own)
                # The day's own row comes in the evening: looked for again soon.
                waits = not own and time.time() * 1000 >= _close_ms(session)
                _MEMO[k] = (*out[k], now + (_HIT_TTL_S if prev and not waits else _MISS_TTL_S))
    return out


def _close_ms(day):
    return datetime(day.year, day.month, day.day, 15, 30, tzinfo=_IST).timestamp() * 1000


def _in_size_of(symbol, close, day, session):
    """A close of `day` in the share size of a later session, in rupees."""
    return ev.divided(round(close * 100), ev.factor(symbol.removesuffix(".BO"), day.isoformat(), session.isoformat())) / 100.0


def eod_prev_closes(quotes):
    """{symbol: the exchange's close before the session of its price}, in the
    share size of that session. Without the shares it has no row for."""
    keys = {s: _key(s, q.get("ts_ms")) for s, q in quotes.items()}
    rows = _official(set(keys.values()))
    found = {s: rows.get(k) or (None, None, None) for s, k in keys.items()}
    return {s: _in_size_of(s, prev, day, keys[s][2]) for s, (prev, day, _) in found.items() if prev}


_bse_names = None


_found_until = 0.0
_FOUND_TTL_S = 60
_FOUND_PAGE_S = 5 * 60


def learn_bse_events(quotes, page=False):
    """Splits of BSE-only shares that the database found by itself (2027-01-06a) and
    the site's file does not have yet. Without them the price of the new share would
    look wrong and be taken out (JOJO, 11 December 2026: 143.95 to 28.80). One small
    read a minute for an instance, and only when a BSE-only share is asked for.
    page: the answer names them to the page as well (ev.unfiled()). Who sold all of it
    asks for other prices only, so then also without one, every five minutes."""
    global _found_until
    now = time.monotonic()
    bse = any(s.endswith(".BO") or str((q or {}).get("ticker") or "").endswith(".BO") for s, q in quotes.items())
    if not bse and not page or _found_until and now < _found_until + (0 if bse else _FOUND_PAGE_S - _FOUND_TTL_S):
        return
    rows = _rest("/rest/v1/share_events?select=symbol,ex_date,factor&by_hand=eq.true&ex_date=gte."
                 + ev.day_of(int(time.time() * 1000) - 30 * ev.DAY), timeout=1.5)
    _found_until = now + (_QUIET_S if rows is None else _FOUND_TTL_S)
    if rows is None:
        return                      # what was known stays
    got = {}
    for r in rows:
        try:
            got.setdefault(r["symbol"], []).append((r["ex_date"], float(r["factor"])))
        except (KeyError, TypeError, ValueError):
            continue
    ev.found, ev.asked = got, True


def _listed_at_bse(symbol):
    """Is this one of our BSE shares? True too when our list cannot be read.
    Read only for a BSE price that neither exchange's closes can confirm."""
    global _bse_names
    if _bse_names is None:
        here = os.path.dirname(os.path.abspath(__file__))
        for d in (os.path.join(here, "..", "js", "data"), os.path.join(os.getcwd(), "js", "data"), "/var/task/js/data"):
            try:
                with open(os.path.join(d, "universeFull.json"), encoding="utf-8") as f:
                    _bse_names = {r["symbol"]: r.get("exchange") for r in json.load(f)}
                break
            except (OSError, ValueError):
                continue
        else:
            return True
    return _bse_names.get(symbol, "BSE") == "BSE"


def only_at_bse(symbol):
    """Is this a share that only BSE has? False when our list cannot be read."""
    return _listed_at_bse(symbol) and _bse_names is not None and _bse_names.get(symbol) == "BSE"


def _fits(symbol, quote, prev, prev_day):
    """Can this be the price of the share that closed at `prev`?"""
    name, ts = symbol.replace(".BO", ""), quote.get("ts_ms") or int(time.time() * 1000)
    # Until the first trade after a split the source sends the last close in
    # either size. Both are the share's own; settle() then tells which it is.
    until = {ev.day_of(ts)} | {d for d, _ in ev.near(name, int(time.time() * 1000)) if ts < ev.opens(d)}
    # ".BO" for a share of NSE: only asked when Yahoo does not have it at NSE,
    # and the same letters can be another company at BSE (RAJPUTANA: Rs 29.50
    # there, Rs 210.80 at NSE).
    other = "." not in symbol and str(quote.get("ticker") or "").endswith(".BO")
    for before in (prev / ev.factor(name, prev_day.isoformat(), d) for d in until):
        step = quote["price"] / before
        if 0.75 < step < 1.33 if other else _LOW < step < _HIGH or abs(quote["price"] - before) <= _PENNY:
            return True
    return False


def apply_eod_prev(quotes):
    """Put the exchange's own numbers into fetched quotes, in place: the close
    before, and the day's close, high and low once they are published. A price
    that cannot belong to the share is taken out. Then the shares with a split
    near today are brought to one size (settle)."""
    live = {s: q for s, q in quotes.items() if q and q.get("price") and s and not s.startswith("MF_")}
    learn_bse_events(live)
    keys = {s: _key(s, q.get("ts_ms")) for s, q in live.items()}
    rows = _official(set(keys.values()))
    # A BSE share asked for without the ending (orders do that).
    bse = {s: ("bse_eod_prices", s, keys[s][2]) for s, q in live.items()
           if "." not in s and str(q.get("ticker") or "").endswith(".BO")
           and rows.get(keys[s]) == (None, None, None)}
    if bse:
        found = _official(set(bse.values()))
        rows.update({keys[s]: found[k] for s, k in bse.items() if k in found})
    wrong = []
    for s, q in live.items():
        prev, prev_day, own = rows.get(keys[s]) or (None, None, None)
        if own:
            q["price"] = own["close_paise"] / 100.0
            q["day_high"] = (own.get("high_paise") or own["close_paise"]) / 100.0
            q["day_low"] = (own.get("low_paise") or own["close_paise"]) / 100.0
            q["volume"] = own.get("volume") or q.get("volume") or 0
        elif prev and s not in bse and not _fits(s, q, prev, prev_day):
            print(f"[price] {s}: {q['price']} from {q.get('ticker') or q.get('source')} does not fit the close of {prev} on {prev_day}, not used")
            wrong.append(s)
            quotes[s] = None
            continue
        elif prev and s in bse and not _fits(s + ".BO", q, prev, prev_day):
            print(f"[price] {s}: {q['price']} does not fit BSE's close of {prev} on {prev_day}, not used")
            wrong.append(s)
            quotes[s] = None
            continue
        elif s in bse and not prev and rows.get(keys[s]) == (None, None, None) and not _listed_at_bse(s):
            # KEL: gone from NSE (now VISDEM, Rs 95.00). BSE's KEL is another
            # company at Rs 20.89.
            print(f"[price] {s}: {q['price']} from BSE for a share of NSE with no close to compare, not used")
            wrong.append(s)
            quotes[s] = None
            continue
        if prev:
            q["prev_close"] = _in_size_of(s, prev, prev_day, keys[s][2])
        if q.get("prev_close"):
            q["change_pct"] = (q["price"] - q["prev_close"]) / q["prev_close"]
    settle(quotes)
    for s in wrong:
        if not quotes[s]:      # settle() may know the close of a share that splits
            del quotes[s]
    return quotes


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
    todo = {s: ev.near(s.removesuffix(".BO"), now) for s in quotes}
    todo = {s: e for s, e in todo.items() if e}
    if not todo:
        return quotes
    rows = _newest_rows([s for s in todo if not s.endswith(".BO")], ev.day_of(now + ev.DAY))
    for s, near in todo.items():
        q = quotes[s] if quotes[s] and quotes[s].get("price") else None
        ts = (q.get("ts_ms") or 0) if q else 0
        past = [d for d, _ in near if ev.turns(d) <= now]
        # Before its first trade NSE has no closes of a BSE share to work with.
        if s.endswith(".BO") and (ev.day_of(ts) not in past or ts < ev.opens(past[-1]) or len(past) < len(near)):
            continue
        if past and ts < ev.opens(past[-1]):
            day = past[-1]
            base = _base(s, rows.get(s), q, now, day)
            if base:
                base["split_done"] = split_done(s, day)
                quotes[s] = {**(q or {}), **base}
        elif past and ev.day_of(ts) in past:
            # Traded on the day of the event: the close before it, divided.
            prev = eod_prev_closes({s: q}).get(s)
            if not prev and "." not in s:      # a BSE share asked for without the ending
                prev = eod_prev_closes({s + ".BO": q}).get(s + ".BO")
            if prev:
                q.update(prev_close=prev, change_pct=(q["price"] - prev) / prev, size_day=ev.day_of(ts))
        if q and len(past) < len(near):
            early = _changed_early(q, rows.get(s), s, near[len(past)][0], now)
            if early is False:
                q["size_day"] = ev.day_of(ts)
            elif early:
                quotes[s] = {**q, **(_base(s, rows.get(s), q, now, near[len(past)][0]) or {})}
    return quotes
