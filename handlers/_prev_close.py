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
"""

import json
import os
import re
import threading
import time
import urllib.parse
from datetime import datetime, timedelta, timezone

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


_events = None   # {symbol: [(ex-date, shares after for each share before), ...]}


def _split_between(symbol, after, until):
    """How many shares one share became from the day after `after` to `until`."""
    global _events
    if _events is None:
        found = {}
        here = os.path.dirname(os.path.abspath(__file__))
        for d in (os.path.join(here, "..", "js", "data"), os.path.join(os.getcwd(), "js", "data"), "/var/task/js/data"):
            try:
                with open(os.path.join(d, "shareEvents.js"), encoding="utf-8") as f:
                    text = f.read()
            except OSError:
                continue
            for sym, rows in re.findall(r'^\s*"([^"]+)":\s*(\[\[.*\]\]),?\s*$', text, re.M):
                found[sym] = [(datetime.strptime(r[0], "%Y-%m-%d").date(), float(r[1])) for r in json.loads(rows)]
            break
        _events = found
    factor = 1.0
    for day, f in _events.get(symbol.replace(".BO", ""), ()):
        if after < day <= until and f > 0:
            factor *= f
    return factor


_bse_names = None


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


def _fits(symbol, quote, prev, prev_day):
    """Can this be the price of the share that closed at `prev`?"""
    price = quote["price"]
    before = prev / _split_between(symbol, prev_day, _ist_date(quote.get("ts_ms")))
    # ".BO" for a share of NSE: only asked when Yahoo does not have it at NSE,
    # and the same letters can be another company at BSE (RAJPUTANA: Rs 29.50
    # there, Rs 210.80 at NSE).
    if "." not in symbol and str(quote.get("ticker") or "").endswith(".BO"):
        return 0.75 < price / before < 1.33
    return _LOW < price / before < _HIGH or abs(price - before) <= _PENNY


def apply_eod_prev(quotes):
    """Put the exchange's own numbers into fetched quotes, in place: the close
    before, and the day's close, high and low once they are published. A price
    that cannot belong to the share is taken out."""
    live = {s: q for s, q in quotes.items() if q and q.get("price") and s and not s.startswith("MF_")}
    keys = {s: _key(s, q.get("ts_ms")) for s, q in live.items()}
    rows = _official(set(keys.values()))
    # A BSE share asked for without the ending (orders do that).
    bse = {s: ("bse_eod_prices", s, keys[s][2]) for s, q in live.items()
           if "." not in s and str(q.get("ticker") or "").endswith(".BO")
           and rows.get(keys[s]) == (None, None, None)}
    if bse:
        found = _official(set(bse.values()))
        rows.update({keys[s]: found[k] for s, k in bse.items() if k in found})
    for s, q in live.items():
        prev, prev_day, own = rows.get(keys[s]) or (None, None, None)
        if own:
            q["price"] = own["close_paise"] / 100.0
            q["day_high"] = (own.get("high_paise") or own["close_paise"]) / 100.0
            q["day_low"] = (own.get("low_paise") or own["close_paise"]) / 100.0
            q["volume"] = own.get("volume") or q.get("volume") or 0
        elif prev and s not in bse and not _fits(s, q, prev, prev_day):
            print(f"[price] {s}: {q['price']} from {q.get('ticker') or q.get('source')} does not fit the close of {prev} on {prev_day}, not used")
            del quotes[s]
            continue
        elif prev and s in bse and not _fits(s + ".BO", q, prev, prev_day):
            print(f"[price] {s}: {q['price']} does not fit BSE's close of {prev} on {prev_day}, not used")
            del quotes[s]
            continue
        elif s in bse and not prev and rows.get(keys[s]) == (None, None, None) and not _listed_at_bse(s):
            # KEL: gone from NSE (now VISDEM, Rs 95.00). BSE's KEL is another
            # company at Rs 20.89.
            print(f"[price] {s}: {q['price']} from BSE for a share of NSE with no close to compare, not used")
            del quotes[s]
            continue
        if prev:
            q["prev_close"] = prev
        if q.get("prev_close"):
            q["change_pct"] = (q["price"] - q["prev_close"]) / q["prev_close"]
    return quotes
