"""Reality Mode on phones: the local copy of the site, signed in as a pretend
account that an admin started on Rs 100 and that has not pressed the button yet.

The database is faked inside the browser (every request to the Supabase host
is answered here), and nothing is written to production: non-GET /api calls
and the AI endpoints are blocked.

    python scripts/rm_phone_check.py <repo_root> <out_dir> [profile ...]

Sizes are real ones from web_events click rows (props.vw): 384 is the first
Reality Mode account's own phone, 360 the most common, 320 the smallest.
RM_PORT picks the local port (default 7373), so two runs can go side by side.
Lists that need server prices and the AI cards stay on their loading state
here: check those on the live site. Rules: docs/agents/starting-capital.md.
"""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]).resolve()
ONLY = set(sys.argv[3:])
PORT = int(os.environ.get("RM_PORT", "7373"))
# RM_SCENARIO=traded: the same account later on. It pressed the button, bought
# 4 shares at Rs 9.20 and has Rs 63.20 left, so amounts with paise are on screen.
TRADED = os.environ.get("RM_SCENARIO") == "traded"
BASE = "http://127.0.0.1:%d" % PORT
STUB = "https://rmstub.supabase.test"
UID = "00000000-0000-4000-8000-000000000a01"
UA = ("Mozilla/5.0 (Linux; Android 13; Pixel 6a) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0.0.0 Mobile Safari/537.36")

# name, width, height (visible page area with the browser bars showing), dpr, extra
PROFILES = [
    ("own-384", 384, 735, 2.8, {}),
    ("common-360", 360, 660, 3, {}),
    ("small-320", 320, 568, 2, {}),
    ("mid-392", 392, 760, 2.75, {}),
    ("big-412", 412, 800, 2.6, {}),
    ("wide-432", 432, 840, 2.5, {}),
    ("own-384-light", 384, 735, 2.8, {"light": True}),
    ("own-384-reduced", 384, 735, 2.8, {"reduced": True}),
    ("landscape-735", 735, 384, 2.8, {}),
    ("desktop-1280", 1280, 800, 1, {"desktop": True}),
    ("desktop-1280-light", 1280, 800, 1, {"desktop": True, "light": True}),
    ("tablet-768", 768, 1024, 2, {}),
]

PAGES_AFTER = ["/portfolio", "/", "/stocks", "/stocks/RELIANCE", "/chat", "/report-card", "/settings", "/news",
               "/stocks/IDEA", "/stocks/MF_151796", "/stocks?q=under%20100"]


def b64(o):
    return base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")


NOW = int(time.time())
USER = {"id": UID, "aud": "authenticated", "role": "authenticated", "email": "rmtest@example.test",
        "app_metadata": {"provider": "email", "providers": ["email"]},
        "user_metadata": {"username": "rmtest", "display_name": "Test Student"},
        "created_at": "2026-11-01T00:00:00Z"}
TOKEN = "%s.%s.sig" % (b64({"alg": "HS256", "typ": "JWT"}),
                        b64({"sub": UID, "role": "authenticated", "aud": "authenticated", "exp": NOW + 86400}))
SESSION = {"access_token": TOKEN, "token_type": "bearer", "expires_in": 86400, "expires_at": NOW + 86400,
           "refresh_token": "stub-refresh", "user": USER}
PROFILE = {"id": UID, "username": "rmtest", "display_name": "Test Student", "email": "rmtest@example.test",
           "avatar_color": "green", "school": None, "class_code": None, "city": None, "age": 16,
           "risk_profile": "balanced", "heard_from": "friend", "heard_from_detail": None,
           "heard_backfill_shown_at": "2026-11-02T00:00:00Z", "onboarded": True,
           "created_at": "2026-11-01T00:00:00Z"}
CORS = {"access-control-allow-origin": "*", "access-control-allow-headers": "*",
        "access-control-allow-methods": "*", "access-control-expose-headers": "*"}

