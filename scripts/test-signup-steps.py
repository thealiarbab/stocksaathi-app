"""The steps of signing up and the look, as the visitor records tell them
(js/features/signupSteps.js, telemetry.js): every step once, in order, in both
looks, by email, by Google's own button and by Google's page, and nothing that
was typed in any record.

Every request is answered or stopped in here; no account is made anywhere.
"stocksaathi.co.in" (Google's button only shows there) is served from the
local dev server too.

Run (about 60 s), with the Playwright that scripts/smoke.cmd uses:
  python scripts/test-signup-steps.py [part of a check's name]
"""
import json
import os
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ui_stub  # noqa: E402
from ui_stub import CORS, STUB, json_route  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("STEPS_PORT", "7421"))
BASE = "http://127.0.0.1:%d" % PORT
LIVE = "https://stocksaathi.co.in"
TYPED = {"name": "Zubeida Testwala", "username": "zubeida_typed", "email": "zubeida.typed@example.com", "pw": "Zx9-typed-secret"}
WRONG, RIGHT = "111222", "654321"
fails = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok or detail == "" else "  (%s)" % str(detail)[:500]))
    if not ok:
        fails.append(name)


def iso(ago=0):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - ago))


# Records leave by sendBeacon when a page goes; keep them where the next page can tell.
KEEP = """(() => {
  Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
  localStorage.removeItem('ss.sb.session.v1');
  const B = window.Blob;
  window.Blob = function (parts, o) { const b = new B(parts, o); b.__p = parts; return b; };
  Navigator.prototype.sendBeacon = (u, b) => { const k = '__said', a = JSON.parse(localStorage.getItem(k) || '[]'); a.push(b.__p.join('')); localStorage.setItem(k, JSON.stringify(a)); return true; };
})();"""
GSI = """window.google = { accounts: { id: { initialize(o) { this.o = o; }, renderButton(slot, o) {
  const b = document.createElement('button'); b.id = 'fake-gis'; b.type = 'button'; b.textContent = 'G';
  b.onclick = () => { o.click_listener && o.click_listener(); setTimeout(() => this.o.callback({ credential: 'x.y.z' }), 50); };
  slot.append(b); } } } };"""


