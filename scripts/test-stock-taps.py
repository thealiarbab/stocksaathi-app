"""Browser test: the three most angrily tapped controls on the stock page.

Runs the local site at 360x668 signed in as the sample student (ui_stub.py)
and checks that a tap is answered at once and survives the page's own redraws:

  1. Quantity box: 25% / 50% / 75% / Max change the number without replacing
     the button, and the box (typed text included) outlives a price-poll redraw.
  2. Order button: busy from the first tap, still busy after a redraw while the
     order is in flight, no "Processing" toast, and three taps send one order.
  3. Refresh price: hidden while the market is closed; in market hours it stays
     "Refreshing…" until the answer, which is shown beside the price.
  4. No cash for one share: the quick buttons are off and the box says why.

    python scripts/test-stock-taps.py <repo_root>

TAPS_PORT picks the local port (default 7392). Exit code 1 on any failure.
"""
import datetime
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ui_stub import json_route, new_context, start_server  # noqa: E402

ROOT = Path(sys.argv[1]).resolve()
PORT = int(os.environ.get("TAPS_PORT", "7392"))
BASE = "http://127.0.0.1:%d" % PORT
URL = BASE + "/stocks/RELIANCE"
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))

fails = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ((" :: " + str(detail)) if detail and not ok else ""))
    if not ok:
        fails.append(name)


def last_weekday_at(hour, minute=0):
    """The most recent Mon-Fri at this IST time (today if today is one)."""
    d = datetime.datetime.now(IST).replace(hour=hour, minute=minute, second=0, microsecond=0)
    while d.weekday() > 4:
        d -= datetime.timedelta(days=1)
    return d


def open_stock(ctx, clock=None):
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    if clock:
        page.clock.install(time=clock)
    page.goto(URL, wait_until="domcontentloaded")
    page.wait_for_selector("#qty-container .qty-quick", timeout=25000)
    page.wait_for_timeout(1500)
    return page


QTY = """() => {
  const c = document.querySelector('#qty-container');
  const b = (p) => c.querySelector('[data-pct="' + p + '"]');
  return { value: c.querySelector('#qty-input')?.value, osQty: document.querySelector('#os-qty')?.textContent.trim(),
           max: (c.querySelector('[data-qty-max]')?.textContent.match(/[\\d.]+/) || [null])[0],
           active: [25, 50, 75, 100].filter(p => b(p)?.classList.contains('active')),
           disabled: [25, 50, 75, 100].filter(p => b(p)?.disabled), why: c.querySelector('.qty-why')?.textContent || '',
           whyHidden: c.querySelector('.qty-why')?.hidden };
}"""


