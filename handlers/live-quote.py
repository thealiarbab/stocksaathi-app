"""GET /api/live-quote?symbols=A,B,C — cache-first live quote aggregator.

Architecture:
  1. Check Supabase `quote_cache` table for each symbol.
     Rows newer than CACHE_TTL_MS are served straight back.
  2. For cache misses, fall through a source chain:
        Dhan REST  →  Yahoo v8/chart  →  existing /api/quotes fallback
     First source that returns data wins. Subsequent sources are not called.
  3. Upsert fresh data into `quote_cache` so other users / tabs benefit.

Designed so hundreds of concurrent users polling the same symbols hit the
external APIs only ~6 times per minute total (cache-TTL-bound), instead of
once per user per poll. Matches the Groww/Zerodha "single upstream feed +
fanout to clients" pattern, but runs entirely on Vercel + Supabase.

Required env vars on Vercel:
  SUPABASE_URL                    (already set for /api/config)
  SUPABASE_SERVICE_ROLE_KEY       (NEW — add this; never exposed to client)

Optional (enables Dhan real-time, replaces Yahoo once configured):
  DHAN_ACCESS_TOKEN               long-lived API token from dhan.co
  DHAN_CLIENT_ID                  your Dhan user ID

Without Dhan env vars → falls through to Yahoo. Same data you have today,
but cached 10s across all users, dramatically reducing Yahoo rate-limit
hits and fixing the 2-hour-stale problem.
"""

import os
import re
import json
import time
import urllib.request
import urllib.error
import concurrent.futures
from datetime import datetime
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, quote as url_quote

import os as _os_yp, sys as _sys_yp
_sys_yp.path.insert(0, _os_yp.path.dirname(_os_yp.path.abspath(__file__)))
from _yahoo_price import pick_price, yahoo_get  # noqa: E402
from _prev_close import apply_eod_prev, settle, size_unsure  # noqa: E402
import _share_events  # noqa: E402
import _supa_http  # noqa: E402

try:
    from zoneinfo import ZoneInfo  # py3.9+
    _IST = ZoneInfo("Asia/Kolkata")
except Exception:   # pragma: no cover — older Pythons fall back to UTC offset
    _IST = None

SUPA_URL = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
SUPA_SRV = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
DHAN_TOKEN = os.environ.get("DHAN_ACCESS_TOKEN", "").strip()
DHAN_CLIENT = os.environ.get("DHAN_CLIENT_ID", "").strip()

# Cache TTL — tuned per market state instead of a single constant.
# Reasoning:
#   * Market OPEN (Mon-Fri 09:15-15:30 IST): prices tick every second, so we
#     want a short cache so the displayed number never lags more than a few
#     seconds. 5s is short enough that humans can't tell it's cached but long
#     enough that a burst of clients all polling the same symbol only hits
#     Yahoo/Dhan once per 5-second window.
#   * Market CLOSED: the official closing tick is frozen until next session,
#     so there is nothing to refresh for. 5 minutes keeps the number in memory
#     between pageloads while virtually eliminating upstream traffic.
# The env var QUOTE_CACHE_TTL_MS still wins if explicitly set — infra people
# can override without touching the code path.
CACHE_TTL_OPEN_MS = int(os.environ.get("QUOTE_CACHE_TTL_OPEN_MS", "5000"))
CACHE_TTL_CLOSED_MS = int(os.environ.get("QUOTE_CACHE_TTL_CLOSED_MS", "300000"))
CACHE_TTL_MS_DEFAULT = int(os.environ.get("QUOTE_CACHE_TTL_MS", "0"))   # 0 → use open/closed split