def visitor(browser, look, w, h, *, new_account=True, taken=False):
    """A signed-out browser. Returns (context, page, rows()) with rows() = all records so far."""
    ctx = ui_stub.new_context(browser, BASE, w, h)
    ctx.add_init_script("if (!localStorage.getItem('ss.ui2')) localStorage.setItem('ss.ui2', '%d');" % (look - 1))
    ctx.add_init_script(KEEP)
    ctx.add_init_script("localStorage.setItem('ss.googleOn', '1');")
    sent, stopped = [], []
    user = dict(ui_stub.USER, created_at=iso(1 if new_account else 90 * 86400), last_sign_in_at=iso())
    session = dict(ui_stub.SESSION, user=user)

    def outside(route, request):
        host = urlparse(request.url).hostname
        if host in ("127.0.0.1", urlparse(STUB).hostname):
            return route.fallback()
        if host == "stocksaathi.co.in":
            if urlparse(request.url).path.startswith("/api/"):
                return route.fallback()
            try:
                return route.fulfill(response=route.fetch(url=request.url.replace(LIVE, BASE)))
            except Exception:      # the page went while this was on its way
                return None
        if host == "cloudflare-dns.com":
            return json_route(route, {"Status": 0, "Answer": [{"type": 15, "data": "10 mx.example.com."}]})
        if request.url.startswith("https://accounts.google.com/gsi/client"):
            return route.fulfill(status=200, content_type="text/javascript", body=GSI)
        stopped.append(request.url)
        return route.abort()

    def auth(route, request):
        p = urlparse(request.url).path
        if request.method == "OPTIONS":
            return route.fulfill(status=204, headers=CORS)
        if p.endswith("/settings"):
            return json_route(route, {"external": {"google": True}})
        if p.endswith("/signup"):
            return json_route(route, dict(user, identities=[] if taken else [{"id": "1"}]))
        if p.endswith("/verify"):
            if RIGHT in (request.post_data or ""):
                return json_route(route, session)
            return json_route(route, {"code": 403, "error_code": "otp_expired", "msg": "Token has expired or is invalid"}, 403)
        if p.endswith("/authorize"):
            back = BASE + "/login#access_token=%s&expires_in=3600&refresh_token=r&token_type=bearer" % ui_stub.TOKEN
            return route.fulfill(status=200, content_type="text/html", body="<script>location.replace(%s)</script>" % json.dumps(back))
        if p.endswith("/token"):
            return json_route(route, session)
        if p.endswith("/user"):
            return json_route(route, user)
        return json_route(route, {})

    def ai(route, request):
        if "op=ev" in request.url:
            sent.append(request.post_data or "")
            return route.fulfill(status=204, body="")
        if "op=auth-code-attempt" in request.url:
            return json_route(route, {"left": 9, "max": 10, "locked": False})
        return route.fulfill(status=503, content_type="application/json", body="{}")

    ctx.route("**/*", outside)
    ctx.route(STUB + "/auth/v1/**", auth)
    ctx.route("**/api/ai*", ai)
    page = ctx.new_page()
    broken = []
    page.on("pageerror", lambda e: broken.append(str(e)))

    def rows():
        page.evaluate("dispatchEvent(new Event('pagehide'))")
        page.wait_for_timeout(200)
        said = page.evaluate("JSON.parse(localStorage.getItem('__said') || '[]')")
        out = []
        for b in sent + said:
            d = json.loads(b)
            for e in d["e"]:
                out.append({"vid": d["v"], "t": e[0], "kind": e[1], "path": e[2], "target": e[3], "props": e[4]})
        return sorted(out, key=lambda r: r["t"])

    page.broken, page.stopped = broken, stopped
    return ctx, page, rows


def steps(rows):
    return [r["target"] for r in rows if r["kind"] == "signup_step"]


def said_well(name, look, rows, want, page):
    got = steps(rows)
    check(name + ": the steps, each once and in order", got == [s + "/ui%d" % look for s in want], got)
    mine = [r for r in rows if r["kind"] == "signup_step"]
    check(name + ": look and time in every step", all(r["props"].get("ui") == look and isinstance(r["props"].get("ms"), int) for r in mine), mine[:2])
    check(name + ": only our own fields", all(set(r["props"]) <= {"ui", "ms", "n"} for r in mine), mine[:3])
    text = json.dumps(rows)
    check(name + ": nothing typed in any record", not [k for k, v in list(TYPED.items()) + [("wrong", WRONG), ("right", RIGHT)] if v in text])
    check(name + ": one visitor id", len({r["vid"] for r in rows}) == 1)
    check(name + ": no error on the page", not page.broken, page.broken[:2])


def fill(page):
    if page.locator("#r-email-toggle").is_visible():
        page.locator("#r-email-toggle").click()
    page.fill("#r-name", TYPED["name"])
    page.fill("#r-username", TYPED["username"])
    page.fill("#r-email", TYPED["email"])
    page.fill("#r-pw", TYPED["pw"])


