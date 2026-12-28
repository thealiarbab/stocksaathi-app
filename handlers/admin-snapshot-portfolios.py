"""GET/POST /api/admin-snapshot-portfolios — daily mark-to-market portfolio snapshot.

Writes one `portfolio_history` row per trading user, valuing their holdings at
LIVE prices, so the "Value over time" chart on #/portfolio actually moves.

WHY THIS EXISTS
---------------
Until 2026-09-13 the only writer to portfolio_history was
trg_transaction_portfolio_snapshot, which fires on each trade and values
holdings at COST BASIS (qty * avg_cost_paise). Cost basis makes a BUY
value-neutral — Rs X of cash becomes Rs X of stock — so a buy-and-hold
user's entire series is a dead-flat line at their starting cash. It cannot
express a gain or a loss. 11 of the 42 users with history had exactly that.

The valuation therefore has to happen where live prices live, which is here,
not in Postgres. quote_cache is NOT a substitute: it is a demand-filled TTL
cache, and only 1 of 128 currently-held symbols had a quote fresher than
7 days. Valuing from it would stamp April prices as today's number.

FLOW
----
  1. Read every distinct symbol held by anyone, page by page: the database
     gives at most 1,000 rows a call.
  2. Take the prices quote_cache got after today's close. Most are there: the
     warm-up at 15:45 has just asked for them.
  3. Price the rest, the most held first, in groups of 400, through the same
     chain /api/live-quote uses:
        Dhan REST -> Yahoo v8/chart
     Reuses that module's functions rather than duplicating the fallback
     logic, so there is one place where pricing behaviour is defined.
     What came back is saved in quote_cache too. No new group starts once a
     third of the function's time is gone.
  4. Hand the symbol -> paise map to admin_portfolio_snapshot_mtm(jsonb),
     which writes one daily_snapshot per trading user. A symbol without a
     price here gets its last saved quote (7 days), else the last close of NSE
     or BSE, and only then what was paid. Mutual funds (MF_* symbols) have no
     quote anywhere: the RPC takes their NAV from mf_master.

IDEMPOTENT: the RPC writes one daily_snapshot per user and day; a second run
refreshes the values of that row.

Auth: Authorization: Bearer <ADMIN_TOKEN>   (manual trigger)
   OR Authorization: Bearer <CRON_SECRET>   (scheduled callers)
"""

import importlib.util
import json
import os
import pathlib
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler

_DIR = pathlib.Path(__file__).resolve().parent
if str(_DIR) not in sys.path:
    sys.path.insert(0, str(_DIR))
from _budget import Budget  # noqa: E402

SUPA_URL    = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
SUPA_SRV    = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "").strip()
CRON_SECRET = os.environ.get("CRON_SECRET", "").strip()

# One group is one call of live-quote's fetch: 40 threads, 8 s at most.
GROUP = 400
# PostgREST gives at most this many rows a call, whatever `limit` says.
PAGE = 1000
# A group takes up to 15 s with its saving, the RPC up to 25 s, of 60 s in all.
LAST_START_S = 20

IST = timezone(timedelta(hours=5, minutes=30))


def _supa_headers(extra=None):
    h = {
        "apikey": SUPA_SRV,
        "Authorization": f"Bearer {SUPA_SRV}",
        "Content-Type": "application/json",
    }
    if extra:
        h.update(extra)
    return h


def _auth_ok(authz_header):
    """Length-checked, constant-time-ish compare against either accepted token."""
    if not authz_header:
        return False
    raw = authz_header
    if raw.lower().startswith("bearer "):
        raw = raw[7:]
    raw = raw.strip()
    if not raw:
        return False
    for expected in (ADMIN_TOKEN, CRON_SECRET):
        if not expected:
            continue
        if len(raw) != len(expected):
            continue
        diff = 0
        for a, b in zip(raw, expected):
            diff |= ord(a) ^ ord(b)
        if diff == 0:
            return True
    return False


def _live_quote_module():
    """Load handlers/live-quote.py, reusing _shim.py's cache key so the module
    is not parsed twice when both routes are hit in one warm container."""
    key = "ss_handler_live_quote"
    cached = sys.modules.get(key)
    if cached is not None:
        return cached
    spec = importlib.util.spec_from_file_location(key, _DIR / "live-quote.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[key] = mod
    spec.loader.exec_module(mod)
    return mod


def _get(path):
    req = urllib.request.Request(f"{SUPA_URL}/rest/v1/{path}", headers=_supa_headers())
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read().decode("utf-8"))


def _held_symbols():
    """Every distinct symbol held by any user, the most held first. PostgREST
    has no DISTINCT, so we pull the column and count here."""
    holders = Counter()
    after = ""
    while True:
        rows = _get("holdings?select=id,symbol&qty=gt.0&order=id.asc"
                    f"&limit={PAGE}{after}")
        for row in rows:
            s = (row.get("symbol") or "").strip()
            if s:
                holders[s] += 1
        if len(rows) < PAGE:
            return [s for s, _ in sorted(holders.items(), key=lambda x: (-x[1], x[0]))]
        # By id, not by row number: a trade in between moves the row numbers.
        after = f"&id=gt.{rows[-1]['id']}"


