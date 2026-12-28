"""A student with dividends, both looks, at 360 x 668: one on its way, one of a
share he sold on the ex-date, one that came. Home, the trade history, the page of
the share, the list under More. And a student without any: nothing about them.

Every price and row comes from this file. Run (about 60 s), with the Playwright
that scripts/smoke.cmd uses:
  python scripts/test-dividends-page.py
"""
import datetime as dt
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
PORT = int(os.environ.get("TAPS_PORT", "7428"))
BASE = "http://127.0.0.1:%d" % PORT
SHOTS = os.environ.get("TAPS_SHOTS")
PX = {"RELIANCE": 1328.5, "HDFCBANK": 860, "BHARTIARTL": 2010, "ICICIBANK": 1650, "TCS": 3100, "INFY": 1500}
TODAY = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=330)).date()
fails = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok or detail == "" else "  (%s)" % str(detail)[:500].encode("ascii", "backslashreplace").decode()), flush=True)
    if not ok:
        fails.append(name)


def said(day):
    return "%d %s" % (day.day, day.strftime("%b")) + ("" if day.year == TODAY.year else " %d" % day.year)


def payout(i, symbol, ex_ago, qty, rupees, paise, paid=False, kind="dividend"):
    ex = TODAY - dt.timedelta(days=ex_ago)
    pay = ex + dt.timedelta(days=30)
    return {"id": "d%d" % i, "symbol": symbol, "ex_date": ex.isoformat(), "kind": kind, "nr": 1, "qty": qty, "rupees": rupees, "value_paise": paise,
            "pay_on": pay.isoformat(), "status": "paid" if paid else "coming", "paid_at": pay.isoformat() + "T03:46:10+00:00" if paid else None}


ROWS = [payout(1, "RELIANCE", 1, 7, 8.5, 5950, kind="interim"), payout(2, "TCS", 5, 2, 0.125, 25), payout(3, "HDFCBANK", 40, 12, 10, 12000, paid=True)]
PAY = {r["symbol"]: said(dt.date.fromisoformat(r["pay_on"])) for r in ROWS}


def open_page(browser, look, rows, light=False, trades=None):
    # The cash is what the four buys left of 1,00,000.00, and the 120.00 that came.
    spent = sum(q * c for _, q, c, _ in ui_stub.BOUGHT)
    ctx = ui_stub.new_context(browser, BASE, 360, 668, light=light, trades=trades, cash_paise=10000000 - spent + (12000 if rows else 0) - sum(t["value_paise"] for t in trades or []))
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
    ctx.asked = []

    def divs(route, request):
        ctx.asked.append(request.url)
        return json_route(route, rows) if rows is not None else json_route(route, {"code": "PGRST205", "message": "no table"}, 404)
    ctx.route(re.compile(r"/rest/v1/dividend_payouts"), divs)
    ctx.route("**/api/**", api)
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)))
    return ctx, page


def shot(page, name):
    if SHOTS:
        page.screenshot(path=os.path.join(SHOTS, name + ".png"), full_page=True)


def body(page):
    return " ".join(page.inner_text("body").split())


def text_has(page, words, timeout=15000):
    try:
        page.wait_for_function("(w) => document.body.innerText.replace(/\\s+/g, ' ').includes(w)", arg=words, timeout=timeout)
        return True
    except Exception:
        return False


def fits(page):
    return page.evaluate("() => document.documentElement.scrollWidth <= document.documentElement.clientWidth")


