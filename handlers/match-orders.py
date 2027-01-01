"""GET/POST /api/match-orders — SERVER-SIDE limit / AMO order matcher.

WHY THIS EXISTS
---------------
Order execution used to be client-driven. `js/features/limitOrders.js` ran a
12-second polling loop in the USER'S OWN BROWSER TAB and refused to act unless
`marketStatus().open`. There was no server-side counterpart anywhere in the
stack: no pg_cron, no pg_net, no Supabase Edge Function, no Vercel cron.

An order therefore filled only while the user personally had StockSaathi open,
on a weekday, between 09:15 and 15:30 IST. For a product aimed at 13-18 year
olds that window is the school day. One affected student said as
much while chasing a stuck order. By 2026-09-13 that had produced 75 pending
orders, 42 of them already past their fill condition, the oldest untouched for
87 days, with the users' cash reserved the entire time.

This endpoint is the fix. It runs on a schedule, independent of any browser.
The user can close the tab, uninstall the PWA, throw the phone in a lake —
their orders still execute.

AUTH
----
    Authorization: Bearer <CRON_SECRET>    (scheduled callers)
 or Authorization: Bearer <ADMIN_TOKEN>    (manual trigger)

QUERY PARAMS
------------
    force=1      run even when the NSE is closed (manual / backfill use)
    dry=1        report what WOULD fill, change nothing
    backfill=1   fill every matchable order at its own FROZEN limit price
                 rather than at the live market price. Used once, to make
                 good on the orders the client-only matcher never executed.
                 Requires ADMIN_TOKEN — CRON_SECRET is not enough.

SCHEDULING
----------
Called every minute during market hours by the Cloudflare front-door Worker's
cron trigger, and every 5 minutes by .github/workflows/order-matcher.yml as a
belt-and-braces backup. Both paths are idempotent: `fill_limit_order` flips
status to 'filled' inside a row-locked transaction, so a double call is a
no-op rather than a double fill.
"""

import json
import math
import os
import pathlib
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

try:
    from zoneinfo import ZoneInfo
    _IST = ZoneInfo("Asia/Kolkata")
except Exception:
    _IST = None

_DIR = pathlib.Path(__file__).resolve().parent
if str(_DIR) not in sys.path:
    sys.path.insert(0, str(_DIR))
import _share_events  # noqa: E402

SUPA_URL = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
SUPA_SRV = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "").strip()
CRON_SECRET = os.environ.get("CRON_SECRET", "").strip()

# Cap work per invocation so a cold cache can't blow the 60 s function budget.
# Was 300 with 295 pending on 17 Oct 2026 and 100+ signups a day: orders past
# the cap (newest first to be cut) would never have been looked at.
MAX_ORDERS_PER_RUN = 3000
MAX_SYMBOLS_PER_BATCH = 60

# NSE trading holidays — parsed from js/data/nseCalendar.js at runtime so there is
# exactly ONE list in the codebase.
#
# This started as a hand-written copy and immediately drifted: the two
# disagreed on 8 dates. The dangerous direction is a day the client treats as
# a holiday but the matcher does not — 2026-09-14 (Ganesh Chaturthi) was
# exactly that, so the matcher would have woken up on a closed exchange,
# fetched the previous session's stale closes, and filled live orders against
# them. That is the same failure the client matcher's own comments describe as
# "queued orders vanish on /#/portfolio".
#
# The shared calendar ships with every deploy, so parsing it costs nothing and
# cannot drift. The literal below is only a last-resort fallback and is
# asserted equal to the shared calendar by api-backup/tests/test_order_execution_guards.py.
_HOLIDAY_FALLBACK = {
    "2026-01-15", "2026-01-26", "2026-02-15", "2026-03-03", "2026-03-21",
    "2026-03-26", "2026-03-31", "2026-04-03", "2026-04-14", "2026-05-01",
    "2026-05-28", "2026-06-26", "2026-08-15", "2026-09-14", "2026-10-02",
    "2026-10-20", "2026-11-08", "2026-11-10", "2026-11-24", "2026-12-25",
    "2027-01-26", "2027-03-06", "2027-03-10", "2027-03-22", "2027-03-26",
    "2027-04-14", "2027-04-15", "2027-04-19", "2027-05-01", "2027-05-17",
    "2027-06-16", "2027-08-15", "2027-09-04", "2027-10-02", "2027-10-09",
    "2027-10-29", "2027-10-30", "2027-11-14", "2027-12-25",
}

