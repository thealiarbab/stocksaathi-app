"""A signed-in sample student for local browser checks, with no real account.

The database is faked inside the browser: every request to the Supabase host
is answered here, and nothing is written to production (non-GET /api calls and
the AI endpoints are blocked). Prices come from the read-only /api proxy of
scripts/dev_server.py. Used by ui_shots.py and test-stock-taps.py.

    srv = start_server(root, port)
    ctx = new_context(browser, base, 360, 668)          # phone, dark, signed in
    ctx = new_context(browser, base, 360, 668, cash_paise=50000, on_rpc=fn)

on_rpc(name, route) may answer a database call itself (return True) or keep the
route to answer later, which is how a slow order is tested.
"""
import base64
import json
import re
import struct
import subprocess
import sys
import time
import urllib.request
import zlib
from urllib.parse import urlparse

STUB = "https://uistub.supabase.test"
TRACKERS = re.compile(r"^https://([a-z0-9-]+[.])*(clarity[.]ms|googletagmanager[.]com|google-analytics[.]com|doubleclick[.]net|googlesyndication[.]com|vercel-insights[.]com)/")
UID = "00000000-0000-4000-8000-000000000b01"
UA = ("Mozilla/5.0 (Linux; Android 13; Pixel 6a) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0.0.0 Mobile Safari/537.36")
DAY = 86400
NOW = int(time.time())
CORS = {"access-control-allow-origin": "*", "access-control-allow-headers": "*",
        "access-control-allow-methods": "*", "access-control-expose-headers": "*"}
CONFIG = {"supabaseUrl": STUB, "supabaseAnonKey": "anon-stub", "appName": "StockSaathi"}
# Company logos (js/features/logos.js) are our own files under /logos/. A test
# does not depend on which files exist: every request is answered here with a
# small blue square.
LOGO_HOST = "**/logos/**"


def _png(size, rgb):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)
    rows = b"".join(b"\x00" + bytes(rgb) * size for _ in range(size))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


LOGO_PNG = _png(16, (32, 96, 208))


def _b64(o):
    return base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")


USER = {"id": UID, "aud": "authenticated", "role": "authenticated", "email": "sample@example.test",
        "app_metadata": {"provider": "email", "providers": ["email"]},
        "user_metadata": {"username": "aarav", "display_name": "Aarav Mehta"},
        "created_at": "2026-09-20T00:00:00Z"}
TOKEN = "%s.%s.sig" % (_b64({"alg": "HS256", "typ": "JWT"}),
                        _b64({"sub": UID, "role": "authenticated", "aud": "authenticated", "exp": NOW + DAY}))
SESSION = {"access_token": TOKEN, "token_type": "bearer", "expires_in": DAY, "expires_at": NOW + DAY,
           "refresh_token": "stub-refresh", "user": USER}
# An account made with Google: Supabase names only "google", also after a password was set. Whether
# there is one is asked with my_password_set, which on_rpc answers (new_context's user=GOOGLE).
GOOGLE = {**USER, "app_metadata": {"provider": "google", "providers": ["google"]}}
PROFILE = {"id": UID, "username": "aarav", "display_name": "Aarav Mehta", "email": "sample@example.test",
           "avatar_color": "green", "school": None, "class_code": None, "city": None, "age": 16,
           "risk_profile": "balanced", "heard_from": "friend", "heard_from_detail": None,
           "heard_backfill_shown_at": "2026-09-21T00:00:00Z", "onboarded": True,
           "created_at": "2026-09-20T00:00:00Z"}
# symbol, qty, average cost in paise, bought on
BOUGHT = [("RELIANCE", 7, 133250, "2026-11-17T03:45:00Z"), ("HDFCBANK", 12, 85120, "2026-10-06T03:45:00Z"),
          ("BHARTIARTL", 4, 201000, "2026-10-21T03:45:00Z"), ("ICICIBANK", 6, 165540, "2026-11-03T03:45:00Z")]
# Account value, one point a day: flat until the first buy, then a slow drift.
STEPS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 40, 95, 60, 130, 180, 150, 210, 260, 230, 190, 240, 300,
         340, 310, 280, 350, 420, 390, 450, 520, 480, 430, 470, 540, 600, 560, 610, 680, 640, 590, 520, 560, 620,
         700, 660, 610, 570, 640, 720, 690, 630, 580, 540, 490, 430, 380, 320, 290, 250]


def tables(cash_paise=6248000):
    """The sample student's rows, by table name."""
    holdings = [{"id": i + 1, "user_id": UID, "symbol": s, "qty": q, "avg_cost_paise": c,
                 "first_bought_at": at, "updated_at": at} for i, (s, q, c, at) in enumerate(BOUGHT)]
    txns = [{"id": "t%d" % i, "idempotency_key": "k%d" % i, "user_id": UID, "created_at": at, "symbol": s,
             "side": "BUY", "qty": q, "price_paise": c, "value_paise": q * c, "bias_flags": []}
            for i, (s, q, c, at) in enumerate(BOUGHT)]
    txns.sort(key=lambda t: t["created_at"], reverse=True)
    history = [{"ts": time.strftime("%Y-%m-%dT10:30:00Z", time.gmtime(NOW - (len(STEPS) - i) * DAY)),
                "total_value_paise": 10000000 + s * 100} for i, s in enumerate(STEPS)]
    portfolio = {"user_id": UID, "cash_paise": cash_paise, "starting_cash_paise": 10000000,
                 "capital_reveal_pending": False, "capital_reveal_seen_at": None,
                 "created_at": "2026-09-20T00:00:00Z", "updated_at": "2026-12-02T10:00:00Z"}
    return {"profiles": [PROFILE], "portfolios": [portfolio], "holdings": holdings, "transactions": txns,
            "watchlist": [{"symbol": "TCS"}, {"symbol": "INFY"}], "portfolio_history": history}