PROBE = """() => {
  const vw = document.documentElement.clientWidth;
  const overflow = document.documentElement.scrollWidth - vw;
  const wide = [];
  if (overflow > 1) {
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > vw + 1 || r.left < -1)) {
        const cs = getComputedStyle(el);
        if (cs.position === 'fixed' || cs.visibility === 'hidden') continue;
        wide.push(el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '') + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
        if (wide.length > 5) break;
      }
    }
  }
  const clipped = [];
  for (const el of document.querySelectorAll('.rm-band, .rm-band-fact, .rm-badge, .pf-value, .portfolio-stats .stat-tile .v')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    const badge = el.classList.contains('rm-badge');   // its tap area reaches past it on purpose
    if (r.right > vw + 0.5 || r.left < -0.5 || (!badge && el.scrollWidth > el.clientWidth + 1))
      clipped.push((el.className + '').split(' ')[0] + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ' sw' + el.scrollWidth + '/cw' + el.clientWidth);
  }
  return {
    vw, overflow, wide, clipped,
    rmOn: document.documentElement.classList.contains('rm-on'),
    enterBtn: !!document.querySelector('[data-rm-enter]'),
    badge: document.querySelector('.rm-badge')?.textContent.trim() || null,
    band: document.querySelector('.rm-band-fact')?.textContent || null,
    overlay: !!document.querySelector('.cr-overlay'),
    path: location.pathname,
  };
}"""