def is_market_open_ist(now_ms=None):
    """True during IST market hours (Mon-Fri 09:15-15:30). Holidays ignored
    (they are rare and the cost of treating them as 'open' is one upstream
    hit per 5s that returns yesterday's close)."""
    if _IST is None:
        # Pre-3.9 runtime with no zoneinfo — be conservative and behave as
        # "closed" so we don't accidentally spam upstream with a 5s TTL over
        # a wrong timezone guess. Vercel Python runtime is 3.9+ so this
        # branch is dead code in practice; kept for local-dev safety.
        return False
    try:
        ms = now_ms if now_ms is not None else int(time.time() * 1000)
        t = datetime.fromtimestamp(ms / 1000, tz=_IST)
        if t.weekday() >= 5:   # 5 = Sat, 6 = Sun
            return False
        mins = t.hour * 60 + t.minute
        return (9 * 60 + 15) <= mins < (15 * 60 + 30)
    except Exception:
        return False


def current_ttl_ms():
    """Active TTL for this moment. Honours QUOTE_CACHE_TTL_MS override."""
    if CACHE_TTL_MS_DEFAULT:
        return CACHE_TTL_MS_DEFAULT
    return CACHE_TTL_OPEN_MS if is_market_open_ist() else CACHE_TTL_CLOSED_MS


# Back-compat: module-level constant still exported (used by other parts of
# the codebase that introspect it for `cache_ttl_ms` in the JSON response).
CACHE_TTL_MS = CACHE_TTL_OPEN_MS   # "worst case" default for static refs

_SYMBOL_RE = re.compile(r"^[A-Z0-9.\-\^=_&]{1,24}$")
_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
       "AppleWebKit/537.36 (KHTML, like Gecko) "
       "Chrome/125.0.0.0 Safari/537.36")

YAHOO_HOSTS = [
    "https://query1.finance.yahoo.com/v8/finance/chart",
    "https://query2.finance.yahoo.com/v8/finance/chart",
]
MAX_SYMBOLS = 80


# --------------------------------------------------------------------------
# Supabase cache (uses PostgREST with service_role auth)
# --------------------------------------------------------------------------

def _supa_headers():
    return {
        "apikey": SUPA_SRV,
        "Authorization": f"Bearer {SUPA_SRV}",
        "Content-Type": "application/json",
    }


_CACHE_COLS = ("symbol,price_paise,prev_close_paise,change_pct,day_high_paise,"
               "day_low_paise,volume,ts_ms,source,cached_at_ms")


def read_cache(symbols, ttl_ms=None):
    """Returns {symbol: row_dict} for rows WRITTEN to cache within ttl_ms.
    Filters on cached_at_ms (when our server wrote), NOT ts_ms (Yahoo market
    time, which can be hours stale during Yahoo lag)."""
    if not (SUPA_URL and SUPA_SRV) or not symbols:
        return {}
    effective_ttl = ttl_ms if ttl_ms is not None else current_ttl_ms()
    cutoff = int(time.time() * 1000) - effective_ttl
    sym_list = ",".join(f'"{s}"' for s in symbols)
    # Encoded: a raw "&" (M&M, J&KBANK) cut the filter short, PostgREST
    # answered 400 and every symbol in the batch was refetched from Yahoo.
    # 642 of 8,161 reads on 17 Oct 2026.
    path = ("/rest/v1/quote_cache"
            f"?symbol=in.({url_quote(sym_list, safe=',')})"
            f"&cached_at_ms=gte.{cutoff}"
            f"&select={_CACHE_COLS}")
    try:
        status, body = _supa_http.request("GET", path, headers=_supa_headers(), timeout=3)
        if status != 200:
            return {}
        return {row["symbol"]: row for row in json.loads(body.decode("utf-8"))}
    except Exception:
        return {}


# --------------------------------------------------------------------------
# The morning of a split or bonus. At 09:14 IST the database divides the saved
# price (job share-events). Until the first trade the source still sends the
# last close, for the old share or already divided. _prev_close.settle() puts
# NSE's own close, divided, in its place. From 09:13 write_cache() saves no
# price from before the event: saved before the job runs, it would be divided
# a second time. keep_settled() saves the settled one once the job is through.
# --------------------------------------------------------------------------