def start_server(root, port):
    """Start scripts/dev_server.py and wait until it answers."""
    srv = subprocess.Popen([sys.executable, str(root / "scripts" / "dev_server.py"), str(port)], cwd=str(root),
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(60):
        try:
            urllib.request.urlopen("http://127.0.0.1:%d/" % port, timeout=1)
            break
        except Exception:
            time.sleep(0.2)
    return srv


def json_route(route, body, status=200):
    route.fulfill(status=status, headers={**CORS, "content-type": "application/json"}, body=json.dumps(body))


def trade(i, symbol, side, qty, price_paise, at):
    """One more row for the transactions table (new_context's trades=)."""
    return {"id": "x%d" % i, "idempotency_key": "kx%d" % i, "user_id": UID, "created_at": at, "symbol": symbol,
            "side": side, "qty": qty, "price_paise": price_paise, "value_paise": qty * price_paise, "bias_flags": []}


def new_context(browser, base, w, h, *, light=False, cash_paise=6248000, on_rpc=None, log=None, orders=None,
                trades=None, no_logo=(), user=USER, watch=None):
    """A browser context signed in as the sample student. log: a dict that
    collects 'rpc' (database calls made), 'blocked' (writes stopped) and
    'logos' (logo pictures asked for).
    orders: queued orders the student has (rows of limit_orders).
    trades: rows to add to the four buys (see trade()).
    user: USER, or GOOGLE for a student without an email sign-in.
    watch: the symbols on the watchlist, instead of TCS and INFY.
    no_logo: parts of a logo address (such as "/logos/RELIANCE.") answered "not found"."""
    rows = tables(cash_paise)
    session = {**SESSION, "user": user}
    if watch is not None:
        rows["watchlist"] = [{"symbol": s} for s in watch]
    rows["limit_orders"] = orders if orders is not None else []
    if trades:
        rows["transactions"] = sorted(rows["transactions"] + list(trades), key=lambda t: t["created_at"], reverse=True)
    log = log if log is not None else {}
    log.setdefault("rpc", [])
    log.setdefault("blocked", [])
    log.setdefault("logos", [])

    def logo(route, request):
        path = urlparse(request.url).path
        log["logos"].append(path)
        if any(part in path for part in no_logo):
            return route.fulfill(status=404, body="")
        return route.fulfill(status=200, headers={"content-type": "image/png", "cache-control": "public, max-age=86400"},
                             body=LOGO_PNG)

    def supa(route, request):
        p = urlparse(request.url).path
        if p.startswith("/sb/"):
            p = p[3:]
        if request.method == "OPTIONS":
            return route.fulfill(status=204, headers=CORS)
        if p.startswith("/auth/v1/user"):
            return json_route(route, user)
        if p.startswith("/auth/v1/token"):
            return json_route(route, session)
        if p.startswith("/auth/v1/"):
            return json_route(route, {})
        if p.startswith("/rest/v1/rpc/"):
            name = p.rsplit("/", 1)[1]
            log["rpc"].append(name)
            if on_rpc and on_rpc(name, route):
                return None
            return json_route(route, False if name == "is_admin" else None)
        if p.startswith("/rest/v1/"):
            if request.method != "GET":
                return json_route(route, [], 201)
            found = rows.get(p.rsplit("/", 1)[1], [])
            if "vnd.pgrst.object" in (request.headers.get("accept") or ""):
                if found:
                    return json_route(route, found[0])
                return json_route(route, {"code": "PGRST116", "details": "0 rows", "hint": None, "message": "no rows"}, 406)
            return json_route(route, found)
        return json_route(route, {})

    def api(route, request):
        u = urlparse(request.url)
        if u.path.startswith("/api/config"):
            return route.fulfill(status=200, headers={"content-type": "application/json"}, body=json.dumps(CONFIG))
        if request.method != "GET" or u.path.startswith(("/api/ai", "/api/chat")):
            log["blocked"].append(request.method + " " + u.path)
            return route.abort()
        return route.continue_()

    phone = w < 800
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, is_mobile=phone,
                              has_touch=phone, **({"user_agent": UA} if phone else {}),
                              service_workers="block", locale="en-IN", timezone_id="Asia/Kolkata",
                              color_scheme="light" if light else "dark")
    # No third-party trackers in a test: they would record test taps as a
    # visitor, and Clarity's script throws under a fake clock.
    ctx.route(TRACKERS, lambda route: route.abort())
    ctx.route(LOGO_HOST, logo)
    ctx.route(STUB + "/**", supa)
    ctx.route(base + "/sb/**", supa)
    ctx.route("**/api/**", api)
    ctx.add_init_script("""(() => {
      try {
        localStorage.setItem('ss.sb.session.v1', %s);
        localStorage.setItem('ss_public_config', %s);
      } catch (e) {}
    })();""" % (json.dumps(json.dumps(session)), json.dumps(json.dumps(CONFIG))))
    return ctx
