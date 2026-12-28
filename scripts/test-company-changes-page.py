"""What a page shows when something happened to a company, both looks, at 360 x 668:
a share with a new name (held and not held), a part of a share left by a bonus, the
two units of an ETF after a split, and the line where the owner enters a split.

Every price comes from this file. Run (about 60 s), with the Playwright that
scripts/smoke.cmd uses:
  python scripts/test-company-changes-page.py
"""
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ui_stub  # noqa: E402
from ui_stub import json_route  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("TAPS_PORT", "7427"))
BASE = "http://127.0.0.1:%d" % PORT
SHOTS = os.environ.get("TAPS_SHOTS")
PX = {"ICICILIFE": 452.55, "ANLON": 507.5, "RELIANCE": 1300}
fails = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok or detail == "" else "  (%s)" % str(detail)[:300].encode("ascii", "backslashreplace").decode()), flush=True)
    if not ok:
        fails.append(name)


def held(i, symbol, qty, avg):
    return {"id": i, "user_id": ui_stub.UID, "symbol": symbol, "qty": qty, "avg_cost_paise": avg,
            "first_bought_at": "2026-10-06T05:00:00Z", "updated_at": "2026-10-06T05:00:00Z"}


def open_page(browser, look, holdings, light=False):
    ctx = ui_stub.new_context(browser, BASE, 360, 668, light=light)
    ctx.add_init_script("localStorage.setItem('ss.ui2', '%d');" % (look - 1))

    def api(route, request):
        u = urlparse(request.url)
        if u.path.startswith("/api/config"):
            return route.fallback()
        if u.path.startswith(("/api/live-quote", "/api/quotes", "/api/quote")):
            q = parse_qs(u.query)
            syms = (q.get("symbols") or q.get("symbol") or [""])[0].split(",")
            quotes = {s: {"price": PX[s], "prev_close": PX[s], "change_pct": 0, "ts_ms": int(time.time() * 1000) - 60000, "source": "yahoo"} for s in syms if s in PX}
            return json_route(route, {"ok": True, "quotes": quotes, "failed": [], **(quotes.get(syms[0]) or {})})
        return route.fulfill(status=503, content_type="application/json", body="{}")
    ctx.route(re.compile(r"/rest/v1/holdings"), lambda r, _q: json_route(r, holdings))
    ctx.route("**/api/**", api)
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)))
    return ctx, page


def shot(page, name):
    if SHOTS:
        page.screenshot(path=os.path.join(SHOTS, name + ".png"))


def text_has(page, words, timeout=15000):
    try:
        page.wait_for_function("(w) => document.querySelector('main, #app, body').innerText.includes(w)", arg=words, timeout=timeout)
        return True
    except Exception:
        return False


def new_name(browser, look):
    ctx, page = open_page(browser, look, [])
    page.goto(BASE + "/stocks/ICICIPRULI")
    try:
        page.wait_for_url("**/stocks/ICICILIFE*", timeout=20000)
    except Exception:
        pass
    check("look %d: an old link leads to the new name" % look, page.url.endswith("/stocks/ICICILIFE"), page.url)
    check("look %d: with its price" % look, text_has(page, "452.55"))
    shot(page, "newname-%d" % look)
    check("look %d: no error" % look, not page.errors, page.errors)
    ctx.close()

    ctx, page = open_page(browser, look, [held(1, "ICICIPRULI", 10, 40000)])
    page.goto(BASE + "/stocks/ICICIPRULI")
    ok = text_has(page, "ICICILIFE", 20000)
    body = page.inner_text("body")
    check("look %d: held under the old name, the page stays and says so" % look, ok and page.url.endswith("/stocks/ICICIPRULI"), page.url + body[:200])
    check("look %d: ... and nothing of a delisting" % look, "delisted" not in body.lower(), body[:300])
    shot(page, "oldheld-%d" % look)
    ctx.close()


