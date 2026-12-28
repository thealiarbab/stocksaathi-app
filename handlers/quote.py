"""GET /api/quote?symbol=RELIANCE  —  single-symbol live quote.

Normalized JSON output so the client doesn't need to parse Yahoo's nested
structure. Where the price comes from: _price_source.py.
"""

import re
import json
import time
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

import os as _os_yp, sys as _sys_yp
_sys_yp.path.insert(0, _os_yp.path.dirname(_os_yp.path.abspath(__file__)))
from _price_source import DEADLINE_S as YAHOO_DEADLINE_S, yahoo_quote  # noqa: E402
from _yahoo_price import yahoo_get  # noqa: E402
from _prev_close import apply_eod_prev, settle  # noqa: E402


_SYMBOL_RE = re.compile(r"^[A-Z0-9.\-\^=_&]{1,24}$")


def fetch_one(symbol):
    """One price from Yahoo. Its rules are in _price_source.py. A share Yahoo
    does not carry is told apart from Yahoo not answering (404 and 502)."""
    quote, failed = yahoo_quote(symbol, lambda *a: yahoo_get(*a))
    return quote or {"error": "yahoo_unreachable" if failed else "no_data", "symbol": symbol}


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        q = parse_qs(urlparse(self.path).query)
        symbol = (q.get("symbol") or [""])[0].strip().upper()
        # nocache=1 is the refresh-button path — the frontend has explicitly
        # asked for an uncached tick. Signal downstream (Vercel edge, the
        # browser, any HTTP-aware proxy) to hand back a no-store response
        # rather than a recent cached one.
        nocache = (q.get("nocache") or ["0"])[0] == "1"
        if not symbol or not _SYMBOL_RE.match(symbol):
            self._json(400, {"ok": False, "error": "bad_symbol"}, nocache=nocache)
            return
        # MFs have no Yahoo coverage. Reject early so we don't burn 5-7 sec
        # hitting query1.finance.yahoo.com only to 404. Front-end uses
        # synthMFQuote() (NAV-based) for MF symbols and never sends them
        # here in practice — this guard catches accidental cross-calls.
        if symbol.startswith("MF_"):
            self._json(400, {"ok": False, "error": "mf_no_yahoo_quote",
                             "detail": "MF NAV is in inst.nav (AMFI catalog), not /api/quote"},
                       nocache=nocache)
            return
        data = fetch_one(symbol)
        if data.get("error"):
            # The morning of a split: NSE's close is known without the source.
            data = settle({symbol: None})[symbol] or data
        if data.get("error"):
            code = 404 if data["error"] == "no_data" else 502
            self._json(code, {"ok": False, **data}, nocache=nocache)
            return
        answer = {symbol: data}
        apply_eod_prev(answer)
        data = answer.get(symbol)
        if not data:  # another company's price
            self._json(404, {"ok": False, "error": "no_data", "symbol": symbol}, nocache=nocache)
            return
        self._json(200, {"ok": True, **data}, nocache=nocache)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.end_headers()

    def _json(self, code, obj, nocache=False):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        # Refresh-button path: tell every upstream cache "do NOT store this".
        # Normal path: 8-second edge cache — matches the client-side TTL and
        # absorbs burst traffic without going stale.
        if nocache:
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
            self.send_header("Pragma", "no-cache")
        else:
            self.send_header("Cache-Control", "public, max-age=8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)