def by_email(browser, look, w, h):
    ctx, page, rows = visitor(browser, look, w, h)
    page.goto(BASE + "/register", wait_until="domcontentloaded")
    page.wait_for_selector("#auth-google-btn:visible")
    fill(page)
    page.click("#reg-btn")
    page.wait_for_selector("#reg-error .error-msg")
    page.check("#r-terms")
    page.click("#reg-btn")
    page.wait_for_function("document.querySelector('#otp-status')?.textContent.includes('Code sent')")
    for _ in range(2):
        page.fill("#otp-input", WRONG)
        page.click("#otp-btn")
        page.wait_for_selector("#otp-error .error-msg")
        page.wait_for_function("!document.querySelector('#otp-btn').disabled")
    page.fill("#otp-input", RIGHT)
    page.click("#otp-btn")
    page.wait_for_function("location.pathname !== '/register'", timeout=15000)
    page.wait_for_timeout(500)
    r = rows()
    name = "email, look %d, %d wide" % (look, w)
    said_well(name, look, r, ["open", "pick_email", "error_terms", "email_sent", "code_sent", "code_wrong", "code_wrong", "code_ok", "ready_email"], page)
    second = [x for x in r if x["kind"] == "signup_step" and x["target"].startswith("code_wrong")][-1]
    check(name + ": the second wrong code says n 2", second["props"].get("n") == 2, second)
    ctx.close()


def code_screen_again(browser, look):
    ctx, page, rows = visitor(browser, look, 360, 668)
    page.goto(BASE + "/register", wait_until="domcontentloaded")
    page.wait_for_selector("#auth-google-btn:visible")
    fill(page)
    page.check("#r-terms")
    page.click("#reg-btn")
    page.wait_for_function("document.querySelector('#otp-status')?.textContent.includes('Code sent')")
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("#otp-input")
    page.wait_for_timeout(800)
    page.fill("#otp-input", RIGHT)
    page.click("#otp-btn")
    page.wait_for_function("location.pathname !== '/register'", timeout=15000)
    page.wait_for_timeout(400)
    r = rows()
    said_well("code screen after a reload, look %d" % look, look, r, ["open", "pick_email", "email_sent", "code_sent", "open", "code_ok", "ready_email"], page)
    ctx.close()


def taken(browser, look):
    ctx, page, rows = visitor(browser, look, 360, 668, taken=True)
    page.goto(BASE + "/register", wait_until="domcontentloaded")
    page.wait_for_selector("#auth-google-btn:visible")
    fill(page)
    page.check("#r-terms")
    page.click("#reg-btn")
    page.wait_for_selector("#reg-error .error-msg", state="attached")
    page.wait_for_timeout(800)
    check("address already used, look %d: the student sees why, and what was typed" % look,
          page.locator("#reg-error .error-msg").is_visible() and page.input_value("#r-email") == TYPED["email"])
    said_well("address already used, look %d" % look, look, rows(), ["open", "pick_email", "email_sent", "error_email_taken"], page)
    ctx.close()


def google_page(browser, look, new, slow=False):
    """slow: the login page's file comes after supabase-js has read the address and cleared it."""
    ctx, page, rows = visitor(browser, look, 360, 668, new_account=new)
    page.goto(BASE + "/register", wait_until="domcontentloaded")
    page.wait_for_selector("#auth-google-btn:visible")
    held = []
    if slow:
        ctx.route("**/js/pages/login.js*", lambda route, req: held.append(route))
    page.click("#auth-google-btn")
    if slow:
        page.wait_for_function("location.pathname === '/login' && location.host.startsWith('127') && !location.hash.includes('access_token') && !!localStorage.getItem('ss.sb.session.v1')", timeout=15000)
        page.wait_for_timeout(700)
        check("Google's page, slow file, look %d: the login page was still on its way" % look, len(held) > 0)
        ctx.unroute("**/js/pages/login.js*")
        for route in held:
            route.continue_(url=BASE + "/js/pages/login.js")
    page.wait_for_function("!['/register', '/login'].includes(location.pathname) && location.host.startsWith('127')", timeout=20000)
    page.wait_for_timeout(500)
    r = rows()
    said_well("Google's page, %s account%s, look %d" % ("new" if new else "old", ", slow file" if slow else "", look), look, r,
              ["open", "pick_google", "google_open", "google_back", "ready_google" if new else "google_known"], page)
    ctx.close()