def _from_before_a_split(row, now_ms):
    for day, _ in _share_events.near(row["symbol"], now_ms):
        if _share_events.turns(day) <= now_ms and (row.get("ts_ms") or 0) < _share_events.opens(day):
            return True
    return False


_kept = set()   # what this instance has saved: (symbol, size day, paise, after the close)


def keep_settled(quotes):
    """Orders and daily notes price from quote_cache: give them the number the
    page shows. Only once the database has changed the shares, and never over
    a price from a trade of the day: both writes leave a newer row alone."""
    if not (SUPA_URL and SUPA_SRV):
        return
    for s, q in quotes.items():
        if not q or not q.get("split_done"):
            continue
        now_ms = int(time.time() * 1000)
        row = _to_cache_row(q)
        # Once more after the close: the daily note takes only what was saved since.
        closed = now_ms >= _share_events.at(_share_events.day_of(now_ms), 15 * 60 + 30)
        key = (s, q["size_day"], row["price_paise"], closed)
        if key in _kept:
            continue
        days = [d for d, _ in _share_events.near(s, now_ms) if _share_events.turns(d) <= now_ms]
        if not days or row["ts_ms"] >= _share_events.opens(days[-1]):
            continue
        body = json.dumps(row).encode("utf-8")
        try:
            new, _ = _supa_http.request("POST", "/rest/v1/quote_cache", body=body, timeout=2, headers={
                **_supa_headers(), "Prefer": "resolution=ignore-duplicates,return=minimal"})
            old, _ = _supa_http.request(
                "PATCH", f"/rest/v1/quote_cache?symbol=eq.{url_quote(s, safe='')}&ts_ms=lt.{_share_events.opens(days[-1])}",
                body=body, timeout=2, headers={**_supa_headers(), "Prefer": "return=minimal"})
            if new < 300 and old < 300:
                _kept.add(key)
        except Exception as e:
            print(f"[live-quote] settled price of {s} not saved: {str(e)[:120]}")


# Per-instance memory of quote rows (same shape as quote_cache rows), keyed
# by symbol. Warm Vercel instances serve many requests, so this absorbs most
# repeat lookups without a database round-trip.
_MEM = {}

_last_write_error = {"status": None, "body": None, "key_prefix": None}

def write_cache(rows):
    """Upsert rows into quote_cache. Stores last failure for diagnostics."""
    global _last_write_error
    if not (SUPA_URL and SUPA_SRV) or not rows:
        _last_write_error = {"status": "skipped", "body": "SUPA_URL or SUPA_SRV empty", "key_prefix": None}
        return
    # One row per symbol, in symbol order. Two requests upserting overlapping
    # batches in different orders locked each other's rows ("deadlock
    # detected", 25 Oct); a fixed order means they queue instead.
    rows = sorted({r["symbol"]: r for r in rows}.values(), key=lambda r: r["symbol"])
    now_ms = int(time.time() * 1000)
    rows = [r for r in rows if not _from_before_a_split(r, now_ms)]
    if not rows:
        return
    headers = _supa_headers()
    headers["Prefer"] = "resolution=merge-duplicates,return=minimal"
    body = json.dumps(rows).encode("utf-8")
    try:
        status, resp = _supa_http.request("POST", "/rest/v1/quote_cache",
                                          body=body, headers=headers, timeout=3)
        err_body = None if status < 300 else resp.decode("utf-8", "replace")[:300]
        _last_write_error = {"status": status, "body": err_body, "key_prefix": SUPA_SRV[:12] + "..."}
    except Exception as e:
        _last_write_error = {"status": "exception", "body": str(e)[:200], "key_prefix": SUPA_SRV[:12] + "..."}


# --------------------------------------------------------------------------
# Dhan REST — LTP batch endpoint (free with Dhan account)
# Returns {symbol: quote-dict} or {} if unconfigured/failed.
# Symbols that aren't in dhan_instruments are silently skipped so Yahoo
# can pick them up.
# --------------------------------------------------------------------------