CARD_PROBE = """() => {
  const o = document.querySelector('.cr-overlay'); if (!o) return null;
  const vw = innerWidth, vh = innerHeight;
  const box = (sel) => { const e = o.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
  const card = box('.cr-card'), go = box('.cr-go'), skip = box('.cr-skip'), num = box('.cr-new');
  const out = (b) => !!b && (b[0] < 0 || b[1] < 0 || b[2] > vw || b[3] > vh);
  return { vw, vh, state: o.dataset.state || null, card, go, skip, num, cardOut: out(card), goOut: out(go), skipOut: out(skip),
           numText: o.querySelector('.cr-new')?.textContent, sub: o.querySelector('.cr-sub')?.textContent,
           goH: go ? go[3] - go[1] : null, skipH: skip ? skip[3] - skip[1] : null };
}"""


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    OUT.mkdir(parents=True, exist_ok=True)
    srv = subprocess.Popen([sys.executable, str(ROOT / "scripts" / "dev_server.py"), str(PORT)], cwd=str(ROOT),
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    report = []
    try:
        for _ in range(60):
            try:
                urllib.request.urlopen(BASE + "/", timeout=1)
                break
            except Exception:
                time.sleep(0.2)
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for name, w, h, dpr, extra in PROFILES:
                if ONLY and name not in ONLY:
                    continue
                db = {"pending": not TRADED, "seen_at": "2026-12-03T04:00:00Z" if TRADED else None,
                      "rpc": [], "blocked": [], "unknown": []}

                def portfolio_row():
                    return {"user_id": UID, "cash_paise": 6320 if TRADED else 10000, "starting_cash_paise": 10000,
                            "capital_reveal_pending": db["pending"], "capital_reveal_seen_at": db["seen_at"],
                            "created_at": "2026-11-01T00:00:00Z", "updated_at": "2026-12-02T21:07:08Z"}

                def supa(route, request):
                    u = urlparse(request.url)
                    p = u.path
                    if p.startswith("/sb/"):
                        p = p[3:]
                    if request.method == "OPTIONS":
                        return route.fulfill(status=204, headers=CORS)
                    js = lambda body, status=200: route.fulfill(status=status, headers={**CORS, "content-type": "application/json"}, body=json.dumps(body))
                    if p.startswith("/auth/v1/user"):
                        return js(USER)
                    if p.startswith("/auth/v1/token"):
                        return js(SESSION)
                    if p.startswith("/auth/v1/"):
                        return js({})
                    if p.startswith("/rest/v1/rpc/"):
                        fn = p.rsplit("/", 1)[1]
                        db["rpc"].append(fn)
                        if fn == "mark_capital_reveal_seen":
                            marked = db["pending"]
                            db["pending"], db["seen_at"] = False, "2026-12-03T04:00:00Z"
                            return js({"ok": True, "marked": marked})
                        if fn == "is_admin":
                            return js(False)
                        return js(None)
                    if p.startswith("/rest/v1/"):
                        table = p.rsplit("/", 1)[1]
                        if request.method != "GET":
                            return js([], 201)
                        rows = {"profiles": [PROFILE], "portfolios": [portfolio_row()]}.get(table, [])
                        if TRADED and table == "holdings":
                            rows = [{"id": 1, "user_id": UID, "symbol": "IDEA", "qty": 4, "avg_cost_paise": 920,
                                     "first_bought_at": "2026-12-03T05:00:00Z", "updated_at": "2026-12-03T05:00:00Z"}]
                        if TRADED and table == "transactions":
                            rows = [{"id": "t1", "idempotency_key": "k1", "user_id": UID, "created_at": "2026-12-03T05:00:00Z",
                                     "symbol": "IDEA", "side": "BUY", "qty": 4, "price_paise": 920, "value_paise": 3680,
                                     "bias_flags": []}]
                        if "vnd.pgrst.object" in (request.headers.get("accept") or ""):
                            if rows:
                                return js(rows[0])
                            return js({"code": "PGRST116", "details": "0 rows", "hint": None, "message": "no rows"}, 406)
                        return js(rows)
                    db["unknown"].append(p)
                    return js({})

                def api(route, request):
                    u = urlparse(request.url)
                    if u.path.startswith("/api/config"):
                        return route.fulfill(status=200, headers={"content-type": "application/json"},
                                             body=json.dumps({"supabaseUrl": STUB, "supabaseAnonKey": "anon-stub", "appName": "StockSaathi"}))
                    if request.method != "GET" or u.path.startswith(("/api/ai", "/api/chat")):
                        db["blocked"].append(request.method + " " + u.path)
                        return route.abort()
                    return route.continue_()

                desk = bool(extra.get("desktop"))
                ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=dpr, is_mobile=not desk,
                                          has_touch=not desk, **({} if desk else {"user_agent": UA}), service_workers="block", locale="en-IN",
                                          color_scheme="light" if extra.get("light") else "dark", reduced_motion="reduce" if extra.get("reduced") else "no-preference")
                ctx.route(STUB + "/**", supa)
                ctx.route(BASE + "/sb/**", supa)
                ctx.route("**/api/**", api)
                ctx.add_init_script("""(() => {
                  try {
                    localStorage.setItem('ss.sb.session.v1', %s);
                    localStorage.setItem('ss_public_config', %s);
                    %s
                  } catch (e) {}
                })();""" % (json.dumps(json.dumps(SESSION)),
                            json.dumps(json.dumps({"supabaseUrl": STUB, "supabaseAnonKey": "anon-stub", "appName": "StockSaathi"})),
                            "" ))
                page = ctx.new_page()
                errors, consoles = [], []
                page.on("pageerror", lambda e: errors.append(str(e)[:200]))
                failed = []
                page.on("requestfailed", lambda r: failed.append(r.method + " " + r.url[:110]) if "rmstub" in r.url or "/sb/" in r.url else None)
                page.on("console", lambda m: consoles.append(m.text[:160]) if m.type == "error" else None)
                rec = {"profile": name, "size": "%dx%d" % (w, h), "steps": []}

                def tap(x, y):
                    if desk:
                        page.mouse.click(x, y)
                    else:
                        page.touchscreen.tap(x, y)

                def shot(tag, full=False):
                    page.screenshot(path=str(OUT / ("%s__%s.png" % (name, tag))), full_page=full)

                def step(tag, info):
                    info = dict(info or {})
                    info["tag"] = tag
                    info["errors"] = list(errors)
                    errors.clear()
                    rec["steps"].append(info)

                # ---- 1. before: the ordinary page with the button, and nothing starts by itself
                page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
                page.wait_for_timeout(4500)
                info = page.evaluate(PROBE)
                page.wait_for_timeout(5000)
                info["overlayAfter9s"] = page.evaluate("() => !!document.querySelector('.cr-overlay')")
                btn = page.query_selector("[data-rm-enter]")
                if btn:
                    bb = btn.bounding_box()
                    info["btnBox"] = [round(bb["x"]), round(bb["y"]), round(bb["width"]), round(bb["height"])]
                    info["btnHit"] = page.evaluate("""() => { const b = document.querySelector('[data-rm-enter]'); const r = b.getBoundingClientRect(); const cx = r.left + r.width / 2;
                        const at = (y) => { const e = document.elementFromPoint(cx, y); return !!e && (e === b || b.contains(e)); };
                        return { above9: at(r.top - 9), below9: at(r.bottom + 9), above14: at(r.top - 14) }; }""")
                shot("1-before")
                step("before", info)
                if TRADED:
                    btn = None
                    for path in PAGES_AFTER[:1] + ["/stocks/IDEA"]:
                        page.goto(BASE + path, wait_until="domcontentloaded")
                        page.wait_for_timeout(6000)
                        info = page.evaluate(PROBE)
                        info["tiles"] = page.evaluate("() => [...document.querySelectorAll('.portfolio-stats .stat-tile .v')].map(e => e.textContent.trim())")
                        info["hero"] = page.evaluate("() => document.querySelector('.pf-value')?.childNodes[0]?.textContent.trim() || null")
                        if path == "/portfolio":
                            info["table"] = page.evaluate("""() => {
                              const t = document.querySelector('main table'); if (!t) return null;
                              const m = () => { const c = [...t.querySelectorAll('tbody tr:first-child td')]; const w = t.parentElement;
                                return { wrapW: w.clientWidth, wrapScroll: w.scrollWidth, wrapOverflowX: getComputedStyle(w).overflowX, tableW: Math.round(t.getBoundingClientRect().width),
                                  cells: c.map(td => Math.round(td.getBoundingClientRect().width) + 'x' + Math.round(td.getBoundingClientRect().height) + ' ' + getComputedStyle(td).whiteSpace + '/' + getComputedStyle(td).wordBreak + '/' + getComputedStyle(td).overflowWrap + ' ' + getComputedStyle(td).fontFamily.slice(0, 14)) }; };
                              const on = m(); document.documentElement.classList.remove('rm-on'); const off = m(); document.documentElement.classList.add('rm-on');
                              return { cls: t.className, wrapCls: t.parentElement.className, on, off }; }""")
                        shot("6-traded" + path.replace("/", "_"), full=True)
                        step("traded " + path, info)
                    rec["rpc"] = sorted(set(db["rpc"]))
                    report.append(rec)
                    ctx.close()
                    continue
                if not btn:
                    rec["fatal"] = "no Enter button"
                    report.append(rec)
                    ctx.close()
                    continue

                # ---- 2. leave half-way: the button must still be there
                bb = btn.bounding_box()
                tap(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] + 6)   # in the extended tap area, below the sign
                page.wait_for_timeout(1500)
                mid = page.evaluate(CARD_PROBE)
                page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
                page.wait_for_timeout(4000)
                info = page.evaluate(PROBE)
                info["overlayStartedFromEdgeTap"] = bool(mid)
                info["serverPendingStill"] = db["pending"]
                step("left-halfway", info)

                # ---- 3. the reveal, frame by frame
                btn = page.query_selector("[data-rm-enter]")
                bb = btn.bounding_box()
                tap(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2)
                t0 = time.time()
                frames = [0.5, 1.4, 2.0, 2.8, 3.8, 5.0, 7.0, 9.5] if not extra.get("reduced") else [0.5, 1.6, 3.5]
                for i, at in enumerate(frames):
                    page.wait_for_timeout(max(0, int((t0 + at - time.time()) * 1000)))
                    shot("2-reveal-%d" % i)
                card = page.evaluate(CARD_PROBE)
                step("reveal-end", card or {"overlay": False})
                go = page.query_selector(".cr-go")
                if go:
                    gb = go.bounding_box()
                    tap(gb["x"] + gb["width"] / 2, gb["y"] + gb["height"] / 2)
                page.wait_for_timeout(1500)
                info = page.evaluate(PROBE)
                info["markedOnServer"] = "mark_capital_reveal_seen" in db["rpc"]
                info["bodyScroll"] = page.evaluate("() => getComputedStyle(document.body).overflow + '/' + getComputedStyle(document.documentElement).overflow")
                shot("3-after")
                step("after", info)

                # ---- 4. every page in Reality Mode (fresh loads: the look must come from the server flags)
                for path in PAGES_AFTER:
                    page.goto(BASE + path, wait_until="domcontentloaded")
                    page.wait_for_timeout(4200 if path != "/stocks/RELIANCE" else 6000)
                    info = page.evaluate(PROBE)
                    safe = path.replace("/", "_").replace("?", "_").replace("%20", "_").replace("=", "_") or "_home"
                    shot("4" + safe, full=(path in ("/portfolio", "/stocks/RELIANCE", "/settings")))
                    if path.startswith("/stocks?q="):
                        page.wait_for_timeout(9000)
                        info["under"] = page.evaluate(r"""() => ({ results: (document.body.innerText.match(/([\d,]+) results?/) || [])[1] || null,
                            loading: /Loading prices/.test(document.body.innerText),
                            rows: [...document.querySelectorAll('main table tbody tr, main .stock-row, main .stock-card')].slice(0, 6).map(r => r.innerText.replace(/\s+/g, ' ').slice(0, 60)) })""")
                        shot("4" + safe + "_late")
                    if path.startswith("/stocks/"):
                        try:
                            sel = "#mf-amount-input" if "MF_" in path else ".trade-tabs"
                            box = page.locator(sel).first.locator("xpath=ancestor::div[contains(@class,'card')][1]")
                            box.screenshot(path=str(OUT / ("%s__5-orderbox%s.png" % (name, safe))))
                        except Exception as e:
                            info["orderboxShot"] = str(e)[:80]
                    step("page " + path, info)

                rec["rpc"] = sorted(set(db["rpc"]))
                rec["blocked"] = sorted(set(db["blocked"]))
                rec["unknown"] = db["unknown"][:5]
                rec["failed"] = sorted(set(failed))[:6]
                rec["console"] = sorted(set(c for c in consoles if "ERR_FAILED" not in c and "WebSocket" not in c))[:8]
                report.append(rec)
                ctx.close()
            browser.close()
    finally:
        srv.terminate()
    (OUT / ("report-%d.json" % PORT)).write_text(json.dumps(report, indent=1, ensure_ascii=False), encoding="utf-8")
    # compact printout
    for rec in report:
        print("\n== %s %s%s" % (rec["profile"], rec["size"], "  FATAL " + rec["fatal"] if rec.get("fatal") else ""))
        for s in rec["steps"]:
            flags = []
            if s.get("overflow", 0) > 1:
                flags.append("OVERFLOW %d %s" % (s["overflow"], s.get("wide")))
            if s.get("clipped"):
                flags.append("CLIPPED %s" % s["clipped"])
            if s.get("errors"):
                flags.append("JS %s" % s["errors"])
            for k in ("cardOut", "goOut", "skipOut"):
                if s.get(k):
                    flags.append(k)
            keep = {k: v for k, v in s.items() if k in ("rmOn", "enterBtn", "badge", "band", "overlay", "overlayAfter9s", "btnBox", "btnHit", "overlayStartedFromEdgeTap", "serverPendingStill", "state", "card", "go", "skip", "vh", "numText", "goH", "skipH", "markedOnServer", "bodyScroll", "path", "under", "orderboxShot", "tiles", "hero", "table")}
            print("  %-22s %s %s" % (s["tag"], "!! " + " | ".join(flags) if flags else "ok", json.dumps(keep, ensure_ascii=False)))
        print("  rpc=%s blocked=%s failed=%s console=%s" % (rec.get("rpc"), rec.get("blocked"), rec.get("failed"), rec.get("console")))


if __name__ == "__main__":
    main()