_holidays_cache = None


def nse_holidays():
    global _holidays_cache
    if _holidays_cache is not None:
        return _holidays_cache
    try:
        src = (_DIR.parent / "js" / "data" / "nseCalendar.js").read_text(encoding="utf-8")
        found = set(re.findall(r'^\s*"(\d{4}-\d{2}-\d{2})"\s*:', src, re.MULTILINE))
        _holidays_cache = found or set(_HOLIDAY_FALLBACK)
    except Exception:
        _holidays_cache = set(_HOLIDAY_FALLBACK)
    return _holidays_cache


def _auth_ok(header):
    """Mirrors the admin-sync handlers. Returns (ok, is_admin)."""
    if not header:
        return (False, False)
    m = re.match(r"^Bearer\s+(.+)$", header.strip(), re.I)
    token = (m.group(1) if m else header).strip()
    if not token:
        return (False, False)
    is_admin = bool(ADMIN_TOKEN) and token == ADMIN_TOKEN
    ok = is_admin or (bool(CRON_SECRET) and token == CRON_SECRET)
    return (ok, is_admin)


def _supa_headers():
    return {
        "apikey": SUPA_SRV,
        "Authorization": f"Bearer {SUPA_SRV}",
        "Content-Type": "application/json",
    }


def _rpc(name, payload, timeout=10):
    """Call a Postgres RPC as the service role. Returns (ok, parsed_or_error)."""
    if not (SUPA_URL and SUPA_SRV):
        return (False, "supabase not configured")
    url = f"{SUPA_URL}/rest/v1/rpc/{name}"
    body = json.dumps(payload or {}).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=_supa_headers(), method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode("utf-8")
        return (True, json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        try:
            return (False, e.read().decode("utf-8")[:300])
        except Exception:
            return (False, f"HTTP {e.code}")
    except Exception as e:
        return (False, str(e)[:200])


def market_state():
    """('open'|'closed', reason). Mirrors js/data/prices.js marketStatus()."""
    if _IST is None:
        return ("closed", "no_tz")
    now = datetime.now(tz=_IST)
    if now.weekday() >= 5:
        return ("closed", "weekend")
    if now.strftime("%Y-%m-%d") in nse_holidays():
        return ("closed", "holiday")
    mins = now.hour * 60 + now.minute
    if (9 * 60 + 15) <= mins < (15 * 60 + 30):
        return ("open", "")
    return ("closed", "outside_hours")


# ---------------------------------------------------------------------------
# Pricing. Equities go through the existing /api/live-quote module (imported
# in-process, no network hop) so the matcher inherits its cache -> Dhan ->
# Yahoo fall-through. Mutual funds have no intraday price at all: they are
# marked to the daily NAV in mf_master.
# ---------------------------------------------------------------------------

def _load_live_quote():
    import importlib.util
    key = "ss_handler_live_quote"
    cached = sys.modules.get(key)
    if cached is not None:
        return cached
    spec = importlib.util.spec_from_file_location(key, _DIR / "live-quote.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[key] = mod
    spec.loader.exec_module(mod)
    return mod


# (symbol, day) -> (opening price in paise or 0, when it was asked for). A saved
# price (quote_cache) carries no opening price, only one fresh from the source.
_OPENS = {}
_ASK_OPEN_AGAIN_S = 50


def _keep_open(sym, q):
    if _IST is None or not q.get("ts_ms"):
        return
    if len(_OPENS) > 5000:
        _OPENS.clear()
    at = datetime.fromtimestamp(q["ts_ms"] / 1000, tz=_IST)
    opened = float(q.get("day_open") or 0)
    # Before 09:15 the exchange is still finding the opening price.
    if (at.hour, at.minute) < (9, 15) or not _in_todays_size(sym, opened, q.get("prev_close"), at.date()):
        opened = 0
    _OPENS[(sym, at.date())] = (int(round(opened * 100)), time.time())


def _in_todays_size(sym, opened, prev, day):
    """On the day of a split or bonus: is this opening price for the new share?
    The source sends either size until the first trade. False: the order waits
    for the exchange's own opening price in the evening. prev: the close before,
    in the new size already."""
    f = _share_events.factor(sym, (day - timedelta(days=1)).isoformat(), day.isoformat())
    if f == 1:
        return True
    return opened > 0 and (prev or 0) > 0 and abs(math.log(opened / prev)) < abs(math.log(opened / (prev * f)))


def opening_price(sym, day):
    """The opening price of that day in paise, 0 when it is not known (yet)."""
    return _OPENS.get((sym, day), (0, 0))[0]


def ask_opening_prices(symbols, day, until):
    """Asks the source where it is not known, up to the time `until`."""
    ask = [s for s in symbols if not opening_price(s, day)
           and time.time() - _OPENS.get((s, day), (0, 0))[1] > _ASK_OPEN_AGAIN_S]
    for i in range(0, len(ask), MAX_SYMBOLS_PER_BATCH):
        if time.time() > until:
            break    # the rest next minute
        try:
            for sym, q in (_load_live_quote().fetch_yahoo_batch(ask[i:i + MAX_SYMBOLS_PER_BATCH]) or {}).items():
                _keep_open(sym, q)
        except Exception:
            continue


def equity_prices(symbols, ts_out=None):
    """{symbol: price_paise} for equity/ETF symbols. Best effort.

    ts_out, if given, is filled with {symbol: market_time_ms} for each price.
    """
    out = {}
    if ts_out is None:
        ts_out = {}
    if not symbols:
        return out
    try:
        lq = _load_live_quote()
    except Exception:
        return out

    remaining = list(symbols)
    # Cache first, but only very recent rows — matching against a months-old
    # cached close is exactly the failure mode that made queued orders vanish
    # in the old client matcher.
    try:
        cached = lq.read_cache(remaining, ttl_ms=90_000) or {}
        for sym, row in cached.items():
            if row.get("price_paise"):
                out[sym] = int(row["price_paise"])
                ts_out[sym] = int(row.get("ts_ms") or 0)
        remaining = [s for s in remaining if s not in out]
    except Exception:
        pass

    for i in range(0, len(remaining), MAX_SYMBOLS_PER_BATCH):
        chunk = remaining[i:i + MAX_SYMBOLS_PER_BATCH]
        fetched = {}
        try:
            fetched = lq.fetch_dhan_ltp(chunk) or {}
        except Exception:
            fetched = {}
        missing = [s for s in chunk if s not in fetched]
        if missing:
            try:
                fetched.update(lq.fetch_yahoo_batch(missing) or {})
            except Exception:
                pass
        try:
            lq.settle(fetched)   # a split today: the size and the close before it
        except Exception:
            pass
        rows = []
        for sym, q in fetched.items():
            try:
                out[sym] = int(round(float(q["price"]) * 100))
                ts_out[sym] = int(q.get("ts_ms") or 0)
                _keep_open(sym, q)
                if not lq.size_unsure(q):
                    rows.append(lq._to_cache_row(q))
            except Exception:
                continue
        if rows:
            try:
                lq.write_cache(rows)
            except Exception:
                pass

    # No end-of-day fallback here. A limit is only "touched" by a live price:
    # matching against the exchange's previous close filled SME orders at
    # yesterday's price (24 trades outside the day's real range, Oct 2026),
    # and _fill_limit_order_core now refuses it anyway. Those stocks are
    # matched by the end-of-day sweep against the day's real high/low.
    return out


_mf_static_cache = None


def _mf_static_navs():
    """{symbol: nav_paise} parsed from the shipped js/data/mfFull.json.

    This is the SAME file the browser prices mutual funds from, so the
    matcher and the UI can never disagree about a fund's NAV. It is also
    why MF matching does not depend on a cron: the file is deployed with
    the app. mf_master in Postgres is the nominally-canonical source but
    has been sitting at 0 rows because the nightly data-sync aborts on an
    unrelated instrument-sync failure before it ever reaches the MF step.
    Relying on it alone would have left every mutual-fund order unfillable.
    """
    global _mf_static_cache
    if _mf_static_cache is not None:
        return _mf_static_cache
    _mf_static_cache = {}
    path = _DIR.parent / "js" / "data" / "mfFull.json"
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        rows = data if isinstance(data, list) else (data.get("rows") or data.get("data") or [])
        for row in rows:
            sym, nav = row.get("symbol"), row.get("nav")
            if sym and nav:
                try:
                    _mf_static_cache[sym] = int(round(float(nav) * 100))
                except Exception:
                    continue
    except Exception:
        pass
    return _mf_static_cache


def mf_prices(symbols, dates_out=None):
    """{symbol: nav_paise} for MF_<code> symbols. mf_master first, then the
    shipped AMFI snapshot for anything it does not cover.

    dates_out, if given, is filled with {symbol: "YYYY-MM-DD"} from mf_master
    (the date the fill core checks against the order's nav_from_date).
    """
    out = {}
    if dates_out is None:
        dates_out = {}
    if not symbols:
        return out
    if SUPA_URL and SUPA_SRV:
        for i in range(0, len(symbols), MAX_SYMBOLS_PER_BATCH):
            chunk = symbols[i:i + MAX_SYMBOLS_PER_BATCH]
            sym_list = ",".join(f'"{s}"' for s in chunk)
            url = (f"{SUPA_URL}/rest/v1/mf_master"
                   f"?symbol=in.({sym_list})&select=symbol,nav,nav_date")
            req = urllib.request.Request(url, headers=_supa_headers())
            try:
                with urllib.request.urlopen(req, timeout=6) as r:
                    for row in json.loads(r.read().decode("utf-8")):
                        nav = row.get("nav")
                        if nav:
                            out[row["symbol"]] = int(round(float(nav) * 100))
                            if row.get("nav_date"):
                                dates_out[row["symbol"]] = row["nav_date"]
            except Exception:
                continue
    missing = [s for s in symbols if s not in out]
    if missing:
        static = _mf_static_navs()
        for s in missing:
            if s in static:
                out[s] = static[s]
    return out


# A fund order whose day our list had gone past: it waits for the other source
# until this hour, then it takes the next NAV we have, as before.
NAV_WAIT_UNTIL_H = 11
MAX_NAV_ASKS = 40
NAV_DEADLINE_S = 10


def _navs_between(body, need, have):
    """[(day, nav), ...] of mfapi.in's answer, from the order's day to the day
    before ours. None = no answer, or one that does not reach that far yet."""
    try:
        rows = []
        for r in json.loads(body)["data"]:
            d, m, y = r["date"].split("-")
            if float(r["nav"]) > 0:
                rows.append((f"{y}-{m}-{d}", r["nav"]))
    except Exception:
        return None
    found = [r for r in rows if need <= r[0] < have]
    return found if found or any(day >= have for day, _ in rows) else None


def bring_missing_navs(orders, nav_dates, now):
    """AMFI's list shows one NAV per fund, the newest. Liquid funds publish those
    of the weekend on Friday evening, so Friday's own can be gone before our list
    comes, and an order of Friday got Saturday's. Asks mfapi.in for the days in
    between and saves them (admin_keep_order_navs). Returns the ids of orders
    that wait, because nobody could say yet."""
    late = {}
    for o in orders:
        need, have = o.get("nav_from_date"), nav_dates.get(o["symbol"])
        if o["symbol"].startswith("MF_") and need and have and need < have:
            late.setdefault((o["symbol"], need), []).append(o["id"])
    if not late or not (SUPA_URL and SUPA_SRV):
        return set()
    wait = now.hour < NAV_WAIT_UNTIL_H
    try:
        names = ",".join(f'"{s}"' for s in sorted({s for s, _ in late}))
        req = urllib.request.Request(f"{SUPA_URL}/rest/v1/mf_order_navs?symbol=in.({names})&select=symbol,nav_date",
                                     headers=_supa_headers())
        with urllib.request.urlopen(req, timeout=6) as r:
            kept = {(k["symbol"], k["nav_date"]) for k in json.loads(r.read().decode("utf-8"))}
    except Exception:
        return {i for ids in late.values() for i in ids} if wait else set()
    ask = sorted(k for k in late if k not in kept)
    until = time.time() + NAV_DEADLINE_S
    waits = {sym: _ask_navs(sym[3:], NAV_DEADLINE_S) for sym in sorted({s for s, _ in ask})[:MAX_NAV_ASKS]}
    rows, unsure = [], set()
    for sym, need in ask:
        body = waits[sym](until - time.time()) if sym in waits else None
        found = _navs_between(body, need, nav_dates[sym]) if body else None
        if found is None:
            unsure.update(late[(sym, need)])
        else:
            rows += [[sym, day, nav] for day, nav in found]
    if rows:
        ok, res = _rpc("admin_keep_order_navs", {"p_rows": rows})
        if not ok and "PGRST202" not in str(res):    # a database without it fills as before
            unsure.update(i for k in ask for i in late[k])
    return unsure if wait else set()


def _ask_navs(code, limit_s):
    import importlib.util
    mod = sys.modules.get("ss_handler_mf_history")
    if mod is None:
        spec = importlib.util.spec_from_file_location("ss_handler_mf_history", _DIR / "mf-history.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        sys.modules["ss_handler_mf_history"] = mod
    return mod._start_get(mod.mfapi_request(code), limit_s)


# ---------------------------------------------------------------------------
# The matcher
# ---------------------------------------------------------------------------

def first_price_ms(created_at, open_ms):
    """The earliest price time (ms) an order may fill on. A real order meets
    only prices from after it: in a share that trades every few hours the last
    price can be from long before the order. Orders from before 09:10 take
    today's prices from the open on: until then the exchange still collects
    orders for the opening price. Those from 09:10 on do not get it, it is
    fixed before 09:15 (same rule as _order_lookback.py).
    Price times are whole seconds, so the order's second is rounded up."""
    m = re.match(r"(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(\.\d+)?(Z|[+-]\d\d(?::?\d\d)?)$", str(created_at or ""))
    if not m:
        return open_ms
    zone = "+00:00" if m[4] == "Z" else m[4] if len(m[4]) > 3 else m[4] + ":00"
    placed = int(datetime.fromisoformat(f"{m[1]}T{m[2]}{zone}").timestamp() * 1000)
    if (m[3] or "").strip(".0"):
        placed += 1000
    if placed < open_ms - 5 * 60_000:
        return open_ms
    return max(placed, open_ms + 60_000)


def _reached(side, limit, px):
    return px <= limit if side == "BUY" else px >= limit


def _not_in_database(msg):
    """admin_fill_order_at_open (2026-12-31e) is not there yet, or taken out."""
    return "admin_fill_order_at_open" in msg and ("PGRST202" in msg or "42501" in msg)


def run_match(force=False, dry=False, backfill=False):
    started = time.time()
    state, reason = market_state()
    if state != "open" and not force:
        out = {"ok": True, "skipped": "market_closed", "reason": reason,
               "checked": 0, "filled": 0}
        # After the close of a trading day: which of today's waiting orders
        # did the price reach after they were placed? Fills nothing, see
        # _order_lookback.py. The evening check uses the answer.
        if reason == "outside_hours" and not dry:
            try:
                import _order_lookback
                out["look_back"] = _order_lookback.look_back(_rpc, datetime.now(tz=_IST))
            except Exception as e:
                out["look_back"] = {"error": str(e)[:160]}
        return out

    ok, orders = _rpc("admin_pending_orders", {})
    if not ok:
        return {"ok": False, "error": f"admin_pending_orders: {orders}"}
    orders = orders or []
    if not orders:
        return {"ok": True, "checked": 0, "filled": 0, "market": state}

    orders = orders[:MAX_ORDERS_PER_RUN]
    symbols = sorted({o["symbol"] for o in orders})
    mf_syms = [s for s in symbols if s.startswith("MF_")]
    eq_syms = [s for s in symbols if not s.startswith("MF_")]

    prices, px_ts, nav_dates = {}, {}, {}
    prices.update(equity_prices(eq_syms, px_ts))
    prices.update(mf_prices(mf_syms, nav_dates))
    # Today's 09:15 IST in ms. The fill core refuses any equity price older
    # than that (_quote_not_live_reason), so asking it is a wasted call.
    open_ms = 0
    if _IST is not None:
        _now = datetime.now(tz=_IST)
        open_ms = int(_now.replace(hour=9, minute=15, second=0, microsecond=0).timestamp() * 1000)

    # Orders that waited since before the open get the opening price of the
    # day, not the price of the minute this runs in. A limit order is only a
    # reason to ask for it when it would fill now.
    def since_before_open(o):
        return (_IST is not None and not backfill and (o.get("order_type") or "LIMIT") != "MF" and not o["symbol"].startswith("MF_")
                and px_ts.get(o["symbol"], 0) >= open_ms and first_price_ms(o.get("created_at"), open_ms) == open_ms)

    waited = {o["id"] for o in orders if prices.get(o["symbol"]) and since_before_open(o)}
    if waited:
        ask_opening_prices(sorted({
            o["symbol"] for o in orders if o["id"] in waited and (
                o.get("order_type") == "AMO_MARKET"
                or _reached(o["side"], int(o["limit_price_paise"]), prices[o["symbol"]]))}), _now.date(), started + 25)

    filled, skipped, no_price, errors, closed = [], 0, [], [], []
    nav_unsure = bring_missing_navs(orders, nav_dates, _now) if mf_syms and _IST is not None and not (backfill or dry) else set()
    for o in orders:
        px = prices.get(o["symbol"])
        if not px:
            # NO auto-cancel here. The old client matcher cancelled an order
            # after ~2 minutes of missing quotes, which silently killed every
            # mutual-fund order (getQuoteBatch has no MF coverage) and any
            # thinly-covered listing. A missing price is our problem, not the
            # user's: leave the order pending and try again next tick.
            no_price.append(o["symbol"])
            continue
        limit = int(o["limit_price_paise"])
        side = o["side"]
        otype = o.get("order_type") or "LIMIT"
        at_open = 0
        if o["id"] in waited:
            opened = opening_price(o["symbol"], _now.date())
            if opened and (otype == "AMO_MARKET" or _reached(side, limit, opened)):
                at_open = px = opened
            elif otype == "AMO_MARKET" or (not opened and _reached(side, limit, px)):
                # No opening price yet: it waits, a limit order too, which
                # would get the price of this minute. In the evening it gets
                # the exchange's own (admin_eod_sweep).
                no_price.append(o["symbol"])
                continue
        if otype in ("AMO_MARKET", "MF"):
            # No price condition: an order for the open takes the opening
            # price (placed from 09:10 on: the first price after it), a fund
            # order the next published NAV. The fill core checks freshness /
            # NAV date and says "wait" otherwise.
            matches = True
        else:
            matches = _reached(side, limit, px)
        if backfill:
            # Make good at the price the user was promised when they placed
            # the order, not at whatever the market has drifted to since.
            matches = True
            px = limit
        if not matches:
            skipped += 1
            continue
        # Pre-checks that mirror _fill_limit_order_core's own refusals. On
        # 16 Oct 2026 3,114 of 3,204 fill calls came back refused: fund orders
        # asked every minute before their NAV was out, and orders on stocks
        # that had not traded yet that day. The core still has the final say.
        if not backfill:
            if otype == "MF" or o["symbol"].startswith("MF_"):
                need, have = o.get("nav_from_date"), nav_dates.get(o["symbol"])
                if not have or (need and have < need) or o["id"] in nav_unsure:
                    no_price.append(o["symbol"])
                    continue
            elif px_ts.get(o["symbol"], 0) < first_price_ms(o.get("created_at"), open_ms):
                no_price.append(o["symbol"])
                continue
        if dry:
            filled.append({"order_id": o["id"], "symbol": o["symbol"],
                           "side": side, "at_paise": px, "dry": True})
            continue
        ok2, res = _rpc("admin_fill_order_at_open", {
            "p_order_id": o["id"], "p_open_paise": at_open}) if at_open else (False, None)
        if not at_open or (not ok2 and _not_in_database(str(res))):
            ok2, res = _rpc("admin_fill_limit_order", {
                "p_order_id": o["id"],
                "p_market_paise": px,
                "p_enforce_limit": not backfill,
            })
        if ok2 and isinstance(res, dict) and res.get("ok"):
            filled.append({"order_id": o["id"], "symbol": o["symbol"],
                           "side": side,
                           "fill_price": res.get("fill_price")})
        elif ok2 and isinstance(res, dict) and res.get("waiting"):
            # The price jumped like a split and none is on file: the order
            # waits, the database tells the owner.
            no_price.append(o["symbol"])
        elif ok2 and isinstance(res, dict) and res.get("reason"):
            # Closed by the fill core itself (a queued SELL for shares the
            # user no longer holds, a buy that opened far above its held cash);
            # the user got a notice.
            closed.append({"order_id": o["id"], "symbol": o["symbol"], "reason": res.get("reason")})
        else:
            msg = str(res)
            # 'already filled' just means another tick won the race; 'no
            # fresh price' means the quote went stale between the fetch and
            # the fill: retry next tick like any other missing price.
            if "no fresh price" in msg or "nav not yet published" in msg:
                no_price.append(o["symbol"])
            elif "already" not in msg:
                errors.append({"order_id": o["id"], "symbol": o["symbol"], "error": msg[:160]})

    return {
        "ok": True,
        "market": state,
        "forced": bool(force),
        "backfill": bool(backfill),
        "dry": bool(dry),
        "checked": len(orders),
        "filled": len(filled),
        "waiting": skipped,
        "no_price_symbols": sorted(set(no_price))[:40],
        "errors": errors[:20],
        "closed": closed[:20],
        "fills": filled[:60],
        "elapsed_ms": int((time.time() - started) * 1000),
    }


class handler(BaseHTTPRequestHandler):
    def _send(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.end_headers()

    def do_POST(self):
        self.do_GET()

    def do_GET(self):
        ok, is_admin = _auth_ok(self.headers.get("Authorization"))
        if not ok:
            self._send(401, {"ok": False, "error": "unauthorized"})
            return
        qs = parse_qs(urlparse(self.path).query)
        force = qs.get("force", ["0"])[0] == "1"
        dry = qs.get("dry", ["0"])[0] == "1"
        backfill = qs.get("backfill", ["0"])[0] == "1"
        if backfill and not is_admin:
            self._send(403, {"ok": False,
                             "error": "backfill requires ADMIN_TOKEN, not CRON_SECRET"})
            return
        try:
            self._send(200, run_match(force=force, dry=dry, backfill=backfill))
        except Exception as e:
            self._send(500, {"ok": False, "error": str(e)[:300]})

    def log_message(self, *_args):
        pass