def home(browser, look):
    # The old look: five trades and a dividend are six lines, so one is behind the button.
    ctx, page = open_page(browser, look, ROWS, trades=[ui_stub.trade(1, "INFY", "BUY", 1, 150000, "2026-11-20T05:00:00Z")] if look == 1 else None)
    page.goto(BASE + "/portfolio")
    if look == 2:
        check("home: on its way, with the sum and the next day", text_has(page, "₹59.75 of dividends is on its way", 20000) and text_has(page, "2 dividends. The next one is in your cash on %s." % PAY["TCS"]), body(page)[:900])
        check("home: the two boxes", text_has(page, "Dividends received ₹120.00") and text_has(page, "Dividends on the way ₹59.75"), body(page)[:1500])
        check("home: a line in the recent trades", text_has(page, "Dividend HDFC Bank") and text_has(page, "₹10.00 a share on 12 shares") and text_has(page, "+₹120.00 in your cash"), body(page)[-900:])
    else:
        check("old home: on its way", text_has(page, "Dividends on the way ₹59.75. The next one is in your cash on %s." % PAY["TCS"], 20000), body(page)[:900])
        check("old home: received", text_has(page, "Dividends received +₹120.00") and text_has(page, "₹10.00 a share on 12 shares"), body(page)[:1500])
    check("look %d: it is not read as money from outside" % look, "outside trades" not in body(page), body(page)[:900])
    check("look %d: only his own rows are asked for" % look, ctx.asked and all("user_id=eq." + ui_stub.UID in u for u in ctx.asked), ctx.asked[:1])
    check("look %d: it fits the screen" % look, fits(page))
    shot(page, "div-home-%d" % look)
    if look == 2:
        page.click("#p2-dividends a")
        check("history: opened at the dividends", text_has(page, "On the way, ₹59.75") and page.get_attribute("[data-sidepick=divs]", "aria-pressed") == "true", body(page)[:600])
        rows = page.eval_on_selector_all(".t2-row", "(r) => r.map((x) => x.innerText.replace(/\\s+/g, ' '))")
        check("history: three lines, the next one to come on top", len(rows) == 3 and "₹0.125" in rows[0] and "on " + PAY["TCS"] in rows[0] and "Interim dividend" in rows[1] and "₹10.00" in rows[2], rows)
        shot(page, "div-history-2")
        page.click("[data-sidepick=all]")
        check("history: among the trades", text_has(page, "All 7") and page.locator(".t2-row").count() == 7, body(page)[:600])
        page.click("[data-sidepick=buys]")
        page.wait_for_timeout(200)
        check("history: not among the buys", page.locator(".t2-row").count() == 4 and page.locator("[data-dividend]").count() == 0)
        page.click("[data-sidepick=divs]")
        page.click("[data-dividend=d2]")
        page.wait_for_url("**/stocks/TCS")
        check("history: a line leads to the share, which was sold", text_has(page, "Your dividends") and text_has(page, "₹0.125 a share"), body(page)[:900])
        check("history: it fits the screen", fits(page))
    else:
        page.click("[data-act=toggle]")
        page.click("[data-act='side:DIV']")
        check("old history: the dividends alone", text_has(page, "1 dividend (₹120.00) · in your cash") and page.locator(".pf-act-row").count() == 1, body(page)[-700:])
        shot(page, "div-history-1")
    check("look %d: no error at home" % look, not page.errors, page.errors)
    ctx.close()


def share(browser, look):
    ctx, page = open_page(browser, look, ROWS)
    page.goto(BASE + "/stocks/RELIANCE")
    check("look %d: the share says what comes and when" % look, text_has(page, "the price is without a dividend of ₹8.50 a share. You held 7 before that day, so ₹59.50 comes into your cash on %s." % PAY["RELIANCE"], 20000), body(page)[:1200])
    shot(page, "div-share-%d" % look)
    if SHOTS and look == 2:
        page.add_style_tag(content=".s2-dock { display: none !important }")
        page.locator(".s2-sec", has_text="Your position").first.screenshot(path=os.path.join(SHOTS, "div-position.png"))
    page.goto(BASE + "/stocks/HDFCBANK")
    check("look %d: ... and what came" % look, text_has(page, "Dividends received", 20000) and text_has(page, "₹120.00"), body(page)[:1200])
    check("look %d: it fits the screen" % look, fits(page))
    if look == 2:
        page.goto(BASE + "/portfolio?view=more")
        check("More: under Lately", text_has(page, "Dividend from HDFC Bank", 20000) and text_has(page, "₹10.00 a share on 12 shares, ₹120.00 in all"), body(page)[:900])
        shot(page, "div-more-2")
    check("look %d: no error on the share's page" % look, not page.errors, page.errors)
    ctx.close()


def without(browser, look):
    for rows, why in (([], "none"), (None, "the table is not there yet")):
        ctx, page = open_page(browser, look, rows)
        page.goto(BASE + "/portfolio")
        ok = text_has(page, "Reliance", 20000)
        check("look %d, %s: nothing about dividends" % (look, why), ok and "ividend" not in page.inner_text("#app, main, body").split("In the news")[0], body(page)[:600])
        check("look %d, %s: no error" % (look, why), not page.errors, page.errors)
        ctx.close()


def main():
    srv = ui_stub.start_server(ROOT, PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for look in (2, 1):
                for part in (home, share, without):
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
