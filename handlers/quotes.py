"""GET /api/quotes?symbols=RELIANCE,TCS,INFY  —  batch quotes, parallel.

Fetches up to 60 symbols from Yahoo Finance concurrently (20 worker
threads). Returns a dict keyed by original symbol. Symbols without a
dot get '.NS' appended automatically.
"""

import re
import json
import urllib.request
import concurrent.futures
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

import os as _os_yp, sys as _sys_yp
_sys_yp.path.insert(0, _os_yp.path.dirname(_os_yp.path.abspath(__file__)))
from _price_source import yahoo_quote  # noqa: E402
from _prev_close import apply_eod_prev  # noqa: E402


# fetch_one's answer for a symbol Yahoo did not answer for (not "no data").
FAILED = "failed"

MAX_SYMBOLS = 60
WORKERS = 40   # higher concurrency — one thread per symbol so tail latency = slowest single call

_SYMBOL_RE = re.compile(r"^[A-Z0-9.\-\^=_&]{1,24}$")


def fetch_one(symbol):
    """One price from Yahoo (_price_source.py), None when Yahoo has none, FAILED
    when it did not answer. The browser asks the first kind again one by one
    and leaves the second for its next poll."""
    quote, failed = yahoo_quote(symbol, try_s=3.5)
    return quote or (FAILED if failed else None)


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        q = parse_qs(urlparse(self.path).query)
        raw = (q.get("symbols") or [""])[0]
        raw_syms = [s.strip().upper() for s in raw.split(",") if s.strip()][:MAX_SYMBOLS]
        # Silently drop malformed symbols — one bad apple shouldn't 400 the whole batch.
        syms = [s for s in raw_syms if _SYMBOL_RE.match(s)]
        if not syms:
            self._json(400, {"ok": False, "error": "no_valid_symbols"})
            return

        # wait(), not `with` + as_completed(timeout=...): that raised
        # TimeoutError on one slow symbol, failing the whole request after
        # waiting for every thread anyway. See live-quote.fetch_yahoo_batch.
        quotes = {s: None for s in syms}
        # Symbols Yahoo did not answer for in time: a real failure, or still
        # running when the wait ended.
        failed = set(syms)
        ex = concurrent.futures.ThreadPoolExecutor(max_workers=WORKERS)
        try:
            fut = {ex.submit(fetch_one, s): s for s in syms}
            done, _ = concurrent.futures.wait(fut, timeout=9)
            for f in done:
                try:
                    got = f.result()
                except Exception:
                    continue
                if got != FAILED:
                    failed.discard(fut[f])
                    quotes[fut[f]] = got
        finally:
            ex.shutdown(wait=False, cancel_futures=True)

        apply_eod_prev(quotes)
        quotes = {s: quotes.get(s) for s in syms}  # another company's price is taken out
        hits = sum(1 for v in quotes.values() if v)
        self._json(200, {"ok": True, "quotes": quotes, "hits": hits, "total": len(syms),
                         "failed": [s for s in syms if s in failed]})

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.end_headers()

    def _json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "public, max-age=5")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)