def quantity_box(browser):
    print("\n-- quantity box")
    ctx = new_context(browser, BASE, 360, 668)
    page = open_stock(ctx)
    page.evaluate("""() => { const c = document.querySelector('#qty-container');
      window.__n = { box: c, max: c.querySelector('[data-pct="100"]'), half: c.querySelector('[data-pct="50"]'), input: c.querySelector('#qty-input') }; }""")
    page.locator('#qty-container [data-pct="100"]').tap()
    q = page.evaluate(QTY)
    check("Max sets the quantity to the most the cash buys", q["value"] == q["max"] and int(q["value"]) > 1, q)
    check("Max button is the same node after the tap", page.evaluate("() => __n.max.isConnected && __n.input.isConnected"))
    check("Max is marked active", q["active"] == [100], q)
    check("summary follows the quantity", q["osQty"] == q["value"], q)
    top = int(q["max"])
    page.locator('#qty-container [data-pct="50"]').tap()
    q = page.evaluate(QTY)
    check("50% sets half", int(q["value"]) == top // 2 and q["active"] == [50], q)
    h = page.evaluate("() => Math.round(document.querySelector('#qty-container [data-pct=\"25\"]').getBoundingClientRect().height)")
    check("quick buttons are at least 40 px tall on a phone", h >= 40, h)

    # Type a number and leave the cursor in the field, then let a price poll redraw the page.
    page.locator("#qty-input").tap()
    page.locator("#qty-input").fill("7")
    draws = page.evaluate("() => { window.__draws = 0; new MutationObserver(() => window.__draws++).observe(document.querySelector('main'), { subtree: true, childList: true, characterData: true, attributes: true }); return 0; }")
    page.wait_for_timeout(14000)
    q = page.evaluate(QTY)
    state = page.evaluate("() => ({ same: __n.input.isConnected && __n.max.isConnected && __n.box.isConnected, focused: document.activeElement === __n.input, draws: window.__draws })")
    check("the box outlives a price-poll redraw", state["same"], state)
    check("typed quantity is kept", q["value"] == "7" and q["osQty"] == "7", q)
    check("the cursor stays in the field", state["focused"], state)

    # Sell tab: same box, new limit (7 held), last button reads All.
    page.locator('.trade-tab[data-side="SELL"], [data-side="SELL"]').first.tap()
    page.wait_for_timeout(500)
    q = page.evaluate(QTY)
    label = page.evaluate("() => document.querySelector('#qty-container [data-pct=\"100\"]').textContent")
    check("switching to Sell keeps the box and shows the holding as the limit", q["max"] == "7" and label == "All" and page.evaluate("() => __n.box.isConnected"), [q, label])
    check("no script errors", not page.errors, page.errors)
    ctx.close()


def order_button(browser):
    print("\n-- order button (market closed: the order is queued for the open)")
    held, log = [], {}

    def on_rpc(name, route):
        if name == "place_limit_order":
            held.append(route)          # answer later: a slow order
            return True
        return False

    ctx = new_context(browser, BASE, 360, 668, on_rpc=on_rpc, log=log)
    page = open_stock(ctx)
    if page.evaluate("() => !/Queue/.test(document.querySelector('#place-trade-btn')?.textContent || '')"):
        print("skip (the market is open right now; this part needs the closed-market path)")
        ctx.close()
        return
    idle = page.evaluate("() => document.querySelector('#place-trade-btn').textContent.trim()")
    btn = page.locator("#place-trade-btn")
    btn.scroll_into_view_if_needed()
    btn.tap()
    page.wait_for_timeout(250)
    s = page.evaluate("""() => { const b = document.querySelector('#place-trade-btn');
      return { disabled: b.disabled, busy: b.hasAttribute('data-busy'), text: b.textContent.trim(),
               toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()) }; }""")
    check("busy within a quarter second of the tap", s["disabled"] and s["busy"] and s["text"] != idle, s)
    check("no Processing toast", not any("Processing" in t for t in s["toasts"]), s["toasts"])
    for _ in range(2):
        page.evaluate("() => document.querySelector('#place-trade-btn').click()")
    # Sit through a price-poll redraw while the order is still in flight.
    page.wait_for_timeout(13500)
    s = page.evaluate("() => { const b = document.querySelector('#place-trade-btn'); return b && { disabled: b.disabled, busy: b.hasAttribute('data-busy'), text: b.textContent.trim() }; }")
    check("still busy after a redraw mid-order", bool(s) and s["disabled"] and s["busy"] and "Queuing" in s["text"], s)
    check("three taps sent one order", log["rpc"].count("place_limit_order") == 1 and len(held) == 1, log["rpc"].count("place_limit_order"))
    # The server says no: the button must come back, ready for another try.
    json_route(held[0], {"code": "P0001", "message": "Test refusal", "details": None, "hint": None}, 400)
    page.wait_for_timeout(1500)
    s = page.evaluate("""() => { const b = document.querySelector('#place-trade-btn');
      return b && { disabled: b.disabled, busy: b.hasAttribute('data-busy'), text: b.textContent.trim(),
                    toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()) }; }""")
    check("after a refusal the button is back to normal", bool(s) and not s["disabled"] and not s["busy"] and s["text"] == idle, s)
    if s and s["toasts"]:
        page.locator(".toast").first.tap()
        page.wait_for_timeout(500)
        check("a tap closes a toast", page.locator(".toast").count() < len(s["toasts"]))
    check("no script errors", not page.errors, page.errors)
    ctx.close()


def refresh_button(browser):
    print("\n-- refresh price")
    ctx = new_context(browser, BASE, 360, 668)
    page = open_stock(ctx, clock=last_weekday_at(21, 0))
    s = page.evaluate("() => ({ btn: !!document.querySelector('#price-refresh-btn'), line: document.querySelector('.price-fresh')?.textContent.replace(/\\s+/g, ' ').trim() })")
    check("market closed: no Refresh button, and the line says so", not s["btn"] and "market closed" in (s["line"] or ""), s)
    ctx.close()

    ctx = new_context(browser, BASE, 360, 668)
    page = open_stock(ctx, clock=last_weekday_at(11, 0))
    page.wait_for_selector("#price-refresh-btn", timeout=15000)
    box = page.evaluate("() => { const r = document.querySelector('#price-refresh-btn').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }")
    check("market hours: Refresh is there and at least 40 px tall", box[1] >= 40, box)
    # Hold the price request, so the busy state can be looked at.
    waiting = []
    page.route("**/api/quote**", lambda route: waiting.append(route))
    page.route("**/api/live-quote**", lambda route: waiting.append(route) if "nocache" in route.request.url else route.continue_())
    page.locator("#price-refresh-btn").tap()
    page.wait_for_timeout(300)
    s = page.evaluate("() => { const b = document.querySelector('#price-refresh-btn'); return { disabled: b.disabled, text: b.textContent.trim() }; }")
    check("busy at once", s["disabled"] and "Refreshing" in s["text"], s)
    page.clock.run_for(13000)           # a price poll redraws the page mid-request
    page.wait_for_timeout(800)
    s = page.evaluate("() => { const b = document.querySelector('#price-refresh-btn'); return b && { disabled: b.disabled, text: b.textContent.trim() }; }")
    check("still busy after a redraw mid-request", bool(s) and s["disabled"] and "Refreshing" in s["text"], s)
    check("the request was really held", len(waiting) >= 1, len(waiting))
    for r in waiting:
        r.continue_()
    page.unroute("**/api/quote**")
    page.unroute("**/api/live-quote**")
    page.wait_for_selector(".price-refresh-note", timeout=20000)
    s = page.evaluate("() => { const b = document.querySelector('#price-refresh-btn'); return { disabled: b.disabled, text: b.textContent.trim(), note: document.querySelector('.price-refresh-note').textContent.trim() }; }")
    check("the answer shows beside the price and the button is free again", not s["disabled"] and "Refresh" in s["text"] and len(s["note"]) > 8, s)
    print("     note shown:", s["note"])
    check("no script errors", not page.errors, page.errors)
    ctx.close()


def no_cash(browser):
    print("\n-- cash for less than one share")
    ctx = new_context(browser, BASE, 360, 668, cash_paise=50000)
    page = open_stock(ctx)
    q = page.evaluate(QTY)
    check("quick buttons are switched off", q["disabled"] == [25, 50, 75, 100], q)
    check("the box says why", (not q["whyHidden"]) and "less than one share" in q["why"], q)
    check("no script errors", not page.errors, page.errors)
    ctx.close()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    srv = start_server(ROOT, PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            only = set(sys.argv[2:])
            for part in (quantity_box, order_button, refresh_button, no_cash):
                if not only or part.__name__ in only:
                    part(browser)
            browser.close()
    finally:
        srv.terminate()
    print("\n%s" % ("ALL PASSED" if not fails else "FAILED: " + "; ".join(fails)))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