def _closing_prices(symbols, now=None):
    """symbol -> paise, from quotes saved after today's close (15:40 IST, when
    the closing auction is over). Empty before that and at the weekend."""
    now = now or datetime.now(IST)
    close = now.replace(hour=15, minute=40, second=0, microsecond=0)
    if now <= close or now.weekday() > 4:
        return {}
    lq = _live_quote_module()
    ttl_ms = int((now - close).total_seconds() * 1000)
    out = {}
    for i in range(0, len(symbols), 200):        # the names stand in the address
        for sym, row in lq.read_cache(symbols[i:i + 200], ttl_ms).items():
            if (row.get("price_paise") or 0) > 0 and row.get("source") != "nse_eod":
                out[sym] = int(row["price_paise"])
    return out


def _price_symbols(symbols):
    """symbol -> price in PAISE, via the same chain /api/live-quote uses.

    Symbols that cannot be priced are simply absent from the returned map;
    the RPC looks for a saved price for those.
    """
    lq = _live_quote_module()
    quotes = {}

    # Dhan first when configured — it is the real-time source; Yahoo is the
    # rate-limited fallback that Vercel IPs frequently get throttled on.
    try:
        if getattr(lq, "DHAN_TOKEN", "") and getattr(lq, "DHAN_CLIENT", ""):
            quotes.update(lq.fetch_dhan_ltp(symbols) or {})
    except Exception as e:
        print(f"[snapshot] dhan leg failed, falling through to yahoo: {e}")

    missing = [s for s in symbols if s not in quotes]
    if missing:
        try:
            quotes.update(lq.fetch_yahoo_batch(missing) or {})
        except Exception as e:
            print(f"[snapshot] yahoo leg failed: {e}")

    # A share that has not traded since its split: the close, divided.
    try:
        lq.settle(quotes)
    except Exception as e:
        print(f"[snapshot] split prices not settled: {e}")

    prices = {}
    cache_rows = []
    for sym, q in quotes.items():
        try:
            paise = int(round(float(q["price"]) * 100))
        except Exception:
            continue
        if paise <= 0:
            continue
        prices[sym] = paise
        try:
            if not lq.size_unsure(q):
                cache_rows.append(lq._to_cache_row(q))
        except Exception:
            pass

    # Warm quote_cache with what we just paid for. Best-effort: a failed
    # cache write must never fail the snapshot.
    if cache_rows:
        try:
            lq.write_cache(cache_rows)
        except Exception as e:
            print(f"[snapshot] quote_cache warm failed (non-fatal): {e}")

    return prices, {"requested": len(symbols), "priced": len(prices)}


def _call_rpc(prices):
    url = f"{SUPA_URL}/rest/v1/rpc/admin_portfolio_snapshot_mtm"
    body = json.dumps({"p_prices": prices}).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=_supa_headers(), method="POST")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def run_snapshot():
    t0 = time.time()
    if not SUPA_URL or not SUPA_SRV:
        return {"ok": False, "error": "supabase_not_configured"}

    budget = Budget(t0)
    symbols = _held_symbols()
    # MF_* have no quote coverage anywhere in the stack: the RPC takes the NAV.
    quotable = [s for s in symbols if not s.startswith("MF_")]

    prices = _closing_prices(quotable)
    from_cache = len(prices)
    left = [s for s in quotable if s not in prices]
    asked = 0
    while asked < len(left) and budget.elapsed() < LAST_START_S:
        group = left[asked:asked + GROUP]
        prices.update(_price_symbols(group)[0])
        asked += len(group)
    rpc = _call_rpc(prices)

    unpriced = [s for s in quotable if s not in prices]
    return {
        "ok": True,
        "symbols_held": len(symbols),
        "symbols_quotable": len(quotable),
        "symbols_mf_nav": len(symbols) - len(quotable),
        "symbols_from_cache": from_cache,
        "symbols_asked": asked,
        "symbols_not_asked": len(left) - asked,
        "symbols_priced": len(prices),
        # These took an older saved price in the RPC. The first ones, to look at.
        "unpriced": unpriced[:60],
        "rpc": rpc,
        "elapsed_ms": int((time.time() - t0) * 1000),
    }


class handler(BaseHTTPRequestHandler):
    def _reply(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def _run(self):
        if not _auth_ok(self.headers.get("Authorization")):
            return self._reply(401, {"ok": False, "error": "unauthorized"})
        try:
            return self._reply(200, run_snapshot())
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode("utf-8")[:400]
            except Exception:
                pass
            return self._reply(502, {"ok": False, "error": "upstream_failed",
                                     "status": e.code, "detail": detail})
        except Exception as e:
            return self._reply(500, {"ok": False, "error": "snapshot_failed",
                                     "detail": str(e)[:400]})

    def do_GET(self):  self._run()
    def do_POST(self): self._run()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.end_headers()