def fetch_dhan_ltp(symbols):
    if not (DHAN_TOKEN and DHAN_CLIENT and SUPA_URL and SUPA_SRV):
        return {}
    # Resolve symbols → Dhan security_ids via the mapping table.
    sym_list = ",".join(f'"{s}"' for s in symbols)
    mapping_url = (f"{SUPA_URL}/rest/v1/dhan_instruments"
                   f"?symbol=in.({url_quote(sym_list, safe=',')})&select=symbol,security_id,exchange_segment")
    try:
        req = urllib.request.Request(mapping_url, headers=_supa_headers())
        with urllib.request.urlopen(req, timeout=3) as r:
            mapping_rows = json.loads(r.read().decode("utf-8"))
    except Exception:
        return {}
    if not mapping_rows:
        return {}
    # Group by exchange segment → list of security_ids (Dhan's LTP endpoint format).
    by_segment = {}
    id_to_sym = {}
    for row in mapping_rows:
        seg = row.get("exchange_segment") or "NSE_EQ"
        sid = row["security_id"]
        by_segment.setdefault(seg, []).append(sid)
        id_to_sym[(seg, sid)] = row["symbol"]
    payload = {seg: ids for seg, ids in by_segment.items()}
    req = urllib.request.Request(
        "https://api.dhan.co/v2/marketfeed/ltp",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "access-token": DHAN_TOKEN,
            "client-id": DHAN_CLIENT,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=4) as r:
            data = json.loads(r.read().decode("utf-8"))
    except Exception:
        return {}
    # Dhan response: {"data": {"NSE_EQ": {"11536": {"last_price": 1360.8, ...}}}}
    out = {}
    for seg, per_seg in (data.get("data") or {}).items():
        for sid_str, info in per_seg.items():
            try:
                sid = int(sid_str)
            except (TypeError, ValueError):
                continue
            sym = id_to_sym.get((seg, sid))
            if not sym:
                continue
            price = info.get("last_price") or info.get("ltp")
            if price is None:
                continue
            prev = info.get("previous_close") or info.get("close") or price
            out[sym] = {
                "symbol": sym,
                "price": float(price),
                "prev_close": float(prev),
                "change_pct": ((float(price) - float(prev)) / float(prev)) if prev else 0.0,
                "day_high": float(info.get("high") or price),
                "day_low": float(info.get("low") or price),
                "volume": int(info.get("volume") or 0),
                "ts_ms": int(time.time() * 1000),
                "source": "dhan",
                "currency": "INR",
            }
    return out


# --------------------------------------------------------------------------
# Yahoo fallback (mirrors api/quotes.py fetch_one but inlined + concurrent)
# --------------------------------------------------------------------------

def _indian_symbol(s):
    """A plain NSE symbol, or a BSE one written with .BO. A row written here is
    a price students can trade at, so a ticker from any other market (which
    also carries a dot) is refused before it is asked for."""
    return bool(_SYMBOL_RE.match(s)) and ("." not in s or s.endswith(".BO"))


# {symbol: (ticker, day)}, per instance: where Yahoo has a share that is not
# under ".NS". "-SM.NS" is then asked alone for the rest of the day. ".BO" only
# means "no -SM.NS here": ".NS" is still asked first every time, because one
# false 404 must not put an NSE share on the other exchange's prices.
_OTHER_TICKER = {}
_SM_MAX_AGE_MS = 7 * 24 * 3600 * 1000