def google_button(browser, look, path, new):
    ctx, page, rows = visitor(browser, look, 1366, 641, new_account=new)
    page.goto(LIVE + path, wait_until="domcontentloaded")
    page.wait_for_selector("#fake-gis", timeout=20000)
    page.click("#fake-gis")
    page.wait_for_function("(p) => location.pathname !== p", arg=path, timeout=20000)
    page.wait_for_timeout(500)
    r = rows()
    name = "Google's button on %s, %s account, look %d" % (path, "new" if new else "old", look)
    if path == "/login":
        got = steps(r)
        check(name + ": only a new account is told", got == (["ready_google/ui%d" % look] if new else []), got)
        check(name + ": no error on the page", not page.broken, page.broken[:2])
    else:
        said_well(name, look, r, ["open", "pick_google", "google_open", "google_back", "ready_google" if new else "google_known"], page)
    ctx.close()


def the_look(browser):
    ctx, page, rows = visitor(browser, 1, 360, 668)
    page.goto(BASE + "/", wait_until="domcontentloaded")
    page.wait_for_selector(".brand-logo")
    page.wait_for_timeout(1500)
    for want in (2, 1):
        with page.expect_navigation(wait_until="domcontentloaded"):
            page.evaluate("for (let i = 0; i < 7; i++) document.querySelector('.brand-logo').click()")
        page.wait_for_selector(".brand-logo", state="attached")
        page.wait_for_timeout(1500)
        check("the look is %d after seven taps" % want, page.evaluate("document.documentElement.dataset.ui === '2'") == (want == 2))
    r = rows()
    check("a switch is one record with old and new", [(x["target"], x["props"]) for x in r if x["kind"] == "look"]
          == [("1>2", {"from": 1, "to": 2}), ("2>1", {"from": 2, "to": 1})], [x for x in r if x["kind"] == "look"])
    check("every page load says its look", [x["props"].get("ui") for x in r if x["kind"] == "page"] == [1, 2, 1], [x["props"] for x in r if x["kind"] == "page"])
    check("the speed record has it as target too", [(x["target"], x["props"].get("ui")) for x in r if x["kind"] == "perf"] == [("ui1", 1), ("ui2", 2), ("ui1", 1)],
          [(x["target"], x["props"].get("ui")) for x in r if x["kind"] == "perf"])
    check("the start of the visit has it", [x["props"].get("ui") for x in r if x["kind"] == "session_start"] == [1])
    check("the look: no error on the page", not page.broken, page.broken[:2])
    ctx.close()


def main():
    srv = ui_stub.start_server(ROOT, PORT)
    parts = []
    for look in (1, 2):
        parts += [("email phone %d" % look, lambda b, k=look: by_email(b, k, 360, 668)), ("email pc %d" % look, lambda b, k=look: by_email(b, k, 1366, 641)),
                  ("reload %d" % look, lambda b, k=look: code_screen_again(b, k)), ("taken %d" % look, lambda b, k=look: taken(b, k)),
                  ("google page new %d" % look, lambda b, k=look: google_page(b, k, True)), ("google page old %d" % look, lambda b, k=look: google_page(b, k, False)),
                  ("google page slow %d" % look, lambda b, k=look: google_page(b, k, True, True)),
                  ("google button new %d" % look, lambda b, k=look: google_button(b, k, "/register", True)), ("google button old %d" % look, lambda b, k=look: google_button(b, k, "/register", False)),
                  ("google login new %d" % look, lambda b, k=look: google_button(b, k, "/login", True)), ("google login old %d" % look, lambda b, k=look: google_button(b, k, "/login", False))]
    parts.append(("look", the_look))
    want = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for name, run in parts:
                if want in name:
                    try:
                        run(browser)
                    except Exception as e:
                        check(name + ": ran to the end", False, e)
            browser.close()
    finally:
        srv.terminate()
    print("\n%s" % ("ALL OK" if not fails else "%d FAILED" % len(fails)))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