def parts(browser, look):
    ctx, page = open_page(browser, look, [held(1, "ANLON", 1.4, 40000), held(2, "RELIANCE", 2, 120000)])
    page.goto(BASE + "/portfolio")
    check("look %d: 1.4 shares are shown as 1.4" % look, text_has(page, "1.4 shares" if look == 2 else "1.4\t", 20000) and text_has(page, "710"), page.inner_text("body").partition("HOLDINGS")[2][:900].replace("\n", " "))
    shot(page, "part-%d" % look)
    check("look %d: no error on the portfolio" % look, not page.errors, page.errors)
    ctx.close()


CARD = """async () => {
  const { renderSplitsCard } = await import('/js/pages/adminSplits.js');
  window.sent = []; window.confirm = (t) => { window.asked = t; return true; };
  const rows = [{ symbol: 'CALM', day: '2027-01-08', subject: 'Entered by hand: 1 become 3', done: false, holdings: 0 }, { symbol: 'OLDONE', day: '2026-12-21', subject: 'Entered by hand: 1 become 5', done: true, holdings: 1 }];
  const gaps = [{ symbol: 'ONLYBSE', day: '2026-12-27', times: 9.9 }];
  const host = document.createElement('div'); host.id = 'card-host'; document.querySelector('main, #app, body').replaceChildren(host);
  renderSplitsCard(host, { adminGet: async () => ({ ok: true, rows, gaps }), adminPost: async (p, b) => { sent.push([p, b]);
    return b.symbol === 'NOPE' ? { ok: false, why: 'No closing price of NOPE in the last 30 days. Is the symbol right?', rows, gaps } : { ok: true, rows: b.remove ? rows.slice(1) : rows, gaps: [] }; } });
}"""


def owners_line(browser, look):
    ctx, page = open_page(browser, look, [])
    page.goto(BASE + "/terms")
    page.wait_for_load_state("load")
    page.evaluate(CARD)
    check("look %d: the alarm and both entries are listed" % look, text_has(page, "ONLYBSE moved by 9.90 times on 27 Dec 2026") and text_has(page, "waits for its day") and text_has(page, "done, 1 holding changed"), page.inner_text("#card-host"))
    shot(page, "admin-%d" % look)
    wide = page.evaluate("() => document.querySelector('#card-host').scrollWidth <= document.documentElement.clientWidth")
    check("look %d: it fits the screen" % look, wide)

    def fill(symbol):
        for k, v in (("symbol", symbol), ("day", "2026-12-27"), ("before", "1"), ("after", "10")):
            page.fill("#card-host [name=%s]" % k, v)
        page.click("#card-host form button")
    fill("nope")
    check("look %d: a refusal is shown and the line keeps what was typed" % look, text_has(page, "Is the symbol right?") and page.input_value("#card-host [name=symbol]") == "nope")
    fill("onlybse")
    check("look %d: entered" % look, text_has(page, "Entered.") and page.input_value("#card-host [name=symbol]") == "")
    page.click("#card-host [data-out]")
    check("look %d: taken out" % look, text_has(page, "Taken out."))
    sent = page.evaluate("() => sent")
    check("look %d: what was sent" % look, [json.dumps(b, sort_keys=True) for _, b in sent[1:]] == [
        json.dumps({"symbol": "ONLYBSE", "day": "2026-12-27", "before": 1, "after": 10}, sort_keys=True),
        json.dumps({"symbol": "CALM", "day": "2027-01-08", "remove": True}, sort_keys=True)], sent)
    ctx.close()


def main():
    srv = ui_stub.start_server(ROOT, PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for look in (2, 1):
                for part in (new_name, parts, owners_line):
                    try:
                        part(browser, look)
                    except Exception as e:
                        check("%s, look %d: ran to the end" % (part.__name__, look), False, e)
            browser.close()
    finally:
        srv.terminate()
    print("\n%s" % ("ALL OK" if not fails else "%d FAILED" % len(fails)))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