def fetch_yahoo_one(symbol):
    # The universe ships 1,145 BSE rows and 542 NSE_SME rows alongside
    # 2,680 NSE ones, but this only ever asked Yahoo for ".NS", so every
    # BSE-only listing resolved to nothing. Try NSE first (unchanged for
    # the common case), then fall back to ".BO". Costs one extra request
    # only for symbols that were previously returning no price at all.
    #
    # NSE SME shares are at Yahoo as "GOLDSTAR-SM.NS" (24 Dec 2026: 30 of 30
    # tried, high, low and volume as in NSE's own list). "GOLDSTAR.NS" does
    # not exist or is an old entry marked MUTUALFUND without live prices.
    # "-SM" is asked only after Yahoo itself said that about ".NS", never
    # because of a timeout, and the old entry stays the last resort.
    ns, sm = f"{symbol}.NS", f"{symbol}-SM.NS"
    today = int(time.time() // 86400)  # a share can move from SME to the main list
    known, day = _OTHER_TICKER.get(symbol, (None, 0))
    known = known if day == today else None
    bo = f"{symbol}.BO"
    tickers = [symbol] if "." in symbol else [sm] if known == sm else [ns, bo] if known == bo else [ns, sm, bo]
    missing, old = {ns: 0, sm: 0}, None  # how often Yahoo itself said "not found"
    for ticker, base in ((t, b) for t in tickers for b in YAHOO_HOSTS):
        not_ns = old is not None or missing[ns] == len(YAHOO_HOSTS)
        if (ticker == ns and old) or (ticker == sm and not (known or not_ns)):
            continue
        if ticker == bo and old:
            break  # it has a price at NSE, so never the other exchange's
        try:
            url = f"{base}/{url_quote(ticker, safe='.')}?interval=1d&range=5d"
            data = json.loads(yahoo_get(url, {
                "User-Agent": _UA,
                "Accept": "application/json,text/plain,*/*",
                "Accept-Language": "en-US,en;q=0.9",
            }, 3.5))
            result = (data.get("chart") or {}).get("result") or [{}]
            if not result:
                continue
            meta = result[0].get("meta") or {}
            if (meta.get("currency") or "INR") != "INR":
                continue
            # pick_price, not meta.regularMarketPrice: for Yahoo's mislabelled
            # SME listings the meta price is frozen at 2024-07-23 while bars
            # keep trading. See handlers/_yahoo_price.py.
            price, picked_ts, prev_from_chart = pick_price(result[0])
            if price is None:
                continue
            stale_meta = picked_ts is not None and picked_ts != (meta.get("regularMarketTime") or 0)
            if stale_meta:
                prev = prev_from_chart or price
            else:
                prev = (meta.get("regularMarketPreviousClose")
                        or meta.get("previousClose")
                        or prev_from_chart
                        or meta.get("chartPreviousClose")
                        or price)
            if not picked_ts:
                # No time: that of the last bar with a price, else 0. Never
                # "now": orders fill only on a price from after them, and with
                # 0 the matcher and the database both refuse.
                bars = ((result[0].get("indicators") or {}).get("quote") or [None])[0] or {}
                picked_ts = max((t for t, c in zip(result[0].get("timestamp") or [], bars.get("close") or [])
                                 if t and c is not None), default=0)
            ts_ms = int(picked_ts) * 1000
            quote = {
                "symbol": symbol,
                "price": float(price),
                "prev_close": float(prev),
                "change_pct": ((float(price) - float(prev)) / float(prev)) if prev else 0.0,
                "day_high": float((not stale_meta and meta.get("regularMarketDayHigh")) or price),
                "day_low": float((not stale_meta and meta.get("regularMarketDayLow")) or price),
                "volume": int((not stale_meta and meta.get("regularMarketVolume")) or 0),
                "ts_ms": ts_ms,
                "source": "yahoo",
                "currency": meta.get("currency") or "INR",
            }
            if ticker == ns and meta.get("instrumentType") == "MUTUALFUND":
                old = quote
                continue
            # An SME entry without a price for days may be what is left of a
            # share that moved to the main list: ".NS" is asked again then.
            if (ticker == sm and not_ns and ts_ms > time.time() * 1000 - _SM_MAX_AGE_MS) or (
                    ticker == bo and not_ns and missing[sm] == len(YAHOO_HOSTS)):
                _OTHER_TICKER[symbol] = (ticker, today)
            return quote
        except urllib.error.HTTPError as e:
            if e.code == 404 and ticker in missing:
                missing[ticker] += 1
        except Exception:
            continue
    _OTHER_TICKER.pop(symbol, None)
    return old


YAHOO_BATCH_TIMEOUT_S = 8

# The browser aborts /api/live-quote after 7 s (FETCH_TIMEOUT_MS in
# js/data/marketData.js). An answer that arrives later is thrown away even
# though it carries the last known real price for every symbol with a
# cache row, and the browser then asks /api/quotes and one /api/quote per
# symbol instead: ~60 extra Yahoo calls per chunk while Yahoo is already
# slow (21 Nov 2026: live-quote 8.1-8.4 s, then bursts of 16 s /api/quote
# 502s). So the HTTP path stops waiting on Yahoo at this many seconds after
# the request started; stragglers fall back to their last known price.
LIVE_YAHOO_DEADLINE_S = 5.0

# How old a cached REAL price may be and still be served when nothing fresher
# exists (by write time, cached_at_ms). Beyond this, null — and the UI says
# "no price" rather than showing a months-old number as current.
LAST_KNOWN_MAX_AGE_MS = 14 * 24 * 3600 * 1000


def fetch_yahoo_batch(symbols, timeout_s=None):
    out = {}
    if not symbols:
        return out
    # NOT `with ThreadPoolExecutor` + `as_completed(timeout=8)`. That pair
    # never bounded anything: as_completed RAISED TimeoutError out of this
    # function (uncaught upstream, so the whole request failed), and leaving
    # the `with` block first waited for every thread -- up to 2 tickers x 2
    # hosts x 3.5s each. One slow symbol cost the entire batch, quotes that
    # had already arrived were never cached, and a cold 40-symbol chunk took
    # 24-45s (measured 2026-09-26). wait() returns what finished; stragglers
    # are abandoned rather than awaited.
    ex = concurrent.futures.ThreadPoolExecutor(max_workers=min(40, len(symbols)))
    try:
        futures = {ex.submit(fetch_yahoo_one, s): s for s in symbols}
        wait_s = YAHOO_BATCH_TIMEOUT_S if timeout_s is None else min(timeout_s, YAHOO_BATCH_TIMEOUT_S)
        done, _ = concurrent.futures.wait(futures, timeout=wait_s)
        for f in done:
            try:
                r = f.result()
                if r:
                    out[futures[f]] = r
            except Exception:
                pass
    finally:
        ex.shutdown(wait=False, cancel_futures=True)
    return out


# --------------------------------------------------------------------------
# HTTP handler
# --------------------------------------------------------------------------

def _to_cache_row(q):
    """Convert a fetched quote dict to a quote_cache row.
    ts_ms  = upstream market time (Yahoo regularMarketTime / Dhan trade ts).
    cached_at_ms = when OUR server wrote this row. Used for TTL eviction.
    """
    return {
        "symbol": q["symbol"],
        "price_paise": int(round(q["price"] * 100)),
        "prev_close_paise": int(round(q["prev_close"] * 100)),
        "day_high_paise": int(round(q["day_high"] * 100)),
        "day_low_paise": int(round(q["day_low"] * 100)),
        "volume": q.get("volume", 0),
        "change_pct": q.get("change_pct", 0.0),
        "ts_ms": q["ts_ms"],
        "cached_at_ms": int(time.time() * 1000),
        "source": q.get("source", "yahoo"),
    }


def _quote_from_cache_row(row):
    """Convert a cache row back into the public API shape (rupees, not paise)."""
    return {
        "symbol": row["symbol"],
        "price": row["price_paise"] / 100.0,
        "prev_close": (row.get("prev_close_paise") or 0) / 100.0,
        "change_pct": row.get("change_pct") or 0.0,
        "day_high": (row.get("day_high_paise") or 0) / 100.0,
        "day_low": (row.get("day_low_paise") or 0) / 100.0,
        "volume": row.get("volume") or 0,
        "ts_ms": row["ts_ms"],
        "source": row.get("source") or "yahoo",
        "currency": "INR",
        "cached": True,
    }


def _older_than_known(symbol, q):
    """On the day of a split the source can fall back to the close before it
    after it has sent a trade. The trade stays."""
    now_ms = int(time.time() * 1000)
    days = [d for d, _ in _share_events.near(symbol, now_ms) if _share_events.turns(d) <= now_ms]
    known = (_MEM.get(symbol) or {}).get("ts_ms") or 0
    return bool(days) and (q.get("ts_ms") or 0) < _share_events.opens(days[-1]) <= known


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        q = parse_qs(urlparse(self.path).query)
        # Accept either `symbols=A,B` (batch) or `symbol=X` (single, for the
        # refresh-button path which hits /api/quote but we support here too
        # for the StockDetail freshness refresh button).
        raw = (q.get("symbols") or [""])[0]
        if not raw:
            raw = (q.get("symbol") or [""])[0]
        raw_syms = [s.strip().upper() for s in raw.split(",") if s.strip()][:MAX_SYMBOLS]
        # Filter regex AND drop MF symbols — they have no Yahoo coverage.
        # Front-end's symbolsToPoll() in stocks.js already excludes kind="MF",
        # but defence-in-depth: if a stale cache or tab-switch race lands an
        # MF symbol here, drop it silently rather than burning a 5s Yahoo
        # round-trip per MF only to 404.
        syms = [s for s in raw_syms if _indian_symbol(s) and not s.startswith("MF_")]
        # nocache=1 skips the Supabase cache read entirely and forces an
        # upstream fetch. Response gets a no-store Cache-Control so the
        # Vercel edge + browser can't serve their own cached copy.
        nocache = (q.get("nocache") or ["0"])[0] == "1"
        if not syms:
            self._json(400, {"ok": False, "error": "no_valid_symbols"}, nocache=nocache)
            return

        t0 = time.time()
        ttl_ms = current_ttl_ms()
        market_open = is_market_open_ist()

        # 1. Cache sweep (skipped when nocache=1). One read covers both the
        # fresh rows and the last-known fallback in step 3b: a second
        # quote_cache read per request was ~1 in 6 of all Supabase calls.
        #
        # Memory first. Rows this function instance fetched or read recently
        # are reused without a Supabase call: one quote_cache read per request
        # was the biggest single share of Supabase egress (22,794 reads on
        # 18 Oct 2026, a closed-market Saturday). Supabase is read only when
        # memory can't answer, and while the market is open not at all for
        # the live path: a 5-second-old row from another instance is no
        # better than asking the source again.
        cutoff = int(time.time() * 1000) - ttl_ms
        cached, stale = {}, {}
        if not nocache:
            for s in syms:
                row = _MEM.get(s)
                if row:
                    ((cached if (row.get("cached_at_ms") or 0) >= cutoff else stale))[s] = row
            need_db = [s for s in syms if s not in cached and s not in stale]
            if need_db and not market_open:
                for s, row in read_cache(need_db, ttl_ms=LAST_KNOWN_MAX_AGE_MS).items():
                    _MEM[s] = row
                    ((cached if (row.get("cached_at_ms") or 0) >= cutoff else stale))[s] = row
        missing = [s for s in syms if s not in cached]

        # 2. Source chain for misses: Dhan → Yahoo
        fresh = {}
        if missing:
            if DHAN_TOKEN:
                fresh = fetch_dhan_ltp(missing)
            yahoo_targets = [s for s in missing if s not in fresh]
            if yahoo_targets:
                budget = max(1.0, LIVE_YAHOO_DEADLINE_S - (time.time() - t0))
                y = fetch_yahoo_batch(yahoo_targets, timeout_s=budget)
                fresh.update(y)

        # 3. Previous close from NSE's own EOD file, not Yahoo's bars (a
        # null session bar made it two days old; see _prev_close.py). Then
        # write fresh rows back to cache.
        if fresh:
            for s in [s for s, q in fresh.items() if _older_than_known(s, q)]:
                del fresh[s]
            apply_eod_prev(fresh)
            for q in fresh.values():
                _MEM[q["symbol"]] = _to_cache_row(q)
            # Still written: trades and order fills price from quote_cache.
            write_cache([_MEM[q["symbol"]] for q in fresh.values() if not size_unsure(q)])

        # 3b. Last known REAL price for anything still missing. A symbol with
        # no live feed (Yahoo has no listing for many new NSE SME stocks) used
        # to come back null, and the browser then displayed an INVENTED price
        # from its synthetic walk — users placed orders at those numbers
        # (ADISOFT at Rs 1,186.95; its real NSE close was Rs 259.50). An old
        # real price, labelled with its own timestamp, beats a made-up one.
        # The nightly NSE end-of-day ingest (admin-ingest-eod) keeps these
        # rows populated for every listed stock.
        still_missing = [s for s in syms if s not in fresh and s not in cached]
        last_known = {s: stale[s] for s in still_missing if s in stale}
        need_db = [s for s in still_missing if s not in last_known]
        if need_db:
            for s, row in read_cache(need_db, ttl_ms=LAST_KNOWN_MAX_AGE_MS).items():
                _MEM[s] = row
                last_known[s] = row

        # 4. Build response
        quotes = {}
        for s in syms:
            if s in fresh:
                quotes[s] = fresh[s]
            elif s in cached:
                quotes[s] = _quote_from_cache_row(cached[s])
            elif s in last_known:
                quotes[s] = _quote_from_cache_row(last_known[s])
            else:
                quotes[s] = None
        # A row from before 09:13 and a share no source answered for, too.
        settle(quotes)
        keep_settled(quotes)

        hits = sum(1 for v in quotes.values() if v)
        # No copy from before the open may hide the first prices of the day.
        now_ms = int(time.time() * 1000)
        to_open_ms = _share_events.opens(_share_events.day_of(now_ms)) - now_ms
        if to_open_ms > 0 and is_market_open_ist(now_ms + to_open_ms):
            ttl_ms = min(ttl_ms, max(1000, to_open_ms))
        # Nor may one live past the morning's change of size.
        change_s = _share_events.next_change_s(syms, now_ms)
        if change_s is not None:
            waits = any(q and q.get("split_done") is False for q in quotes.values())
            ttl_ms = min(ttl_ms, 5000 if waits else change_s * 1000)
        latency_ms = int((time.time() - t0) * 1000)
        self._json(200, {
            "ok": True,
            "quotes": quotes,
            "hits": hits,
            "total": len(syms),
            "cached_count": len(cached),
            "fresh_count": len(fresh),
            "latency_ms": latency_ms,
            "cache_ttl_ms": ttl_ms,
            "market_open": market_open,
            "sources_enabled": {
                "dhan": bool(DHAN_TOKEN),
                "yahoo": True,
                "cache": bool(SUPA_URL and SUPA_SRV),
            },
        }, nocache=nocache, ttl_ms=ttl_ms)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def _json(self, code, obj, nocache=False, ttl_ms=None):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        if nocache:
            # Refresh-button path — propagate no-store all the way out.
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
            self.send_header("Pragma", "no-cache")
        else:
            # Edge-cache in lockstep with our Supabase TTL (market-aware).
            # Open: 5s edge TTL. Closed: 300s edge TTL.
            edge_ttl = max(1, (ttl_ms if ttl_ms is not None else current_ttl_ms()) // 1000)
            self.send_header("Cache-Control", f"public, max-age={edge_ttl}")
            # Shared Vercel edge copy: identical requests from different
            # visitors inside the TTL are answered without running this
            # function at all (plain max-age is browser-only).
            self.send_header("CDN-Cache-Control", f"public, s-maxage={edge_ttl}")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)
