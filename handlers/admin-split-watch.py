"""/api/admin-split-watch: asks Yahoo whether shares that trade only at BSE were split.

Called by the database (split_watch(), cron jobs bse-splits, -open and -day,
migration 2027-01-06a), on the minute and only when there is something to ask.
Which shares: admin_splits_to_ask(). What Yahoo says goes to admin_splits_answer().
This file decides nothing: the database takes a split only when our own prices show
the same ratio on the day Yahoo names, for the opening price too. A fall alone is never one.

At most 20 shares, 5 at a time, one request each. Yahoo's "no more" (429) ends the
call, and the database then waits 5 minutes. Asking stops after 5 s: pg_net sends
nothing else until the slowest answer is there (order matcher, sign-up mails).

Auth: Authorization: Bearer <ADMIN_TOKEN> or <CRON_SECRET>.
"""

import hmac
import json
import os
import pathlib
import sys
import threading
import time
import urllib.error
from datetime import datetime, timedelta, timezone
from fractions import Fraction
from http.server import BaseHTTPRequestHandler
from urllib.parse import quote as url_quote

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import _supa_http  # noqa: E402
from _price_source import HEADERS, HOSTS, _day_open  # noqa: E402
from _yahoo_price import pick_price, yahoo_get  # noqa: E402

ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "").strip()
CRON_SECRET = os.environ.get("CRON_SECRET", "").strip()
SUPA_SRV = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()

SHARES_PER_CALL = 20
AT_ONCE = 5
ASK_S = 5.0          # all questions together
ONE_S = 3.0          # one question
IST = timezone(timedelta(hours=5, minutes=30))
QUERY = "interval=1d&range=1mo&events=split"


def _auth_ok(header):
    if not header or not header.startswith("Bearer "):
        return False
    tok = header[7:].strip().encode()
    return any(s and hmac.compare_digest(tok, s.encode()) for s in (ADMIN_TOKEN, CRON_SECRET))


def whole(before, after):
    """(before, after) as small whole numbers, or (None, None). 1.555556 to 1 is 14
    to 9. 1277 to 1000 is what Yahoo writes for a company that was parted: no split, and
    1250 to 1000 is not one either. Written against 100 or more it is the owner's to decide."""
    try:
        if Fraction(str(before)) >= 100:
            return None, None
        f = Fraction(str(after)) / Fraction(str(before))
        small = f.limit_denominator(20) if f > 1 else 1 / (1 / f).limit_denominator(20)
        if f > 0 and small != 1 and abs(float(small / f) - 1) < 1e-4 and max(small.numerator, small.denominator) <= 100:
            return small.denominator, small.numerator
    except (ValueError, TypeError, ZeroDivisionError):
        pass
    return None, None


def answer_of(symbol, result):
    """One chart answer of Yahoo in the form of admin_splits_answer()."""
    splits = []
    for s in ((result.get("events") or {}).get("splits") or {}).values():
        if not s.get("date"):
            continue
        before, after = whole(s.get("denominator"), s.get("numerator"))
        words = str(s.get("splitRatio") or "%s:%s" % (s.get("numerator"), s.get("denominator")))[:60]
        splits.append([datetime.fromtimestamp(int(s["date"]), tz=IST).date().isoformat(), before, after, words])
    price, ts, _ = pick_price(result)
    if not price or not ts or ((result.get("meta") or {}).get("currency") or "INR") != "INR":
        return {"symbol": symbol, "ok": True, "splits": splits, "price": None, "open": None, "at": None}
    opened = _day_open(result, ts)
    return {"symbol": symbol, "ok": True, "splits": splits, "price": int(round(price * 100)),
            "open": int(round(opened * 100)) if opened else None, "at": int(ts) * 1000}


def ask(symbols, get=yahoo_get):
    """Answers in the order of the shares. One that was not asked any more, because
    Yahoo had enough or the time was up, counts as not answered."""
    out, left, stop, lock = {}, list(symbols), threading.Event(), threading.Lock()
    end = time.monotonic() + ASK_S

    def work():
        while not stop.is_set():
            with lock:
                if not left:
                    return
                symbol = left.pop(0)
            wait = min(ONE_S, end - time.monotonic())
            if wait < 0.5:
                return
            try:
                raw = get(f"{HOSTS[0]}/{url_quote(symbol, safe='')}.BO?{QUERY}", dict(HEADERS), wait)
                result = ((json.loads(raw).get("chart") or {}).get("result") or [None])[0]
                out[symbol] = answer_of(symbol, result or {})
            except urllib.error.HTTPError as e:
                # 404: Yahoo does not have this share, which is an answer.
                out[symbol] = answer_of(symbol, {}) if e.code == 404 else {"symbol": symbol, "ok": False}
                if e.code == 429:
                    stop.set()
            except Exception:
                out[symbol] = {"symbol": symbol, "ok": False}

    threads = [threading.Thread(target=work, daemon=True) for _ in range(min(AT_ONCE, len(left)))]
    for t in threads:
        t.start()
    for t in threads:
        t.join(max(0.0, end + 0.5 - time.monotonic()))
    stop.set()
    return [out.get(s) or {"symbol": s, "ok": False} for s in symbols]


def _rpc(name, body, timeout):
    status, answer = _supa_http.request(
        "POST", "/rest/v1/rpc/" + name, timeout=timeout, body=json.dumps(body).encode(),
        headers={"apikey": SUPA_SRV, "Authorization": "Bearer " + SUPA_SRV, "Content-Type": "application/json"})
    if status != 200:
        raise RuntimeError(f"{name} answered {status}")
    return json.loads(answer)


def watch():
    symbols = _rpc("admin_splits_to_ask", {"p_limit": SHARES_PER_CALL}, 3)
    if not symbols:
        return {"ok": True, "asked": 0}
    answers = ask(symbols)
    silent = sum(not a["ok"] for a in answers)
    done = _rpc("admin_splits_answer", {"p": answers}, 20)
    return {"ok": True, "asked": len(answers), "named": sum(bool(a.get("splits")) for a in answers),
            "silent": silent, "taken": done.get("taken") or []}


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if not _auth_ok(self.headers.get("Authorization")):
            return self._json(401, {"ok": False, "error": "unauthorized"})
        try:
            self._json(200, watch())
        except Exception as e:
            self._json(500, {"ok": False, "error": type(e).__name__})

    do_GET = do_POST

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
