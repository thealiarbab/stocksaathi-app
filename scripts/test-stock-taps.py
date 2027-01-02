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
  5. Portfolio: Cancel on a queued order stays "Cancelling…" through the
     page's 15 s redraw, and three taps send one cancel.
  6. Every way to place an order (market order through the Confirm box,
     limit order, mutual fund, signed out) makes the right database call
     once, and a refusal is shown to the student.
  7. The new look (ss.ui2 = 1): Sell / Buy sit on the first screen, Buy opens
     the order sheet, the sheet and a typed quantity outlive a price-poll
     redraw, a half slide sends nothing and a full one sends one order, and
     the phone's Back button closes the sheet without leaving the page.
  8. The new-look portfolio: the Cancel checks of part 5 again, holdings and
     trades as rows, and every rupee amount with two decimals.
  9. The new-look Markets list: rows on the first screen, one row height,
     full prices, a price poll that rebuilds nothing, sort from a pick sheet,
     the funds tab, and a row tap that opens the stock.
 10. Back closes the sheet, box, drawer or chart that is on top, in both looks,
     and leaves no empty step (the parts back_...; js/layers.js).

    python scripts/test-stock-taps.py <repo_root>

TAPS_PORT picks the local port (default 7392). Exit code 1 on any failure.
"""
import datetime
import json
import os
import re
import time
import traceback
import sys
from urllib.parse import parse_qs, unquote, urlparse
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ui_stub  # noqa: E402
from ui_stub import TRACKERS, UID, json_route, new_context, start_server  # noqa: E402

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


def shot(page, name):
    """A picture of what is on the screen, only when TAPS_SHOTS names a folder."""
    if os.environ.get("TAPS_SHOTS"):
        page.screenshot(path=str(Path(os.environ["TAPS_SHOTS"]) / (name + ".png")))


def exchange_open_on(day):
    """A weekday that is not on the site's own list of exchange holidays."""
    listed = (Path(ROOT) / "js/data/nseCalendar.js").read_text(encoding="utf-8")
    return day.weekday() <= 4 and '"%s"' % day.strftime("%Y-%m-%d") not in listed


def last_weekday_at(hour, minute=0):
    """The most recent trading day at this IST time that has already passed.

    Never a time later today: the sample prices are stamped with the real
    time, so a clock set ahead of them made every price look hours old and
    the order was refused (the test failed between midnight and 11 am IST).
    """
    now = datetime.datetime.now(IST)
    # While the market is open, "market hours" is right now: the sample prices
    # are today's, and a clock set to yesterday made the page refuse a market
    # order ("has not traded yet today"), so the test failed from 9:15 to 11:00.
    in_session = lambda t: datetime.time(9, 20) <= t <= datetime.time(15, 25)
    if exchange_open_on(now) and in_session(now.time()) and in_session(datetime.time(hour, minute)):
        return now.replace(second=0, microsecond=0)
    d = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    while d > now or not exchange_open_on(d):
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


# The call the page makes, and the one it falls back to when the server lacks it.
PLACE = ("place_limit_order_v2", "place_limit_order")


def until(page, script, arg=None, timeout=20000):
    """Waits until an async script gives something true. wait_for_function takes
    the promise itself for true, so it never waited for one."""
    end = time.time() + timeout / 1000
    while not page.evaluate(script, arg):
        if time.time() > end:
            raise TimeoutError("not true after %d ms: %s" % (timeout, script[:120]))
        page.wait_for_timeout(100)


def placed(log):
    return sum(log["rpc"].count(n) for n in PLACE)


def order_button(browser):
    print("\n-- order button (market closed: the order is queued for the open)")
    held, log = [], {}

    def on_rpc(name, route):
        if name in PLACE:
            held.append(route)          # answer later: a slow order
            return True
        return False

    ctx = new_context(browser, BASE, 360, 668, on_rpc=on_rpc, log=log)
    page = open_stock(ctx)
    if page.evaluate("() => !/Queue/.test(document.querySelector('#place-trade-btn')?.textContent || '')"):
        print("skip (the market is open right now; this part needs the closed-market path)")
        ctx.close()
        return
    # On a busy PC the price can come later than open_stock waits. Without one
    # the page rightly refuses the order, so wait until the total is in rupees.
    page.wait_for_function("() => /₹\\d/.test(document.querySelector('#os-total')?.textContent || '')", timeout=25000)
    idle = page.evaluate("() => document.querySelector('#place-trade-btn').textContent.trim()")
    btn = page.locator("#place-trade-btn")
    btn.scroll_into_view_if_needed()
    btn.tap()
    page.wait_for_selector("#confirm-btn", timeout=12000)
    page.wait_for_timeout(400)
    box = page.evaluate("() => { const o = document.querySelector('#confirm-overlay'), m = o.querySelector('.modal').getBoundingClientRect(); return { text: o.innerText.replace(/\\s+/g, ' '), fits: m.top >= 0 && m.bottom <= innerHeight && m.left >= 0 && m.right <= innerWidth }; }")
    check("market closed: the box asks first, nothing is sent yet", "Confirm your buy" in box["text"] and "is set aside" in box["text"] and not held, [box, len(held)])
    check("market closed: the whole box is on the screen", box["fits"], box)
    if os.environ.get("TAPS_SHOTS"):
        page.screenshot(path=os.path.join(os.environ["TAPS_SHOTS"], "closed-confirm.png"))
    page.locator("#confirm-btn").tap()
    page.wait_for_timeout(250)
    s = page.evaluate("""() => { const b = document.querySelector('#place-trade-btn');
      return { disabled: b.disabled, busy: b.hasAttribute('data-busy'), text: b.textContent.trim(),
               toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()) }; }""")
    check("busy within a quarter second of Confirm", s["disabled"] and s["busy"] and s["text"] != idle, s)
    check("no Processing toast", not any("Processing" in t for t in s["toasts"]), s["toasts"])
    for _ in range(2):
        page.evaluate("() => document.querySelector('#place-trade-btn').click()")
    # Sit through a price-poll redraw while the order is still in flight.
    page.wait_for_timeout(13500)
    s = page.evaluate("() => { const b = document.querySelector('#place-trade-btn'); return b && { disabled: b.disabled, busy: b.hasAttribute('data-busy'), text: b.textContent.trim() }; }")
    check("still busy after a redraw mid-order", bool(s) and s["disabled"] and s["busy"] and "Queuing" in s["text"], s)
    # After 11 s without an answer the page asks again, with the same key: still
    # one order (js/features/orderCall.js).
    keys = [json.loads(r.request.post_data or "{}").get("p_idempotency_key") for r in held]
    check("three taps sent one order", 1 <= len(held) <= 2 and len(set(keys)) == 1 and bool(keys[0]), [len(held), len(set(keys))])
    # The server says no: the button must come back, ready for another try.
    for r in held:
        json_route(r, {"code": "P0001", "message": "Test refusal", "details": None, "hint": None}, 400)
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


def late_name(browser):
    print("\n-- the company list arrives after the page, the chart data after that")
    for look in ("0", "1"):
        ctx = new_context(browser, BASE, 360, 668)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%s') } catch (e) {}" % look)
        page = ctx.new_page()
        held = []
        page.route("**/universeFull.*.json", lambda r: held.append(("list", r)) if "meta" not in r.request.url else r.continue_())
        page.route(re.compile(r"/api/[a-z-]*(history|fundamentals)"), lambda r: held.append(("late", r)))
        page.goto(BASE + "/stocks/RELIANCE", wait_until="domcontentloaded")
        page.wait_for_timeout(2500)
        for kind in ("list", "late"):
            for k, r in [h for h in held if h[0] == kind]:
                try: r.continue_()
                except Exception: pass
            held[:] = [h for h in held if h[0] != kind]
            page.wait_for_timeout(1800)
        s = page.evaluate("(document.querySelector('#main').innerText || '').slice(0, 260)")
        check("look %s: the real name stays" % look, "Reliance Industries" in s and "Unknown" not in s, s)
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
    # Hold the price request, so the busy state can be looked at. The page waits
    # 7 seconds for it and asks for the price by itself every 12 seconds, so the
    # clock stands still and the tap comes 7 seconds after such a poll: the next
    # one redraws the page while the request is still out.
    waiting, polls, more = [], [], [0]

    def poll(route):
        body = route.fetch().json()
        for q in (body.get("quotes") or {}).values():
            if q and q.get("price"):
                q["price"] = round(q["price"] + more[0], 2)
        polls.append(1)
        json_route(route, body)
    look = """() => { const b = document.querySelector('#price-refresh-btn');
      return b && { disabled: b.disabled, text: b.textContent.trim(), price: document.querySelector('.price-block .price')?.textContent.trim(),
                    note: document.querySelector('.price-refresh-note')?.textContent.trim() || '' }; }"""

    def until(ok, tries=60):
        """The page's own clock stands still here; the answers still need real time."""
        for _ in range(tries):
            s = page.evaluate(look)
            if s and ok(s):
                break
            page.wait_for_timeout(100)
        return s
    page.route("**/api/quote?**", lambda route: waiting.append(route))
    page.route("**/api/live-quote**", poll)
    # And the two relays the page asks after Yahoo: on the real internet they answered, or hung while the clock stood still.
    page.route(re.compile(r"^https://(query1\.finance\.yahoo\.com|corsproxy\.io|api\.allorigins\.win)/"), lambda route: route.abort())
    page.clock.pause_at(page.evaluate("Date.now()") / 1000 + 1)
    for _ in range(14):
        if polls:
            break
        page.clock.run_for(1000)
        page.wait_for_timeout(300)
    page.clock.run_for(7000)
    was = page.evaluate(look)["price"]
    page.locator("#price-refresh-btn").tap()
    s = until(lambda s: s["disabled"], 10)
    check("busy at once", s["disabled"] and "Refreshing" in s["text"], s)
    more[0] = 25
    page.clock.run_for(5500)            # a price poll redraws the page mid-request
    s = until(lambda s: s["price"] != was)
    check("a price poll came in between and drew the page again", bool(s) and s["price"] != was, [s, was])
    check("still busy after a redraw mid-request", bool(s) and s["disabled"] and "Refreshing" in s["text"], s)
    check("the request was really held", len(waiting) == 1, len(waiting))
    waiting.pop().continue_()
    s = until(lambda s: s["note"])
    check("the answer shows beside the price and the button is free again", not s["disabled"] and "Refresh" in s["text"] and "Refreshing" not in s["text"] and "₹" in s["note"], s)
    # Nobody answers: after 7 seconds the page says so, and the words go after 5 more.
    page.locator("#price-refresh-btn").tap()
    until(lambda s: s["disabled"], 10)
    page.clock.run_for(7100)
    s = until(lambda s: s["note"])
    check("no answer: it says so and the button is free again", not s["disabled"] and "Couldn't get a newer price" in s["note"], s)
    page.clock.run_for(5100)
    s = until(lambda s: not s["note"])
    check("the words go by themselves", not s["note"] and not s["disabled"], s)
    page.unroute_all(behavior="ignoreErrors")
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


def cancel_button(browser, look2=False):
    print("\n-- portfolio%s: Cancel on a queued order" % (", new look" if look2 else ""))
    held, log = [], {}
    orders = [{"id": "11111111-1111-4111-8111-111111111111", "user_id": UID, "symbol": "RELIANCE", "side": "BUY",
               "qty": 2, "limit_price_paise": 132000, "reserved_cash": 264000, "order_type": "LIMIT",
               "status": "pending", "created_at": "2026-12-03T05:00:00Z", "expires_at": None}]

    def on_rpc(name, route):
        if name == "cancel_limit_order":
            held.append(route)          # answer later: a slow cancel
            return True
        return False

    ctx = new_context(browser, BASE, 360, 668, on_rpc=on_rpc, log=log, orders=orders)
    if look2:
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    if look2:
        wait_row = page.locator("[data-orders-toggle]")
        wait_row.wait_for(timeout=25000)
        words = wait_row.inner_text()
        check("the waiting order is one row and says what is set aside",
              "1 order is waiting" in words and "₹2,640.00 is set aside for it." in words and page.locator("[data-cancel-order]").count() == 0, words)
        # 27 Dec 2026: the loading shapes' class had the same name, so the icon, the words and the arrow stood under each other.
        mids = wait_row.evaluate("e => ['.u-ico', '.who', '.chev'].map((s) => { const r = e.querySelector(s).getBoundingClientRect(); return Math.round(r.top + r.height / 2); })")
        check("the waiting order's icon, words and arrow stand side by side", max(mids) - min(mids) <= 4, mids)
        wait_row.tap()
    page.wait_for_selector("[data-cancel-order]", timeout=25000)
    # The page is laid out once more when the first prices land; tap after that.
    page.evaluate("""() => new Promise((done) => {
      let t = setTimeout(done, 1500);
      new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, 1500); }).observe(document.querySelector('#main'), { childList: true, subtree: true });
      setTimeout(done, 9000);
    })""")
    if look2:
        s = page.evaluate(PF2)
        check("the new portfolio is drawn: 4 holdings, 4 trades", s["page"] and s["rows"] == 4 and s["trades"] == 4, s)
        check("nothing is wider than the screen", s["overflowX"] == 0, s["overflowX"])
        check("no emoji on the page", not s["emoji"], s["emoji"])
        check("every rupee amount shows two decimals", not s["rounded"], s["rounded"])
        check("the floating Saathi button is off the phone page", not s["fab"], s)
        check("the Home chart is one drawn line, no price text", s["line"] and s["axisText"] == 0, [s["line"], s["axisText"]])
    look = """() => { const b = document.querySelector('[data-cancel-order]');
      return b && { disabled: b.disabled, busy: b.hasAttribute('data-busy'), text: b.textContent.trim() }; }"""
    btn = page.locator("[data-cancel-order]").first
    btn.scroll_into_view_if_needed()
    btn.tap()
    page.wait_for_selector("#choice-overlay", timeout=5000)
    box = page.locator("#choice-overlay").inner_text()
    check("Cancel asks first", "Cancel this order?" in box and "Keep it" in box and "Cancel order" in box, box)
    page.locator("#choice-cancel").tap()
    page.wait_for_timeout(250)
    s = page.evaluate(look)
    check("Keep it sends nothing", log["rpc"].count("cancel_limit_order") == 0 and bool(s) and not s["busy"], s)
    btn.tap()
    page.locator("#choice-ok").tap()
    page.wait_for_timeout(250)
    s = page.evaluate(look)
    check("busy within a quarter second of the answer", bool(s) and s["disabled"] and s["busy"] and "Cancelling" in s["text"], s)
    for _ in range(2):
        page.evaluate("() => document.querySelector('[data-cancel-order]').click()")
    # Make the page redraw while the cancel is in flight, the way a price tick
    # does in market hours: a state change, then render() morphs the page.
    drew = page.evaluate("""async () => {
      const drawn = () => [...document.querySelectorAll('*')].find((e) => e.__drawnHtml != null)?.__drawnHtml;
      const before = drawn();
      const m = await import('/js/state.js');
      const st = m.getState(); m.setState({ portfolio: { ...st.portfolio, cashPaise: st.portfolio.cashPaise + 12300 } });
      await new Promise((r) => setTimeout(r, 600));
      return before != null && drawn() !== before;
    }""")
    check("the page redrew mid-cancel", drew)
    s = page.evaluate(look)
    check("still busy after a redraw mid-cancel", bool(s) and s["disabled"] and s["busy"] and "Cancelling" in s["text"], s)
    check("three taps sent one cancel", log["rpc"].count("cancel_limit_order") == 1 and len(held) == 1, log["rpc"].count("cancel_limit_order"))
    # The server says no: the button must come back, ready for another try.
    json_route(held[0], {"code": "P0001", "message": "Test refusal", "details": None, "hint": None}, 400)
    page.wait_for_timeout(1500)
    s = page.evaluate(look)
    check("after a refusal the button is back to normal", bool(s) and not s["disabled"] and not s["busy"] and s["text"] == "Cancel", s)
    check("no script errors", not page.errors, page.errors)
    ctx.close()


PF2 = r"""() => {
  const root = document.querySelector('.p2');
  const money = [...document.querySelectorAll('.p2-total, .p2-split, .p2-sec:not([aria-label="News"])')].map((e) => e.innerText).join(' ');
  const fab = document.querySelector('.coach-fab');
  return { page: !!root, rows: document.querySelectorAll('.p2 a.u-row').length,
    trades: document.querySelectorAll('.p2 .p2-trade').length,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    emoji: (root ? root.innerText.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) || [] : []).join(''),
    rounded: money.match(/₹[\d,]+(?![\d,]|\.\d\d)/g) || [],
    line: (() => { const c = document.querySelector('#pf-chart-host canvas'); if (!c || !c.width) return false;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) return true; return false; })(),
    axisText: document.querySelectorAll('#pf-chart-host .chart-axis-label, #pf-chart-host .chart-grid').length,
    fab: !!fab && getComputedStyle(fab).display !== 'none' && getComputedStyle(fab).visibility !== 'hidden' };
}"""


HOME2 = r"""() => {
  const d = document.documentElement;
  const floor = Math.round(document.querySelector('.mobile-bottom-nav').getBoundingClientRect().top);
  const big = getComputedStyle(document.querySelector('.p2-total .big'));
  const acts = [...document.querySelectorAll('.p2-acts a')];
  const rows = [...document.querySelectorAll('#p2-holdings a.u-row')];
  const tiles = [...document.querySelectorAll('.p2-tile')];
  const now = [...document.querySelectorAll('.p2-hold .now b')].map((e) => e.textContent.trim());
  return { big: [big.fontSize, big.fontWeight], acts: acts.map((a) => a.textContent.trim()),
    actsOnFirst: acts.length === 2 && acts.every((a) => a.getBoundingClientRect().top > 0 && a.getBoundingClientRect().bottom <= floor),
    tiles: tiles.length, tileLinks: tiles.filter((t) => t.tagName === 'A' && t.getAttribute('href')).length,
    trade: rows.filter((r) => r.querySelector('.p2-tb') && r.querySelector('.p2-tb').textContent.trim() === 'Trade').length,
    now, priced: now.filter((t) => /^₹[\d,]+\.\d\d$/.test(t)).length,
    onFirst: rows.filter((r) => r.getBoundingClientRect().top >= 0 && Math.round(r.getBoundingClientRect().bottom) <= floor).length,
    lastRowBottom: rows.length ? Math.round(rows[rows.length - 1].getBoundingClientRect().bottom + scrollY) : 0,
    chartTop: Math.round(document.querySelector('.p2-chart').getBoundingClientRect().top + scrollY),
    clipped: [...document.querySelectorAll('.p2-hold .who b, .p2-hold .who > span, .p2-hold .now, .p2-tile .l, .p2-tile .v, .p2-acts a')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 30)),
    overflowX: d.scrollWidth - d.clientWidth };
}"""


def value_chart(page):
    """The line of the total on Home, and its own page."""
    host = page.locator("#pf-chart-host")
    host.scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    page.evaluate("() => { window.__c = document.querySelector('#pf-chart-host canvas'); }")
    read = lambda: page.locator("#pf-read").inner_text()
    rest = read()
    check("the chart says the change and since when", re.search(r"^[+-]?₹[\d,]+\.\d\d \([+-]?\d+\.\d\d%\) since \d", rest) is not None, rest)
    box = host.bounding_box()
    page.mouse.move(box["x"] + box["width"] * 0.4, box["y"] + 60)
    page.wait_for_timeout(150)
    tip = page.locator("#pf-chart-host .vc-tip").inner_text()
    touched = read()
    check("a finger on the line reads that day", "₹" in tip and "202" in tip and touched != rest, [tip, touched])
    page.evaluate("""async () => { const m = await import('/js/state.js'); const st = m.getState(); m.setState({ portfolio: { ...st.portfolio, cashPaise: st.portfolio.cashPaise + 100 } }); await new Promise((r) => setTimeout(r, 500)); }""")
    check("the reading stays when the page redraws", page.locator("#pf-chart-host .vc-tip.on").count() == 1 and read() == touched, read())
    page.mouse.move(2, 2)
    page.wait_for_timeout(150)
    check("the reading goes with the finger", page.locator("#pf-chart-host .vc-tip.on").count() == 0 and read() != touched and read().split("since")[1] == rest.split("since")[1], read())
    page.locator('[data-pf-range="1M"]').tap()
    page.wait_for_timeout(500)
    check("another range moves the same line", page.evaluate("() => window.__c === document.querySelector('#pf-chart-host canvas')")
          and page.locator('[data-pf-range="1M"]').get_attribute("aria-pressed") == "true")
    page.locator('[data-pf-range="ALL"]').tap()
    check("no button to the chart's own page yet (the owner has not seen that page)", page.locator("[data-value-open]").count() == 0)


def new_look_portfolio(browser):
    """The same Cancel checks on the new-look portfolio, plus what the new
    page promises: rows, full rupee amounts, nothing over the last column."""
    cancel_button(browser, look2=True)

    # The top keeps what students tap on the old Home (Invest, Report card,
    # Trade on a holding), and the holdings still start on the first screen of
    # the phone most students use. (A queued order sits above the holdings on
    # purpose: it is the one thing on the page waiting for the student.)
    print("\n-- new look: Home on a 360 x 668 phone, no queued order")
    ctx = new_context(browser, BASE, 360, 668, log={})
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    page.route("**/features/snow.js*", lambda r: r.abort())   # the snow and its card take room; they stay until Ali takes them out
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    page.wait_for_selector('.p2-sec[aria-label="Holdings"] a.u-row', timeout=25000)
    page.wait_for_timeout(2500)
    f = page.evaluate(HOME2)
    check("the total is 32 px and bold", f["big"] == ["32px", "700"], f["big"])
    check("Invest and Report card are on the first screen", f["acts"] == ["Invest", "Report card"] and f["actsOnFirst"], f["acts"])
    check("all four boxes are links", f["tiles"] == 4 and f["tileLinks"] == 4, [f["tiles"], f["tileLinks"]])
    check("every holding has Trade and its price", f["trade"] == 4 and f["priced"] == 4, [f["trade"], f["priced"], f["now"]])
    check("two holdings or more fit on the first screen", f["onFirst"] >= 2, f["onFirst"])
    check("the chart sits under the holdings", f["chartTop"] > f["lastRowBottom"], [f["chartTop"], f["lastRowBottom"]])
    check("nothing in a holding or a box is cut short", not f["clipped"], f["clipped"])
    check("nothing is wider than the screen", f["overflowX"] == 0, f["overflowX"])
    value_chart(page)
    booked = page.locator('[data-track="p2_tile_booked"]')
    booked.scroll_into_view_if_needed()
    booked.tap()
    page.wait_for_timeout(1200)
    top = page.evaluate("() => Math.round(document.querySelector('#pf-activity').getBoundingClientRect().top)")
    check("tapping Booked by selling brings the trades to the top", 40 <= top <= 140, top)
    page.evaluate("() => window.scrollTo(0, 0)")
    page.locator('[data-track="p2_invest"]').tap()
    page.wait_for_timeout(1500)
    check("Invest opens Markets", page.evaluate("() => location.pathname") == "/stocks", page.evaluate("() => location.pathname"))
    check("no script errors", not page.errors, page.errors)
    ctx.close()

    # The smallest phone in use: a long line takes a second line, nothing is cut.
    print("\n-- new look: Home on a 320 x 640 phone")
    ctx = new_context(browser, BASE, 320, 640, log={})
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    page.route("**/features/snow.js*", lambda r: r.abort())   # the snow and its card take room; they stay until Ali takes them out
    page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    page.wait_for_selector('.p2-sec[aria-label="Holdings"] a.u-row', timeout=25000)
    page.wait_for_timeout(2500)
    f = page.evaluate(HOME2)
    check("at 320 px nothing is cut short or wider than the screen", not f["clipped"] and f["overflowX"] == 0, [f["clipped"], f["overflowX"]])
    check("at 320 px both buttons and one holding fit on the first screen", f["actsOnFirst"] and f["onFirst"] >= 1, [f["actsOnFirst"], f["onFirst"]])
    ctx.close()


MK2 = r"""() => {
  const rows = [...document.querySelectorAll('.m2-row[data-sym]')];
  const nav = document.querySelector('.mobile-bottom-nav');
  const floor = nav && getComputedStyle(nav).display !== 'none' ? Math.round(nav.getBoundingClientRect().top) : innerHeight;
  const prices = [...document.querySelectorAll('.m2-row .stock-price')].map((e) => e.textContent.trim());
  const root = document.querySelector('.m2');
  return { page: !!root, n: rows.length,
    onFirstScreen: rows.filter((r) => Math.round(r.getBoundingClientRect().bottom) <= floor).length,
    heights: [...rows.filter((r) => r.querySelector('.who').checkVisibility({ contentVisibilityAuto: true })).reduce((m, r) => {   // equally long names are equally high, priced or not
      const k = [...r.querySelector('.who').children].map((c) => Math.round(c.getBoundingClientRect().height)).join('+');
      return m.set(k, (m.get(k) || new Set()).add(Math.round(r.getBoundingClientRect().height)));
    }, new Map())].filter(([, h]) => h.size > 1 || Math.min(...h) < 64).map(([k, h]) => [k, ...h]),
    priced: prices.length, badPrices: prices.filter((p) => !/^₹[\d,]+\.\d\d$/.test(p)).slice(0, 5),
    tags: document.querySelectorAll('.m2-row .u-tag.up, .m2-row .u-tag.down').length,
    funds: document.querySelectorAll('.m2-row.fund').length,
    chips: [...document.querySelectorAll('.m2-chips .u-chip')].map((c) => c.textContent.trim()),
    tab: (document.querySelector('.m2-tab.on') || { textContent: '' }).textContent.trim(),
    h1: document.querySelectorAll('h1').length,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    emoji: (root ? root.innerText.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) || [] : []).join('') };
}"""


XP2 = r"""() => {
  const x = document.querySelector('#m2-explore');
  const nav = document.querySelector('.mobile-bottom-nav');
  const floor = nav && getComputedStyle(nav).display !== 'none' ? Math.round(nav.getBoundingClientRect().top) : innerHeight;
  const big = [...document.querySelectorAll('[data-m2-big] .m2-card')];
  const movers = [...document.querySelectorAll('[data-m2-movers] .m2-card')];
  const texts = (sel) => [...document.querySelectorAll(sel)].map((e) => e.textContent.trim());
  const cut = [...document.querySelectorAll('#m2-explore .m2-card b, #m2-explore h2, #m2-explore .u-chip, #m2-explore .px, #m2-explore .mv, #m2-explore .m2-side')]
    .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.textContent.trim().slice(0, 30));
  const all = document.querySelector('[data-m2-open="all"]');
  const root = document.querySelector('.m2');
  return { explore: !!x, list: document.querySelectorAll('.m2-row[data-sym]').length, h1: document.querySelectorAll('h1').length,
    big: big.length, bigOnFirst: big.filter((c) => Math.round(c.getBoundingClientRect().bottom) <= floor).length,
    allOnFirst: !!all && Math.round(all.getBoundingClientRect().bottom) <= floor,
    badPrices: texts('#m2-explore .px').filter((p) => !/^₹[\d,]+\.\d\d$/.test(p)).slice(0, 5), prices: texts('#m2-explore .px').length,
    badMoves: texts('#m2-explore .mv').filter((p) => !/^[+-]?\d+\.\d\d%$/.test(p)).slice(0, 5),
    sectors: texts('[data-m2-sector]'), pick: !!document.querySelector('#m2-explore [data-m2-pick="sector"]'),
    side: texts('[data-m2-side].on'), movers: movers.map((c) => (c.querySelector('.mv') || { textContent: '' }).textContent.trim()),
    none: (document.querySelector('.m2-none') || { textContent: '' }).textContent.trim(),
    cut, overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    bar: (document.querySelector('.m2-bar b') || { textContent: '' }).textContent.trim(),
    listState: !!(history.state && history.state.ssM2List), path: location.pathname,
    emoji: (root ? root.innerText.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu) || [] : []).join('') };
}"""


def markets_again(browser):
    """Markets opened a second time, with every price on the first screens already
    saved. The page then draws itself while it is still being set up."""
    print("\n-- Markets opened again with all prices saved, both looks")
    for ui2 in (True, False):
        look = "new look" if ui2 else "old look"
        ctx = new_context(browser, BASE, 360, 668)
        if ui2:
            ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.on("console", lambda m: errors.append(m.text[:200]) if m.type == "error" and "initialization" in m.text else None)
        there = "#m2-explore .m2-card .px" if ui2 else ".stock-card[data-sym]"
        go = "(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }"
        page.goto(BASE + "/stocks", wait_until="domcontentloaded")
        page.wait_for_selector(there, timeout=45000)
        # Every share of the full list gets a price, as after a long visit.
        page.evaluate("""async () => {
          const { getAllInstruments } = await import("/js/data/universeLoader.js"), { getQuoteBatch } = await import("/js/data/marketData.js");
          const all = getAllInstruments().filter((i) => i.kind !== "MF").map((i) => i.symbol).slice(0, 600);
          for (let i = 0; i < all.length; i += 60) await getQuoteBatch(all.slice(i, i + 60));
        }""")
        for path in ("/portfolio", "/stocks", "/news", "/stocks"):
            page.evaluate(go, path)
            page.wait_for_function("(p) => location.pathname === p", arg=path)
            page.wait_for_timeout(1500)
        broke = "Something broke" in page.locator("#main").inner_text()
        check("%s: the page is there, no crash" % look, not broke and not errors and page.locator(there).count() > 0, [broke, errors[:3], page.locator(there).count()])
        page.reload(wait_until="domcontentloaded")
        page.wait_for_timeout(4000)
        check("%s: and after a reload" % look, "Something broke" not in page.locator("#main").inner_text() and not errors and page.locator(there).count() > 0, errors[:3])
        ctx.close()


def new_look_markets(browser):
    print("\n-- new look: Markets (Explore, then the list)")
    ctx = new_context(browser, BASE, 360, 668, log={})
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.goto(BASE + "/stocks", wait_until="domcontentloaded")
    page.wait_for_selector("#m2-explore [data-m2-big] .m2-card .px", timeout=45000)
    page.wait_for_timeout(2500)
    x = page.evaluate(XP2)
    check("Markets opens on Explore, with one h1 and no list", x["explore"] and x["list"] == 0 and x["h1"] == 1, x)
    check("six big names, at least four on the first screen", x["big"] == 6 and x["bigOnFirst"] >= 4, [x["big"], x["bigOnFirst"]])
    check("the way to all stocks is on the first screen", x["allOnFirst"], x["allOnFirst"])
    check("Explore prices show two decimals", x["prices"] >= 6 and not x["badPrices"], x["badPrices"])
    check("Explore moves read as a signed percent", not x["badMoves"], x["badMoves"])
    check("sector chips, and a way to the rest", len(x["sectors"]) >= 6 and x["pick"], x["sectors"])
    check("gainers are shown first and all of them are up", x["side"] == ["Gainers"] and (x["none"] or (x["movers"] and all(m.startswith("+") for m in x["movers"]))), [x["side"], x["movers"], x["none"]])
    check("nothing on Explore is cut short or wider than the screen", not x["cut"] and x["overflowX"] == 0, [x["cut"], x["overflowX"]])
    check("no emoji on Explore", not x["emoji"], x["emoji"])

    # A price poll gives a card a new inside. The card and the box stay.
    page.evaluate("() => { window.__card0 = document.querySelector('[data-m2-big] .m2-card'); window.__box = document.querySelector('#stocks-search'); }")
    page.wait_for_timeout(11500)
    same = page.evaluate("() => document.querySelector('[data-m2-big] .m2-card') === window.__card0 && document.querySelector('#stocks-search') === window.__box")
    check("a price poll leaves the cards and the search box in place", same)

    page.locator('[data-m2-side="losers"]').tap()
    page.wait_for_timeout(600)
    x = page.evaluate(XP2)
    check("Losers shows companies that are down", x["side"] == ["Losers"] and (x["none"] or (x["movers"] and all(m.startswith("-") for m in x["movers"]))), [x["side"], x["movers"], x["none"]])
    check("picking Losers redraws only the movers", page.evaluate("() => document.querySelector('[data-m2-big] .m2-card') === window.__card0"))

    page.locator('[data-m2-sector="Banking"]').tap()
    page.wait_for_selector(".m2-row[data-sym]", timeout=15000)
    page.wait_for_timeout(1200)
    s = page.evaluate(MK2)
    x = page.evaluate(XP2)
    check("a sector chip opens that sector's list", x["bar"] == "Banking" and s["n"] >= 5 and any("Banking" in c for c in s["chips"]) and not x["explore"], [x["bar"], s["n"], s["chips"]])
    check("the search box is the same one after the swap", page.evaluate("() => document.querySelector('#stocks-search') === window.__box"))
    page.go_back()
    page.wait_for_timeout(1200)
    x = page.evaluate(XP2)
    check("the phone's Back button returns to Explore, still on Markets", x["explore"] and x["path"] == "/stocks" and not x["listState"], x)

    page.evaluate("() => window.scrollTo(0, 0)")
    page.locator('h2 [data-m2-open="all"]').tap()
    page.wait_for_selector('.m2 .m2-row[data-rendered="1"] .stock-price', timeout=45000)
    page.wait_for_timeout(2500)
    s = page.evaluate(MK2)
    x = page.evaluate(XP2)
    check("All stocks opens the full list under a Back line", x["bar"] == "All stocks" and s["page"] and s["n"] >= 50 and s["h1"] == 1, [x["bar"], s])
    check("at least 4 rows are on the first screen", s["onFirstScreen"] >= 4, s["onFirstScreen"])
    check("a row is as high as its name needs, priced or not, and never under 64", not s["heights"], s["heights"])
    check("prices show two decimals", s["priced"] >= 4 and not s["badPrices"], s["badPrices"])
    check("rows carry an up or down tag", s["tags"] >= 4, s["tags"])
    check("nothing is wider than the screen", s["overflowX"] == 0, s["overflowX"])
    check("no emoji on the page", not s["emoji"], s["emoji"])

    # A price poll patches the rows it has news for. It must not rebuild the list.
    page.evaluate("() => { window.__row0 = document.querySelector('.m2-row[data-sym]'); }")
    page.wait_for_timeout(11500)
    same = page.evaluate("() => document.querySelector('.m2-row[data-sym]') === window.__row0 && document.querySelector('#stocks-search') === window.__box")
    check("a price poll leaves the rows and the search box in place", same)

    page.locator('[data-m2-pick="sort"]').tap()
    page.wait_for_selector(".ps-opt", timeout=5000)
    page.locator(".ps-opt", has_text="Top gainers").tap()
    page.wait_for_timeout(1500)
    s = page.evaluate(MK2)
    # No prices of today came (see top_gainers for the other case), so it may not say "today".
    check("sort is picked from a sheet and shows on the chip", any("Top gainers, last session" in c for c in s["chips"]), s["chips"])

    sym = page.evaluate("() => document.querySelector('.m2-row[data-sym]').dataset.sym")
    page.locator('.m2-row[data-sym]').first.tap()
    page.wait_for_timeout(2500)
    check("tapping a row opens that stock", unquote(page.evaluate("() => location.pathname")) == "/stocks/" + sym, sym)
    page.go_back()
    page.wait_for_selector(".m2-row[data-sym]", timeout=30000)
    page.wait_for_timeout(1500)
    x = page.evaluate(XP2)
    check("Back from a stock returns to the list it was opened from", x["path"] == "/stocks" and not x["explore"] and x["list"] >= 5 and x["listState"], x)
    page.locator("[data-m2-back]").tap()
    page.wait_for_selector("#m2-explore", timeout=10000)
    page.wait_for_timeout(1000)
    x = page.evaluate(XP2)
    check("the Back line returns to Explore", x["explore"] and not x["listState"] and x["list"] == 0, x)

    page.locator('[data-kind="MF"]').tap()
    page.wait_for_selector(".m2-row.fund", timeout=30000)
    page.wait_for_timeout(1500)
    s = page.evaluate(MK2)
    check("Mutual funds lists funds, with category and plan chips", s["tab"].startswith("Mutual funds") and s["funds"] >= 10 and len(s["chips"]) == 2, s)
    check("no risk level of a fund: the fund house names it, we do not have it", not page.evaluate("() => /(low|medium|high) risk|risk label/i.test(document.querySelector('main').innerText)"))
    goals = page.evaluate("() => [...document.querySelectorAll('[data-fund-goal]')].filter((g) => g.getBoundingClientRect().top < innerHeight - 60).length")
    check("the goals stand first, above the funds", goals >= 4 and s["onFirstScreen"] == 0, goals)
    page.locator('[data-fund-goal="grow"]').tap()
    page.wait_for_timeout(1000)
    s = page.evaluate(MK2)
    check("a goal opens its own funds", s["funds"] >= 10 and page.locator("[data-fund-kind]").count() >= 3, s)
    page.go_back()
    page.wait_for_selector("[data-fund-goal]", timeout=10000)
    s = page.evaluate(MK2)
    check("fund rows keep to the same rule", not s["heights"], s["heights"])
    check("the tab row still fits the phone", page.evaluate("() => { const t = document.querySelector('.m2-tabs'); return t.scrollWidth <= t.clientWidth + 1; }"))

    page.locator('[data-kind="EQUITY"]').tap()
    page.wait_for_selector("#m2-explore [data-m2-big] .m2-card", timeout=15000)
    page.wait_for_timeout(1000)
    page.evaluate("() => { window.__box = document.querySelector('#stocks-search'); }")
    page.locator("#stocks-search").tap()
    page.keyboard.type("tata", delay=70)
    page.wait_for_selector(".m2-row[data-sym]", timeout=15000)
    page.wait_for_timeout(800)
    typed = page.evaluate("() => ({ same: document.querySelector('#stocks-search') === window.__box, focus: document.activeElement === window.__box, value: window.__box.value, rows: document.querySelectorAll('.m2-row[data-sym]').length, explore: !!document.querySelector('#m2-explore') })")
    check("typing swaps Explore for results and keeps the box and the keyboard", typed["same"] and typed["focus"] and typed["value"] == "tata" and typed["rows"] >= 3 and not typed["explore"], typed)
    for _ in range(4):
        page.keyboard.press("Backspace")
    page.wait_for_selector("#m2-explore", timeout=10000)
    check("clearing the box brings Explore back", page.evaluate("() => document.querySelector('#stocks-search') === window.__box && document.querySelectorAll('.m2-row[data-sym]').length === 0"))

    page.evaluate("() => { document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); }")
    page.wait_for_timeout(600)
    sym = page.evaluate("() => document.querySelector('[data-m2-big] .m2-card').dataset.card")
    page.locator("[data-m2-big] .m2-card").first.tap()
    page.wait_for_timeout(2500)
    check("tapping a card opens that stock", unquote(page.evaluate("() => location.pathname")) == "/stocks/" + sym, sym)
    check("Markets: no script errors", not errors, errors)
    ctx.close()

    ctx = new_context(browser, BASE, 320, 640, log={})
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    page.goto(BASE + "/stocks", wait_until="domcontentloaded")
    page.wait_for_selector("#m2-explore [data-m2-big] .m2-card .px", timeout=45000)
    page.wait_for_timeout(2500)
    x = page.evaluate(XP2)
    check("at 320 px nothing on Explore is cut short or wider than the screen", not x["cut"] and x["overflowX"] == 0, [x["cut"], x["overflowX"]])
    check("at 320 px four big names fit on the first screen", x["bigOnFirst"] >= 4, x["bigOnFirst"])
    check("at 320 px the tab row fits", page.evaluate("() => { const t = document.querySelector('.m2-tabs'); return t.scrollWidth <= t.clientWidth + 1; }"))
    ctx.close()


TOASTS = "() => [...document.querySelectorAll('.toast')].map(t => t.textContent.trim())"
REFUSAL = {"code": "P0001", "message": "Test refusal", "details": None, "hint": None}


PINS = """(sel) => [...document.querySelectorAll(sel)].map((p) => {
  const r = p.getBoundingClientRect(); const img = p.querySelector('img.u-logo'); const cs = getComputedStyle(p);
  const host = p.closest('[data-card], [data-sym]');
  return { sym: host ? (host.dataset.card || host.dataset.sym || '') : '', w: Math.round(r.width), h: Math.round(r.height),
    logo: p.classList.contains('has-logo'), img: !!img, loaded: !!img && img.complete && img.naturalWidth > 1,
    round: parseFloat(cs.borderTopLeftRadius) >= r.width / 2 - 0.5, letters: p.textContent.trim(),
    hidden: cs.color === 'rgba(0, 0, 0, 0)', seen: img ? getComputedStyle(img).opacity : '' };
})"""
RELIANCE_LOGO = "/logos/RELIANCE."


def top_gainers(browser):
    print("\n-- top gainers go by today's prices of all shares, not by the rows on screen")
    clock = last_weekday_at(11)
    names = [x["symbol"] for x in json.loads((Path(ROOT) / "js/data/universeFull.json").read_text(encoding="utf-8")) if x["kind"] == "EQUITY" and x.get("listed") is not False]
    up = "BLS"   # in the Nifty 500 and on no first screen: up 15% today
    moves = {"day": clock.strftime("%Y-%m-%d"), "rows": [[n, 11500 if n == up else 10010, 10000] for n in names[:900] + [up]]}
    for look, two in (("today's look", None), ("new look", "1")):
        ctx = new_context(browser, BASE, 360, 668, log={})
        if two:
            ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        ctx.route("**/api/ai?op=day-moves", lambda route: json_route(route, moves))
        ctx.route("**/api/*quote*", lambda route: route.abort())
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.clock.install(time=clock)
        page.goto(BASE + "/stocks?q=top+gainers+today", wait_until="domcontentloaded")
        row = ".m2-row[data-sym]" if two else ".stock-card[data-sym]"
        try:
            page.wait_for_function("([row, up]) => document.querySelector(row)?.dataset.sym === up", arg=[row, up], timeout=30000)
        except Exception:
            pass
        first = page.evaluate("(row) => document.querySelector(row)?.dataset.sym", row)
        said = page.locator(".ss-summary").inner_text()
        check("%s: the share that is up 15%% today stands first" % look, first == up, first)
        check("%s: and the line above says today, not a close of before" % look, "Up the most today" in said and "NSE close" not in said, said)
        check("%s: no script errors" % look, not errors, errors[:2])
        ctx.close()


def new_look_logos(browser):
    print("\n-- new look: company logos in the pins")
    log = {}
    # Reliance's picture is answered "not found", to see its letters stay.
    ctx = new_context(browser, BASE, 360, 668, log=log, no_logo=(RELIANCE_LOGO,))
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.goto(BASE + "/stocks", wait_until="domcontentloaded")
    page.wait_for_selector("#m2-explore [data-m2-big] .m2-card .u-pin.has-logo", timeout=45000)
    page.wait_for_timeout(2500)
    big = page.evaluate(PINS, "[data-m2-big] .m2-card .u-pin")
    with_logo = [p for p in big if p["logo"]]
    rel = [p for p in big if p["sym"] == "RELIANCE"]
    check("big names show their own logo", len(big) == 6 and len(with_logo) >= 4 and all(p["loaded"] and p["seen"] == "1" for p in with_logo), big)
    check("a logo is a circle and its letters are out of sight", with_logo and all(p["round"] and p["hidden"] for p in with_logo), with_logo)
    check("a pin is the same size with a logo or with letters", {(p["w"], p["h"]) for p in big} == {(32, 32)}, [(p["w"], p["h"]) for p in big])
    check("a logo that fails to load leaves the letters", len(rel) == 1 and not rel[0]["logo"] and not rel[0]["img"] and len(rel[0]["letters"]) >= 2 and not rel[0]["hidden"], rel)
    asked = list(log["logos"])
    good = re.compile(r"^/logos/(amc/[a-z0-9]+|[A-Z0-9_]+)\.webp$")
    check("each logo is one of our own files", asked and all(good.match(a) for a in asked), asked[:3])
    srcs = page.evaluate("() => [...document.querySelectorAll('img.u-logo')].map((i) => i.getAttribute('src'))")
    check("each logo address carries the set number", srcs and all(re.search(r"\?v=\d+$", s) for s in srcs), srcs[:3])
    check("no logo is asked for twice on one screen", len(asked) == len(set(asked)), len(asked) - len(set(asked)))

    # A price poll redraws a card whose numbers changed. Its picture must be the same node after.
    page.evaluate("() => { window.__logo0 = document.querySelector('[data-m2-big] .u-pin.has-logo img'); document.querySelectorAll('[data-m2-big] .m2-card').forEach((c) => { c.dataset.fp = 'stale'; }); }")
    page.wait_for_timeout(11500)
    r = page.evaluate("() => ({ redrawn: [...document.querySelectorAll('[data-m2-big] .m2-card')].every((c) => c.dataset.fp !== 'stale'), same: !!window.__logo0 && window.__logo0.isConnected, on: !!window.__logo0 && window.__logo0.parentElement.classList.contains('has-logo') })")
    check("a card redrawn by a price poll keeps its logo picture", r["redrawn"] and r["same"] and r["on"], r)

    page.evaluate("() => window.scrollTo(0, 0)")
    page.locator('h2 [data-m2-open="all"]').tap()
    page.wait_for_selector('.m2 .m2-row[data-rendered="1"] .u-pin.has-logo', timeout=45000)
    page.wait_for_timeout(2000)
    rows = page.evaluate(PINS, '.m2 .m2-row[data-rendered="1"] .u-pin')
    waiting = page.evaluate("() => document.querySelectorAll('.m2 .m2-row[data-stub=\"1\"] img.u-logo').length")
    heights = page.evaluate(MK2)["heights"]
    check("list rows show logos, in a 40 px circle", sum(1 for p in rows if p["logo"]) >= 3 and all((p["w"], p["h"]) == (40, 40) for p in rows) and all(p["round"] for p in rows if p["logo"]), rows[:4])
    check("a row still waiting off screen asks for no picture", waiting == 0, waiting)
    check("rows keep their height with logos in them", not heights, heights)

    page.goto(BASE + "/stocks/HDFCBANK", wait_until="domcontentloaded")
    page.wait_for_selector(".s2-id .u-pin.has-logo", timeout=45000)
    page.evaluate("() => { window.__logo1 = document.querySelector('.s2-id .u-pin img'); }")
    page.wait_for_timeout(13500)
    r = page.evaluate("() => ({ same: document.querySelector('.s2-id .u-pin img') === window.__logo1, on: !!document.querySelector('.s2-id .u-pin.has-logo') })")
    check("the stock page shows the logo, and a redraw keeps the same picture", r["same"] and r["on"], r)

    page.goto(BASE + "/stocks/RELIANCE", wait_until="domcontentloaded")
    page.wait_for_selector(".s2-id .u-pin", timeout=45000)
    page.wait_for_timeout(13500)
    p = page.evaluate(PINS, ".s2-id .u-pin")
    check("a stock whose logo fails keeps its letters through a redraw", len(p) == 1 and not p[0]["logo"] and not p[0]["img"] and len(p[0]["letters"]) >= 2 and not p[0]["hidden"], p)

    page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    page.wait_for_selector(".p2-hold .u-pin.has-logo", timeout=45000)
    page.wait_for_timeout(2500)
    hold = page.evaluate(PINS, ".p2-hold .u-pin")
    check("Home shows a logo on each holding that has one", len(hold) == 4 and sum(1 for h in hold if h["logo"]) >= 3 and all((h["w"], h["h"]) == (40, 40) for h in hold), hold)
    check("logos: no script errors", not errors, errors)
    ctx.close()

    # The old look, which is what every student has today, must ask for no logo file.
    old = {}
    ctx = new_context(browser, BASE, 360, 668, log=old)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '0'); } catch (e) {}")
    page = ctx.new_page()
    page.goto(BASE + "/stocks", wait_until="domcontentloaded")
    page.wait_for_selector(".stock-card", timeout=45000)
    page.wait_for_timeout(4000)
    page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    page.wait_for_timeout(4000)
    check("the old look asks for no logo file", old["logos"] == [], old["logos"][:3])
    ctx.close()


def order_paths(browser):
    """Each way of placing an order runs different code in
    js/pages/stock/orderFlow.js. The database call is held, then refused, so
    nothing is ever placed; what is checked is that the right call is made,
    once, and that the page says what happened."""
    print("\n-- every way to place an order")
    held, log = [], {}

    def on_rpc(name, route):
        if name == "apply_trade" or name in PLACE:
            held.append((name, route))
            return True
        return False

    def refuse_all():
        while held:
            json_route(held.pop()[1], REFUSAL, 400)

    # 1. Market hours, market order: Review, the Confirm box, one apply_trade.
    ctx = new_context(browser, BASE, 360, 668, on_rpc=on_rpc, log=log)
    page = open_stock(ctx, clock=last_weekday_at(11, 0))
    label = page.evaluate("() => document.querySelector('#place-trade-btn').textContent.trim()")
    check("market hours: the button reads Review Buy order", label == "Review Buy order", label)
    btn = page.locator("#place-trade-btn")
    btn.scroll_into_view_if_needed()
    btn.tap()
    try:
        page.wait_for_selector("#confirm-btn", timeout=12000)
        box = page.evaluate("() => document.querySelector('#confirm-overlay').innerText.replace(/\\s+/g, ' ')")
    except Exception:
        box = ""
    check("market order: the Confirm box opens", "Confirm your buy" in box, box[:160] or page.evaluate(TOASTS))
    if box:
        page.wait_for_timeout(400)      # the box takes no tap in its first 350 ms
        page.locator("#confirm-btn").tap()
        page.evaluate("() => document.querySelector('#confirm-btn')?.click()")
        page.wait_for_timeout(2500)
        check("market order: Confirm sent one apply_trade", log["rpc"].count("apply_trade") == 1, log["rpc"].count("apply_trade"))
        check("market order: the box closed", page.evaluate("() => !document.querySelector('#confirm-overlay')"))
        refuse_all()
        page.wait_for_timeout(1500)
        t = page.evaluate(TOASTS)
        check("market order: a refusal is shown to the student", any("Test refusal" in x for x in t), t)

    # 2. Limit order, same page: a buy limit under the market rests as an order.
    page.evaluate("() => document.querySelectorAll('.toast').forEach(t => t.click())")
    page.locator('[data-otype="LIMIT"]').tap()
    page.wait_for_selector("#limit-price-input", timeout=5000)
    # 3% under the price the page shows (the sample price follows the daily
    # universe file, so a fixed number ends up above the market and the box
    # says it fills straight away).
    shown = float(page.input_value("#limit-price-input") or page.get_attribute("#limit-price-input", "placeholder"))
    page.fill("#limit-price-input", "%.2f" % (shown * 0.97))
    page.wait_for_timeout(400)
    before = placed(log)
    btn = page.locator("#place-trade-btn")
    btn.scroll_into_view_if_needed()
    btn.tap()
    try:
        page.wait_for_selector("#confirm-btn", timeout=12000)
        box = page.evaluate("() => document.querySelector('#confirm-overlay').innerText.replace(/\\s+/g, ' ')")
    except Exception:
        box = ""
    check("limit order: the Confirm box opens and nothing is sent yet", "Confirm your limit buy" in box and placed(log) == before, box[:160] or page.evaluate(TOASTS))
    if box:
        page.wait_for_timeout(400)
        page.locator("#confirm-btn").tap()
    page.wait_for_timeout(600)
    for _ in range(2):
        page.evaluate("() => document.querySelector('#place-trade-btn').click()")
    page.wait_for_timeout(1500)
    s = page.evaluate("() => { const b = document.querySelector('#place-trade-btn'); return { busy: b.hasAttribute('data-busy'), text: b.textContent.trim() }; }")
    check("limit order: the button is busy while it is sent", s["busy"] and "limit" in s["text"].lower(), s)
    check("limit order: three taps sent one order", placed(log) - before == 1, placed(log) - before)
    refuse_all()
    page.wait_for_timeout(1500)
    t = page.evaluate(TOASTS)
    check("limit order: a refusal is shown to the student", any("Test refusal" in x for x in t), t)
    check("stock page: no script errors", not page.errors, page.errors)
    ctx.close()

    # 3. A mutual fund: bought in rupees, sent as its own kind of order.
    log2 = {}
    ctx = new_context(browser, BASE, 360, 668, on_rpc=on_rpc, log=log2)
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    page.goto(BASE + "/stocks/MF_122639", wait_until="domcontentloaded")
    try:
        page.wait_for_selector("#mf-invest-btn", timeout=30000)
        fund = True
    except Exception:
        fund = False
    check("fund page: the Invest box is there", fund)
    if fund:
        # The fund's price comes with the 5.7 MB fund list, which takes longer
        # than any fixed wait on a busy PC. Wait for the price itself.
        until(page, """async () => { const m = await import('/js/data/prices.js');
          return m.getPriceAt('MF_122639', 0) > 0; }""", timeout=40000)
        page.wait_for_timeout(1500)
        btn = page.locator("#mf-invest-btn")
        btn.scroll_into_view_if_needed()
        btn.tap()
        for _ in range(2):
            page.evaluate("() => document.querySelector('#mf-invest-btn')?.click()")
        page.wait_for_timeout(2000)
        check("fund order: three taps sent one order", placed(log2) == 1, [placed(log2), page.evaluate(TOASTS)])
        refuse_all()
        page.wait_for_timeout(1500)
        t = page.evaluate(TOASTS)
        check("fund order: a refusal is shown to the student", any("Test refusal" in x for x in t), t)
    check("fund page: no script errors", not page.errors, page.errors)
    ctx.close()

    # 4. Signed out: no order is sent; the student is asked to sign up.
    log3 = {}
    ctx = new_context(browser, BASE, 360, 668, on_rpc=on_rpc, log=log3)
    ctx.add_init_script("try { localStorage.removeItem('ss.sb.session.v1'); } catch (e) {}")
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    page.goto(URL, wait_until="domcontentloaded")
    page.wait_for_selector("#place-trade-btn", timeout=25000)
    page.wait_for_timeout(1500)
    btn = page.locator("#place-trade-btn")
    btn.scroll_into_view_if_needed()
    btn.tap()
    page.wait_for_timeout(1200)
    body = page.evaluate("() => document.body.innerText")
    check("signed out: asked to sign up, with the ₹1,00,000 line", "Sign up to place orders" in body and "₹1,00,000" in body)
    check("signed out: no order was sent", not any(n in log3["rpc"] for n in ("apply_trade", *PLACE)), log3["rpc"])
    check("signed out: no script errors", not page.errors, page.errors)
    ctx.close()


LOOK2 = """() => {
  const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), w: Math.round(b.width) }; };
  const shown = (sel) => { const e = document.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; };
  return { vh: innerHeight, path: location.pathname, page: !!document.querySelector('.s2'),
    open: !!document.querySelector('.s2.sheet-open'), buy: r('[data-open-side="BUY"]'), sell: r('[data-open-side="SELL"]'),
    next: r('.o2-next'), title: document.querySelector('.o2-title')?.textContent.trim(), step: document.querySelector('#o2')?.dataset.step,
    qty: document.querySelector('.o2-n')?.textContent.trim(), err: document.querySelector('.o2-err')?.hidden ? '' : document.querySelector('.o2-err')?.textContent,
    slide: document.querySelector('.o2-slide')?.className, h1: document.querySelectorAll('h1').length,
    siteBar: shown('#nav-root'), tabs: shown('.mobile-bottom-nav'), why: document.querySelector('.s2-why')?.textContent.trim() || '',
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    emoji: (document.querySelector('.s2')?.innerText.match(/[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/gu) || []).join('') };
}"""


FINISH2 = r"""() => {
  const host = document.querySelector('#stock-chart-host'), line = host?.querySelector('canvas');
  const row = document.querySelector('.s2-range-row');
  const btns = row ? [...row.querySelectorAll('.tf-btn')].filter((b) => getComputedStyle(b).display !== 'none') : [];
  const rr = row ? row.getBoundingClientRect() : { left: 0, right: 0 };
  const facts = [...document.querySelectorAll('.s2 .fundamentals .item')].filter((e) => getComputedStyle(e).display !== 'none')
    .map((e) => e.querySelector('.v').textContent.trim()).filter((t) => t.startsWith('₹'));
  const mode = document.querySelector('.s2-range-row .chart-mode-btn .ic');
  return { chart: !!line && line.width > 300, axisText: host ? host.querySelectorAll('.chart-axis-label, .chart-grid').length : -1, says: host?.getAttribute('aria-label') || '',
    ranges: btns.map((b) => b.textContent.trim()),
    cut: btns.filter((b) => { const r = b.getBoundingClientRect(); return r.left < rr.left - 1 || r.right > rr.right + 1 || b.scrollWidth > b.clientWidth; }).length,
    facts: facts.length, badFacts: facts.filter((t) => !/^₹\d{1,3}(,\d\d)*(,\d{3})?\.\d\d( L Cr| Cr| L)?$/.test(t)),
    modeIcon: mode ? Math.round(mode.getBoundingClientRect().width) : 0,
    spans: document.querySelectorAll('.s2-span').length,
    ask: !!document.querySelector('.s2-ask[data-s2-saathi]'), barIcon: !!document.querySelector('.s2-bar [data-s2-saathi]') };
}"""


def price_steps(browser):
    """The exchange's price band and price steps (js/data/limitRange.js): the
    range stands beside the price box, the rounded price on the last step, in
    both looks, and the range never redraws the page."""
    print("\n-- how far a limit may lie, and its price steps")
    for name, new, hour, w, h in (("new look, open", True, 11, 360, 740), ("new look, closed", True, 20, 390, 844), ("old look, closed", False, 20, 360, 740)):
        sent = []

        def on_rpc(rpc, route):
            if rpc == "limit_range":
                json_route(route, {"low": 125400, "high": 138600, "step": 100, "pct": 5, "of_close": True})
                return True
            if rpc in PLACE:
                sent.append(route.request.post_data_json)
                json_route(route, REFUSAL, 400)
                return True
            return False

        ctx = new_context(browser, BASE, w, h, on_rpc=on_rpc)
        if new:
            ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        page, errors = ctx.new_page(), []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.clock.install(time=last_weekday_at(hour, 0))
        page.goto(URL, wait_until="domcontentloaded")
        want = "It must be between \u20b91,254.00 and \u20b91,386.00."
        if new:
            page.wait_for_selector('.s2 [data-open-side="BUY"]', timeout=25000)
            page.wait_for_timeout(1500)
            page.locator('[data-open-side="BUY"]').tap()
            page.wait_for_timeout(600)
            page.locator('[data-o2-type="LIMIT"]').tap()
            page.wait_for_timeout(600)
            for k in "1300.37":
                page.locator('[data-o2-key="%s"]' % k).tap()
            says = page.locator(".o2-limit p").inner_text()
            check("%s: the range stands under the price" % name, want in says, says)
            n = page.locator(".o2-next").bounding_box()
            check("%s: Next is on the screen" % name, n["y"] + n["height"] <= h, n)
            if os.environ.get("TAPS_SHOTS"):
                page.screenshot(path=os.path.join(os.environ["TAPS_SHOTS"], name.replace(", ", "-").replace(" ", "-") + "-1.png"))
            page.locator(".o2-next").tap()
            page.wait_for_timeout(900)
            bill = page.locator(".o2-s2").inner_text()
            check("%s: the last step has the rounded price and says so" % name, "\u20b91,300.37 is rounded to \u20b91,300.00, this share moves in steps of \u20b91.00." in bill, bill[:400])
            if os.environ.get("TAPS_SHOTS"):
                page.screenshot(path=os.path.join(os.environ["TAPS_SHOTS"], name.replace(", ", "-").replace(" ", "-") + "-2.png"))
        else:
            page.wait_for_selector('[data-otype="LIMIT"]', timeout=25000)
            page.wait_for_timeout(1500)
            page.locator('[data-otype="LIMIT"]').tap()
            page.wait_for_function("() => (document.querySelector('#limit-range')?.textContent || '').includes('1,254.00')", timeout=8000)
            check("%s: the range stands under the price" % name, page.locator("#limit-range").inner_text() == want, page.locator("#limit-range").inner_text())
            page.fill("#limit-price-input", "1300.37")
            page.locator("#place-trade-btn").tap()
            page.wait_for_selector("#confirm-btn", timeout=12000)
            page.wait_for_timeout(400)
            page.locator("#confirm-btn").tap()
            page.wait_for_timeout(1500)
            check("%s: the rounded price is sent" % name, [x.get("p_limit_price_paise") for x in sent] == [130000], sent)
        check("%s: no script errors" % name, not errors, errors[:2])
        ctx.close()


def new_look(browser):
    print("\n-- new look: stock page, Sell / Buy bar, order sheet")
    held, log = [], {}

    def on_rpc(name, route):
        if name == "apply_trade" or name in PLACE:
            held.append(route)
            return True
        return False

    ctx = new_context(browser, BASE, 360, 668, on_rpc=on_rpc, log=log)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    # The facts have fixed numbers, whichever server stands behind the test: with
    # the size of the company and the earnings alone there were only two in rupees.
    page.route("**/api/fundamentals?**", lambda r: json_route(r, {
        "ok": True, "symbol": "RELIANCE", "market_cap": 17968504915071.6, "pe_ratio": 27.3, "pb_ratio": 1.78, "beta": 0.97, "dividend_yield": 0.0041,
        "eps": 51.4, "fifty_two_week_high": 1611.8, "fifty_two_week_low": 1261.7, "fifty_day_average": 1405.5, "two_hundred_day_average": 1412}))
    page.clock.install(time=last_weekday_at(11, 0))
    page.goto(URL, wait_until="domcontentloaded")
    page.wait_for_selector('.s2 [data-open-side="BUY"]', timeout=25000)
    page.wait_for_timeout(1500)
    s = page.evaluate(LOOK2)
    check("the new page is drawn, with one h1", s["page"] and s["h1"] == 1, s)
    check("Buy and Sell are on the first screen", bool(s["buy"]) and s["buy"]["bottom"] <= s["vh"] and bool(s["sell"]) and s["sell"]["bottom"] <= s["vh"], s)
    check("the site's top bar and tabs step aside on a phone", not s["siteBar"] and not s["tabs"], s)
    check("the order sheet starts closed", not s["open"], s)
    check("nothing is wider than the screen", s["overflowX"] == 0, s["overflowX"])
    check("no emoji on the page", not s["emoji"], s["emoji"])

    # The finish, checked against Groww's stock page on 4 Dec 2026.
    try:
        page.wait_for_selector("#stock-chart-host canvas", state="attached", timeout=20000)
        page.wait_for_selector(".s2 .fundamentals .v", timeout=20000)
    except Exception:
        pass
    page.wait_for_timeout(1500)
    f = page.evaluate(FINISH2)
    check("the chart on the page is a bare line: no price text, no grid", f["chart"] and f["axisText"] == 0, f)
    check("the chart says its two ends to a screen reader", "From ₹" in f["says"] and "now" in f["says"], f["says"])
    box = page.locator("#stock-chart-host").bounding_box()
    page.evaluate("() => { window.__c = document.querySelector('#stock-chart-host canvas'); }")
    page.mouse.move(box["x"] + 150, box["y"] + 80)
    page.wait_for_timeout(200)
    TIP = "() => { const t = document.querySelector('.vc-tip'); return t && !t.hidden && getComputedStyle(t).opacity !== '0' ? t.innerText.replace(/\\n/g, ' ') : ''; }"
    tip = page.evaluate(TIP)
    check("a finger on the line reads a price and its time", tip.startswith("₹") and ":" in tip, tip)
    page.wait_for_timeout(12500)      # a price poll redraws the page
    check("the reading and the chart outlive a price-poll redraw", page.evaluate(TIP) == tip and page.evaluate("() => window.__c === document.querySelector('#stock-chart-host canvas')"), page.evaluate(TIP))
    page.mouse.move(2, 2)
    page.locator('.tf-btn[data-tf="1Y"]').tap()
    page.wait_for_timeout(1500)
    g = page.evaluate(FINISH2)
    check("another range moves the same chart", "1Y" in g["says"] and page.evaluate("() => window.__c === document.querySelector('#stock-chart-host canvas')"), g["says"])
    page.locator('.tf-btn[data-tf="1M"]').tap()
    page.wait_for_timeout(800)
    check("eight ranges show on a phone and none is cut", f["ranges"] == ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "All"] and f["cut"] == 0, f)
    check("the line / candles switch is drawn at full size", f["modeIcon"] >= 18, f["modeIcon"])
    check("every rupee fact has two decimals and commas", f["facts"] == 4 and not f["badFacts"], f)
    check("low and high are drawn as bars", f["spans"] >= 1, f["spans"])
    check("Saathi is a named row under the chart, not an icon in the bar", f["ask"] and not f["barIcon"], f)

    page.locator('[data-open-side="BUY"]').tap()
    page.wait_for_timeout(600)
    s = page.evaluate(LOOK2)
    check("Buy opens the order sheet at step 1", s["open"] and s["step"] == "1" and (s["title"] or "").startswith("Buy"), s)
    check("Next is on screen in the sheet", bool(s["next"]) and 0 <= s["next"]["top"] and s["next"]["bottom"] <= s["vh"], s["next"])
    page.locator('[data-o2-key="3"]').tap()
    page.wait_for_timeout(13500)      # a price poll redraws the page
    s = page.evaluate(LOOK2)
    check("the sheet outlives a price-poll redraw", s["open"], s)
    check("a typed quantity outlives the redraw", s["qty"] == "3", s["qty"])

    page.locator('[data-o2-pct="50"]').tap()
    half = page.evaluate(LOOK2)["qty"]
    page.locator('[data-o2-key="3"]').tap()
    check("a key after 50% starts a new number", half != "3" and page.evaluate(LOOK2)["qty"] == "3", [half, page.evaluate(LOOK2)["qty"]])
    page.locator('[data-o2-type="LIMIT"]').tap()
    for k in "1200.507":
        page.locator('[data-o2-key="%s"]' % k).tap()
    typed = page.input_value("#limit-price-input")
    check("my price is typed on our keys, and a third decimal is refused", typed == "1,200.50" and page.evaluate("() => document.activeElement.id") != "limit-price-input", typed)
    page.locator('[data-o2-type="MARKET"]').tap()

    # Step 2 and the slider: half way springs back with nothing sent; all the
    # way sends one order; a refusal is said in the sheet.
    page.locator(".o2-next").tap()
    page.wait_for_timeout(900)
    check("Next opens step 2", page.evaluate(LOOK2)["step"] == "2")

    def slide(frac):
        kb = page.locator(".o2-knob").bounding_box()
        sb = page.locator(".o2-slide").bounding_box()
        x, y = kb["x"] + kb["width"] / 2, kb["y"] + kb["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        for i in range(1, 13):
            page.mouse.move(x + (sb["width"] - 50) * frac * i / 12, y)
            page.wait_for_timeout(16)
        page.mouse.up()

    slide(0.5)
    page.wait_for_timeout(900)
    check("a half slide sends nothing", log["rpc"].count("apply_trade") == 0, log["rpc"].count("apply_trade"))
    slide(1.0)
    page.locator(".o2-knob").click()        # a tap on top of the slide
    page.wait_for_timeout(2500)
    check("a full slide sent one apply_trade", log["rpc"].count("apply_trade") == 1, log["rpc"].count("apply_trade"))
    while held:
        json_route(held.pop(), REFUSAL, 400)
    page.wait_for_timeout(1500)
    s = page.evaluate(LOOK2)
    check("a refusal is shown in the sheet", "Test refusal" in (s["err"] or ""), s)
    check("after a refusal the sheet is still open", s["open"])

    page.evaluate("() => document.querySelectorAll('.toast').forEach(t => t.click())")
    page.go_back()
    page.wait_for_timeout(700)
    s = page.evaluate(LOOK2)
    check("Back closes the sheet and stays on the page", not s["open"] and s["page"] and s["path"].endswith("/stocks/RELIANCE"), s)

    page.locator('[data-open-side="SELL"]').tap()
    page.wait_for_timeout(500)
    s = page.evaluate(LOOK2)
    check("Sell opens the sheet on the sell side", s["open"] and (s["title"] or "").startswith("Sell") and s["step"] == "1", s)
    page.evaluate("() => window.dispatchEvent(new Event('ss:order-placed'))")
    page.wait_for_timeout(600)
    check("the sheet closes when an order goes through", not page.evaluate(LOOK2)["open"])
    check("stock page: no script errors", not page.errors, page.errors)

    # A stock the student does not hold: Sell says why instead of doing nothing.
    page.goto(BASE + "/stocks/INFY", wait_until="domcontentloaded")
    page.wait_for_selector(".s2 [data-sell-why]", timeout=25000)
    page.wait_for_timeout(1200)
    page.locator("[data-sell-why]").tap()
    page.wait_for_timeout(500)
    s = page.evaluate(LOOK2)
    check("nothing held: Sell says why", "nothing to sell" in s["why"] and not s["open"], s["why"])
    check("nothing held: no script errors", not page.errors, page.errors)
    ctx.close()

    # Signed out: one button to create an account, and no order sheet.
    ctx = browser.new_context(viewport={"width": 360, "height": 668}, is_mobile=True, has_touch=True, service_workers="block",
                              color_scheme="dark", locale="en-IN", timezone_id="Asia/Kolkata")
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    ctx.route(TRACKERS, lambda r: r.abort())
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.goto(URL, wait_until="domcontentloaded")
    page.wait_for_selector(".s2 .s2-dock", timeout=25000)
    page.wait_for_timeout(1500)
    d = page.evaluate("""() => { const a = document.querySelector('.s2-dock a.u-pb.buy'); const b = a && a.getBoundingClientRect();
      return { text: a ? a.textContent.trim() : '', href: a ? a.getAttribute('href') : '', bottom: b ? Math.round(b.bottom) : null,
               vh: innerHeight, buy: !!document.querySelector('[data-open-side]'), why: document.querySelector('.s2-why')?.textContent || '' }; }""")
    check("signed out: one button to create an account, on the first screen", d["href"] == "/register" and d["bottom"] is not None and d["bottom"] <= d["vh"] and not d["buy"], d)
    check("signed out: the ₹1,00,000 line", "1,00,000" in d["why"], d["why"])
    check("signed out: no script errors", not errors, errors)
    ctx.close()


def fund_list_again(browser):
    """The fund list (5.7 MB) fails once on a weak line. The page asks again by
    itself, and shows the NAV too when the list comes in through someone else."""
    print("\n-- a fund when the fund list fails at first")
    for look2 in (False, True):
        name = "new look" if look2 else "old look"
        for other in (False, True):
            how = "comes through someone else" if other else "fails once"
            sent = []

            def on_rpc(rpc, route):
                if rpc not in PLACE:
                    return False
                sent.append(route.request.post_data_json or {})
                json_route(route, {"message": "Test refusal"}, 400)
                return True

            ctx = new_context(browser, BASE, 360, 740, log={}, on_rpc=on_rpc)
            if look2:
                ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
            asked = []

            def lists(r):
                asked.append(r.request.url)
                r.abort() if len(asked) == 1 else r.continue_()

            ctx.route(re.compile(r"/mfFull(?!\.meta)[^/]*\.json"), lists)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)[:200]))
            page.goto(BASE + "/stocks/MF_122639", wait_until="domcontentloaded")
            for _ in range(100):
                if asked:
                    break
                page.wait_for_timeout(200)
            page.wait_for_timeout(700)
            if not look2:
                # He types an amount and taps before the price is there.
                page.fill("#mf-amount-input", "1234")
                page.evaluate("() => { document.activeElement?.blur(); document.querySelector('#mf-invest-btn').click(); }")
                page.wait_for_timeout(300)
                said = page.evaluate(TOASTS)
                check("%s: the list %s, without a price nothing is sent" % (name, how), not sent and any("NAV not available" in x for x in said), [sent, said])
            if other:
                page.evaluate("async () => (await import('/js/data/universeLoader.js')).ensureMfUniverseLoaded()")
            shown = ""
            for _ in range(60):
                shown = page.evaluate("() => document.querySelector('#main').innerText.match(/NAV\\s+(₹[\\d,.]+)/)?.[1] || ''")
                if "₹" in shown:
                    break
                page.wait_for_timeout(250)
            check("%s: the list %s, the NAV comes by itself" % (name, how), "₹" in shown, [shown, len(asked)])
            check("%s: the list %s, it is not asked for without end" % (name, how), len(asked) == 2, len(asked))
            if not look2:
                box = page.evaluate("() => ['#mf-amount-display', '#mf-units-estimate'].map((s) => document.querySelector(s).textContent.trim())")
                box = [page.input_value("#mf-amount-input")] + box
                check("%s: the list %s, the typed amount stays" % (name, how), box[:2] == ["1234", "₹1,234.00"] and box[2] != "—", box)
                page.evaluate("() => document.querySelector('#mf-invest-btn').click()")
                page.wait_for_timeout(1500)
                check("%s: the list %s, the order is the typed amount" % (name, how), len(sent) == 1 and sent[0].get("p_amount_paise") == 123400, sent)
                check("%s: the list %s, a refusal leaves the amount" % (name, how), page.input_value("#mf-amount-input") == "1234")
            check("%s: the list %s, no script errors" % (name, how), not errors, errors[:2])
            ctx.close()
    # Names on More and Lately, drawn before the list came.
    for view in ("lately", "more"):
        ctx = new_context(browser, BASE, 360, 740, log={}, trades=[ui_stub.trade(1, "MF_119511", "BUY", 10, 5000, datetime.datetime.now(datetime.timezone.utc).isoformat())])
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        tries = []

        def first_fails(r):
            tries.append(1)
            r.abort() if len(tries) == 1 else r.continue_()

        ctx.route(re.compile(r"/mfFull(?!\.meta)[^/]*\.json"), first_fails)
        page = ctx.new_page()
        page.goto(BASE + "/portfolio?view=" + view, wait_until="domcontentloaded")
        has = "() => /119511/.test(document.querySelector('#main')?.innerText || '')"
        code = named = False
        for _ in range(100):
            now = page.evaluate(has)
            code = code or now
            if code and not now:
                named = True
                break
            page.wait_for_timeout(200)
        check("new look, %s: the fund has its name once the list is there" % view, named and len(tries) == 2, [code, named, len(tries), page.evaluate("() => document.querySelector('#main').innerText.slice(0, 300)")])
        ctx.close()


def fund_chart_missing(browser):
    """mfapi.in is slow for hours now and then. The fund page says so instead of
    drawing an empty box, and a saved copy never makes up a day's move."""
    print("\n-- a fund's chart when its past prices do not come")
    day = 86400000
    end = int(datetime.datetime.now().timestamp() * 1000) - 9 * day
    bars = [{"t": end - (40 - i) * day, "o": 9000 + i, "h": 9000 + i, "l": 9000 + i, "c": 9000 + i, "v": 0} for i in range(41)]
    for look2 in (False, True):
        name = "new look" if look2 else "old look"
        for kind in ("fail", "stale", "good"):
            ctx = new_context(browser, BASE, 360, 740, log={})
            if look2:
                ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
            ok = {"ok": True, "ohlc": bars, **({"stale": True} if kind == "stale" else {})}
            ctx.route("**/api/mf-history*", lambda r: json_route(r, {"ok": False}, 502) if kind == "fail" else json_route(r, ok))
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)[:200]))
            page.goto(BASE + "/stocks/MF_122639", wait_until="domcontentloaded")
            until(page, """async () => { const m = await import('/js/data/prices.js');
              return m.getPriceAt('MF_122639', 0) > 0 && document.querySelector('#stock-chart-host') && !document.querySelector('#stock-chart-host .skeleton'); }""", timeout=40000)
            page.wait_for_timeout(1500)
            text = page.evaluate("() => document.querySelector('#main').innerText")
            drawn = page.evaluate("() => !!document.querySelector('#stock-chart-host svg path, #stock-chart-host canvas, #stock-chart-host svg polyline')")
            if os.environ.get("TAPS_SHOTS"):
                page.screenshot(path="%s/fund-%s-%d.png" % (os.environ["TAPS_SHOTS"], kind, look2))
            if kind == "fail":
                check(name + ": no prices, the page says the chart did not load", "The chart did not load" in text)
            else:
                check(name + ": %s, the chart is drawn" % kind, drawn and "did not load" not in text, drawn)
                check(name + ": %s, the note about missing days" % kind, ("Prices up to" in text) == (kind == "stale"))
            moved = "since the previous NAV" in text or bool(re.search(r"%\)\s*on \d", text))
            check(name + ": %s, a day's move only with the day before it" % kind, moved == (kind == "good"), text[:400])
            check(name + ": %s, no script errors" % kind, not errors, errors[:2])
            ctx.close()


def new_look_fund(browser):
    """A fund in the new look: the two steps, typed in rupees, and the slider.
    Nothing real is placed: the server's answer is made up here."""
    print("\n-- new look: a fund order")
    seen, refuse = [], {"on": False}

    def on_rpc(name, route):
        if name not in PLACE:
            return False
        seen.append(route.request.post_data_json)
        if refuse["on"]:
            route.fulfill(status=400, content_type="application/json", headers=ui_stub.CORS, body='{"message":"Test refusal"}')
        else:
            route.fulfill(status=200, content_type="application/json", headers=ui_stub.CORS, body='{"id":"o1","nav_from_date":"2026-12-28"}')
        return True

    def start(held=None, orders=None, cash=6248000, w=360, h=668):
        ctx = new_context(browser, BASE, w, h, on_rpc=on_rpc, log={}, orders=orders, cash_paise=cash)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        if held:
            row = [{"id": 90, "user_id": ui_stub.UID, "symbol": "MF_122639", "qty": held, "avg_cost_paise": 8000,
                    "first_bought_at": "2026-11-03T03:45:00Z", "updated_at": "2026-11-03T03:45:00Z"}]
            ctx.route(re.compile(r"/rest/v1/holdings"), lambda r: r.fulfill(status=200, content_type="application/json", headers=ui_stub.CORS, body=json.dumps(row)))
        page = ctx.new_page()
        page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
        page.goto(BASE + "/stocks/MF_122639", wait_until="domcontentloaded")
        page.wait_for_selector(".s2-dock [data-open-side]", timeout=30000)
        until(page, """async () => { const m = await import('/js/data/prices.js');
          return m.getPriceAt('MF_122639', 0) > 0; }""", timeout=40000)
        page.wait_for_timeout(1200)
        nav = page.evaluate("async () => (await import('/js/data/prices.js')).getPriceAt('MF_122639', 0)")
        return ctx, page, round(nav)   # an order goes out in whole paise, and its units fit that

    def slide(page):
        kb, tb = page.locator(".o2-knob").bounding_box(), page.locator(".o2-slide").bounding_box()
        page.mouse.move(kb["x"] + 20, kb["y"] + 20)
        page.mouse.down()
        page.mouse.move(tb["x"] + tb["width"] - 6, kb["y"] + 20, steps=8)
        page.mouse.up()

    text = lambda page, sel: page.locator(sel).first.inner_text()
    keys = lambda page, t: [page.locator(f'[data-o2-key="{k}"]').tap() for k in t]

    ctx, page, nav = start()
    page.locator('[data-open-side="BUY"]').first.tap()
    page.wait_for_timeout(500)
    check("fund: starts at ₹5,000 with the day the order counts for", text(page, ".o2-n") == "₹5,000" and "NAV" in text(page, ".o2-nav") and "Invest in" in text(page, ".o2-title"), [text(page, ".o2-n"), text(page, ".o2-nav")])
    check("fund: no price switch and no closed line", page.locator(".o2-type").is_hidden() and page.locator(".o2-s1 .o2-shut").is_hidden())
    keys(page, "499")
    check("fund: under ₹500 is stopped before step 2", page.locator(".o2-next").is_disabled() and "smallest amount for this fund is ₹500.00" in text(page, ".o2-hint"), text(page, ".o2-hint"))
    keys(page, "99")
    check("fund: more than the cash is stopped", text(page, ".o2-n") == "₹49,999" and page.locator(".o2-next").is_enabled())
    keys(page, "9")
    check("fund: more than the cash is stopped, in words", page.locator(".o2-next").is_disabled() and "more than your cash" in text(page, ".o2-hint"), text(page, ".o2-hint"))
    page.locator('.o2-chips button:has-text("₹1,000")').tap()
    want = round(100000 / nav, 4)
    check("fund: a shortcut sets the amount", text(page, ".o2-n") == "₹1,000" and str(want).rstrip("0") in text(page, ".o2-cost"), text(page, ".o2-cost"))
    page.locator(".o2-next").tap()
    page.wait_for_timeout(500)
    bill = text(page, ".o2-bill")
    check("fund: the check says amount, NAV, units and cash left", all(x in bill for x in ("You are investing", "₹1,000.00", "NAV", "units", "Cash left")), bill)
    refuse["on"] = True
    slide(page)
    page.wait_for_timeout(1500)
    check("fund: a refusal is said above the slider, and the knob is back", "Test refusal" in text(page, ".o2-err") and len(seen) == 1, [text(page, ".o2-err"), len(seen)])
    refuse["on"] = False
    slide(page)
    page.locator(".o2-knob").click(force=True)
    page.wait_for_timeout(5500)
    sent = seen[-1] if seen else {}
    check("fund: one slide sends one order, the typed amount to the paisa", len(seen) == 2 and sent.get("p_order_type") == "MF" and sent.get("p_amount_paise") == 100000 and sent.get("p_sell_all") is False and abs(sent.get("p_qty", 0) - want) < 1e-9 and sent.get("p_limit_price_paise") == nav, [len(seen), sent])
    check("fund: a second try after a refusal is another order, with its own key", len({s.get("p_idempotency_key") for s in seen}) == 2, seen)
    check("fund: Home afterwards", page.evaluate("() => location.pathname") == "/portfolio", page.evaluate("() => location.pathname"))
    check("fund: no script errors", not page.errors, page.errors)
    ctx.close()

    # Redeeming: Max sends every free unit, not rupees turned back into units.
    seen.clear()
    ctx, page, nav = start(held=33.7914, orders=[{"id": "w1", "user_id": ui_stub.UID, "symbol": "MF_122639", "side": "SELL", "qty": 3.5, "limit_price_paise": 9000,
                                               "status": "PENDING", "order_type": "MF", "reserved_cash": 0, "created_at": "2026-12-24T05:00:00Z"}])
    page.locator('[data-open-side="SELL"]').first.tap()
    page.wait_for_timeout(1500)
    check("redeem: units already waiting are not offered again", "3.5 of them already wait" in text(page, ".o2-hint") and "30.2914 units" in text(page, ".o2-cost"), [text(page, ".o2-hint"), text(page, ".o2-cost")])
    page.locator('[data-o2-pct="50"]').tap()
    check("redeem: half", "15.1457 units" in text(page, ".o2-cost"), text(page, ".o2-cost"))
    page.locator('[data-o2-pct="100"]').tap()
    page.locator(".o2-next").tap()
    page.wait_for_timeout(500)
    check("redeem: the check", "You are redeeming" in text(page, ".o2-bill") and "You get about" in text(page, ".o2-bill") and "You keep 3.5 units" in text(page, ".o2-said"), [text(page, ".o2-bill"), text(page, ".o2-said")])
    slide(page)
    page.wait_for_timeout(2500)
    check("redeem: Max sends all free units", len(seen) == 1 and seen[0].get("p_sell_all") is True and seen[0].get("p_amount_paise") is None and seen[0].get("p_qty") == 30.2914 and seen[0].get("p_side") == "SELL", seen)
    check("redeem: no script errors", not page.errors, page.errors)
    ctx.close()


def fund_rules(browser):
    """What a fund's page says, both looks: until when an order counts, a fund
    that gets no NAV any more, the benchmark, no risk level, a new NAV without a reload."""
    print("\n-- a fund's page: its rules")
    rows = json.loads((ROOT / "js/data/mfFull.json").read_text(encoding="utf-8"))
    newest = max(r["nav_date"] for r in rows if r["nav_date"])
    ago = lambda n: (datetime.date.fromisoformat(newest) - datetime.timedelta(days=n)).isoformat()
    pick = lambda fits: next(r for r in rows if r["plan_type"] == "Direct" and r["option_type"] == "Growth" and fits(r))
    live = lambda r: r["nav_date"] >= ago(5)
    liquid = pick(lambda r: live(r) and "Liquid Fund" in r["category"])
    money = pick(lambda r: live(r) and "Money Market Fund" in r["category"])
    night = pick(lambda r: live(r) and "Overnight Fund" in r["category"])
    both = pick(lambda r: live(r) and "Large & Mid Cap" in r["category"])
    index = pick(lambda r: live(r) and r["category_bucket"] == "Index")
    quiet = pick(lambda r: ago(300) < r["nav_date"] < ago(20) and r["nav"] > 1)
    q = datetime.date.fromisoformat(quiet["nav_date"])
    two = datetime.datetime.fromisoformat("2026-12-29T14:00:00+05:30")

    for look2 in (False, True):
        name = "new look" if look2 else "old look"

        def open_fund(row, held=0, sell=False):
            ctx = new_context(browser, BASE, 360, 668, log={})
            if look2:
                ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
            if held:
                have = [{"id": 90, "user_id": ui_stub.UID, "symbol": row["symbol"], "qty": held, "avg_cost_paise": 1000,
                         "first_bought_at": "2026-11-03T03:45:00Z", "updated_at": "2026-11-03T03:45:00Z"}]
                ctx.route(re.compile(r"/rest/v1/holdings"), lambda r: r.fulfill(status=200, content_type="application/json", headers=ui_stub.CORS, body=json.dumps(have)))
            page = ctx.new_page()
            page.errors = []
            page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
            page.clock.install(time=two)
            page.goto(BASE + "/stocks/" + row["symbol"], wait_until="domcontentloaded")
            until(page, "async (s) => (await import('/js/data/prices.js')).getPriceAt(s, 0) > 0", arg=row["symbol"], timeout=40000)
            page.wait_for_selector(".fundamentals .v", timeout=20000)
            page.wait_for_timeout(1500)
            if held:
                until(page, "async (s) => !!(await import('/js/state.js')).getState().holdings?.[s]", arg=row["symbol"], timeout=20000)
            side = "SELL" if sell else "BUY"
            if look2 and page.locator('[data-open-side="%s"]' % side).count():
                page.locator('[data-open-side="%s"]' % side).first.tap()
                page.wait_for_timeout(500)
            elif not look2 and page.locator('.lb-tab[data-side="%s"]' % side).count():
                page.locator('.lb-tab[data-side="%s"]' % side).first.tap()
                page.wait_for_timeout(300)
            if os.environ.get("TAPS_SHOTS"):
                page.screenshot(path="%s/rules-%s-%d-%s.png" % (os.environ["TAPS_SHOTS"], row["symbol"], look2, side))
            return ctx, page

        box = lambda page: page.locator(".s2-sheet, .trade-box").first.inner_text()
        facts = lambda page: page.locator(".fundamentals").first.inner_text()
        cut = (lambda h: "%d:%02d IST" % (h // 60, h % 60)) if look2 else (lambda h: "%d:%02d PM IST" % (h // 60 - 12, h % 60))
        for row, sell, minute, today, real in ((money, False, 900, True, False), (liquid, False, 810, False, True), (liquid, True, 900, True, False), (night, True, 1140, True, False)):
            ctx, page = open_fund(row, held=500 if sell else 0, sell=sell)
            t = box(page)
            want = ("Order before %s today gets today's NAV" if today else "After the %s cut-off, this order gets the next day's NAV") % cut(minute)
            check("%s, %s, %s at 14:00" % (name, row["category"].split(" - ")[-1], "redeemed" if sell else "bought"), want in t and ("NAV of the day before" in t) == real, t[:300])
            check("%s: no script errors" % name, not page.errors, page.errors)
            ctx.close()

        ctx, page = open_fund(quiet)
        t = page.locator("body").inner_text()
        check("%s: a fund without a new NAV says so and takes no money" % name, "has had no new NAV since" in t and str(q.year) in t and "takes no new money" in t
              and page.locator('[data-open-side="BUY"], #mf-invest-btn').count() == 0, t[-400:])
        ctx.close()
        ctx, page = open_fund(quiet, held=500, sell=True)
        t = box(page)
        check("%s: who holds it may only redeem, and reads that it waits" % name, "A redemption waits until the fund has one" in t and "Redeem" in t
              and page.locator('[data-open-side="BUY"]:visible, #mf-invest-btn, .lb-tab[data-side="BUY"], [data-o2-side="BUY"]:visible').count() == 0, t[:300])
        ctx.close()

        ctx, page = open_fund(index)
        t = facts(page)
        check("%s: an index fund names no benchmark and no risk level" % name, not re.search("benchmark|risk|linked", t, re.I) and "nav date" in t.lower(), t)
        ctx.close()
        ctx, page = open_fund(both)
        t = facts(page)
        check("%s: large & mid cap has its own benchmark" % name, "NIFTY LargeMidcap 250 or BSE 250 LargeMidCap" in t, t)
        check("%s: the category is written with a plain &" % name, "Large & Mid Cap Fund" in t and "&amp;" not in t, t)
        check("%s: nothing runs out of the page" % name, page.evaluate("() => document.documentElement.scrollWidth <= innerWidth"))
        # The night's list comes in while the page stays open.
        page.evaluate("() => { window.__same = 1; }")
        body = json.dumps([dict(both, nav=both["nav"] + 1.5, nav_date=(datetime.date.fromisoformat(newest) + datetime.timedelta(days=1)).isoformat())])
        ctx.route("**/js/data/mfFull.meta.json", lambda r: r.fulfill(status=200, content_type="application/json", body='{"sha8":"0123abcd","generated_at":"%s"}' % (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")))
        ctx.route("**/js/data/mfFull.0123abcd.json", lambda r: r.fulfill(status=200, content_type="application/json", body=body))
        # The page's clock stands on 29 December 2026: count from the day of the real list instead.
        made = json.loads((ROOT / "js/data/mfFull.meta.json").read_text(encoding="utf-8"))["generated_at"]
        came = page.evaluate("async (made) => (await import('/js/data/universeLoader.js')).refreshFundList(Date.parse(made) + 86400000)", made)
        new = "{:,.2f}".format(both["nav"] + 1.5)
        for _ in range(25):   # a busy PC needs more than a moment
            page.wait_for_timeout(200)
            if new.replace(",", "") in page.locator(".s2-price .big, .price-block .price").first.inner_text().replace("\n", "").replace(",", ""):
                break
        shown = page.locator(".s2-price .big, .price-block .price").first.inner_text().replace("\n", "")
        check("%s: the new NAV stands there without a reload" % name, came and page.evaluate("() => window.__same === 1") and new.replace(",", "") in shown.replace(",", ""), [came, new, shown])
        check("%s: no script errors at the end" % name, not page.errors, page.errors)
        ctx.close()


def news_about(browser):
    print("\n-- news, both looks: whose news a story is")
    now = int(time.time() * 1000)
    take = lambda mood, about, hit=(): {"sentiment": mood, "tldr": "A note.", "about": about, "impacts": [{"ticker": t, "effect": "bearish", "why": "x"} for t in hit]}
    rows = [("GSTAT allows ITC to Bharti Airtel for services used at cell sites", None),
            ("ITC shares fall 3% as GST on cigarettes goes up", None),
            ("Mehul Shah sees the group up on supply hopes", None),
            ("Banks get new rules for home loans", take("bearish", [], ["HDFCBANK", "CARLSBERG"])),
            ("Nagpur tech firm launches a tool", None)]
    items = [{"h": h, "s": "", "src": "Mint", "u": "https://example.com/a%d" % i, "ts": now - i * 60000, **({"take": t} if t else {})} for i, (h, t) in enumerate(rows)]
    fresh = {"Nagpur": take("bullish", ["Virtual Galaxy Infotech"]), "GSTAT": take("bullish", ["Bharti Airtel"]), "ITC": take("bearish", ["ITC"]), "Mehul": take("neutral", [])}
    def note(route):
        h = json.loads(route.request.post_data)["headline"]
        route.fulfill(status=200, content_type="application/json", body=json.dumps(next(v for k, v in fresh.items() if h.startswith(k))))
    for look in ("2", "1"):
        ctx = ui_stub.new_context(browser, BASE, 360, 740)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%s'); } catch (e) {}" % ("1" if look == "2" else "0"))
        ctx.route("**/api/news*", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "items": items})))
        ctx.route("**/api/ai?op=news-tldr*", note)
        page = ctx.new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.goto(BASE + "/news", wait_until="domcontentloaded")
        if look == "2":
            page.wait_for_selector(".n2-five .n2-card", timeout=25000)
            five = page.locator(".n2-five").inner_text()
            check("a story the note says reaches a share he holds stands with his own", "Your own stocks first" in page.locator(".n2-hello").inner_text() and five.index("Banks get new rules") < five.index("ITC shares"), five)
            def opened(start):
                card = page.locator(".n2-card", has_text=start)
                if not card.count():
                    page.locator("[data-open]").click()
                card.first.click()
                page.wait_for_selector(".n2-note p", timeout=8000)
                page.wait_for_timeout(600)
                got = page.evaluate("[...document.querySelectorAll('.n2-named h3, .n2-named a')].map((e) => e.tagName === 'H3' ? e.textContent : e.getAttribute('href').split('/').pop())")
                page.keyboard.press("Escape")
                page.wait_for_timeout(500)
                return got
            check("the tax credit ITC is not the company", opened("GSTAT") == ["Named in this story", "BHARTIARTL"])
            check("ITC the company is", opened("ITC shares") == ["Named in this story", "ITC"])
            check("the note brings the company the headline leaves out", opened("Nagpur") == ["Named in this story", "VGINFOTECH"])
            check("nobody's news shows no company", opened("Mehul") == [])
            check("a held share that is only affected stands apart", opened("Banks get") == ["This news also affects", "HDFCBANK"])
        else:
            page.wait_for_function("document.querySelectorAll('.news-item .pill').length > 0", timeout=25000)
            page.wait_for_timeout(300)
            cards = page.evaluate("[...document.querySelectorAll('.news-item')].map((c) => [c.querySelector('.headline').textContent.slice(0, 5), [...c.querySelectorAll('.pill')].map((x) => x.textContent).join()])")
            check("old look: the same companies", cards[:3] == [["GSTAT", "BHARTIARTL"], ["ITC s", "ITC"], ["Mehul", ""]], cards)
            page.locator(".news-item").nth(3).scroll_into_view_if_needed()
            page.wait_for_timeout(2500)
            verdict = page.locator(".news-item").nth(3).locator("[data-verdict]")
            check("old look: good or bad comes from the note", verdict.text_content() == "Bearish", verdict.inner_text())
            check("old look: a code no company has is not shown", "CARLSBERG" not in page.locator("body").inner_text())
            check("old look: the holdings tab counts his Airtel and the reached HDFC Bank", "My holdings (2)" in page.locator("[data-filter=holdings]").inner_text(), page.locator("[data-filter=holdings]").inner_text())
        check("no script errors", not errs, errs[:3])
        if os.environ.get("NEWS_SHOTS"):
            page.evaluate("scrollTo(0, 0)")
            page.wait_for_timeout(400)
            page.screenshot(path=os.path.join(os.environ["NEWS_SHOTS"], "news-look%s.png" % look))
        ctx.close()


def new_look_news(browser):
    print("\n-- new look: news, one story, and the news on Home")
    now = int(time.time() * 1000)
    heads = [("HDFC Bank cuts home loan rates for new borrowers", 38), ("HDFC Bank opens forty branches", 45), ("TCS wins a large order", 60),
             ("Tata Steel output rises", 90), ("Maruti sells more cars", 95), ("Sensex ends flat, SMS alerts for all", 96), ("KFC operator Devyani International names a finance chief", 97), ("Reliance to add 500 stores", 119), ("Nifty 50 ends the week higher", 200)]
    heads += [("Story number %d about the market" % i, 300 + i) for i in range(40)]
    items = [{"h": h, "s": "Two lines from the publisher.", "src": "Mint", "u": "https://example.com/%d" % i, "ts": now - m * 60000, "take": None} for i, (h, m) in enumerate(heads)]
    asked, alive = [], {"v": True}
    def feed(route):
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "items": items}) if alive["v"] else '{"ok":false}')
    def note(route):
        asked.append(1)
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"tldr": "One saved note.", "sentiment": "bullish", "impacts": []}))
    ctx = ui_stub.new_context(browser, BASE, 360, 668)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    ctx.route("**/api/news*", feed)
    ctx.route("**/api/ai?op=news-tldr*", note)
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + "/news", wait_until="domcontentloaded")
    page.wait_for_selector(".n2-five .n2-card", timeout=25000)
    page.wait_for_timeout(1500)
    card = lambda i: page.locator(".n2-card").nth(i).inner_text()
    first5 = [card(i) for i in range(page.locator(".n2-card").count())]
    check("five stories: the student's own first, no company twice", len(first5) == 5 and all(w in t for w, t in zip(("HDFC Bank cuts", "Reliance", "TCS", "Tata Steel", "Maruti"), first5)), first5)
    check("the heading counts them and says whose they are", "5 stories for you" in page.locator(".n2-hello").inner_text() and "Your own stocks first" in page.locator(".n2-hello").inner_text())
    check("each kind of company has its picture", page.evaluate("[...document.querySelectorAll('.n2-card use')].map((u) => u.getAttribute('href').slice(5)).join()") == "bank,energy,tech,metal,car", page.evaluate("[...document.querySelectorAll('.n2-card use')].map((u) => u.getAttribute('href')).join()"))
    check("what the student holds stands under the headline", "You hold 12" in card(0), card(0))
    check("an age is cut down, never rounded up", "1h ago" in card(1), card(1))
    check("no mood words", not re.search(r"Bullish|Bearish|Neutral", page.locator("body").inner_text()))
    check("no note is asked for before a story is opened", not asked, len(asked))
    page.locator(".n2-card").first.click()
    page.wait_for_selector(".n2-note p", timeout=8000)
    page.wait_for_timeout(400)
    check("one story asks for one note and shows it", len(asked) == 1 and "One saved note." in page.locator(".n2-sheet").inner_text(), len(asked))
    check("the note fits on the page", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    where = "[scrollY, ...[...document.querySelectorAll('.n2-five .n2-card')].map((e) => Math.round(e.getBoundingClientRect().top))].join()"
    page.locator("[data-open]").scroll_into_view_if_needed()
    check("the button says what one tap brings", page.locator("[data-open]").inner_text() == "Show 30 more", page.locator("[data-open]").inner_text())
    kinds = page.evaluate("""async () => { const { kindOf } = await import('/js/pages/news/scenes.js');
      return Object.fromEntries(['DRREDDY', 'DEVYANI', 'ULTRACEMCO', 'NTPC', 'DMART', 'INDIGO', 'ADANIPORTS', 'KALYANKJIL', 'ADANIENT', 'BHARTIARTL', 'NIFTYBEES', ''].map((s) => [s, kindOf(s)])); }""")
    check("medicine, food, a port, a jeweller: each its own picture, the chart only without a company", kinds == {"DRREDDY": "medicine", "DEVYANI": "food", "ULTRACEMCO": "build", "NTPC": "power",
          "DMART": "shop", "INDIGO": "move", "ADANIPORTS": "move", "KALYANKJIL": "gold", "ADANIENT": "office", "BHARTIARTL": "phone", "NIFTYBEES": "market", "": "market"}, kinds)
    check("every picture that a card can ask for is on the page", page.evaluate("[...document.querySelectorAll('.n2-scenes g[id]')].length") == 15)
    before = page.evaluate(where)
    page.locator("[data-open]").click()
    page.wait_for_timeout(300)
    check("the rest opens below, nothing above it moves", page.evaluate(where) == before and page.locator(".n2-rest .n2-card").count() == 30, [before, page.evaluate(where)])
    check("the last button names the smaller rest", page.locator("[data-more]").inner_text() == "Show 14 more", page.locator("[data-more]").inner_text())
    page.locator("[data-more]").click()
    page.wait_for_timeout(200)
    check("then all of them, and an end", page.locator(".n2-card").count() == 49 and "That is all for now" in page.locator(".n2").inner_text(), page.locator(".n2-card").count())
    pics = page.evaluate("Object.fromEntries([...document.querySelectorAll('.n2-rest .n2-card')].map((c) => [c.innerText.slice(0, 3), c.querySelector('use').getAttribute('href').slice(5)]))")
    check("a smaller company is recognised in a headline, and SMS is not SMS Pharma", pics.get("KFC") == "food" and pics.get("Sen") == "market", pics)
    alive["v"] = False
    page.locator(".n2-refresh").click()
    page.wait_for_timeout(1200)
    check("a failed refresh keeps the list", page.locator(".n2-card").count() == 49, page.locator(".n2-card").count())
    alive["v"] = True
    page.goto(BASE + "/news?symbol=HDFCBANK", wait_until="domcontentloaded")
    page.wait_for_selector(".n2-card", timeout=25000)
    check("one company: its name and its stories only", "HDFC Bank" in page.locator(".n2-hello").inner_text() and "2 stories" in page.locator(".n2-hello").inner_text() and page.locator(".n2-card").count() == 2, page.locator(".n2-hello").inner_text())
    page.locator("[data-every]").click()
    page.wait_for_timeout(300)
    check("See all news goes to the five", page.url.endswith("/news") and page.locator(".n2-card").count() == 5, page.url)
    alive["v"] = False
    page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    page.wait_for_selector("[data-news-retry]", timeout=25000)
    check("Home says that the news did not load", "Couldn't load news" in page.locator(".p2-newsfail").inner_text())
    alive["v"] = True
    page.locator("[data-news-retry]").click()
    page.wait_for_selector(".p2-news", timeout=10000)
    page.wait_for_timeout(500)
    page.locator(".p2-news").first.click()
    page.wait_for_selector(".n2-sheet", timeout=5000)
    check("a story on Home opens the story, not the list", page.url.endswith("/portfolio") and "HDFC" in page.locator(".n2-sheet").inner_text(), page.url)
    check("no script errors", not errs, errs[:3])
    ctx.close()
    # A slow company list: the cards come after four seconds and keep their places when it arrives.
    ctx = ui_stub.new_context(browser, BASE, 360, 668)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    alive["v"] = True
    ctx.route("**/api/news*", feed)
    slow = []
    ctx.route(re.compile(r"universeFull\.(?!meta)"), lambda r: slow.append(r))
    page = ctx.new_page()
    page.goto(BASE + "/news", wait_until="domcontentloaded")
    page.wait_for_selector(".n2-five .n2-card", timeout=25000)
    order = "[...document.querySelectorAll('.n2-five .n2-head')].map((e) => e.innerText).join('|')"
    was = page.evaluate(order)
    for r in slow:
        r.fallback()
    page.wait_for_timeout(3000)
    check("a late company list does not move the cards", slow and page.evaluate(order) == was and was.count("|") == 4, [len(slow), was, page.evaluate(order)])
    ctx.close()


def new_look_settings(browser):
    print("\n-- new look: settings")
    ctx = ui_stub.new_context(browser, BASE, 360, 668)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    broken = {"v": True}
    ctx.route(lambda u: "/rest/v1/" in u, lambda r: r.fulfill(status=500, content_type="application/json", body='{"message":"no"}')
              if broken["v"] and r.request.method == "PATCH" else r.fallback())
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + "/settings", wait_until="domcontentloaded")
    page.wait_for_selector(".e2-card", timeout=25000)
    page.wait_for_timeout(1500)
    check("nothing on the page resets a portfolio", not re.search(r"reset", page.locator(".e2").inner_text(), re.I))
    page.evaluate("window.__card = document.querySelector('.e2-card')")
    page.locator('[data-theme="light"]').click()
    check("a theme changes at once and nothing is drawn again", page.evaluate(
        "document.documentElement.dataset.theme === 'light' && document.contains(window.__card) && document.querySelector('[data-theme=light][role=radio]').getAttribute('aria-checked') === 'true'"))
    page.locator('[data-theme="dark"][role=radio]').click()
    chosen = lambda: page.locator('[data-risk][aria-checked="true"]').get_attribute("data-risk")
    was = chosen()
    other = page.locator('[data-risk][aria-checked="false"]').first
    want = other.get_attribute("data-risk")
    other.click()
    page.wait_for_timeout(1500)
    check("a risk style that was not saved goes back", chosen() == was, chosen())
    page.locator('[data-sec="danger"]').click()
    page.wait_for_timeout(700)
    check("a chip brings its card up", page.evaluate("(() => { const r = document.querySelector('#danger').getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight - 80; })()"))
    page.locator('[data-edit="profile-name"]').click()
    page.wait_for_selector("#profile-form", timeout=5000)
    check("editing opens the form in a sheet", page.locator("#profile-name").input_value() == "Aarav Mehta")
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    page.locator("[data-password]").click()
    page.locator("#pw-form button[type=submit]").click()
    check("an empty password is answered in words", "current password" in page.locator("#pw-msg").inner_text(), page.locator("#pw-msg").inner_text())
    check("the page is no wider than the phone", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    check("no script errors", not errs, errs[:3])
    ctx.close()

    # The three numbers wait for the account instead of saying "0 trades".
    ctx = ui_stub.new_context(browser, BASE, 360, 668)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    held, go = [], []
    ctx.route(re.compile("/rest/v1/(portfolios|holdings|transactions)"), lambda r: r.fallback() if go else held.append(r))
    page = ctx.new_page()
    page.goto(BASE + "/settings", wait_until="domcontentloaded")
    page.wait_for_selector(".e2-nums", timeout=25000)
    page.wait_for_timeout(1500)
    num = lambda k: page.locator('[data-num="%s"] b' % k).inner_text().strip()
    check("no number of trades and no grade before the account is in", num("trades") == "" and num("grade") == "", [num("trades"), num("grade")])
    page.wait_for_timeout(8000)
    check("a dash after eight seconds without an answer", [num(k) for k in ("trades", "grade", "pins")] == ["–"] * 3, [num(k) for k in ("trades", "grade", "pins")])
    go.append(1)
    for r in held:
        r.fallback()
    try:
        page.wait_for_function("['trades', 'grade'].every((k) => document.querySelector(`[data-num=\"${k}\"] b`).innerText.trim().length && !document.querySelector(`[data-num=\"${k}\"] b`).innerText.includes('–'))", timeout=15000)
    except Exception:
        pass
    check("both come once it is", re.fullmatch(r"[1-9]\d*", num("trades")) and num("grade") not in ("", "–"), [num("trades"), num("grade")])
    ctx.close()


def new_look_report(browser):
    print("\n-- new look: the report card")
    more = [ui_stub.trade(i, "INFY", "BUY" if i % 2 else "SELL", 1, 151000 + i * 900, "2026-12-%02dT05:30:00Z" % (4 + i)) for i in range(1, 7)]
    parts = lambda *p: dict(zip(["discipline", "results", "research", "diversification", "learning", "market"], p))
    weeks = [{"week": "2026-12-07", "score": 61, "grade": "B", "parts": parts(80, 44, 30, 60, 30, 48)},
             {"week": "2026-12-14", "score": 66, "grade": "B", "parts": parts(91, 52, 35, 66, 34, 50)}]
    ctx = ui_stub.new_context(browser, BASE, 360, 668, trades=more)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); localStorage.setItem('ss.rcWeeks.v2', JSON.stringify({ uid: %s, at: Date.now(), weeks: %s })); } catch (e) {}"
                        % (json.dumps(ui_stub.UID), json.dumps(weeks)))
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.on("console", lambda m: errs.append(m.text) if "[report-card]" in m.text else None)
    page.goto(BASE + "/report-card", wait_until="domcontentloaded")
    page.wait_for_selector(".r2-meter", timeout=30000)
    page.wait_for_timeout(1500)
    grade = page.locator(".r2-meter b").first.inner_text()
    check("the meter and the card say the same letter", ("grade " + grade + ".") in page.locator(".r2-card").get_attribute("aria-label"), grade)
    check("Parts is open first, one row per part", page.locator(".r2-part").count() == 6, page.locator(".r2-part").count())
    # "instant": the page scrolls softly by itself, and a place read half way there is not the student's place.
    page.locator("#r2-t-weeks").evaluate("e => scrollBy({ top: e.getBoundingClientRect().top - 52, behavior: 'instant' })")
    page.wait_for_timeout(300)
    page.evaluate("window.__card = document.querySelector('.r2-card')")
    place = "[Math.round(scrollY), Math.round(document.querySelector('#r2-t-weeks').getBoundingClientRect().top)]"
    y = page.evaluate(place)
    moves = []
    for t in ("road", "parts", "weeks"):
        page.locator("#r2-t-" + t).click()
        page.wait_for_timeout(700)
        if page.evaluate(place) != y or page.locator("#r2-t-%s[aria-selected=true]" % t).count() != 1:
            moves.append([t, page.evaluate(place)])
    check("a tab changes its own part and the page stays put", y[0] > 200 and y[1] == 52 and not moves and page.evaluate("document.contains(window.__card)"), [y, moves])
    check("newest week first", page.locator(".r2-week").count() == 3 and "This week" in page.locator(".r2-week").first.inner_text())
    page.locator(".r2-week").nth(1).click()
    check("a week opens its saved marks", "91" in page.locator(".r2-wparts").inner_text(), page.locator(".r2-wparts").inner_text())
    page.locator("#r2-t-road").click()
    check("the road says where the student stands, once", page.locator(".r2-road .here").count() == 1)
    page.locator("#r2-t-parts").click()
    page.locator('[data-rc="pillar:discipline"]').click()
    page.wait_for_selector(".r2-sheet", timeout=5000)
    check("a part opens as a sheet with its rules", "What counts" in page.locator(".r2-sheet").inner_text())
    page.locator(".r2-sheet [data-ok]").click()
    page.wait_for_timeout(500)
    check("Got it closes it", page.locator(".r2-sheet").count() == 0)
    check("the page is no wider than the phone", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    check("no script errors", not errs, errs[:3])
    ctx.close()


def report_weeks(browser):
    """The whole mark beside that of the week before: 1 and 2 are said, "same" is only for none."""
    print("\n-- report card, week by week, both looks")
    more = [ui_stub.trade(i, "INFY", "BUY" if i % 2 else "SELL", 1, 151000 + i * 900, "2026-12-%02dT05:30:00Z" % (4 + i)) for i in range(1, 7)]
    weeks = [{"week": w, "score": s, "grade": "A" if s > 69 else "B+", "parts": {"discipline": s}} for w, s in
             (("2026-11-09", 70), ("2026-11-16", 71), ("2026-11-23", 71), ("2026-11-30", 69), ("2026-12-07", 74), ("2026-12-14", 73))]
    for look in (1, 2):
        for hi in (False, True):
            name = "look %d%s" % (look, ", Hinglish" if hi else "")
            same = "utna hi" if hi else "same"
            ctx = ui_stub.new_context(browser, BASE, 360, 668, trades=more)
            ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); localStorage.setItem('ss.rcWeeks.v2', JSON.stringify({ uid: %s, at: Date.now(), weeks: %s })); } catch (e) {}"
                                % (look - 1, json.dumps(ui_stub.UID), json.dumps(weeks)))
            page = ctx.new_page()
            page.goto(BASE + "/report-card", wait_until="domcontentloaded")
            page.wait_for_selector(".r2-meter" if look == 2 else '[data-rc="weeks"]', timeout=30000)
            if hi:
                page.evaluate("import('/js/state.js').then((m) => m.setSetting('hinglish', true))")
                page.wait_for_function("document.querySelector('#main').innerText.includes('Hafte') || document.querySelector('#main').innerText.includes('hafte')", timeout=10000)
            if look == 2:
                page.locator("#r2-t-weeks").click()
                page.wait_for_selector(".r2-week")
                rows = page.evaluate("[...document.querySelectorAll('.r2-week')].map((r) => { const d = r.querySelector('.r2-by'); return (d.classList.contains('down') ? '-' : d.classList.contains('up') ? '+' : '') + d.innerText.trim(); })")
                check(name + ": the last weeks say every mark", rows[1:] == ["-1", "+5", "-2"], rows)
            page.locator('[data-rc="weeks"]').click()
            page.wait_for_selector(".rc4-aw li")
            page.wait_for_timeout(400)
            rows = page.evaluate("[...document.querySelectorAll('.rc4-aw .end small')].map((e) => e.innerText.trim())")
            check(name + ": the list of all weeks says every mark", rows[1:] == ["-1", "+5", "-2", same, "+1", ""], rows)
            if os.environ.get("WEEKS_SHOTS") and not hi:
                page.screenshot(path=os.path.join(os.environ["WEEKS_SHOTS"], "report-weeks-list-%s.png" % ("new" if look == 2 else "old")))
            ctx.close()


def new_look_search(browser):
    print("\n-- new look: matches under the search box")
    ctx = new_context(browser, BASE, 360, 668, log={})
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)[:200]))
    page.goto(BASE + "/stocks", wait_until="domcontentloaded")
    page.wait_for_selector("#m2-explore .m2-card .px", timeout=45000)
    page.wait_for_timeout(1500)
    page.locator("#main .m2-search input").first.click()
    page.keyboard.type("reliance", delay=40)
    page.wait_for_timeout(1200)
    row = page.evaluate("""() => { const r = [...document.querySelectorAll(".ss-hit")].find((e) => e.innerText.includes("RELIANCE,")); if (!r) return null;
      const t = r.querySelector(".amt span")?.textContent || ""; return { name: r.querySelector(".who b").textContent, price: r.querySelector(".amt b")?.textContent, pct: parseFloat(t.replace(/[^0-9.]/g, "")), logo: !!r.firstElementChild, tall: r.offsetHeight }; }""")
    check("a match shows its short name, ticker and price", bool(row) and row["name"] == "Reliance Industries" and bool(re.match(r"^\u20b9[\d,]+\.\d\d$", row["price"] or "")), row)
    check("the day's change is a percent, not a hundred times it", bool(row) and row["pct"] < 25, row)
    page.locator(".ss-hit", has_text="RELIANCE,").first.click()
    page.wait_for_url("**/stocks/RELIANCE", timeout=8000)
    check("a tap on a match opens the stock, no script errors", not errs, errs[:2])
    ctx.close()


def new_look_home_wait(browser):
    print("\n-- new look: Home before the account is in, and without internet")
    look = """() => ({ text: document.getElementById("main").innerText, bar: document.querySelector("[data-nav-sub]")?.innerText || "",
      shapes: document.querySelectorAll(".p2-wait .r").length, left: document.querySelector(".p2-wait .big")?.getBoundingClientRect().left ?? 0, again: !!document.querySelector("[data-pf-again]"), side: document.documentElement.scrollWidth - innerWidth })"""
    for w, h in ((320, 640), (360, 668), (1366, 641)):
        ctx = ui_stub.new_context(browser, BASE, w, h)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        held = []
        ctx.route(re.compile("/rest/v1/(portfolios|holdings|transactions)"), lambda r: held.append(r) if held is not None and not go else r.fallback())
        go = []
        page = ctx.new_page()
        page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
        page.wait_for_selector(".p2-wait", timeout=15000)
        page.wait_for_timeout(1200)
        d = page.evaluate(look)
        check("%d: grey shapes, no ₹1,00,000 and no 'No holdings yet' while the account loads" % w, d["shapes"] == 5 and d["left"] >= 16 and "1,00,000" not in d["text"] + d["bar"] and "No holdings" not in d["text"] and d["side"] <= 0, d)
        if w != 320:
            more = ctx.new_page()
            more.goto(BASE + "/portfolio?view=more", wait_until="domcontentloaded")
            more.wait_for_selector("#main [data-pf-value]", timeout=15000)
            more.wait_for_timeout(1500)
            t = more.evaluate("[...document.querySelectorAll('[data-pf-value]')].map((e) => e.textContent).join() + document.getElementById('main').innerText")
            check("%d: More and the top bar show no stand-in total either" % w, "1,00,000" not in t and "Nothing bought yet" not in t and "Nothing has happened" not in t and "…" in t, t[:200])
            more.close()
        if w == 360:
            page.wait_for_selector("[data-pf-again]", timeout=15000)
            check("after 12 seconds it says that the portfolio did not load", "did not load" in page.evaluate(look)["text"])
        go.append(1)
        for r in held:
            try:
                r.fallback()
            except Exception:
                pass   # asked by the page that is closed again
        page.wait_for_selector(".p2-hold", timeout=15000)
        d = page.evaluate(look)
        check("%d: the real numbers take the place of the shapes" % w, not d["shapes"] and not d["again"] and "since you started" in d["text"], d["text"][:120])
        page.wait_for_timeout(2500)
        before = page.evaluate("document.querySelector('.p2-total .day')?.innerText || ''")
        ctx.set_offline(True)
        page.wait_for_timeout(2500)
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        page.wait_for_timeout(1500)
        o = page.evaluate("""() => ({ strip: document.querySelector(".n2-off")?.innerText || "", icon: !!document.querySelector(".n2-off .ic"), day: document.querySelector(".p2-total .day")?.innerText || "",
          moves: document.querySelectorAll(".p2-hold .now i").length, rows: document.querySelectorAll(".p2-hold").length })""")
        check("%d: without internet the strip shows and the day's move stays" % w, "No internet" in o["strip"] and o["icon"] and o["day"] == before and before and o["moves"] == o["rows"], (before, o))
        ctx.set_offline(False)
        ctx.close()


def _big_chart(browser, w, h, sym="RELIANCE", light=False, prep=None):
    ctx = new_context(browser, BASE, w, h, light=light)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    if prep:
        prep(ctx)
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    page.goto(BASE + "/stocks/" + sym, wait_until="domcontentloaded")
    page.wait_for_selector("#chart-fs-btn", timeout=25000)
    page.wait_for_timeout(1200)
    page.locator("#chart-fs-btn").click()
    page.wait_for_selector(".f2-mid[hidden]", state="attached", timeout=15000)
    page.wait_for_timeout(900)
    return ctx, page


BIG = """() => {
  const q = (s) => document.querySelector(".f2 " + s), t = (s) => q(s)?.innerText.replace(/\\s+/g, " ").trim() || "";
  const r = (e) => e.getBoundingClientRect(), W = innerWidth, H = innerHeight;
  const btns = [...document.querySelectorAll(".f2-box > button, .f2-deal > button, .f2-unzoom")].filter((e) => e.getClientRects().length);
  const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const read = q("[data-read]"), now = q(".f2-now");
  const mine = q(".f2-mine"), under = mine && mine.getClientRects().length && !q("[data-cells]").classList.contains("idle") ? [...document.querySelectorAll(".f2-cells > *")].filter((e) => hit(r(e), r(mine))).length : 0;
  return { price: t("[data-price]"), read: t("[data-read]"), cells: q("[data-cells]").classList.contains("idle") ? "" : t("[data-cells]"), say: q("[data-say]").textContent, name: t(".f2-name"),
    out: btns.filter((e) => { const b = r(e); return b.left < -1 || b.top < -1 || b.right > W + 1 || b.bottom > H + 1; }).map((e) => e.className),
    over: btns.flatMap((a, i) => btns.slice(i + 1).filter((b) => hit(r(a), r(b))).map((b) => a.className + " on " + b.className)),
    cut: read.scrollWidth > read.clientWidth + 1 || r(read).right > r(now).right + 1, on: q(".f2-mine")?.getAttribute("aria-checked"), under, wide: document.documentElement.scrollWidth <= W };
}"""


def _touch(page, at=0.5):
    q = page.locator(".f2-canvas").bounding_box()
    page.mouse.move(q["x"] + q["width"] * at, q["y"] + q["height"] * 0.5)
    page.mouse.down()
    page.wait_for_timeout(700)
    d = page.evaluate(BIG)
    page.mouse.up()
    page.wait_for_timeout(200)
    return d


def new_look_big_chart(browser):
    print("\n-- new look: the chart on the whole screen")
    for w, h in ((320, 640), (360, 668), (384, 723), (667, 375), (1366, 641), (1920, 1000)):
        ctx, page = _big_chart(browser, w, h, light=w in (320, 1366))
        page.locator("[data-range='3M']").click()
        page.wait_for_timeout(1500)
        d = page.evaluate(BIG)
        check("%dx%d: price with paise, the change in words, nothing cut, covered or off the screen" % (w, h),
              re.match(r"^₹[\d,]+\.\d\d$", d["price"]) and "in 3 months" in d["read"] and not d["cut"] and not d["out"] and not d["over"] and d["wide"], d)
        t = _touch(page, 0.3)
        check("%dx%d: a finger reads the day: open, high, low, volume" % (w, h), all(x in t["cells"] for x in ("Open", "High", "Low", "Volume")) and " by " in " " + t["read"] and not t["cut"] and not t["under"], t)
        if w == 360:
            page.locator("[data-do='turn']").click()
            page.wait_for_timeout(700)
            d = page.evaluate(BIG)
            check("turned: everything still on the screen", page.locator(".f2.turned").count() == 1 and not d["out"] and not d["over"], d)
        check("%dx%d: no error on the page" % (w, h), not page.errors, page.errors)
        ctx.close()

    ctx, page = _big_chart(browser, 360, 668)
    d = page.evaluate(BIG)
    check("own trades and the average are off at first, with a switch on the chart", d["on"] == "false", d["on"])
    page.locator("[data-range='3M']").click()
    page.wait_for_timeout(1500)
    find = """() => new Promise(async (done) => { const c = document.querySelector(".f2-canvas"), b = c.getBoundingClientRect(), seen = new Set();
      for (let x = 10; x < b.width - 70; x += 3) { c.dispatchEvent(new PointerEvent("pointermove", { pointerId: 9, pointerType: "mouse", bubbles: true, clientX: b.left + x, clientY: b.top + 300 })); await new Promise((r) => setTimeout(r, 380)); const t = document.querySelector("[data-say]").textContent; if (/You bought/.test(t)) return done(t); } done(""); })"""
    check("switched off, the day of the buy says nothing about it", "You bought" not in _touch(page, 0.45)["say"])
    page.locator("[data-do='mine']").click()
    page.wait_for_timeout(500)
    check("one tap switches them on", page.evaluate(BIG)["on"] == "true")
    said = page.evaluate(find)
    check("then the day of the buy says what was bought", re.search(r"You bought 7 at ₹[\d,]+\.\d\d", said), said)
    page.locator("[data-do='options']").click()
    page.wait_for_selector("[data-flip='avg']", state="attached")
    check("the options say the same, one by one", page.locator("[data-flip='marks']").is_checked() and page.locator("[data-flip='avg']").is_checked())
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    page.locator("[data-do='options']").click()
    page.locator("[data-what='compare']").click()
    page.locator(".ps-opt", has_text="Nifty 50").first.click()
    page.wait_for_selector(".f2-cells .vs", timeout=15000)
    page.wait_for_timeout(600)
    d = page.evaluate(BIG)
    check("compare: no switch for own trades, they are not on this chart", not page.locator(".f2-mine").is_visible())
    check("compare: both lines in percent", d["cells"].count("%") == 2 and "Nifty 50" in d["cells"], d["cells"])
    page.locator("[data-do='endvs']").click()
    check("compare ended: the switch is back, still on", page.locator(".f2-mine").is_visible() and page.locator(".f2-mine").get_attribute("aria-checked") == "true")
    page.locator("[data-do='options']").click()
    page.locator("[data-what='measure']").click()
    page.wait_for_timeout(700)
    d = page.evaluate(BIG)
    check("measure: the change between two days", re.search(r"%\)? in \d+ days?", d["read"]) and re.match(r"^[+-]₹", d["price"]), d)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    check("Esc ends measuring first, the chart stays", page.locator(".f2").count() == 1 and "in 3 months" in page.evaluate(BIG)["read"])
    page.locator("[data-range='CUSTOM']").click()
    page.locator("#custom-range-cancel").click()
    page.wait_for_timeout(300)
    check("own dates, cancelled: the range stays", page.locator("[data-range='3M'].on").count() == 1)
    page.locator("[data-do='mode']").click()
    page.wait_for_timeout(1500)
    page.go_back()
    page.wait_for_timeout(1500)
    check("Back closes it, the page is there and shows the same range", page.locator(".f2").count() == 0 and "/stocks/RELIANCE" in page.url and page.locator(".tf-btn.active[data-tf='3M']").count() == 1 and page.locator(".chart-mode-btn[data-mode='area']").count() == 1)
    page.locator("#chart-fs-btn").click()
    page.wait_for_selector(".f2-mid[hidden]", state="attached", timeout=15000)
    check("opened again, the switch is still on", page.evaluate(BIG)["on"] == "true")
    page.locator("[data-do='deal'][data-side='SELL']").click()
    page.wait_for_selector("#main .s2-sheet", timeout=8000)
    page.wait_for_timeout(600)
    check("Sell opens the order steps of the page", page.locator(".f2").count() == 0 and "Sell" in page.locator("#main .s2-sheet").inner_text())
    check("no error on the page", not page.errors, page.errors)
    ctx.close()

    ctx, page = _big_chart(browser, 360, 668)
    page.locator("[data-do='other']").click()
    page.locator(".ps-search").fill("tata steel")
    page.locator(".ps-opt", has_text="Tata Steel").first.click()
    page.wait_for_function("document.querySelector('.f2-name')?.innerText.includes('Tata Steel') && document.querySelector('.f2-mid').hidden", timeout=15000)
    check("another stock: its name and price, no Sell and no switch without own trades", page.locator(".f2 [data-side='SELL']").count() == 0 and page.locator(".f2-mine").count() == 0)
    page.locator("[data-do='deal'][data-side='BUY']").click()
    page.wait_for_url("**/stocks/TATASTEEL", timeout=10000)
    page.wait_for_selector("#main .s2-sheet", timeout=10000)
    check("its Buy opens the order steps on its own page", "Tata Steel" in page.locator("#main").inner_text() and not page.errors, page.errors)
    ctx.close()

    ctx, page = _big_chart(browser, 360, 668, sym="MF_122639")
    d = page.evaluate(BIG)
    check("fund: Invest, no 1D, no share numbers", page.locator(".f2 [data-side='BUY']").inner_text() == "Invest" and page.locator("[data-range='1D']").count() == 0 and "Direct Plan" not in d["name"], d["name"])
    ctx.set_offline(True)
    page.locator("[data-range='6M']").click()
    page.wait_for_selector("[data-mid]:has-text('No chart without internet')", timeout=20000)
    check("without internet it says so", True)
    ctx.set_offline(False)
    page.locator("[data-range='1Y']").click()
    page.wait_for_selector(".f2-mid[hidden]", state="attached", timeout=15000)
    check("back online the chart loads again", not page.errors, page.errors)
    ctx.close()


def new_look_foot(browser):
    print("\n-- new look: what hangs under the page")
    look = """() => {
      const foot = document.querySelector("footer.disclaimer");
      const shown = (e) => !!e && e.getClientRects().length > 0;
      const last = [...foot.querySelectorAll("a")].filter(shown).pop().getBoundingClientRect();
      const x = last.left + last.width / 2, y = last.top + last.height / 2;
      const hit = document.elementFromPoint(x, y);
      return { free: !!hit && foot.contains(hit), notice: foot.innerText.includes("not a SEBI-registered"), legal: shown(foot.querySelector('a[href="/privacy"]')),
        links: shown(foot.querySelector(".site-links")), article: shown(document.getElementById("seo-companion")), kept: !!document.getElementById("seo-companion"),
        side: document.documentElement.scrollWidth - innerWidth };
    }"""
    for signed_in, path in ((True, "/stocks/RELIANCE"), (True, "/portfolio?view=trades"), (True, "/report-card"), (False, "/stocks/RELIANCE")):
        ctx = ui_stub.new_context(browser, BASE, 360, 668) if signed_in else browser.new_context(viewport={"width": 360, "height": 668})
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        page = ctx.new_page()
        page.goto(BASE + path, wait_until="domcontentloaded")
        page.wait_for_timeout(4500)
        for _ in range(3):
            page.evaluate("window.scrollTo({ top: 1e6, behavior: 'instant' })")
            page.wait_for_timeout(400)
        d = page.evaluate(look)
        who = ("signed in " if signed_in else "signed out ") + path
        check("%s: nothing covers the last link of the footer" % who, d["free"] and d["side"] <= 0, d)
        check("%s: the SEBI notice and the legal links are there" % who, d["notice"] and d["legal"], d)
        if signed_in:
            check("%s: no site links and no search article under the page" % who, not d["links"] and not d["article"], d)
        else:
            check("%s: the article and the site links stay for visitors" % who, d["links"] and d["kept"] and d["article"], d)
        ctx.close()


def picks_pages(browser):
    print("\n-- new look: a project's own page, the whole Lately, Value over time from More")
    now = int(time.time() * 1000)
    chat = lambda i, title, days, **kw: {"id": i, "title": title, "createdAt": now - days * 86400000, "updatedAt": now - days * 86400000,
                                         "messages": [{"role": "user", "text": title, "ts": now - days * 86400000}, {"role": "assistant", "text": "- One point\n- Two points", "ts": now - days * 86400000 + 1000}], **kw}
    chats = {"activeId": "c1", "sessions": [chat("c1", "Why am I down?", 0, pinned=True), chat("c2", "Which bank is bigger?", 8, folder="p1")]}
    projects = [{"id": "p1", "name": "Banking stocks", "instructions": "Compare everything with HDFC Bank.", "createdAt": now}, {"id": "p2", "name": "Class work", "instructions": "", "createdAt": now}]
    seed = "try { localStorage.setItem('ss.ui2', '1'); if (!localStorage.getItem('ss.chat.projects.v1')) { localStorage.setItem('ss.chat.sessions.v1', %s); localStorage.setItem('ss.chat.projects.v1', %s); } localStorage.setItem('ss.chat.owner.v1', %s); } catch (e) {}" % (
        json.dumps(json.dumps(chats)), json.dumps(json.dumps(projects)), json.dumps(ui_stub.UID))
    trades = [ui_stub.trade(i, "INFY", "BUY", 1, 151000 + i, "2026-12-%02dT05:30:00Z" % (4 + i)) for i in range(1, 7)]
    errs = []
    def fresh(w, h):
        ctx = ui_stub.new_context(browser, BASE, w, h, trades=trades)
        ctx.add_init_script(seed)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errs.append(str(e)))
        return ctx, page
    ctx, page = fresh(360, 668)
    page.goto(BASE + "/chat", wait_until="domcontentloaded")
    page.wait_for_selector("#cc-open-side", timeout=25000)
    page.wait_for_timeout(1500)
    page.locator("#cc-open-side").click()
    page.wait_for_timeout(500)
    check("the list opens without the keyboard", page.evaluate("document.activeElement.id") == "cc-side-close", page.evaluate("document.activeElement.id"))
    check("a pinned chat shows its pin", page.locator(".cc-item-pin").count() == 1)
    page.locator('[data-proj-toggle="p1"]').click()
    page.wait_for_timeout(300)
    text = page.locator("#cc-side").inner_text()
    check("a project opens as a page: name, instructions, its chats", all(x in text for x in ("Banking stocks", "Project, 1 chat", "Compare everything with HDFC Bank.", "New chat in this project", "Which bank is bigger?")) and "Why am I down?" not in text, text[:200])
    check("no wider than the phone", page.evaluate("document.documentElement.scrollWidth <= innerWidth && document.querySelector('#cc-list').scrollWidth <= document.querySelector('#cc-list').clientWidth + 1"))
    page.locator("[data-proj-instr]").click()
    page.locator("#cc-proj-ins").fill("Keep it short.")
    page.locator("#cc-proj-save").click()
    page.wait_for_timeout(300)
    check("changed instructions stand there at once", "Keep it short." in page.locator(".cc-pj-rules").inner_text())
    page.locator("#cc-side-dots").click()
    page.locator(".ps-opt", has_text="Rename").click()
    page.locator("#cc-proj-name").fill("Banks")
    page.locator("#cc-proj-ok").click()
    page.wait_for_timeout(300)
    check("a new name stands in the head", page.locator(".cc-side-name").inner_text().startswith("Banks"))
    page.locator("#cc-side-close").click()
    page.wait_for_timeout(300)
    check("Back goes to the list, not out of it", page.locator(".cc-side-name").inner_text() == "Past chats" and page.locator(".is-drawer-open").count() == 1)
    page.locator('[data-proj-toggle="p2"]').click()
    check("an empty project says so", "No chats in this project yet" in page.locator("#cc-list").inner_text())
    page.locator("[data-proj-chat]").click()
    page.wait_for_timeout(600)
    in_project = page.evaluate("(() => { const d = JSON.parse(localStorage['ss.chat.sessions.v1']); return d.sessions.find(x => x.id === d.activeId).folder; })()")
    check("a chat started there belongs to the project", in_project == "p2" and page.locator(".is-drawer-open").count() == 0, in_project)
    page.locator("#cc-open-side").click()
    page.locator('[data-proj-toggle="p1"]').click()
    page.locator("#cc-side-dots").click()
    page.locator(".ps-opt", has_text="Delete project").click()
    page.locator("#choice-ok").click()
    page.wait_for_timeout(400)
    text = page.locator("#cc-list").inner_text()
    check("a deleted project leaves its chats in the list", page.locator(".cc-side-name").inner_text() == "Past chats" and "Which bank is bigger?" in text and "Banks" not in text, text[:200])
    page.locator('[data-open="c1"]').click()
    page.wait_for_selector(".cc-user-line [data-edit]", timeout=5000)
    side = page.evaluate("(() => { const r = s => document.querySelector(s).getBoundingClientRect(), a = r('.cc-user-line [data-edit]'), b = r('.cc-user'); return [a.right <= b.left + 1, Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 2, a.left >= 0]; })()")
    check("the pencil stands before the question, at its middle", all(side), side)
    page.locator(".cc-user-line [data-edit]").click()
    check("the pencil opens the field", page.locator(".cc-edit-box").input_value() == "Why am I down?")
    page.goto(BASE + "/portfolio?view=more", wait_until="domcontentloaded")
    page.wait_for_selector(".y2-late li", timeout=25000)
    check("More shows the three newest and See all", page.locator(".y2-late li").count() == 3 and page.locator("[data-all]").is_visible())
    page.locator("[data-all]").click()
    page.wait_for_selector(".y2-all li", timeout=10000)
    page.wait_for_timeout(500)
    check("Lately lists every trade, by day", page.locator(".y2-all li").count() == 10 and page.locator(".y2-all h2").count() >= 7, page.locator(".y2-all li").count())
    page.locator('[data-chip="pins"]').click()
    check("a filter without anything says so", "Nothing here right now." in page.locator("[data-log]").inner_text())
    page.locator('[data-chip="trades"]').click()
    page.locator(".y2-all [data-back]").click()
    page.wait_for_selector(".y2-tile", timeout=10000)
    page.locator('.y2-row', has_text="Value over time").click()
    page.wait_for_selector(".p2-chart", timeout=15000)
    page.wait_for_timeout(2500)
    top = page.evaluate("document.querySelector('.p2-chart').getBoundingClientRect().top")
    low = page.evaluate("Math.abs(document.documentElement.scrollHeight - innerHeight - scrollY) < 3")
    check("Value over time stands at the chart on Home", (0 <= top <= 80 or (low and top < 500)) and page.evaluate("location.search") == "", top)
    ctx.close()
    ctx, page = fresh(1366, 641)
    page.goto(BASE + "/chat", wait_until="domcontentloaded")
    page.wait_for_selector('[data-proj-toggle="p1"]', timeout=25000)
    page.wait_for_timeout(1000)
    page.locator('[data-proj-toggle="p1"]').click()
    check("on a PC a project still folds open in the list", page.locator(".cc-project.is-open").count() == 1 and page.locator(".cc-pj").count() == 0 and not page.locator("#cc-side-dots").is_visible())
    ctx.close()
    # The card for a new pin stands above the Sell and Buy buttons and the tabs.
    def one_pin(name, route):
        if name != "ach_unseen":
            return False
        ui_stub.json_route(route, {"enabled": True, "items": [{"def": {"code": "day_one", "family": "day_one", "tier": 1, "tiers": 1, "sort": 1, "category": "milestone", "metric": "onboarded", "threshold": 1, "name": "Day One"}, "evidence": {}, "seeded": False}]})
        return True
    ctx = ui_stub.new_context(browser, BASE, 360, 668, trades=trades, on_rpc=one_pin)
    ctx.add_init_script(seed)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errs.append(str(e)))
    for path, below in (("/stocks/RELIANCE", ".s2-dock"), ("/portfolio", ".mobile-bottom-nav")):
        page.goto(BASE + path, wait_until="domcontentloaded")
        page.wait_for_selector(".ach-toast.is-in", timeout=25000)
        page.wait_for_selector(below, timeout=10000)
        page.wait_for_timeout(500)
        gap = page.evaluate("(s) => document.querySelector(s).getBoundingClientRect().top - document.querySelector('.ach-toast').getBoundingClientRect().bottom", below)
        check("the new-pin card leaves %s free" % below, gap >= 0, gap)
    ctx.close()
    # The rule for wide screens in components.css names the narrow pages one by one.
    ctx, page = fresh(1920, 1080)
    wide = {}
    for view, ready in (("more", ".y2-tile"), ("inbox", ".i2"), ("lately", ".y2-all")):
        page.goto(BASE + "/portfolio?view=" + view, wait_until="domcontentloaded")
        page.wait_for_selector(ready, timeout=25000)
        wide[view] = page.evaluate("Math.round(document.querySelector('#main').offsetWidth / parseFloat(getComputedStyle(document.documentElement).fontSize))")
    check("More, Inbox and Lately keep their narrow column at 1920", set(wide.values()) == {45}, wide)
    ctx.close()
    check("no script errors", not errs, errs[:3])


def new_look_more(browser):
    print("\n-- new look: More and the Inbox")
    now = time.time()
    stamp = lambda hours: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now - hours * 3600))
    note = lambda i, hours, kind, cat, title, url, seen=False: {"id": "n%d" % i, "kind": kind, "category": cat, "title": title, "body": "Its text.", "url": url,
                                                               "created_at": stamp(hours), "read_at": stamp(hours) if seen else None}
    notes = [note(1, 0.3, "order_filled", "orders", "Buy 3 RELIANCE filled", "/stocks/RELIANCE"), note(2, 1, "achievement", "achievements", "Achievement unlocked: Curious Mind", "/report-card#achievements"),
             note(3, 30, "weekly_report", "recap", "Your week: +1.2%", "/report-card"), note(4, 60, "something_new", "account", "A kind this page has never heard of", None, True)]
    sent, alive = [], {"v": False}
    def rpc(name, route):
        if name == "mark_notifications_read":
            sent.append(route.request.post_data)
        return False
    ctx = ui_stub.new_context(browser, BASE, 360, 668, on_rpc=rpc)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    ctx.route(lambda u: "/rest/v1/notifications" in u, lambda r: r.fulfill(status=200 if alive["v"] else 500, content_type="application/json", body=json.dumps(notes) if alive["v"] else '{"message":"no"}'))
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    page.wait_for_selector("[data-mobile-menu]", timeout=25000)
    page.wait_for_timeout(2500)
    page.locator("[data-mobile-menu]").click()
    page.wait_for_selector(".y2-tile", timeout=10000)
    page.wait_for_timeout(1500)
    check("the fourth tab opens the page More, not the drawer", page.url.endswith("view=more") and page.locator("#nav-drawer.open").count() == 0, page.url)
    links = page.evaluate("[...document.querySelectorAll('.y2 a')].map(a => a.getAttribute('href'))")
    want = ["/settings", "/portfolio", "/report-card", "/report-card#achievements", "/news", "/crash-replay", "/learn", "/stocks", "/contact"]
    check("every page of the old menu can be reached", all(w in links for w in want), [w for w in want if w not in links])
    check("the tab More is lit, Home is not", page.evaluate("[...document.querySelectorAll('.mbn-link.active')].map(e => e.innerText.trim()).join()") == "More")
    page.locator('[data-do="out"]').click()
    check("logging out asks first", page.locator("#choice-title").inner_text() == "Log out?")
    page.locator("#choice-cancel").click()
    page.locator('[data-track="more_inbox"]').click()
    page.wait_for_selector("[data-again]", timeout=10000)
    check("a list that did not load never says all caught up", "caught up" not in page.locator(".i2").inner_text())
    alive["v"] = True
    page.locator("[data-again]").click()
    page.wait_for_selector(".i2-n", timeout=10000)
    page.wait_for_timeout(500)
    check("an unknown kind is shown like any other", page.locator(".i2-n").count() == 4, page.locator(".i2-n").count())
    page.locator("[data-tick]").first.click()
    page.wait_for_timeout(200)
    check("a tick marks one, and the server waits for Undo", page.locator(".i2-n.new").count() == 2 and not sent, sent)
    page.locator("[data-undo]").click()
    page.wait_for_timeout(200)
    check("Undo makes it new again and sends nothing", page.locator(".i2-n.new").count() == 3 and not sent, sent)
    page.locator('[data-chip="new"]').click()
    page.locator("[data-tick]").first.click()
    page.wait_for_timeout(200)
    check("under New a read notice stays under the finger", page.locator(".i2-n").count() == 3, page.locator(".i2-n").count())
    page.locator("[data-back]").click()
    page.wait_for_selector(".y2-tile", timeout=10000)
    page.wait_for_timeout(600)
    check("leaving the page sends the mark, once, with its id", len(sent) == 1 and "n1" in sent[0], sent)
    check("Back lands on More", page.url.endswith("view=more"), page.url)
    check("the page is no wider than the phone", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    page.set_viewport_size({"width": 320, "height": 640})
    page.goto(BASE + "/crash-replay", wait_until="domcontentloaded")
    page.wait_for_selector("[data-nav-title]", timeout=15000)
    page.wait_for_timeout(1500)
    check("the page's name is not cut at 320", page.evaluate("(e => e.scrollWidth <= e.clientWidth + 1)(document.querySelector('[data-nav-title]'))"))
    check("no script errors", not errs, errs[:3])
    ctx.close()


def _pins_data():
    def pin(code, family, tier, tiers, cat, metric, threshold, name):
        return {"code": code, "family": family, "tier": tier, "tiers": tiers, "category": cat, "metric": metric, "threshold": threshold, "rule": None, "sort": tier, "source": "core",
                "status": "active", "name_en": name, "name_hi": name, "desc_en": "How to get it.", "desc_hi": "Kaise mile.", "why_en": "You got it.", "why_hi": "Mil gaya."}
    defs = [pin("day_one", "day_one", 1, 1, "milestone", "onboarded", 1, "Day One"), pin("time_traveller_bronze", "time_traveller", 1, 2, "learning", "replays", 1, "Time Traveller"),
            pin("time_traveller_silver", "time_traveller", 2, 2, "learning", "replays", 3, "Time Traveller")]
    data = {"enabled": True, "defs": defs, "earned": [{"code": c, "earned_at": "2026-12-01T05:00:00Z", "evidence": {}, "seen": True} for c in ("day_one", "time_traveller_bronze")],
            "facts": {"m": {"onboarded": 1, "replays": 2}, "ev": {}}, "calendar": {}}
    return data


def new_look_pins(browser):
    print("\n-- new look: Achievements")
    data = _pins_data()
    alive = {"v": False}
    def rpc(name, route):
        if name != "my_achievements":
            return False
        route.fulfill(status=200 if alive["v"] else 500, content_type="application/json", body=json.dumps(data) if alive["v"] else '{"message":"no"}')
        return True
    ctx = ui_stub.new_context(browser, BASE, 360, 668, on_rpc=rpc)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + "/portfolio?view=more", wait_until="domcontentloaded")
    page.wait_for_selector(".y2-tile", timeout=25000)
    page.wait_for_timeout(2000)
    page.locator('.y2 a[href="/report-card#achievements"]').first.click()
    page.wait_for_selector(".q2 [data-again]", timeout=15000)
    check("a list that did not load never shows a zero", "0 of" not in page.locator(".q2").inner_text())
    alive["v"] = True
    page.evaluate("() => document.querySelector('.q2 [data-again]')?.click()")   # it may have loaded by itself just now
    page.wait_for_selector(".q2 .ach-board", timeout=10000)
    check("the total counts pins and tiers", "2 of 2" in page.locator(".q2-total").inner_text() and "2 of 3" in page.locator(".q2-sub").inner_text(), page.locator(".q2-total").inner_text())
    page.locator(".q2 .ach-slot").first.click()
    page.wait_for_selector(".q2s", timeout=5000)
    page.go_back()
    page.wait_for_timeout(400)
    check("Back closes the open pin only", page.locator(".q2s").count() == 0 and page.locator(".q2").count() == 1)
    page.locator(".q2 .ach-slot").first.click()
    page.wait_for_selector(".q2s", timeout=5000)
    page.locator(".q2s .term-pop-x").click()
    page.wait_for_timeout(400)
    check("the cross closes the open pin only", page.locator(".q2s").count() == 0 and page.locator(".q2").count() == 1)
    page.keyboard.press("Tab")
    page.locator(".q2 .ach-close").click()
    page.wait_for_selector(".y2-tile", timeout=10000)
    check("the arrow goes back to More", page.url.endswith("view=more") and page.locator(".q2").count() == 0, page.url)
    check("the page under it can be scrolled again", not page.evaluate("document.documentElement.classList.contains('q2-open-page')"))
    check("no script errors", not errs, errs[:3])
    ctx.close()


def new_look_trades(browser):
    print("\n-- new look: the trade history page")
    t = ui_stub.trade
    more = [t(1, "ITC", "BUY", 20, 30420, "2026-10-28T05:10:00Z"), t(2, "ITC", "SELL", 20, 30785, "2026-11-15T06:10:00Z")]
    more[1]["bias_flags"] = [{"bias": "panic_sell", "severity": 0.8, "evidence": {
        "symbol": "ITC", "sold_pct": 100, "drop_pct": 2.9, "drop_sessions": 1, "typical_day_pct": 1.1, "pl_pct": 1.0}}]
    more += [t(10 + i, "TCS", "BUY", 1, 300000 + i, "2026-12-%02dT05:12:00Z" % (1 + i % 9)) for i in range(30)]
    # 1 Bosch before the 1:20 split of 23 December is 20 today: no 95% fall.
    more.append(t(50, "BOSCHLTD", "BUY", 1, 3600000, "2026-12-01T06:12:00Z"))
    ctx = ui_stub.new_context(browser, BASE, 360, 668, trades=more)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    page.wait_for_selector('[data-act="toggle"]', timeout=25000)
    page.wait_for_timeout(1500)
    page.locator('[data-act="toggle"]').click()
    page.wait_for_selector(".t2-row", timeout=15000)
    page.wait_for_timeout(1500)
    text = lambda sel: [x.strip() for x in page.locator(sel).all_inner_texts()]
    check("Home opens the history at its own address", "view=trades" in page.url and page.locator("h1").count() == 1, page.url)
    check("the chips count every kind", text("[data-sidepick]") == ["All 37", "Buys 36", "Sells 1", "Notes 1"], text("[data-sidepick]"))
    check("30 trades first, then the rest", page.locator(".t2-row").count() == 30 and text("[data-more]") == ["Show 7 more"], text("[data-more]"))
    page.locator("[data-more]").click()
    page.wait_for_timeout(200)
    check("Show more adds them", page.locator(".t2-row").count() == 37 and page.locator("[data-more]").count() == 0, page.locator(".t2-row").count())
    bosch = page.locator(".t2-row", has_text="Bosch").first.inner_text() if page.locator(".t2-row", has_text="Bosch").count() else ""
    check("a split is not read as a fall", bool(bosch) and not re.search(r"Down [89]\d", bosch), bosch)
    # The same button stays under the finger while prices come in.
    page.evaluate("() => { window.__row = document.querySelector('.t2-row'); }")
    page.wait_for_timeout(1000)
    check("rows are kept, not swapped", page.evaluate("() => window.__row.isConnected"))
    page.locator('[data-sidepick="sells"]').click()
    page.wait_for_timeout(150)
    check("Sells shows the one sale and Clear", page.locator(".t2-row").count() == 1 and page.locator("[data-clear]").count() == 1)
    page.locator("[data-clear]").click()
    page.locator("[data-find]").click()
    page.keyboard.type("zzz")
    page.wait_for_timeout(150)
    check("nothing found says so and hides the card", "No trades match." in page.locator(".t2-none").inner_text() and not page.locator("[data-card]").is_visible())
    page.locator(".t2-none [data-clear]").click()
    page.locator("[data-find]").click()
    page.locator('[data-pick="stock"]').click()
    page.locator(".ps-opt", has_text="ITC").first.click()
    page.wait_for_timeout(200)
    check("the pick sheet filters by one stock", page.locator(".t2-row").count() == 2, page.locator(".t2-row").count())
    page.locator(".t2-row", has=page.locator(".t2-note")).click()
    page.wait_for_selector(".t2-sheet", timeout=5000)
    page.wait_for_timeout(1500)
    words = page.locator(".t2-sheet").inner_text()
    check("a trade opens with its numbers", all(w in words for w in ("Sold ITC", "Average cost", "\u20b9304.20", "+\u20b973.00 (+1.20%)", "Held for", "18 days", "None", "panic selling")), words[:600])
    page.locator("[data-others]").click()
    page.wait_for_timeout(400)
    check("the sheet closes on every trade in that stock", page.locator(".t2-sheet").count() == 0 and page.locator(".t2-row").count() == 2)
    page.go_back()
    page.wait_for_selector(".p2", timeout=8000)
    check("Back is Home", "view=" not in page.url and page.evaluate("() => document.documentElement.dataset.u2page") == "portfolio", page.url)
    check("history: no script errors", not errs, errs[:3])
    ctx.close()


def _guide(browser, path, wait, w=360, h=740, **o):
    ctx = ui_stub.new_context(browser, BASE, w, h, **o)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1') } catch (e) {}")
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    page.on("console", lambda m: page.errors.append(m.text[:200]) if m.type == "error" and "[router]" in m.text else None)
    page.goto(BASE + path, wait_until="domcontentloaded")
    page.wait_for_selector(wait, timeout=20000)
    page.wait_for_timeout(500)
    return ctx, page


# Every guide: each sentence, question, table cell and key point of the server's page is in the booklet's pieces.
GUIDE_TEXT = """async () => {
  const [{ GUIDES }, { parseGuide }, { hrefOf }, { figure }, { hasArt }] = await Promise.all(["/js/data/guideList.js", "/js/pages/learn/parse.js", "/js/pages/learn/store.js", "/js/pages/learn/figures.js", "/js/pages/learn/art.js"].map((u) => import(u)));
  const flat = (s) => String(s || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/\\s+/g, "");
  const bad = [];
  await Promise.all(GUIDES.map(async (m) => {
    const doc = new DOMParser().parseFromString(await (await fetch(hrefOf(m.slug))).text(), "text/html"), g = parseGuide(doc.getElementById("main").innerHTML);
    if (!g || !g.cta || !g.lede || !g.date || !hasArt(m.slug)) return void bad.push(m.slug + ": not read");
    if (g.h1 !== doc.querySelector("article h1").textContent.replace(/\\s+/g, " ").trim()) bad.push(m.slug + ": name");
    const all = flat([g.lede, ...g.take, ...g.faq.flatMap((x) => [x.q, x.a]), ...g.sources.map((s) => s.name), ...g.body.flatMap((b, i) => b.k === "t" ? [figure(b, i), ...b.head, ...b.rows.flat(), b.note] : b.k === "see" ? [] : b.list ? b.list.flat() : [b.text])].join(" "));
    for (const el of doc.querySelectorAll("article :is(p, li, td, th, dt, dd, h2, h3, figcaption)")) {
      if (el.closest("nav, .cta-line, .learn-try, .link-list, .byline, p.muted") || el.querySelector("p, li, td")) continue;
      const t = flat(el.closest(".sources") ? el.querySelector("a").textContent : el.textContent.replace(/&/g, "&"));
      if (t && !all.includes(t) && !["Frequentlyaskedquestions", "Sources", "Relatedguides", "Readnext", "TryitonStockSaathi", "Keytakeaways"].includes(t)) bad.push(m.slug + ": " + t.slice(0, 60));
    }
  }));
  return { n: GUIDES.length, bad: bad.slice(0, 6) };
}"""

GUIDE_FIT = """() => {
  const W = document.documentElement.clientWidth, out = [];
  for (const e of document.querySelectorAll(".gd *")) {
    if (e.closest(".l-tab, .n-shelf, .gd-chips, svg, .n-word, .gd-hid")) continue;
    const b = e.getBoundingClientRect();
    if (b.width && (b.right > W + 1 || b.left < -1)) out.push(e.className + " " + Math.round(b.right));
  }
  const foot = document.querySelector(".gd-foot")?.getBoundingClientRect();
  return { out: out.slice(0, 4), h1: document.querySelectorAll("h1").length, foot: !foot || Math.abs(foot.bottom - innerHeight) < 2, wide: document.documentElement.scrollWidth <= W };
}"""


def new_look_guides(browser):
    print("\n-- new look: guides (topic, one guide, search, ask yourself)")
    guide = "/learn/what-is-a-market-correction"
    for w, h in ((320, 568), (360, 668), (384, 723), (1366, 641), (1920, 1000)):
        for path, wait in ((guide, ".n-art1"), ("/learn", ".n-rd"), ("/learn?topic=2", ".n-items"), ("/learn?topic=all", ".n-wallpart"), ("/learn?find=sip", ".n-items")):
            ctx, page = _guide(browser, path, wait, w, h, light=w in (320, 1366))
            d = page.evaluate(GUIDE_FIT)
            check("%dx%d %s: one heading, nothing off the screen, no error" % (w, h, path), not d["out"] and d["h1"] == 1 and d["foot"] and d["wide"] and not page.errors, [d, page.errors])
            ctx.close()

    ctx, page = _guide(browser, guide, ".n-art1")
    d = page.evaluate(GUIDE_TEXT)
    check("all guides: every sentence, table and question of the page is in the booklet", d["n"] >= 46 and not d["bad"], d)

    page.locator("[data-gd=astable]").first.click()
    check("a drawing turns into its table", page.locator("[data-tab]").first.is_visible() and not page.locator("[data-pic]").first.is_visible())
    page.locator("[data-gd=astable]").first.click()
    page.locator("[data-gd=col]", has_text="Peak close").first.click()
    check("another column: the bars show its numbers", page.locator(".n-bv").first.inner_text() == "11,130.40", page.locator(".n-bv").first.inner_text())

    page.locator(".n-word").first.click()
    page.wait_for_selector(".n-mean")
    check("a dotted word opens its meaning", len(page.locator(".n-mean p").first.inner_text()) > 30)
    page.locator(".n-mean [data-ok]").click()

    line = page.locator(".n-p").nth(1)
    text = line.inner_text()[:60]
    line.click(position={"x": 12, "y": 14})
    check("a tapped paragraph shows Keep, Ask, Copy", page.locator("[data-gd=keep]").is_visible() and not page.locator("[data-gd=askpart]").is_visible())
    page.locator("[data-gd=keep]").click()
    check("Keep marks the line and puts the bar back", page.locator(".n-held").count() == 1 and page.locator("[data-gd=askpart]").is_visible())

    page.locator("[data-gd=parts]").click()
    page.locator(".n-jump [data-to='3']").click()
    page.wait_for_timeout(900)
    check("In this guide leads to the part", page.locator("[data-no]").inner_text().startswith("Part 4 of 7, "), page.locator("[data-no]").inner_text())
    page.locator("[data-gd=size]").click()
    page.locator(".n-sizes button").nth(4).click()
    page.locator(".n-size .switch").click()
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector(".n-art1")
    page.wait_for_timeout(700)
    d = page.evaluate("({ y: scrollY, big: document.querySelector('.n-art1').classList.contains('n-s4'), words: document.querySelector('.n-art1').classList.contains('n-nowords'), held: document.querySelectorAll('.n-held').length, part: document.querySelector('[data-no]').textContent })")
    check("opened again: same place, text size, words off, line kept", d["y"] > 500 and d["big"] and d["words"] and d["held"] == 1 and re.match(r"Part [345] of 7", d["part"]), d)

    page.locator("[data-gd=askpart]").click()
    page.locator("[data-q='0']").click()
    page.wait_for_function("document.querySelector('#coach-embed #chat-input')?.value.includes('simpler words')", timeout=15000)
    check("Ask puts the question in Saathi's box and does not send it", "What is a market correction?" in page.locator("#coach-embed #chat-input").input_value())
    check("no error on the page", not page.errors, page.errors)
    ctx.close()

    ctx, page = _guide(browser, guide, ".n-art1")
    fold = page.locator("[data-gd=fold]").first
    fold.scroll_into_view_if_needed()
    fold.click()
    check("a question opens its answer", page.locator(".n-qa").first.is_visible())
    page.locator("[data-gd=said][data-s=yes]").first.click()
    page.locator("[data-cta]").scroll_into_view_if_needed()
    page.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
    page.wait_for_timeout(400)
    page.locator(".n-p").first.evaluate("(p) => scrollTo({ top: p.getBoundingClientRect().top + scrollY - 200, behavior: 'instant' })")
    page.wait_for_timeout(300)
    page.locator(".n-p").first.click(position={"x": 12, "y": 14})
    page.locator("[data-gd=keep]").click()
    page.locator("a.n-eye").evaluate("(a) => a.click()")
    page.wait_for_selector(".gd-topic .n-items")
    page.wait_for_selector(".n-quiz")
    check("the topic counts it as read", page.locator(".n-foot b").inner_text() == "1 of 13 read", page.locator(".n-foot b").inner_text())
    page.locator("[data-gd=which][data-key=new]").click()
    check("Not read leaves it out", page.locator("[data-list] .n-item").count() == 12, page.locator("[data-list] .n-item").count())
    n = int(re.search(r"\d+", page.locator(".n-go").inner_text()).group())
    page.locator("[data-gd=asks]").click()
    for i in range(min(n, 5)):
        page.locator("[data-show]").click()
        page.locator("[data-said=%s]" % ("no" if i else "yes")).click()
    check("Ask yourself: answers counted, a question said before is not asked again", "1 known." in page.locator(".n-ask-end p").inner_text() and n == 2, [n, page.locator(".n-ask-end p").inner_text()])
    page.locator("[data-end]").click()
    page.wait_for_timeout(300)
    check("all answered: the card goes until they are due", page.locator(".n-quiz").count() == 0)
    page.locator("[data-gd=kept]").click()
    page.locator("[data-off='0']").click()
    page.locator("[data-undo]").click()
    page.locator("[data-to='0']").click()
    page.wait_for_selector(".n-found")
    check("a kept line leads back to its place", page.evaluate("(() => { const r = document.querySelector('.n-found').getBoundingClientRect(); return r.top > 40 && r.top < innerHeight })()"))

    page.goto(BASE + "/learn?find=", wait_until="domcontentloaded")
    box = page.locator(".l-box input")
    for q, want in (("p/e", "What is the P/E ratio?"), ("whats a demat", "What is a demat account?"), ("panic", "anic")):
        box.fill(q)
        page.wait_for_timeout(350)
        got = page.locator(".l-found .n-item b").all_inner_texts()
        check("search '%s' finds the guide" % q, any(want in x for x in got[:3]), got[:4])
    check("the meaning of the word stands first", page.locator(".n-meanbox h2").inner_text() == "Panic selling")
    box.fill("divdend")
    check("a wrong letter: the word he may have meant", "dividend" in page.locator(".n-none").inner_text().lower(), page.locator(".n-none").inner_text())
    box.fill("zzqq <b>x</b>")
    check("nothing found: no guide, and Saathi to ask", page.locator(".n-none [data-gd=ask]").count() == 1 and page.locator(".n-none b").count() == 0)
    check("no error on the page", not page.errors, page.errors)
    ctx.close()

    ctx = ui_stub.new_context(browser, BASE, 360, 668)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1') } catch (e) {}")
    page = ctx.new_page()
    held, free = [], []
    page.route("**/js/pages/learn/*.js", lambda r: r.continue_() if free else held.append(r))  # the code does not come

    def come():
        free.append(1)
        for r in held:
            try:
                r.continue_()
            except Exception:
                pass    # asked for by the page before
        page.wait_for_selector(".n-art1", timeout=20000)
        page.wait_for_timeout(900)
    shown = "getComputedStyle(document.querySelector('main > article h1')).visibility"
    page.goto(BASE + "/learn", wait_until="domcontentloaded")
    check("the way in: the server's list does not flash first", page.evaluate(shown) == "hidden")
    page.goto(BASE + guide, wait_until="domcontentloaded")
    check("a guide opened directly: the server's page does not flash first", page.evaluate(shown) == "hidden")
    page.wait_for_timeout(3000)
    check("no code after 2.5 seconds: the server's page is there to read", page.evaluate(shown) == "visible")
    check("and no grey shapes lie over it", float(page.evaluate("getComputedStyle(document.getElementById('main'), '::before').opacity")) < 0.01)
    # He reads on in it. When the code comes, the paragraph he is at stays where it is.
    words = page.evaluate("""() => { const p = [...document.querySelectorAll('main > article p')].filter((x) => x.textContent.length > 120)[5];
      scrollTo({ top: p.getBoundingClientRect().top + scrollY - 180, behavior: 'instant' }); return p.textContent.replace(/\\s+/g, ' ').trim(); }""")
    page.wait_for_timeout(200)
    come()
    top = page.evaluate("(t) => { const p = [...document.querySelectorAll('.n-p')].find((x) => x.textContent.replace(/\\s+/g, ' ').trim() === t); return p ? Math.round(p.getBoundingClientRect().top) : null; }", words)
    check("the code comes late: the paragraph he was reading stays on his screen", top is not None and abs(top - 180) <= 12, [top, words[:60]])
    # The end of a guide is questions, and the booklet has no paragraph of theirs.
    held.clear()
    free.clear()
    page.goto(BASE + "/learn-stock-market", wait_until="domcontentloaded")
    page.wait_for_timeout(3500)
    ask = page.evaluate("""() => { const q = [...document.querySelectorAll('main > article .faq-item h3')][3];
      scrollTo({ top: q.getBoundingClientRect().top + scrollY - 180, behavior: 'instant' }); return q.textContent.replace(/\\s+/g, ' ').trim(); }""")
    page.wait_for_timeout(200)
    come()
    top = page.evaluate("(t) => { const b = [...document.querySelectorAll('.n-q > button')].find((x) => x.textContent.trim() === t); return b ? Math.round(b.getBoundingClientRect().top) : null; }", ask)
    check("the same at a question near the end of a guide", top is not None and abs(top - 180) <= 12, [top, ask])
    ctx.close()

    # The code does not come at all: what he reads is not taken away for a message.
    for offline in (False, True):
        ctx = ui_stub.new_context(browser, BASE, 360, 668)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1') } catch (e) {}")
        page = ctx.new_page()
        held = []
        page.route("**/js/pages/learn/*.js", lambda r: held.append(r))
        page.goto(BASE + guide, wait_until="domcontentloaded")
        page.wait_for_timeout(3500)
        page.evaluate("scrollTo({ top: 1500, behavior: 'instant' })")
        page.wait_for_timeout(200)
        ctx.set_offline(offline)
        for r in held:
            r.abort("internetdisconnected")
        page.wait_for_timeout(1500)
        d = page.evaluate("({ y: Math.round(scrollY), text: !!document.querySelector('main > article.static-page h1'), main: document.getElementById('main').innerText.slice(0, 60) })")
        check("%s: the guide he is reading stays, and his place" % ("the internet goes" if offline else "the code cannot be loaded"), len(held) >= 1 and d["text"] and abs(d["y"] - 1500) <= 2 and page.evaluate(shown) == "visible", d)
        ctx.close()

    # The road: a new student, one who has begun, and one who has read all eight.
    flags = "[...document.querySelectorAll('.n-stop')].map((li) => li.querySelector('.n-flag')?.innerText || (li.classList.contains('n-past') ? 'Read' : ''))"
    ctx, page = _guide(browser, "/learn", ".n-rd")
    check("the road, new: 8 stops, start at the first, six topics, all guides", page.evaluate(flags) == ["Start here"] + [""] * 7 and page.locator(".n-board").count() == 6 and page.locator(".n-allof").inner_text() == "See all 46 guides", page.evaluate(flags))
    check("the road is one line past all stops, ending behind the sign", page.evaluate("""() => {
      const p = document.querySelector('.n-way-f'), n = p.getTotalLength(), box = document.querySelector('.n-lane').getBoundingClientRect(), pts = Array.from({ length: 400 }, (_, i) => p.getPointAtLength((n * i) / 399));
      const far = [...document.querySelectorAll('.n-stone')].map((s) => { const r = s.getBoundingClientRect(), x = r.x + r.width / 2 - box.x, y = r.y + r.height / 2 - box.y; return Math.min(...pts.map((q) => Math.hypot(q.x - x, q.y - y))); });
      const sign = document.querySelector('.n-post h2').getBoundingClientRect(), end = pts[399]; return Math.max(...far) < 20 && end.y + box.y > sign.top && end.y + box.y < sign.bottom; }"""))
    ctx.set_offline(True)
    page.locator(".n-stop a").nth(3).click()
    page.wait_for_selector(".n-note")
    check("without internet it says so", "No internet" in page.locator(".n-note").inner_text(), page.locator(".n-note").inner_text())
    ctx.set_offline(False)
    page.locator("[data-gd=again]").click()
    page.wait_for_selector(".n-art1")
    page.locator("[data-gd=back]").click()
    page.wait_for_selector(".n-rd")
    check("back online the guide opens, and Back leads to the road", not page.errors, page.errors)
    ctx.close()

    eight = ["learn-stock-market", "what-is-a-share", "nifty-sensex-explained", "market-limit-amo-orders", "what-is-a-demat-account", "panic-selling", "sip-explained-nifty-backtest", "mutual-funds-for-beginners-india"]
    def knows(ctx, read, half=None):
        seen = {g: {"place": 1, "done": 1, "t": 1000 + i} for i, g in enumerate(read)}
        if half:
            seen[half] = {"place": 0.4, "t": 5000, "part": 3, "of": 7}
        ctx.add_init_script("try { if (!localStorage.getItem('ss.guides.v1')) localStorage.setItem('ss.guides.v1', %s) } catch (e) {}" % json.dumps(json.dumps({"seen": seen, "kept": []})))
    tiers = [{"code": "bookworm_" + t, "family": "bookworm", "tier": i + 1, "tiers": 3, "category": "learning", "metric": "reads", "threshold": n, "rule": None, "sort": i, "source": "core", "status": "active",
              "name_en": "Bookworm", "name_hi": "Bookworm", "desc_en": "", "desc_hi": "", "why_en": "", "why_hi": ""} for i, (t, n) in enumerate((("bronze", 1), ("silver", 3), ("gold", 8)))]
    def pins(name, route):
        if name != "my_achievements":
            return False
        route.fulfill(status=200, content_type="application/json", body=json.dumps({"enabled": True, "defs": tiers, "earned": [{"code": "bookworm_bronze", "earned_at": "2026-12-01T05:00:00Z", "evidence": {}, "seen": True}], "facts": {"m": {"reads": 2}, "ev": {}}, "calendar": {}}))
        return True
    def road(read, half=None):
        ctx = ui_stub.new_context(browser, BASE, 360, 740, on_rpc=pins)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1') } catch (e) {}")
        knows(ctx, read, half)
        page = ctx.new_page()
        page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
        page.goto(BASE + "/learn", wait_until="domcontentloaded")
        page.wait_for_selector(".n-rd", timeout=20000)
        return ctx, page
    ctx, page = road(eight[:2], eight[2])
    check("the road, begun: read, read, here, next", page.evaluate(flags) == ["Read", "Read", "You are here", "Next"] + [""] * 4, page.evaluate(flags))
    check("carry on reading says the part and the minutes", page.locator(".n-liem").inner_text() == "Part 3 of 7, 4 min left", page.locator(".n-liem").inner_text())
    page.wait_for_selector(".n-pinrow", timeout=15000)
    check("the Bookworm pin: how many are left", "2 guides and explainers read" in page.locator(".n-pinrow").inner_text() and "1 more for the silver Bookworm pin" in page.locator(".n-pinrow").inner_text(), page.locator(".n-pinrow").inner_text())
    page.locator(".n-lie").click()
    page.wait_for_selector(".n-art1")
    page.wait_for_timeout(600)
    why = page.locator(".n-nextup").first
    check("the end of a guide follows the road", why.locator(".n-eye").inner_text() == "Next on the road, 4 of 8" and "/learn/market-limit-amo-orders" in why.get_attribute("href"), why.locator(".n-eye").inner_text())
    check("no error on the page", not page.errors, page.errors)
    ctx.close()
    ctx, page = road(eight)
    check("all eight read: the road goes on with a topic", page.locator(".n-sky h1").inner_text() == "Getting started" and page.locator(".n-stop").count() > 3 and page.evaluate(flags)[0] == "Next", page.locator(".n-sky").inner_text())
    ctx.close()

    # The extras inside a guide.
    pe = "/learn/pe-ratio-explained"
    first = "(() => { const e = document.querySelector('.gd-top').getBoundingClientRect().bottom + 8; return [...document.querySelectorAll('.n-p')].find((x) => x.getBoundingClientRect().top >= e).innerText.slice(0, 50) })()"
    for w, h in ((360, 740), (1920, 1000)):
        ctx, page = _guide(browser, pe, ".n-art1", w, h)
        page.locator(".n-p").nth(9).evaluate("(p) => scrollTo({ top: p.getBoundingClientRect().top + scrollY - 260, behavior: 'instant' })")
        page.wait_for_timeout(300)
        was = page.evaluate(first)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector(".n-here")
        page.wait_for_timeout(400)
        check("%d: opens at the same line, marked" % w, page.evaluate(first) == was and page.evaluate("document.querySelector('.n-here').nextElementSibling.innerText.slice(0, 50)") == was, [was, page.evaluate(first)])
        y = page.evaluate("scrollY")
        page.locator("[data-gd=parts]").click()
        mins = page.locator(".n-jump small").all_inner_texts()
        page.locator(".n-jump [data-to='1']").click()
        page.wait_for_timeout(900)
        over = page.evaluate("document.querySelectorAll('.n-part')[1].getBoundingClientRect().top - document.querySelector('.gd-top').getBoundingClientRect().bottom")
        check("%d: minutes per part; a jump puts the part under the bar" % w, len([m for m in mins if m.endswith("min")]) >= 5 and "Here" in mins and 0 <= over < 40, [mins, over])
        page.locator(".toast-act").click()
        page.wait_for_timeout(300)
        check("%d: Go back returns to the line" % w, abs(page.evaluate("scrollY") - y) < 3, [y, page.evaluate("scrollY")])
        page.locator("[data-gd=parts]").click()
        page.locator("[data-words]").click()
        page.wait_for_selector(".n-gloss")
        words = page.locator(".n-gloss dt").all_inner_texts()
        check("%d: the words of this guide" % w, "P/E ratio" in words and "Benchmark" not in words, words)
        page.keyboard.press("Escape")
        page.wait_for_timeout(400)
        page.locator("[data-gd=size]").click()
        page.locator("[data-paper=n-paper]").click()
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector(".n-art1")
        ink = "[getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector('.gd-read')).backgroundColor, getComputedStyle(document.querySelector('.n-lede')).color]"
        got = page.evaluate(ink)
        check("%d: Paper stays, the page behind it too" % w, got[0] == "rgb(255, 244, 220)" and got[2] == "rgb(28, 35, 64)", got)
        names = page.locator(".n-share").all_inner_texts()
        check("%d: the shares it names" % w, "Infosys" in " ".join(names) and page.locator(".n-share").first.get_attribute("href") == "/stocks/SBIN", names)
        page.locator("[data-gd=back]").click()
        page.wait_for_timeout(700)
        check("%d: outside the guide the page has its own colour again" % w, page.evaluate("getComputedStyle(document.body).backgroundColor") != got[0] and not page.errors, page.errors)
        ctx.close()

    ctx = ui_stub.new_context(browser, BASE, 360, 668)
    page = ctx.new_page()
    page.goto(BASE + guide, wait_until="domcontentloaded")
    page.wait_for_timeout(1500)
    check("the old look keeps the server's page", page.locator("article.learn-article h1").is_visible() and page.locator(".gd").count() == 0)
    ctx.close()


# The records leave with sendBeacon when a page goes, which a route does not see: keep what is sent.
HEAR = """Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
window.__said = [];
Navigator.prototype.sendBeacon = function (url, body) { Promise.resolve(body.text ? body.text() : String(body)).then((t) => window.__said.push(t)); return true; };"""
SAID = "async () => { dispatchEvent(new Event('pagehide')); await new Promise((r) => setTimeout(r, 300)); return window.__said.join(' '); }"


def share_and_records(browser):
    print("\n-- sharing a chat: username or Anonymous; what the tap records keep to themselves")
    secret = "Should I sell my grandmother's shares"
    thread = {"id": "c1", "title": secret, "pinned": False, "archived": False, "trashed": False, "folder": None,
              "created_at": "2026-12-25T05:00:00Z", "updated_at": "2026-12-25T05:01:00Z", "doc": {"messages": [
                  {"role": "user", "text": secret + " today?", "ts": 1798174800000},
                  {"role": "assistant", "text": "Your grandmother's shares fell 4%. Here is what that means.", "ts": 1798174801000}]}}
    for look in ("1", "2"):
        ctx = new_context(browser, BASE, 360, 740)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%s') } catch (e) {}\n" % ("1" if look == "2" else "0"))
        ctx.add_init_script(HEAR)
        page = ctx.new_page()
        sent, rows = [], []

        def shares(route):
            req = route.request
            if req.method == "OPTIONS":
                return route.fulfill(status=204, headers=ui_stub.CORS)
            if req.method in ("POST", "PATCH"):
                sent.append((req.method, req.post_data_json))
                body = req.post_data_json[0] if isinstance(req.post_data_json, list) else req.post_data_json
                if req.method == "POST":
                    rows.append(dict(body, id="abc123", revoked=False, views=0, created_at="2026-12-25T06:00:00Z"))
                else:
                    rows[0].update(body)
                one = "object" in (req.headers.get("accept") or "")
                return json_route(route, rows[0] if one else rows)
            json_route(route, rows)

        page.route("**/rest/v1/chat_shares*", shares)
        page.route("**/rest/v1/chat_threads*", lambda route: json_route(route, [thread]) if route.request.method == "GET" else route.fallback())
        page.goto(BASE + "/chat", wait_until="domcontentloaded")
        page.wait_for_selector(".cc-item-open[data-open='c1']", state="attached", timeout=20000)
        if not page.locator(".cc-bubble.cc-bot").count():
            page.evaluate("[...document.querySelectorAll('.cc-item-open')].find((b) => b.dataset.open === 'c1').click()")
        page.wait_for_selector(".cc-bubble.cc-bot", timeout=9000)
        page.wait_for_timeout(1200)
        check("look %s: the page is in that look" % look, (page.evaluate("document.documentElement.dataset.ui") == "2") == (look == "2"))
        page.locator(".cc-bubble.cc-bot").first.click(position={"x": 20, "y": 14})
        page.locator(".cc-bubble.cc-user").first.click(position={"x": 20, "y": 14})
        page.evaluate("document.querySelector('.cc-title')?.click()")
        page.evaluate("document.querySelector('.cc-item-open')?.click()")
        page.wait_for_timeout(600)
        page.evaluate("document.querySelector('#cc-share').click()")
        page.wait_for_selector("#cc-show-name", state="attached")
        d = page.evaluate("({ on: document.querySelector('#cc-show-name').checked, text: document.querySelector('.cc-modal').innerText, fits: document.querySelector('.cc-modal').scrollWidth <= document.querySelector('.cc-modal').clientWidth })")
        check("look %s: the name is off at first, the box says username and Anonymous, never the full name" % look, not d["on"] and "aarav" in d["text"] and "Anonymous" in d["text"] and "Mehta" not in d["text"] and d["fits"], d)
        page.locator("#cc-make-link").click()
        page.wait_for_selector(".cc-link-row:not([hidden])")
        check("look %s: a new link is made without a name" % look, sent and sent[0][1]["show_username"] is False, sent[:1])
        page.evaluate("document.querySelector('#cc-show-name').click()")
        page.wait_for_timeout(400)
        check("look %s: switched on later, only that is changed on the same link" % look, sent[-1] == ("PATCH", {"show_username": True}), sent[-1])
        if os.environ.get("TAPS_PICS"):
            page.screenshot(path=os.path.join(os.environ["TAPS_PICS"], "share%s.png" % look))
        page.keyboard.press("Escape")
        text = page.evaluate(SAID)
        check("look %s: taps are recorded under names of ours, no words of the chat" % look, "chat_words" in text and "grandmother" not in text, [text[:300], "chat_words" in text])
        ctx.close()

    for name, want in ((None, "from Anonymous"), ("aarav", "from aarav")):
        ctx = new_context(browser, BASE, 360, 740)
        page = ctx.new_page()
        page.route("**/rpc/get_shared_chat", lambda route: json_route(route, {"id": "abcdef0123", "title": "What is a share?", "messages": [{"role": "user", "text": "What is a share?"}], "created_at": "2026-12-25T06:00:00Z", "updated_at": "2026-12-25T06:00:00Z", "author": name}))
        page.goto(BASE + "/share/abcdef0123", wait_until="domcontentloaded")
        page.wait_for_selector(".share-kicker", timeout=20000)
        check("the shared page says '%s'" % want, want in page.locator(".share-kicker").inner_text(), page.locator(".share-kicker").inner_text())
        ctx.close()

    # An alert and a tap with an address in them: the address stays out, the sentence stays in.
    ctx = new_context(browser, BASE, 360, 740)
    ctx.add_init_script(HEAR)
    page = ctx.new_page()
    page.goto(BASE + "/about", wait_until="domcontentloaded")
    page.wait_for_timeout(2500)
    page.evaluate("""() => { const a = document.createElement("div"); a.setAttribute("role", "alert"); a.id = "t-alert"; document.querySelector("main").prepend(a); a.textContent = "An account with asha.k+1@school.edu.in is already registered."; }""")
    page.wait_for_timeout(300)
    page.locator("#t-alert").click()
    text = page.evaluate(SAID)
    check("an email address never gets into the records", "asha" not in text and "An account with [email] is already registered" in text and "form_error" in text, text[:400])
    ctx.close()


def deleted_chat_link(browser):
    print("\n-- a chat that is deleted: its shared link goes off with it")
    chat = lambda i, title: {"id": i, "title": title, "pinned": False, "archived": False, "trashed": False, "folder": None,
                             "created_at": "2026-12-25T05:00:00Z", "updated_at": "2026-12-25T05:01:00Z", "doc": {"messages": [
                                 {"role": "user", "text": title, "ts": 1798174800000}, {"role": "assistant", "text": "An answer.", "ts": 1798174801000}]}}
    for look in ("1", "2"):
        ctx = new_context(browser, BASE, 360, 740)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%s') } catch (e) {}" % ("1" if look == "2" else "0"))
        page = ctx.new_page()
        page.on("dialog", lambda d: d.accept())      # the old look asks with the browser's own box
        sent, down = [], [False]
        rows = [{"id": "link%d" % i, "thread_id": "c%d" % i, "title": "t", "revoked": False, "views": 0} for i in (1, 2, 3)]
        threads = [chat("c1", "What is a share?"), chat("c2", "What is an index?"), chat("c3", "What is a bond?")]

        def shares(route):
            req = route.request
            if req.method == "OPTIONS":
                return route.fulfill(status=204, headers=ui_stub.CORS)
            if down[0]:
                return route.abort()
            ask = {k: v[0] for k, v in parse_qs(urlparse(req.url).query).items()}
            hit = [r for r in rows if not (ask.get("revoked") == "eq.false" and r["revoked"]) and ask.get("thread_id", "eq." + r["thread_id"]) == "eq." + r["thread_id"]
                   and ("id" not in ask or r["id"] in re.findall(r"\w+", ask["id"])[1:])]
            if req.method == "PATCH":
                sent.append(ask)
                for r in hit:
                    r.update(req.post_data_json)
            json_route(route, hit)

        def chats(route):
            req = route.request
            if req.method == "OPTIONS":
                return route.fulfill(status=204, headers=ui_stub.CORS)
            if down[0]:
                return route.abort()
            if req.method == "POST":
                body = req.post_data_json
                for b in body if isinstance(body, list) else [body]:
                    for t in threads:
                        if t["id"] == b["id"]:
                            t.update(b)
                return json_route(route, [], 201)
            ask = parse_qs(urlparse(req.url).query)
            ids = re.findall(r"\w+", ask.get("id", [""])[0])[1:]       # eq.c3 or in.(c1,c2)
            hit = [t for t in threads if (ask.get("trashed", [""])[0] != "eq.true" or t["trashed"]) and (not ids or t["id"] in ids)]
            if req.method == "PATCH":
                for t in hit:
                    t.update(req.post_data_json)
            json_route(route, hit)

        page.route(re.compile(r"/rest/v1/chat_shares"), shares)
        page.route(re.compile(r"/rest/v1/chat_threads"), chats)
        page.goto(BASE + "/chat", wait_until="domcontentloaded")
        page.wait_for_selector('.cc-item[data-id="c2"]', state="attached", timeout=20000)
        page.wait_for_timeout(800)

        def delete(i):
            page.evaluate("(i) => document.querySelector(`.cc-item[data-id=\"${i}\"] [data-more]`).click()", i)
            page.evaluate("(i) => document.querySelector(`.cc-item[data-id=\"${i}\"] [data-act=\"delete\"]`).click()", i)
            page.wait_for_timeout(300)
            if look == "2":
                page.locator("#choice-overlay button", has_text="Delete").click()
            page.wait_for_function("(i) => !document.querySelector(`.cc-item[data-id=\"${i}\"]`)", arg=i)
            page.wait_for_timeout(600)

        delete("c1")
        check("look %s: the link is off at once, the other one stays on" % look, [r["revoked"] for r in rows] == [True, False, False] and threads[0]["trashed"], [rows, sent])
        down[0] = True
        delete("c2")
        check("look %s: without internet the server knows nothing yet" % look, not rows[1]["revoked"] and not threads[1]["trashed"])
        down[0] = False
        page.reload(wait_until="domcontentloaded")
        page.wait_for_timeout(4000)
        check("look %s: at the next visit it is told, and the link is off" % look, rows[1]["revoked"] and threads[1]["trashed"], rows)
        # Deleted without internet, logged out, and the same student comes back.
        down[0] = True
        delete("c3")
        session = page.evaluate("localStorage.getItem('ss.sb.session.v1')")
        page.evaluate("import('/js/auth/accounts.js').then((m) => m.logoutAccount())")
        # The page that is still open writes one new, empty chat of its own.
        kept = page.evaluate("Object.entries(localStorage).filter(([k, v]) => (k.startsWith('ss.chat') && !/^{[^[]*.sessions.:.{[^{}]*.messages.:..,[^{}]*}.}$/.test(v)) || v.includes('bond'))")
        check("look %s: after the logout only the chat's number is left" % look, kept == [["ss.chat.untold.v1." + ui_stub.UID, '["c3"]']] and not rows[2]["revoked"], kept)
        down[0] = False
        page.evaluate("(s) => localStorage.setItem('ss.sb.session.v1', s)", session)
        page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
        page.wait_for_timeout(4000)
        check("look %s: signed in again, on any page: the server is told, the link is off, the number is gone" % look,
              rows[2]["revoked"] and threads[2]["trashed"] and not page.evaluate("Object.keys(localStorage).some((k) => k.startsWith('ss.chat.untold'))"), [rows[2], threads[2]["trashed"]])
        ctx.close()


TWICE = ["/", "/portfolio", "/stocks", "/stocks?tab=mf", "/stocks/RELIANCE", "/news", "/chat", "/crash-replay", "/crash-replay/COVID_2020", "/report-card", "/settings", "/friends",
         "/learn", "/learn/what-is-a-share", "/portfolio?view=more", "/for-students", "/about", "/contact", "/privacy", "/terms", "/grievance"]


def pages_twice(browser):
    """Every page opened, left and opened again with everything saved, in both
    looks. The second visit takes other ways through the code: on 25 Dec 2026
    Markets crashed on it while every first visit was fine."""
    print("\n-- every page a second time, both looks; and a broken page is reported")
    go = "(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }"
    for ui2 in (True, False):
        ctx = new_context(browser, BASE, 360, 668)
        if ui2:
            ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        page = ctx.new_page()
        errors, bad = [], []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.on("console", lambda m: errors.append(m.text[:200]) if m.type == "error" and "render failed" in m.text else None)
        page.goto(BASE + "/stocks", wait_until="domcontentloaded")
        page.wait_for_timeout(4000)
        for turn in (1, 2):
            for path in TWICE:
                errors.clear()
                page.evaluate(go, path)
                page.wait_for_timeout(400)
                try:
                    page.wait_for_function("(() => { const t = document.querySelector('#main').innerText.trim(); return t.length > 40 && !/^One moment/.test(t); })()", timeout=10000)
                except Exception:
                    pass
                page.wait_for_timeout(150)
                text = page.locator("#main").inner_text()
                if errors or "Something broke" in text or len(text.strip()) <= 40 or text.strip().startswith("One moment"):
                    bad.append((turn, path, page.url[-30:], errors[:1] or text[:60]))
        check("%s: %d pages, each opened twice" % ("new look" if ui2 else "old look", len(TWICE)), not bad, bad[:4])
        ctx.close()

    # A page broken on purpose: the report leaves with the page's name. Code that did not arrive is no broken page.
    for how, marked in (("throw new TypeError('t is not a function')", True), ("throw new TypeError('Failed to fetch')", False)):
        ctx = new_context(browser, BASE, 360, 668)
        ctx.add_init_script(HEAR)
        page = ctx.new_page()
        page.route("**/js/pages/friends.js", lambda route: route.fulfill(content_type="text/javascript", body="export function renderFriends() { %s; } export default renderFriends;" % how))
        page.route("**/js/pages/news.js", lambda route: route.fulfill(content_type="text/javascript", body="export function renderNews() { %s; } export default renderNews;" % how))
        page.goto(BASE + "/news", wait_until="domcontentloaded")
        page.wait_for_function("document.querySelector('#main').innerText.includes('Something broke')", timeout=20000)
        said = page.evaluate(SAID)
        check("a broken page is reported%s" % ("" if marked else ", a bad connection as an ordinary error"), "page news:" in said and ('"pg":"news"' in said) == marked, said[-400:])
        ctx.close()


def no_internet_page(browser):
    """A page that was never opened on this phone, tapped without internet. Until
    27 Dec 2026 the tab reloaded into the browser's own error page, or the student
    read "Something broke on this page. We logged the error"."""
    print("\n-- a page that is not on the phone yet, without internet, both looks")
    go = "(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }"
    for ui2 in (True, False):
        ctx = new_context(browser, BASE, 360, 668)
        if ui2:
            ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        page = ctx.new_page()
        page.goto(BASE + "/stocks", wait_until="domcontentloaded")
        page.wait_for_selector("#main h1", state="attached", timeout=25000)
        page.wait_for_timeout(2500)
        ctx.set_offline(True)
        page.evaluate(go, "/news")
        page.wait_for_timeout(2500)
        name = "new look" if ui2 else "old look"
        text = page.locator("#main").inner_text() if page.locator("#main").count() else "(the browser's own error page) " + page.url
        check("%s: it says there is no internet, on that page" % name, "No internet" in text and "Something broke" not in text and page.url.endswith("/news"), [page.url, text[:80]])
        ctx.set_offline(False)
        try:
            page.wait_for_function("location.pathname === '/news' && !!document.querySelector('#main') && !/No internet/.test(document.querySelector('#main').innerText) && document.querySelector('#main').innerText.trim().length > 60", timeout=15000)
            back = True
        except Exception:
            back = False
        check("%s: with internet again the page opens by itself" % name, back, page.url)
        # A text page comes from the server, not from our code: the same there.
        page.wait_for_timeout(3000)          # our code has to be there, or the tap is the browser's own
        ctx.set_offline(True)
        page.evaluate(go, "/about")
        page.wait_for_timeout(2000)
        text = page.locator("#main").inner_text() if page.locator("#main").count() else page.url
        check("%s: About says there is no internet" % name, "No internet" in text, text[:80])
        ctx.set_offline(False)
        try:
            page.wait_for_selector("#main [data-static-page='/about']", timeout=8000)
            back = True
        except Exception:
            back = False
        check("%s: About opens by itself too" % name, back and page.url.endswith("/about"), page.url)
        ctx.close()


def first_questions(browser):
    """A new account that has not answered the first questions (the age is one of
    them) opened Home by its address, or reloaded there, and was never asked."""
    print("\n-- a new account is asked its first questions, both looks")
    for ui2 in (True, False):
        for asked in (False, True):
            ctx = new_context(browser, BASE, 360, 668)
            if ui2:
                ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
            row = dict(ui_stub.PROFILE, onboarded=asked, age=16 if asked else None)
            ctx.route(re.compile(r"/rest/v1/profiles"), lambda r, _q, row=row: json_route(r, row if "vnd.pgrst.object" in (r.request.headers.get("accept") or "") else [row]))
            page = ctx.new_page()
            page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
            try:
                page.wait_for_function("location.pathname === '/onboarding'", timeout=8000)
            except Exception:
                pass
            at = page.evaluate("location.pathname")
            check("%s: %s" % ("new look" if ui2 else "old look", "someone who answered stays on Home" if asked else "Home sends a new account to the questions"),
                  at == ("/portfolio" if asked else "/onboarding"), at)
            ctx.close()
        # Back from the questions goes to the page before Home, not in a circle.
        ctx = new_context(browser, BASE, 360, 668)
        if ui2:
            ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        row = dict(ui_stub.PROFILE, onboarded=False, age=None)
        ctx.route(re.compile(r"/rest/v1/profiles"), lambda r, _q, row=row: json_route(r, row if "vnd.pgrst.object" in (r.request.headers.get("accept") or "") else [row]))
        page = ctx.new_page()
        page.goto(BASE + "/stocks", wait_until="domcontentloaded")
        page.wait_for_timeout(3000)
        page.evaluate("(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }", "/portfolio")
        page.wait_for_function("location.pathname === '/onboarding'", timeout=8000)
        page.wait_for_timeout(500)
        page.evaluate("history.back()")
        try:
            page.wait_for_function("location.pathname !== '/onboarding'", timeout=12000)   # a slow PC loads the page anew
        except Exception:
            pass
        page.wait_for_timeout(2000)     # and it stays there
        at = page.evaluate("location.pathname")
        check("%s: Back from the questions leaves them" % ("new look" if ui2 else "old look"), at == "/stocks", at)
        ctx.close()


def wrong_password(browser):
    """The way out of a wrong password stood wider than its red box on a phone."""
    print("\n-- a wrong password on a 360 px phone, both looks")
    for ui2 in (True, False):
        ctx = new_context(browser, BASE, 360, 668)
        ctx.add_init_script("try { localStorage.removeItem('ss.sb.session.v1'); localStorage.setItem('ss.ui2', '%d'); } catch (e) {}" % ui2)
        ctx.route("**/api/ai?op=auth-login", lambda r: json_route(r, {"error_code": "invalid_credentials", "left": 9, "max": 10}, 400))
        page = ctx.new_page()
        page.goto(BASE + "/login", wait_until="domcontentloaded")
        page.wait_for_selector("#l-handle", timeout=20000)
        page.fill("#l-handle", "aarav")
        page.fill("#l-pw", "not-the-one")
        page.click("#login-btn")
        page.wait_for_selector("#login-error a", timeout=15000)
        s = page.evaluate("""() => { const b = document.querySelector('#login-error .error-msg').getBoundingClientRect(), a = document.querySelector('#login-error a').getBoundingClientRect();
          return { box: [Math.round(b.left), Math.round(b.right)], link: [Math.round(a.left), Math.round(a.right)] }; }""")
        check("%s: the reset button stays inside the red box" % ("new look" if ui2 else "old look"), s["link"][0] >= s["box"][0] and s["link"][1] <= s["box"][1], s)
        ctx.close()


def reset_link(browser):
    """The new password form opens from our reset email and from nothing else."""
    print("\n-- /reset-password: the form comes with a reset link only")
    answer = {**ui_stub.SESSION, "user": ui_stub.USER}
    see = """() => { const v = (q) => { const e = document.querySelector(q); return !!e && e.getClientRects().length > 0; };
      const pw = document.querySelector('#rp-pw');
      return { form: v('#rp-pw') && !pw.disabled, mail: v('#rp-expired a[href="/reset-password-request"]'), settings: v('#rp-expired a[href="/settings"]'),
               text: document.querySelector('.auth-card').innerText, url: location.pathname + location.search + location.hash }; }"""
    saved = []

    def open_at(path, signed_in, look="1", verify=200):
        ctx = new_context(browser, BASE, 360, 668)
        ctx.add_init_script("localStorage.setItem('ss.ui2', '%s')" % look)
        if not signed_in:
            ctx.add_init_script("if (!sessionStorage.__once) { sessionStorage.__once = 1; localStorage.removeItem('ss.sb.session.v1'); }")
        ctx.route("**/auth/v1/verify*", lambda r: r.fallback() if r.request.method == "OPTIONS" else json_route(r, answer if verify == 200 else {"code": 403, "error_code": "otp_expired", "msg": "Email link is invalid or has expired"}, verify))

        def user(r):
            if r.request.method != "PUT":
                return r.fallback()
            saved.append(r.request.post_data)
            json_route(r, ui_stub.USER)

        ctx.route("**/auth/v1/user*", user)
        page = ctx.new_page()
        page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
        page.goto(BASE + path, wait_until="domcontentloaded")
        return ctx, page

    def settled(page):
        try:
            page.wait_for_function("() => { const f = document.querySelector('#rp-pw'), x = document.querySelector('#rp-expired'); return f && (!f.disabled || x.getClientRects().length); }", timeout=20000)
        except Exception:
            pass
        page.wait_for_timeout(700)
        return page.evaluate(see)

    link = "/reset-password?token_hash=pkce_abc123&type=recovery"
    old_link = "/reset-password#access_token=%s&expires_in=3600&refresh_token=r2&token_type=bearer&type=recovery" % ui_stub.SESSION["access_token"]
    for look in ("0", "1"):
        ctx, page = open_at("/reset-password", True, look)
        s = settled(page)
        check("look %s, signed in, address typed by hand: no form" % look, not s["form"], s)
        check("look %s: it names the way by email and the way in Settings" % look, s["mail"] and s["settings"], s)
        check("look %s: it does not speak of a link that has expired" % look, "expired" not in s["text"], s["text"])
        ctx.close()
    ctx, page = open_at("/reset-password", False)
    s = settled(page)
    check("signed out, by hand: no form, the way by email, no Settings", not s["form"] and s["mail"] and not s["settings"], s)
    ctx.close()
    ctx, page = open_at(link, True, verify=403)
    s = settled(page)
    check("a used link, signed in: no form, and it says the link has expired", not s["form"] and s["mail"] and "expired" in s["text"], s)
    ctx.close()
    ctx, page = open_at("/reset-password?token_hash=abc&type=magiclink", True)
    check("another kind of link: no form", not settled(page)["form"], page.evaluate(see))
    ctx.close()
    for frag in ("access_token=&type=recovery", "access_token=x&type=recovery&error_description=Identity+is+already+linked"):
        ctx, page = open_at("/reset-password#" + frag, True)
        s = settled(page)
        check("signed in, a fragment that brings no session of its own: no form", not s["form"] and s["mail"], s)
        ctx.close()
    ctx, page = open_at("/reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired", False)
    s = settled(page)
    check("a used link from the sign-in service: no form, and it says the link has expired", not s["form"] and s["mail"] and "expired" in s["text"], s)
    ctx.close()
    ctx, page = open_at(old_link, False)
    s = settled(page)
    check("a link that comes back from the sign-in service: the form", s["form"], s)
    ctx.close()

    ctx, page = open_at(link, False)
    s = settled(page)
    check("our reset link: the form, and no token in the address", s["form"] and s["url"] == "/reset-password", s)
    page.reload(wait_until="domcontentloaded")
    check("the phone loads the page again before the password is typed: still the form", settled(page)["form"], page.evaluate(see))
    page.fill("#rp-pw", "a-new-one-9")
    page.fill("#rp-pw2", "a-new-one-9")
    page.click("#rp-btn")
    page.wait_for_function("() => location.pathname !== '/reset-password'", timeout=20000)
    check("the new password was sent once", len(saved) == 1 and "a-new-one-9" in saved[0], saved)
    page.wait_for_timeout(1000)
    page.go_back()
    page.wait_for_function("() => location.pathname === '/reset-password'", timeout=10000)
    check("Back after the change: no form", not settled(page)["form"], page.evaluate(see))
    check("no script errors", not page.errors, page.errors)
    ctx.close()


def order_troubles(browser):
    """An order without internet, and an order whose sign-in ended elsewhere."""
    print("\n-- new look: an order without internet, and one whose sign-in has ended")
    for path, clock in (("market", last_weekday_at(11, 0)), ("limit", None)):
        log = {}
        ctx = new_context(browser, BASE, 360, 668, log=log)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        page = ctx.new_page()
        if clock:
            page.clock.install(time=clock)
        page.goto(URL, wait_until="domcontentloaded")
        page.wait_for_selector('.s2 [data-open-side="BUY"]', timeout=25000)
        page.wait_for_timeout(2500)
        page.locator('[data-open-side="BUY"]').tap()
        page.wait_for_timeout(600)
        if path == "limit":
            page.locator('[data-o2-type="LIMIT"]').tap()
        page.locator(".o2-next").tap()
        # On the real clock: while the market is open, a limit at the price of now is asked about first.
        page.wait_for_function("document.querySelector('#o2').dataset.step === '2' || document.querySelector('#choice-ok')", timeout=12000)
        if page.locator("#choice-ok").count():
            page.locator("#choice-ok").tap()
        page.wait_for_function("document.querySelector('#o2').dataset.step === '2'", timeout=12000)
        page.wait_for_timeout(600)
        ctx.set_offline(True)
        _slide(page)
        page.wait_for_timeout(1500)
        said = page.evaluate("() => { const e = document.querySelector('.o2-err'); return e && !e.hidden ? e.textContent : ''; }")
        check("no internet, %s order: said at once that nothing was placed" % path, said == "No internet. Your order was not placed.", said or page.evaluate(TOASTS))
        check("no internet, %s order: nothing was sent" % path, not any(n in log["rpc"] for n in ("apply_trade", *PLACE)), log["rpc"])
        ctx.close()

    refuse = lambda name, route: name == "apply_trade" and (json_route(route, {"code": "PGRST301", "message": "JWT expired"}, 401) or True)
    ctx = new_context(browser, BASE, 360, 668, on_rpc=refuse)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    page.clock.install(time=last_weekday_at(11, 0))
    page.goto(URL, wait_until="domcontentloaded")
    page.wait_for_selector('.s2 [data-open-side="BUY"]', timeout=25000)
    page.wait_for_timeout(2500)
    ctx.route(re.compile(r"/auth/v1/token"), lambda r: json_route(r, {"code": 400, "error_code": "refresh_token_not_found", "msg": "Invalid Refresh Token: Refresh Token Not Found"}, 400))
    page.locator('[data-open-side="BUY"]').tap()
    page.wait_for_timeout(600)
    page.locator(".o2-next").tap()
    page.wait_for_function("document.querySelector('#o2').dataset.step === '2'", timeout=12000)
    page.wait_for_timeout(600)
    _slide(page)
    try:
        page.wait_for_function("location.pathname === '/login'", timeout=15000)
    except Exception:
        pass
    page.wait_for_timeout(700)
    said = page.evaluate(TOASTS)
    check("the sign-in ended: the login page says why it opened", page.url.endswith("/login") and any("session expired" in t for t in said), [page.url, said])
    ctx.close()


def chart_arrives(browser):
    """When the chart came in, the row under it was turned into the chart's box:
    a jump of a third of the screen in Google's measure (layout shift)."""
    print("\n-- new look: the chart takes the place that was kept for it")
    ctx = new_context(browser, BASE, 360, 800)
    ctx.add_init_script("""try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}
      window.__moved = [];
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) for (const s of e.sources)
        if (s.node?.closest?.(".s2-chart-card")) __moved.push([s.node.className, Math.round(s.previousRect.y), Math.round(s.currentRect.y)]); }).observe({ type: "layout-shift", buffered: true });""")
    wait = []
    ctx.route("**/api/history**", lambda r: wait.append(r))
    page = ctx.new_page()
    page.goto(URL, wait_until="domcontentloaded")
    page.wait_for_selector(".s2-chart-card .s2-sk-chart", timeout=25000)
    page.wait_for_timeout(1500)
    top = page.evaluate("Math.round(document.querySelector('.s2-chart-card').getBoundingClientRect().y)")
    page.evaluate("__moved.length = 0")
    ctx.unroute("**/api/history**")
    for r in wait:
        r.fallback()
    page.wait_for_selector(".s2-chart-card .s2-hostbox canvas, .s2-chart-card .s2-hostbox svg", timeout=20000)
    page.wait_for_timeout(1200)
    moved = [m for m in page.evaluate("__moved") if abs(m[1] - m[2]) > 40]
    check("nothing in the chart's card jumps when the chart comes", not moved, [top, moved])
    ctx.close()


def wide_sale(browser):
    """On a computer Sell is a tab in the order box: the next redraw
    emptied the box, and the sale that caused it ended without a word."""
    print("\n-- new look, a computer: a sale picked with the Sell tab is said when it is done")
    late = []
    hold = lambda name, route: name == "apply_trade" and (late.append(route) or True)
    ctx = new_context(browser, BASE, 1366, 768, on_rpc=hold)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    errs = []
    page.on("console", lambda m: errs.append(m.text[:200]) if "after the fill" in m.text else None)
    page.clock.install(time=last_weekday_at(11, 0))
    page.goto(URL, wait_until="domcontentloaded")
    page.wait_for_selector("#o2 [data-o2-side]", timeout=25000)
    page.wait_for_timeout(2500)
    page.locator('[data-o2-side="SELL"]').click()
    page.locator('[data-o2-key="2"]').click()
    page.locator(".o2-next").click()
    page.wait_for_function("document.querySelector('#o2').dataset.step === '2'", timeout=12000)
    page.wait_for_timeout(600)
    _slide(page)
    page.wait_for_timeout(900)
    check("the sale is sent once", len(late) == 1, len(late))
    for r in late:
        json_route(r, {"trade_id": "t-1", "cash_after": 6500000})
    page.wait_for_timeout(2500)
    said = page.evaluate(TOASTS)
    check("the sale is said, without a script error", any("Sold 2 RELIANCE" in t for t in said) and not errs, [said, errs])
    ctx.close()


def _slide(page):
    kb, tb = page.locator(".o2-knob").bounding_box(), page.locator(".o2-slide").bounding_box()
    page.mouse.move(kb["x"] + 20, kb["y"] + 20)
    page.mouse.down()
    page.mouse.move(tb["x"] + tb["width"] - 6, kb["y"] + 20, steps=8)
    page.mouse.up()


def leaving(browser):
    """What a page leaves behind when the student goes on: an open sheet, a
    place in a list, the notes of the student before, a page that needs a log-in."""
    print("\n-- new look: leaving a page")
    go = "(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }"
    guide = "/learn/what-is-a-market-correction"
    ctx, page = _guide(browser, "/learn", ".n-rd", 360, 668)
    page.evaluate(go, guide)
    page.wait_for_selector(".n-art1", timeout=15000)
    page.wait_for_timeout(500)
    page.locator("[data-gd=parts]").first.click()
    page.wait_for_selector(".ps-overlay", timeout=5000)
    page.go_back()
    page.wait_for_timeout(500)
    check("Back closes the sheet and stays in the guide", page.locator(".ps-overlay").count() == 0 and page.evaluate("location.pathname") == guide, page.url)
    page.locator("[data-gd=parts]").first.click()
    page.wait_for_selector(".ps-overlay", timeout=5000)
    page.evaluate("history.go(-2)")
    page.wait_for_selector(".n-rd", timeout=15000)
    page.wait_for_timeout(400)
    d = page.evaluate("[document.querySelectorAll('.ps-overlay').length, document.documentElement.classList.contains('term-pop-open')]")
    check("two steps back at once: the sheet of the page that is gone closes, and the page scrolls again", d == [0, False], d)

    held = page.evaluate("""async () => {
      const s = await import('/js/pages/learn/store.js'), d = await import('/js/auth/deviceData.js');
      s.own().kept.push({ slug: 'x', p: 1 }); s.mark('what-is-a-market-correction', 0.5); s.save();
      const before = [s.own().kept.length, Object.keys(s.own().seen).length > 0];
      d.clearDeviceData();
      return [before, s.own().kept.length, Object.keys(s.own().seen).length];
    }""")
    check("after a log-out the next student's guides start empty", held == [[1, True], 0, 0], held)
    ctx.close()

    now = int(time.time() * 1000)
    items = [{"h": "Story number %d about the market" % i, "s": "Two lines.", "src": "Mint", "u": "https://example.com/%d" % i, "ts": now - i * 600000, "take": None} for i in range(28)]
    ctx = ui_stub.new_context(browser, BASE, 360, 668)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    ctx.route("**/api/news*", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "items": items})))
    page = ctx.new_page()
    page.goto(BASE + "/news", wait_until="domcontentloaded")
    page.wait_for_selector(".n2-card", timeout=25000)
    page.wait_for_timeout(1000)
    page.locator("[data-open]").click()
    page.wait_for_timeout(300)
    page.evaluate("window.scrollTo(0, 900)")
    page.wait_for_timeout(300)
    left = page.evaluate("scrollY")   # late at night the list is shorter and ends before 900
    page.evaluate(go, "/settings")
    page.wait_for_function("location.pathname === '/settings'")
    page.wait_for_timeout(1500)
    page.go_back()
    page.wait_for_selector(".n2-card", timeout=15000)
    page.wait_for_timeout(1500)
    y = page.evaluate("scrollY")
    check("Back in the news: the list stands where it was left", left > 500 and abs(y - left) < 30, [left, y])

    page.evaluate(go, "/portfolio")
    page.wait_for_function("location.pathname === '/portfolio'")
    page.wait_for_timeout(1500)
    page.evaluate("window.dispatchEvent(new Event('ss:signed-out'))")
    page.wait_for_timeout(500)
    check("the news of a log-out leaves a signed-in student where he is", page.evaluate("location.pathname") == "/portfolio", page.url)
    page.evaluate("""async () => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('ss.') && k !== 'ss.ui2') localStorage.removeItem(k);
      await (await import('/js/auth/accounts.js')).refreshCurrentUser?.();
      (await import('/js/state.js')).switchUser();
      window.dispatchEvent(new Event('ss:signed-out'));
    }""")
    page.wait_for_timeout(1500)
    check("logged out elsewhere: the portfolio asks for the log-in", page.evaluate("location.pathname") == "/login", page.url)
    ctx.close()


# Where the student is: the address, the step in the browser's history, the
# scroll place and whether the page is still the one that was drawn before.
SPOT = """() => ({ url: location.pathname + location.search, step: navigation.currentEntry.index, y: Math.round(scrollY),
  same: !!window.__spot && window.__spot.isConnected, layer: history.state?.ssLayer || 0 })"""
LINK = "(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }"


def _spot(page):
    page.evaluate("() => { window.__spot = document.querySelector('#main').firstElementChild; }")
    return page.evaluate(SPOT)


def _covers(page, name, show, sel, leave="Escape", backs=1):
    """One thing that covers the page: Back closes it and the page stands as it
    stood, and closed by hand it leaves no step in the history."""
    page.wait_for_timeout(250)
    was = _spot(page)
    show()
    page.wait_for_selector(sel, timeout=15000)
    page.wait_for_timeout(350)
    for _ in range(backs):
        page.go_back()
        page.wait_for_timeout(450)
    now = page.evaluate(SPOT)
    check(name + ": Back closes it and the page stays where it was", page.locator(sel).count() == 0 and now == was, [page.locator(sel).count(), was, now])
    if page.locator(sel).count() or now["url"] != was["url"]:
        return
    show()
    page.wait_for_selector(sel, timeout=15000)
    page.wait_for_timeout(350)
    if callable(leave):
        leave()
    else:
        for _ in range(backs):
            page.keyboard.press(leave)
            page.wait_for_timeout(150)
    page.wait_for_timeout(500)
    now = page.evaluate(SPOT)
    check(name + ": closed by hand it leaves no step behind", page.locator(sel).count() == 0 and now["step"] == was["step"] and now["layer"] == 0, [page.locator(sel).count(), was, now])


def _walk_in(browser, path, wait, look, w=360, h=668, before="/settings", **o):
    """The student comes to `path` from another page of the site."""
    init = o.pop("init", "")
    routes = o.pop("routes", None)
    ctx = new_context(browser, BASE, w, h, **o)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%s'); %s } catch (e) {}" % ("1" if look == "new" else "0", init))
    if routes:
        routes(ctx)
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    page.goto(BASE + before, wait_until="domcontentloaded")
    page.wait_for_function("document.querySelector('#main')?.innerText.length > 40", timeout=30000)
    page.wait_for_timeout(1200)
    page.evaluate(LINK, path)
    page.wait_for_selector(wait, timeout=30000)
    page.wait_for_timeout(1800)
    return ctx, page


def _then_leaves(page, name, before="/settings"):
    page.go_back()
    page.wait_for_timeout(700)
    check(name + ": the next Back leaves the page", page.evaluate("location.pathname") == before, page.url)
    check(name + ": no script errors", not page.errors, page.errors[:3])


PICK = """(n) => import('/js/components/pickSheet.js').then((m) => { m.openPickSheet({ title: 'Sheet ' + n, options: ['One', 'Two', 'Three'] }).then((v) => { window.__got = v; }); })"""


def back_rules(browser):
    """Back and everything that covers the page (js/layers.js): the rules."""
    print("\n-- Back closes what is on top: the rules")
    ctx, page = _walk_in(browser, "/report-card", "#main h1", "new")
    page.evaluate("scrollTo({ top: 300, behavior: 'instant' })")
    page.wait_for_timeout(200)
    was = _spot(page)
    check("the page is long enough to see a jump", was["y"] == 300, was)
    # Two on top of each other.
    page.evaluate(PICK, 1)
    page.wait_for_selector(".ps-overlay")
    page.evaluate(PICK, 2)
    page.wait_for_function("document.querySelectorAll('.ps-overlay').length === 2")
    page.go_back()
    page.wait_for_timeout(400)
    check("two sheets: Back closes the one on top", page.locator(".ps-title").all_inner_texts() == ["Sheet 1"], page.locator(".ps-title").all_inner_texts())
    page.go_back()
    page.wait_for_timeout(400)
    now = page.evaluate(SPOT)
    check("then the other, and the page stands as it stood", page.locator(".ps-overlay").count() == 0 and now == was, [was, now])
    # Back twice fast closes both.
    page.evaluate(PICK, 1)
    page.evaluate(PICK, 2)
    page.wait_for_timeout(300)
    page.evaluate("history.back(); setTimeout(() => history.back(), 15)")
    page.wait_for_timeout(600)
    check("Back twice fast: both are closed, the page stays", page.locator(".ps-overlay").count() == 0 and page.evaluate(SPOT) == was, page.evaluate(SPOT))
    # Forward: a closed sheet does not come back.
    page.go_forward()
    page.wait_for_timeout(500)
    check("Forward after Back opens nothing and stays on the page", page.locator(".ps-overlay").count() == 0 and page.evaluate(SPOT) == was, page.evaluate(SPOT))
    # A choice, the cross, a tap beside it.
    for way in ("choice", "cross", "beside"):
        page.evaluate(PICK, 1)
        page.wait_for_selector(".ps-overlay")
        page.wait_for_timeout(200)
        if way == "beside":
            page.mouse.click(180, 20)
        else:
            page.locator(".ps-opt" if way == "choice" else ".term-pop-x").first.click()
        page.wait_for_timeout(400)
        check("closed by %s: no empty step" % way, page.locator(".ps-overlay").count() == 0 and page.evaluate(SPOT) == was, page.evaluate(SPOT))
    # One closes and the next opens in the same tap: one step, not two.
    page.evaluate("""() => import('/js/components/pickSheet.js').then((m) => { const a = m.openSheet({ title: 'A' }); a.close(); m.openSheet({ title: 'B' }); })""")
    page.wait_for_timeout(300)
    now = page.evaluate(SPOT)
    check("a sheet that follows a sheet uses the same step", now["step"] == was["step"] + 1 and now["layer"] == 1, now)
    page.go_back()
    page.wait_for_timeout(400)
    # The page puts something new into its address while a sheet is open.
    page.evaluate(PICK, 1)
    page.wait_for_timeout(200)
    page.evaluate("history.replaceState({ kept: 7 }, '', '/report-card?part=2')")
    page.go_back()
    page.wait_for_timeout(500)
    now = page.evaluate("[location.pathname + location.search, history.state?.kept, document.querySelectorAll('.ps-overlay').length, window.__spot.isConnected]")
    check("an address that changed under a sheet stays changed", now == ["/report-card?part=2", 7, 0, True], now)
    page.evaluate("history.replaceState(null, '', '/report-card')")
    # Loaded again with a sheet open.
    page.evaluate(PICK, 1)
    page.wait_for_timeout(300)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("#main h1", timeout=30000)
    page.wait_for_timeout(1500)
    now = page.evaluate(SPOT)
    check("loaded again with a sheet open: no sheet, no step left", page.locator(".ps-overlay").count() == 0 and now["layer"] == 0 and now["step"] == was["step"] and now["url"] == "/report-card", [was, now])
    # The page loads itself again right after a sheet closed (the switch of the look does).
    page.evaluate("window.__old = 1")
    page.evaluate("import('/js/components/pickSheet.js').then((m) => { m.openSheet({ title: 'A' }).close(); location.reload(); })")
    page.wait_for_function("!window.__old && document.querySelector('#main h1')", timeout=30000)
    page.wait_for_timeout(1500)
    now = page.evaluate(SPOT)
    check("closed and loaded again in one go: the page does load, no step left", now["layer"] == 0 and now["step"] == was["step"], now)
    _then_leaves(page, "after a reload")
    ctx.close()

    # From a sheet to another page: Back leads to the page, without the sheet.
    ctx, page = _walk_in(browser, "/report-card", "#main h1", "new")
    step = page.evaluate(SPOT)["step"]
    page.evaluate(PICK, 1)
    page.evaluate(PICK, 2)
    page.wait_for_timeout(300)
    page.evaluate(LINK, "/settings")
    page.wait_for_timeout(1500)
    check("a link out of a sheet opens the page, the sheets are gone", page.evaluate("location.pathname") == "/settings" and page.locator(".ps-overlay").count() == 0, page.url)
    page.go_back()
    page.wait_for_selector("#main h1", timeout=15000)
    page.wait_for_timeout(1200)
    now = page.evaluate(SPOT)
    check("Back leads to the page and no sheet comes back", now["url"] == "/report-card" and page.locator(".ps-overlay").count() == 0 and now["layer"] == 0 and now["step"] == step, now)
    page.evaluate(PICK, 1)
    page.wait_for_timeout(200)
    page.evaluate("import('/js/navigation.js').then((m) => m.go('/settings#account', { replace: true }))")
    page.wait_for_timeout(1500)
    check("a page that takes the place of this one takes the sheet with it", page.evaluate("[location.pathname, document.querySelectorAll('.ps-overlay').length, history.state?.ssLayer || 0, navigation.currentEntry.index]") == ["/settings", 0, 0, step], page.evaluate(SPOT))
    ctx.close()


def back_boxes(browser):
    """Every box that any page can bring up, in both looks."""
    print("\n-- Back closes what is on top: the boxes of the whole site")
    js = lambda code: "() => { (async () => { %s })(); }" % code
    boxes = [
        ("a list to choose from", js("(await import('/js/components/pickSheet.js')).openPickSheet({ options: ['One', 'Two'] })"), ".ps-overlay", 1),
        ("a question", js("(await import('/js/components/askChoice.js')).askChoice({ title: 'Sure?', body: 'x', okLabel: 'Yes', cancelLabel: 'No' })"), "#choice-overlay", 1),
        ("the note about a trade", js("(await import('/js/components/tradeNote.js')).openExplainer({ bias: 'panic_sell', severity: 0.8, evidence: { symbol: 'ITC', sold_pct: 100, drop_pct: 2.9, drop_sessions: 1, typical_day_pct: 1.1, pl_pct: 1 } }, { name: 'ITC', hi: false })"), ".tn-overlay", 1),
        ("a term", js("document.querySelector('#t-term')?.remove(); document.body.insertAdjacentHTML('beforeend', '<abbr class=ai-term id=t-term data-term=Dividend>x</abbr>'); document.querySelector('#t-term').click()"), ".term-pop-overlay:not(.leaving)", 1),
        ("a message", js("(await import('/js/components/noticeModal.js')).previewNotice({ title: 'Hello', body: 'Text' })"), "#notice-overlay", 1),
        ("what is new", js("(await import('/js/components/noticeModal.js')).previewNotice({ kind: 'whats_new', payload: {} })"), ".wn", 1),
        ("money back", js("(await import('/js/components/noticeModal.js')).previewNotice({ kind: 'order_refund', payload: { total_paise: 5000, orders: [{ symbol: 'ITC', side: 'BUY', qty: 1, paid_paise: 30000, right_paise: 25000, refund_paise: 5000, session: '2026-12-10', rule: 'high' }] } })"), ".pr-overlay", 1),
        ("the new starting money (first the last card, then closed)", js("(await import('/js/features/capitalReveal.js')).playCapitalReveal({ toPaise: 10000, preview: true, dock: false })"), ".cr-overlay", 2),
        ("the search box", js("(await import('/js/components/commandPalette.js')).openCommandPalette()"), "#cmdk-root.open", 1),
    ]
    for look, w, h in (("new", 360, 668), ("old", 1280, 800)):
        ctx, page = _walk_in(browser, "/report-card", "#main h1", look, w, h)
        page.evaluate("scrollTo({ top: 200, behavior: 'instant' })")
        for name, code, sel, backs in boxes:
            _covers(page, "%s look, %s" % (look, name), lambda: page.evaluate(code), sel, leave=(lambda: page.evaluate("document.querySelector('#cmdk-root').click()")) if "cmdk" in sel else "Escape", backs=backs)
        _then_leaves(page, "%s look, boxes" % look)
        ctx.close()


def back_rare(browser):
    """What comes up by itself or rarely: alerts after an order, the human check, the console's jump box, the value sheet."""
    print("\n-- Back closes what is on top: what comes up rarely")
    init = """window.PushManager ||= class {}; Object.defineProperty(navigator.serviceWorker, 'ready', { get: () => Promise.resolve({ pushManager: { getSubscription: async () => null } }) });
      Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'default' }); Notification.requestPermission = () => new Promise((r) => { window.__answer = r; });"""
    said = []
    ctx, page = _walk_in(browser, "/report-card", "#main h1", "new", init=init, routes=lambda c: c.route("**/api/ai?op=explain*", lambda r: r.fulfill(status=503, content_type="application/json", body='{"challenge": true, "error": "challenge"}')))
    page.on("request", lambda r: said.append(r.post_data or "") if r.method == "POST" else None)
    ask = lambda: page.evaluate("() => { localStorage.removeItem('ss.pushAsk.v1'); import('/js/features/pushAsk.js').then((m) => m.offerPushAfterOrder({ symbol: 'ITC', path: 'limit' })); }")
    _covers(page, "alerts after an order", ask, ".modal-overlay")
    ask()
    page.wait_for_selector("[data-pa=yes]", timeout=8000)
    page.locator("[data-pa=yes]").click()
    page.wait_for_timeout(300)
    page.go_back()
    page.wait_for_timeout(500)
    check("Back while the browser asks about alerts: the box goes, the page stays", page.locator(".modal-overlay").count() == 0 and page.evaluate(SPOT)["layer"] == 0 and "/report-card" in page.url)
    page.evaluate("window.__answer('denied')")
    page.wait_for_timeout(16000)   # the records leave every 15 seconds
    asks = re.findall(r'"outcome":\s*"(\w+)"', " ".join(said).replace("\\", ""))
    check("... and the browser's answer is the one that counts", asks[-1:] == ["blocked"], asks)
    value = """import('/js/pages/portfolio/valueSheet.js').then((m) => { const day = 864e5, now = Date.now(); m.openValueSheet({ pick() {}, get: () => ({ big: 100000, ranges: [], boxes: [],
      line: { key: '1M', pts: [4, 3, 2, 1].map((i) => ({ t: now - i * day, v: 90000 - i * 100 })), span: [now - 5 * day, now], start: 90000, stamp: String } }) }); })"""
    _covers(page, "Value over time", lambda: page.evaluate(value), ".p2v")
    _covers(page, "the console's jump box", lambda: page.evaluate("import('/js/pages/adminDeck.js').then((m) => { m.ensureDeckStyle(); m.openJump(() => [{ name: 'A', hint: 'b' }], () => {}); })"), ".adm-jump-veil")
    was = _spot(page)
    page.evaluate("""() => { window.turnstile = { render: (el, o) => o['before-interactive-callback']() }; window.__got = 0;
      fetch('/api/ai?op=explain', { method: 'POST', body: '{}' }).then((r) => { window.__got = r.status; }); }""")
    page.wait_for_selector(".hc-overlay:not([hidden])", timeout=8000)
    page.wait_for_timeout(300)
    page.go_back()
    page.wait_for_timeout(600)
    check("the human check: Back closes it, and what waited for it goes on", page.locator(".hc-overlay").count() == 0 and page.evaluate(SPOT) == was and page.evaluate("window.__got") == 503, [was, page.evaluate(SPOT)])
    _then_leaves(page, "rare boxes")
    ctx.close()


def back_old_look(browser):
    """What covers a page in the old look."""
    print("\n-- Back closes what is on top: the old look")
    ctx, page = _walk_in(browser, "/stocks/RELIANCE", "#chart-fs-btn", "old")
    click = lambda sel: (lambda: page.evaluate("(s) => document.querySelector(s).click()", sel))
    _covers(page, "the menu", click("[data-mobile-menu]"), "#nav-drawer.open")
    _covers(page, "the notifications on a phone", click("#nav-bell"), ".nb-wrap.is-open")
    _covers(page, "Saathi", click(".coach-fab"), "#coach-root.open")
    page.locator("#coach-root #cc-open-side").evaluate("e => 0") if page.locator("#coach-root #cc-open-side").count() else None
    page.wait_for_timeout(300)
    was = _spot(page)
    click("#chart-fs-btn")()
    page.wait_for_selector(".chart-fullscreen", timeout=8000)
    page.go_back()
    page.wait_for_timeout(700)
    now = page.evaluate(SPOT)
    check("the chart on the whole screen: Back closes it", page.locator(".chart-fullscreen").count() == 0 and (now["step"], now["url"], now["y"]) == (was["step"], was["url"], was["y"]), [was, now])
    click("#chart-fs-btn")()
    page.wait_for_selector(".chart-fullscreen", timeout=8000)
    click("#chart-fs-close")()
    page.wait_for_timeout(600)
    check("the chart closed by its cross leaves no step", page.evaluate(SPOT)["step"] == was["step"] and page.locator(".chart-fullscreen").count() == 0, page.evaluate(SPOT))
    if page.locator('.tf-btn[data-tf="CUSTOM"]').count():
        _covers(page, "own dates", click('.tf-btn[data-tf="CUSTOM"]'), "#custom-range-overlay")
    badge = "() => { const b = [...document.querySelectorAll('.market-status')].find((e) => e.getClientRects().length); b?.click(); return !!b; }"
    check("the market card is on the page", page.evaluate(badge))
    page.wait_for_timeout(300)
    page.keyboard.press("Escape")
    _covers(page, "the market card on a phone", lambda: page.evaluate(badge), ".market-status.ms-open")
    _then_leaves(page, "stock page, old look")
    ctx.close()

    # Saathi open, and in it the list of chats: one after the other.
    ctx, page = _walk_in(browser, "/stocks/RELIANCE", "#chart-fs-btn", "old")
    was = _spot(page)
    page.evaluate("document.querySelector('.coach-fab').click()")
    page.wait_for_selector("#coach-root.open #cc-open-side", timeout=15000)
    page.wait_for_timeout(800)
    page.locator("#coach-root #cc-open-side").click()
    page.wait_for_selector("#coach-root .is-drawer-open", timeout=5000)
    page.wait_for_timeout(300)
    page.go_back()
    page.wait_for_timeout(500)
    check("Saathi with its list of chats: Back closes the list first", page.locator("#coach-root .is-drawer-open").count() == 0 and page.locator("#coach-root.open").count() == 1)
    page.locator("#coach-root #cc-open-side").click()
    page.wait_for_timeout(300)
    page.evaluate("import('/js/state.js').then((m) => m.setSetting('coachPanelOpen', false))")
    page.wait_for_timeout(600)
    now = page.evaluate(SPOT)
    check("Saathi closed with the list open: both steps are gone", now["step"] == was["step"] and now["layer"] == 0 and page.locator("#coach-root.open").count() == 0, [was, now])
    ctx.close()

    # The Confirm box between the button and the order.
    ctx = new_context(browser, BASE, 360, 668)
    page = open_stock(ctx, clock=last_weekday_at(11, 0))
    page.wait_for_function("() => /₹\\d/.test(document.querySelector('#os-total')?.textContent || '')", timeout=25000)
    page.evaluate("() => { window.__spot = document.querySelector('#main'); }")
    step = page.evaluate(SPOT)["step"]
    page.evaluate("document.querySelector('#place-trade-btn').click()")
    page.wait_for_selector("#confirm-overlay", timeout=15000)
    page.go_back()
    page.wait_for_timeout(600)
    now = page.evaluate(SPOT)
    check("Confirm: Back closes it and nothing was ordered", page.locator("#confirm-overlay").count() == 0 and now["step"] == step and now["layer"] == 0 and now["url"] == "/stocks/RELIANCE", now)
    ctx.close()

    ctx, page = _walk_in(browser, "/settings", "#main h1, #main h2", "old", before="/report-card")
    page.wait_for_selector("#logout-all-btn", state="attached", timeout=15000)
    _covers(page, "a question in Settings", click("#logout-all-btn"), ".modal-overlay")
    _then_leaves(page, "settings, old look", before="/report-card")
    ctx.close()


def back_pins(browser):
    """Achievements over the page, in both looks, and one pin over the list."""
    print("\n-- Back closes what is on top: Achievements")
    data = _pins_data()

    def rpc(name, route):
        if name != "my_achievements":
            return False
        json_route(route, data)
        return True

    for look in ("new", "old"):
        ctx, page = _walk_in(browser, "/report-card", "#main h1", look, on_rpc=rpc)
        show = lambda: page.evaluate("() => { import('/js/achievements/ui.js').then((m) => m.openAchievements()); }")
        _covers(page, "%s look, the list" % look, show, ".ach-overlay")
        if look == "new":
            step = page.evaluate(SPOT)["step"]
            show()
            page.wait_for_selector(".q2 .ach-slot", timeout=10000)
            page.locator(".q2 .ach-slot").first.click()
            page.wait_for_selector(".q2s", timeout=5000)
            page.go_back()
            page.wait_for_timeout(400)
            check("Back closes the pin, the list stays", page.locator(".q2s").count() == 0 and page.locator(".q2").count() == 1)
            page.locator(".q2 .ach-close").click()
            page.wait_for_timeout(500)
            check("the arrow closes the list and leaves no step", page.locator(".q2").count() == 0 and page.evaluate(SPOT)["step"] == step, page.evaluate(SPOT))
        _then_leaves(page, "%s look, Achievements" % look)
        ctx.close()


def back_new_look(browser):
    """What covers a page in the new look."""
    print("\n-- Back closes what is on top: the new look")
    click = lambda sel: (lambda: page.evaluate("(s) => document.querySelector(s).click()", sel))
    ctx, page = _walk_in(browser, "/stocks/RELIANCE", '.s2 [data-open-side="BUY"]', "new")
    for name, sel in (("the order sheet", '[data-open-side="BUY"]'), ("the chart on the whole screen", "#chart-fs-btn")):
        was = _spot(page)
        open_sel = "#main .s2.is-sheet, html.u2-sheet-open" if "order" in name else ".f2"
        for way in ("Back", "Escape"):
            click(sel)()
            page.wait_for_selector(open_sel, timeout=8000, state="attached")
            page.wait_for_timeout(700)
            check("%s has a step of its own" % name, page.evaluate(SPOT)["layer"] == 1, page.evaluate(SPOT))
            page.go_back() if way == "Back" else page.keyboard.press("Escape")
            page.wait_for_timeout(700)
            now = page.evaluate(SPOT)
            check("%s, closed with %s: the page is where it was, no step left" % (name, way), page.locator(open_sel).count() == 0 and [now[k] for k in ("url", "step", "y", "layer")] == [was[k] for k in ("url", "step", "y", "layer")], [was, now])
    # On the big chart: its options, then the list in them, then the chart.
    click("#chart-fs-btn")()
    page.wait_for_selector(".f2-mid[hidden]", state="attached", timeout=15000)
    page.wait_for_timeout(500)
    page.locator("[data-do='options']").click()
    page.locator("[data-what='compare']").click()
    page.wait_for_selector(".ps-pick", timeout=5000)
    check("a list over the chart: two steps", page.evaluate(SPOT)["layer"] == 2, page.evaluate(SPOT))
    page.go_back()
    page.wait_for_timeout(500)
    check("Back closes the list, the chart stays", page.locator(".ps-overlay").count() == 0 and page.locator(".f2").count() == 1)
    page.go_back()
    page.wait_for_timeout(700)
    check("Back closes the chart", page.locator(".f2").count() == 0 and page.evaluate(SPOT)["layer"] == 0)
    _then_leaves(page, "stock page")
    ctx.close()

    weeks = [{"week": d, "score": 60 + i, "grade": "B", "parts": dict(zip(["discipline", "results", "research", "diversification", "learning", "market"], (80, 44, 30, 60, 30, 48)))}
             for i, d in enumerate(("2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"))]
    kept = "localStorage.setItem('ss.rcWeeks.v2', JSON.stringify({ uid: %s, at: Date.now(), weeks: %s }));" % (json.dumps(UID), json.dumps(weeks))
    trades = [ui_stub.trade(i, "INFY", "BUY" if i % 2 else "SELL", 1, 151000 + i * 900, "2026-12-%02dT05:30:00Z" % (4 + i)) for i in range(1, 7)]
    ctx, page = _walk_in(browser, "/report-card", ".r2-meter", "new", trades=trades, init=kept)
    page.evaluate("scrollTo({ top: 260, behavior: 'instant' })")
    _covers(page, "a part of the report card", click('[data-rc="pillar:discipline"]'), ".r2-sheet")
    _covers(page, "the story of the week", click('[data-rc="story"]'), ".rc4-story")
    if page.locator('[data-rc="send"]').count():
        _covers(page, "Send my card", click('[data-rc="send"]'), ".rc4-send, .rc-overlay")
    _then_leaves(page, "report card")
    ctx.close()
    ctx, page = _walk_in(browser, "/report-card", '[data-rc="weeks"]', "old", trades=trades, init=kept)
    page.locator('[data-rc="weeks"]').scroll_into_view_if_needed()
    _covers(page, "Show all weeks (old look)", click('[data-rc="weeks"]'), ".ps-overlay")
    _then_leaves(page, "report card, old look")
    ctx.close()

    ctx, page = _walk_in(browser, "/portfolio?view=trades", ".t2-row", "new")
    _covers(page, "one trade", click(".t2-row"), ".t2-sheet")
    _then_leaves(page, "trades")
    ctx.close()

    now_ms = int(time.time() * 1000)
    items = [{"h": "Story number %d about the market" % i, "s": "Two lines.", "src": "Mint", "u": "https://example.com/%d" % i, "ts": now_ms - i * 600000, "take": None} for i in range(28)]
    news = lambda c: c.route("**/api/news*", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True, "items": items})))
    ctx, page = _walk_in(browser, "/news", ".n2-card", "new", routes=news)
    page.evaluate("scrollTo({ top: 150, behavior: 'instant' })")
    _covers(page, "a story", click(".n2-card"), ".n2-sheet")
    _then_leaves(page, "news")
    ctx.close()


def back_chat(browser):
    """The chat page on a phone: its list, a project in it, a box over both."""
    print("\n-- Back closes what is on top: Saathi's page")
    now_ms = int(time.time() * 1000)
    chat = lambda i, title, folder: {"id": i, "title": title, "folder": folder, "createdAt": now_ms, "updatedAt": now_ms, "messages": [{"role": "user", "text": title}, {"role": "assistant", "text": "Fine."}]}
    data = {"activeId": "c1", "sessions": [chat("c1", "Why am I down?", None), chat("c2", "Which bank is bigger?", "p1"), chat("c3", "What is a share?", None)]}
    init = "localStorage.setItem('ss.chat.sessions.v1', %s); localStorage.setItem('ss.chat.projects.v1', %s); localStorage.setItem('ss.chat.owner.v1', %s);" % (
        json.dumps(json.dumps(data)), json.dumps(json.dumps([{"id": "p1", "name": "Banking stocks", "instructions": "Short.", "createdAt": now_ms}])), json.dumps(UID))
    ctx, page = _walk_in(browser, "/chat", "#cc-open-side", "new", init=init)
    was = page.evaluate(SPOT)
    page.locator("#cc-open-side").click()
    page.wait_for_timeout(500)
    if page.locator('[data-proj-toggle="p1"]').count():
        page.locator('[data-proj-toggle="p1"]').click()
        page.wait_for_timeout(300)
        page.locator("#cc-side-dots").click()
        page.locator(".ps-opt", has_text="Rename").click()
        page.wait_for_selector(".cc-modal-wrap", timeout=5000)
        page.go_back()
        page.wait_for_timeout(400)
        check("the box over a project closes first", page.locator(".cc-modal-wrap").count() == 0 and page.locator(".cc-side.is-proj").count() == 1)
        page.go_back()
        page.wait_for_timeout(400)
        check("then the project, the list stays", page.locator(".cc-side.is-proj").count() == 0 and page.locator(".is-drawer-open").count() == 1)
    else:
        check("the project is in the list", False)
    page.go_back()
    page.wait_for_timeout(400)
    check("then the list, the chat stays", page.locator(".is-drawer-open").count() == 0 and page.evaluate(SPOT)["step"] == was["step"], page.evaluate(SPOT))
    # Another chat from the list: the address follows, and no step is left.
    page.locator("#cc-open-side").click()
    page.wait_for_timeout(300)
    page.locator('[data-open="c3"]').first.click()
    page.wait_for_timeout(700)
    now = page.evaluate(SPOT)
    check("a chat from the list: its own address, no step left", now["url"] == "/chat/c3" and now["step"] == was["step"] and now["layer"] == 0, now)
    _then_leaves(page, "chat")
    ctx.close()


def back_holds(browser):
    """An order that is being sent keeps its sheet until the answer is there."""
    print("\n-- Back while an order is being sent")
    held = []

    def on_rpc(name, route):
        if name == "apply_trade" or name in PLACE:
            held.append(route)
            return True
        return False

    ctx = new_context(browser, BASE, 360, 668, on_rpc=on_rpc)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    page = ctx.new_page()
    page.clock.install(time=last_weekday_at(11, 0))
    page.goto(URL, wait_until="domcontentloaded")
    page.wait_for_selector('.s2 [data-open-side="BUY"]', timeout=25000)
    page.wait_for_timeout(1500)
    was = _spot(page)
    page.locator('[data-open-side="BUY"]').tap()
    page.wait_for_timeout(600)
    page.locator(".o2-next").tap()
    page.wait_for_timeout(1200)
    _slide(page)
    page.wait_for_timeout(900)
    for n in (1, 2):
        page.go_back()
        page.wait_for_timeout(500)
        s = page.evaluate(LOOK2)
        check("Back number %d while it is sent: the sheet stays" % n, s["open"] and s["path"].endswith("/stocks/RELIANCE") and page.evaluate(SPOT)["layer"] == 1, [s["open"], page.evaluate(SPOT)])
    page.locator("[data-o2-close]").first.evaluate("e => e.click()")
    page.wait_for_timeout(300)
    check("the cross does not close it either", page.evaluate(LOOK2)["open"])
    while held:
        json_route(held.pop(), REFUSAL, 400)
    page.wait_for_timeout(1500)
    s = page.evaluate(LOOK2)
    check("the answer is said in the sheet", s["open"] and "Test refusal" in (s["err"] or ""), s)
    page.go_back()
    page.wait_for_timeout(600)
    now = page.evaluate(SPOT)
    check("then Back closes it, without a step left", not page.evaluate(LOOK2)["open"] and now["step"] == was["step"] and now["layer"] == 0, [was, now])
    ctx.close()


def first_moment(browser):
    """The new look never shows the ready-made text for search engines, which is
    in the file in the old look (26 Dec 2026: it stood there for 1 to 2 seconds)."""
    print("\n-- the first moment of a page: no old text in the new look")
    paths = ("/news", "/learn", "/learn/2008-crash-india", "/learn-stock-market", "/crash-replay", "/crash-replay/COVID_2020",
             "/stocks", "/stocks/TCS", "/chat")
    shown = """() => { const a = document.querySelector('#main > .static-page');
      return !!a && getComputedStyle(a).visibility === 'visible' && a.getBoundingClientRect().height > 40; }"""
    shapes = """() => { const c = getComputedStyle(document.getElementById('main'), '::before');
      return c.content !== 'none' && c.opacity === '1' && /svg/.test(c.maskImage || c.webkitMaskImage); }"""
    # A guide may be read as it is when its code is late (new_look_guides), but not in the first 2 seconds.
    watch = """(() => { window.__old = 0; const f = () => { const a = document.querySelector('#main > .static-page');
      const early = !/^\\/learn[/-]/.test(location.pathname) || performance.now() - performance.getEntriesByType('paint')[0].startTime < 2000;
      if (early && a && getComputedStyle(a).visibility === 'visible' && a.getBoundingClientRect().height > 40) window.__old++; requestAnimationFrame(f); }; f(); })()"""
    for w, h in ((360, 668), (1366, 641)):
        ctx = new_context(browser, BASE, w, h)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        ctx.route("**/features/snow.js*", lambda r: r.abort())
        seen, bare, late = [], [], []
        for path in paths:
            page = ctx.new_page()
            held, free = [], []
            page.route("**/js/app.js*", lambda r: r.continue_() if free else held.append(r))
            page.goto(BASE + path, wait_until="commit")
            page.wait_for_selector("footer.disclaimer", state="attached")
            # Nothing is on screen before the stylesheet is there: look from the first paint on.
            page.wait_for_function("() => performance.getEntriesByType('paint').length", timeout=30000, polling=50)
            if page.evaluate(shown):
                seen.append(path)
            if not page.evaluate(shapes):
                bare.append(path)
            page.evaluate(watch)
            free.append(1)
            for r in held:
                r.continue_()
            try:
                page.wait_for_function("() => !document.querySelector('#main > .static-page')", timeout=20000)
            except Exception:
                late.append(path)
            if page.evaluate("() => window.__old"):
                seen.append(path + " after the start")
            page.close()
        check("%d wide: old text never shown" % w, not seen, seen)
        check("%d wide: grey shapes stand in its place" % w, not bare, bare)
        check("%d wide: every page draws itself" % w, not late, late)
        ctx.close()
    # Texts that have no page of their own in the new look stay readable, and so
    # does everything if the program never comes, and the old look is as it was.
    ctx = new_context(browser, BASE, 360, 668)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
    ctx.route("**/js/app.js*", lambda r: r.abort())
    about, news = ctx.new_page(), ctx.new_page()
    about.goto(BASE + "/about", wait_until="domcontentloaded")
    news.goto(BASE + "/news", wait_until="domcontentloaded")
    check("about page: text there at once", about.evaluate(shown))
    news.wait_for_timeout(12500)
    check("program never comes: the text shows, the shapes go", news.evaluate(shown) and not news.evaluate(shapes))
    ctx.close()
    ctx = new_context(browser, BASE, 360, 668)
    ctx.route("**/js/app.js*", lambda r: r.abort())
    page = ctx.new_page()
    page.goto(BASE + "/news", wait_until="domcontentloaded")
    check("old look: text there at once, no shapes", page.evaluate(shown) and not page.evaluate(shapes))
    ctx.close()


def signed_in_start(browser):
    """A signed-in student never sees the sign-up buttons, also when the login is
    older than an hour and has to be renewed first (Ali, 26 Dec 2026)."""
    print("\n-- opening the site signed in: no sign-up buttons")
    seen_js = """(() => { window.__out = []; const t0 = performance.now(); const f = () => {
      const vis = (e) => e.getClientRects().length && getComputedStyle(e).visibility === 'visible';
      const hit = [...document.querySelectorAll('a[href="/login"], a[href="/register"], [data-landing-cta] a[href^="/register"], [data-signup-cta]')].find(vis);
      if (hit) window.__out.push([Math.round(performance.now() - t0), (hit.textContent || '').trim().slice(0, 30)]); requestAnimationFrame(f); }; f(); })()"""

    def open_as(kind, path, answer=None, wait=2500):
        """kind: fresh, old (login ran out an hour ago) or visitor. answer: what the login server does when asked to renew."""
        ctx = new_context(browser, BASE, 360, 668)
        ctx.route("**/features/snow.js*", lambda r: r.abort())
        if kind == "old":
            ctx.add_init_script("""(() => { if (sessionStorage.__once) return; sessionStorage.__once = 1; const k = 'ss.sb.session.v1', s = JSON.parse(localStorage.getItem(k) || 'null');
              if (s) { s.expires_at = Math.floor(Date.now() / 1000) - 3600; localStorage.setItem(k, JSON.stringify(s)); } })()""")
        if kind == "visitor":
            ctx.add_init_script("localStorage.removeItem('ss.sb.session.v1')")
        ctx.add_init_script(seen_js)
        if answer:
            ctx.route("**/auth/v1/token*", answer)
        page = ctx.new_page()
        page.goto(BASE + path, wait_until="domcontentloaded")
        page.wait_for_timeout(wait)
        return ctx, page

    def slow_yes(route):
        time.sleep(0.8)
        route.fallback()

    no = lambda route: route.fulfill(status=400, headers={**ui_stub.CORS, "content-type": "application/json"},
                                     body='{"code":400,"error_code":"refresh_token_not_found","msg":"Invalid Refresh Token: Refresh Token Not Found"}')
    out = "() => window.__out.slice(0, 3)"
    stored = "() => !!localStorage.getItem('ss.sb.session.v1')"
    for kind, path in (("fresh", "/"), ("old", "/"), ("old", "/stocks"), ("old", "/portfolio")):
        ctx, page = open_as(kind, path, slow_yes, 4000)
        check("%s login, %s: never a sign-up button" % (kind, path), not page.evaluate(out), page.evaluate(out))
        check("%s login, %s: still signed in, on the same page" % (kind, path), page.evaluate(stored) and page.evaluate("() => location.pathname") == path,
              page.evaluate("() => location.pathname"))
        ctx.close()
    ctx, page = open_as("visitor", "/")
    check("visitor: the sign-up buttons are there from the start", page.evaluate("() => (window.__out[0] || [9999])[0]") < 1500, page.evaluate(out))
    ctx.close()
    for path, want in (("/portfolio", "/login"), ("/stocks", "/stocks")):
        ctx, page = open_as("old", path, no, 5000)
        left = page.evaluate("() => Object.keys(localStorage).filter((k) => /session|coachchat|chat\\.sessions/.test(k))")
        check("login refused, %s: signed out, now on %s" % (path, want), page.evaluate("() => location.pathname") == want and not page.evaluate(stored) and not left,
              [page.evaluate("() => location.pathname"), left])
        check("login refused, %s: the log-in is offered" % path, bool(page.evaluate(out)) or want == "/login", page.evaluate(out))
        ctx.close()
    ctx, page = open_as("old", "/portfolio", lambda r: r.abort("internetdisconnected"), 7000)
    check("no internet: nobody is logged out", page.evaluate(stored) and page.evaluate("() => location.pathname") == "/portfolio", page.evaluate("() => location.pathname"))
    ctx.close()

    def late_no(route):
        time.sleep(6)
        no(route)

    ctx, page = open_as("old", "/portfolio", late_no, 9500)
    check("refused after 6 seconds: signed out, now on /login", page.evaluate("() => location.pathname") == "/login" and not page.evaluate(stored),
          page.evaluate("() => location.pathname"))
    ctx.close()


def leaving_orders(browser):
    """The student goes on reading while a queued order is still on its way.
    The answer comes late and is made up here; nothing is placed."""
    print("\n-- new look: leaving while an order is sent, and a small line that did not load")
    go = "(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }"
    for to in ("/news", "/stocks/TCS"):
        held = []

        def on_rpc(name, route):
            if name not in PLACE:
                return False
            held.append(route)
            return True

        ctx = new_context(browser, BASE, 360, 668, on_rpc=on_rpc, log={})
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '1'); } catch (e) {}")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.on("console", lambda m: errors.append(m.text[:200]) if m.type == "error" and "[AMO]" in m.text else None)
        page.clock.install(time=last_weekday_at(20, 0))
        page.goto(URL, wait_until="domcontentloaded")
        page.wait_for_selector(".s2-dock [data-open-side]", timeout=30000)
        page.wait_for_timeout(2500)
        page.locator('[data-open-side="BUY"]').first.tap()
        page.wait_for_timeout(500)
        page.locator('[data-o2-key="1"]').tap()
        page.locator(".o2-next").tap()
        page.wait_for_timeout(600)
        kb, tb = page.locator(".o2-knob").bounding_box(), page.locator(".o2-slide").bounding_box()
        page.mouse.move(kb["x"] + 20, kb["y"] + 20)
        page.mouse.down()
        page.mouse.move(tb["x"] + tb["width"] - 6, kb["y"] + 20, steps=8)
        page.mouse.up()
        for _ in range(40):
            if held:
                break
            page.wait_for_timeout(250)
        page.wait_for_timeout(500)      # one order, not two
        check("%s: the order is on its way" % to, len(held) == 1, len(held))
        page.evaluate(go, to)
        page.wait_for_function("(to) => location.pathname === to", arg=to, timeout=8000)
        page.wait_for_timeout(1200)
        for route in held:
            route.fulfill(status=200, content_type="application/json", headers=ui_stub.CORS, body='{"id":"o1"}')
        said = ""
        for _ in range(12):
            page.wait_for_timeout(500)
            said += " ".join(page.evaluate(TOASTS))
        check("%s: he hears that the order is in" % to, "ueued" in said, said[:200])
        check("%s: and stays where he is" % to, page.evaluate("location.pathname") == to, page.url)
        check("%s: no script errors" % to, not errors, errors)
        ctx.close()

    ctx, page = _guide(browser, "/learn", ".n-rd", 360, 668)
    page.evaluate(go, "/portfolio?view=trades")
    page.wait_for_selector(".t2-row", timeout=15000)
    d = page.evaluate("""async () => {
      const m = await import('/js/pages/portfolio/trades.js');
      const real = window.fetch; window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
      const first = await m.loadSeries('NOSUCHLINE', false);
      window.fetch = real;
      return [first, m.seriesOf('NOSUCHLINE', false)];
    }""")
    check("a line that did not load is noted as missing", d == [None, None], d)
    page.evaluate(go, "/learn")
    page.wait_for_selector(".n-rd", timeout=15000)
    page.evaluate(go, "/portfolio?view=trades")
    page.wait_for_selector(".t2-row", timeout=15000)
    d = page.evaluate("async () => (await import('/js/pages/portfolio/trades.js')).seriesOf('NOSUCHLINE', false) === undefined")
    check("and is asked for again when the list is opened again", d, d)
    ctx.close()


def slash_tools(browser):
    """Ali's phone, 26 Dec 2026: after "/chart" the list was gone and nothing said what comes next,
    the snow's switch sat on the box, and the keyboard pushed the top bar off the screen."""
    print("\n-- Saathi's tools: every step after a command is a tap")
    rows = "() => [...document.querySelectorAll('#cc-slash:not([hidden]) button')].map(b => b.dataset.slash)"
    asked = "() => [...document.querySelectorAll('.cc-user')].map(e => e.innerText.trim()).pop() || ''"
    for ui2, w, h in ((True, 393, 520), (True, 360, 380), (True, 1366, 641), (False, 393, 520), (False, 1366, 641)):
        ctx = new_context(browser, BASE, w, h)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); } catch (e) {}" % ui2)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        name = "%s %dx%d" % ("new look" if ui2 else "old look", w, h)
        page.goto(BASE + "/chat", wait_until="domcontentloaded")
        page.wait_for_selector("#chat-input", timeout=15000)
        page.wait_for_timeout(2500)
        for first, steps, sent in (("/chart", ["/chart TCS 6m"], "/chart TCS 6m"),
                                   ("/compare", ["/compare TCS ", "/compare TCS INFY 1y"], "/compare TCS INFY 1y"),
                                   ("/whatif", ["/whatif TCS ", "/whatif TCS 10000 ", "/whatif TCS 10000 3y"], "/whatif TCS 10000 3y"),
                                   ("/explain", ["/explain P/E"], "/explain P/E"), ("/portfolio", [], "/portfolio")):
            page.evaluate("document.querySelector('#cc-head-new, .cc-head-new, #chat-new-btn-2')?.click()")
            page.wait_for_selector("#chat-input", timeout=8000)
            page.locator("#chat-input").click()
            page.keyboard.type("/")
            seen, ok = [], True
            for step in [first] + steps:
                if step.startswith("/compare TCS INFY"):
                    page.keyboard.type("infos")
                elif step.endswith("TCS ") or step == "/chart TCS 6m":
                    page.keyboard.type("tcs")
                try:
                    page.wait_for_function("(s) => [...document.querySelectorAll('#cc-slash:not([hidden]) button')].some(b => b.dataset.slash === s)", arg=step, timeout=8000)
                except Exception:
                    seen, ok = [step, page.evaluate(rows)], False
                    break
                fits = page.evaluate("() => { const r = document.querySelector('#cc-slash').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && Math.abs(r.width - document.querySelector('#chat-form .composer-shell').getBoundingClientRect().width) < 6; }")
                if not fits:
                    seen, ok = [step, "outside the window or not as wide as the box"], False
                    break
                page.locator('#cc-slash [data-slash="%s"]' % step).click()
            if ok:
                try:
                    page.wait_for_function("(s) => [...document.querySelectorAll('.cc-user')].some(e => e.innerText.trim() === s)", arg=sent, timeout=8000)
                except Exception:
                    seen, ok = ["not sent", page.evaluate(asked), page.locator("#chat-input").input_value()], False
            check("%s: %s by taps alone" % (name, first), ok, seen)
            page.wait_for_timeout(400)
        page.evaluate("document.querySelector('#chat-new-btn-2')?.click()")
        page.locator("#chat-input").click()
        page.keyboard.type("/chart ")
        page.wait_for_function("document.querySelectorAll('#cc-slash:not([hidden]) button').length > 1", timeout=8000)
        d = page.evaluate("() => document.querySelectorAll('#cc-slash [aria-selected=true]').length")
        check("%s: after a command no row is marked, Enter sends what is typed" % name, d == 0, d)
        page.keyboard.press("ArrowDown")
        d = page.evaluate("() => document.querySelectorAll('#cc-slash [aria-selected=true]').length")
        check("%s: the arrow key marks the first row" % name, d == 1, d)
        page.keyboard.press("Escape")
        check("%s: Escape closes the list" % name, page.evaluate("document.querySelector('#cc-slash').hidden"))
        if w < 900:
            d = page.evaluate("() => { const s = document.querySelector('#xmas-switch')?.getBoundingClientRect(), b = document.querySelector('.composer-shell').getBoundingClientRect(); return !s || !s.width || s.bottom <= b.top; }")
            check("%s: the snow's switch is not on the box while typing" % name, d)
        if ui2:
            meta = "document.querySelector('meta[name=viewport]').content.includes('interactive-widget=resizes-content')"
            d = [page.evaluate(meta)]
            page.evaluate("(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }", "/stocks")
            page.wait_for_timeout(700)
            d.append(page.evaluate(meta))
            check("%s: with the keyboard open the page gets shorter, only on Saathi's page" % name, d == [True, False], d)
        check("%s: no script errors" % name, not errors, errors[:2])
        ctx.close()


def snow_and_boxes(browser):
    """28 Dec 2026: "New project" in Saathi stopped the page for ten seconds. The box covers the
    page, and the snow's switch looked for a free place at thousands of points below it."""
    print("\n-- With snow on, a box over the page does not stop it")
    gaps = """(ms) => new Promise((done) => { let last = performance.now(), most = 0; const end = last + ms;
        const id = setInterval(() => { const n = performance.now(); most = Math.max(most, n - last); last = n; if (n > end) { clearInterval(id); done(Math.round(most)); } }, 20); })"""
    veil = """() => { const v = document.createElement('div'); v.id = 'test-veil'; v.style.cssText = 'position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.6)'; document.body.append(v); }"""
    for ui2, w, h, path in ((True, 1745, 901, "/chat"), (True, 1745, 901, "/stocks"), (False, 1366, 641, "/chat"), (True, 360, 668, "/chat")):
        ctx = new_context(browser, BASE, w, h)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); } catch (e) {}" % ui2)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        name = "%s %s %dx%d" % ("new look" if ui2 else "old look", path, w, h)
        page.goto(BASE + path, wait_until="domcontentloaded")
        page.wait_for_selector("#xmas-switch", state="attached", timeout=15000)
        page.wait_for_timeout(5000)
        before = page.evaluate("() => { const r = document.querySelector('#xmas-switch').getBoundingClientRect(); return [r.width, r.left, r.top]; }")
        button = page.locator("[data-proj-new]:visible")
        if path == "/chat" and w > 900 and button.count():
            button.first.click()
            page.wait_for_selector("#cc-proj-name", timeout=5000)
            what = "New project"
        else:
            page.evaluate(veil)
            what = "a box"
        d = page.evaluate(gaps, 9000 if w == 1745 and path == "/chat" else 4000)   # there it searched 10 s after the last time
        check("%s: the page goes on under %s" % (name, what), d < 400, "%d ms without an answer" % d)
        if what == "New project":
            page.locator(".cc-modal-wrap [data-close]").last.click()
            page.wait_for_selector(".cc-modal-wrap", state="detached", timeout=5000)
        else:
            page.evaluate("document.querySelector('#test-veil').remove()")
        page.wait_for_timeout(1500)
        after = page.evaluate("() => { const r = document.querySelector('#xmas-switch').getBoundingClientRect(); return [r.width, r.left, r.top]; }")
        check("%s: afterwards the snow's switch is where it was" % name, before == after, [before, after])
        check("%s: no script errors" % name, not errors, errors[:2])
        ctx.close()


ROW = """() => { const r = document.querySelector('[data-password]'), b = r.getBoundingClientRect();
  return { text: r.innerText.replace(/\\s+/g, ' ').trim(), ways: document.querySelector('[data-ways]').textContent,
           h: Math.round(b.height), below: Math.round(document.querySelector('#logout-btn2').getBoundingClientRect().top + scrollY),
           same: r === (window.__row ||= r) }; }"""


WATCHED = ["PRECISION", "ZOMATO", "TCS", "ETERNAL", "MF_120716"]
# The rows under the Watchlist tab, in order, and what a picture would show wrong.
WROWS = """() => { const g = document.querySelector('.stocks-grid'), rows = [...(g?.querySelectorAll('[data-sym].stock-card') || [])];
  const on = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim(), tab = document.querySelector('[data-kind="watchlist"]');
  return { rows: rows.map((r) => r.dataset.sym), gone: rows.filter((r) => r.dataset.gone).map(t),
    bars: rows.flatMap((r) => [...r.querySelectorAll('.skeleton, .m2-sk, [class*=skel]')].filter(on).map((b) => r.dataset.sym + ' ' + b.className)),
    n: (tab.innerText.match(/\\d+/) || [''])[0], wide: document.documentElement.scrollWidth - innerWidth,
    cut: rows.filter((r) => r.dataset.gone).flatMap((r) => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('*')].filter(on).filter((e) => { const x = e.getBoundingClientRect(); return x.right > b.right + 12 || x.left < b.left - 1; }).map((e) => e.className); }),
    wrong: rows.filter((r) => r.scrollWidth > r.clientWidth + 13).map((r) => r.dataset.sym) }; }"""


WATCHED = ["PRECISION", "ZOMATO", "TCS", "ETERNAL", "MF_120716"]
# The rows under the Watchlist tab, in order, and what a picture would show wrong.
WROWS = """() => { const g = document.querySelector('.stocks-grid'), rows = [...(g?.querySelectorAll('[data-sym].stock-card') || [])];
  const on = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim(), tab = document.querySelector('[data-kind="watchlist"]');
  return { rows: rows.map((r) => r.dataset.sym), gone: rows.filter((r) => r.dataset.gone).map(t),
    bars: rows.flatMap((r) => [...r.querySelectorAll('.skeleton, .m2-sk, [class*=skel]')].filter(on).map((b) => r.dataset.sym + ' ' + b.className)),
    n: (tab.innerText.match(/\\d+/) || [''])[0], wide: document.documentElement.scrollWidth - innerWidth,
    cut: rows.filter((r) => r.dataset.gone).flatMap((r) => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('*')].filter(on).filter((e) => { const x = e.getBoundingClientRect(); return x.right > b.right + 12 || x.left < b.left - 1; }).map((e) => e.className); }),
    wrong: rows.filter((r) => r.scrollWidth > r.clientWidth + 13).map((r) => r.dataset.sym) }; }"""


WATCHED = ["PRECISION", "ZOMATO", "TCS", "ETERNAL", "MF_120716"]
# The rows under the Watchlist tab, in order, and what a picture would show wrong.
WROWS = """() => { const g = document.querySelector('.stocks-grid'), rows = [...(g?.querySelectorAll('[data-sym].stock-card') || [])];
  const on = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim(), tab = document.querySelector('[data-kind="watchlist"]');
  return { rows: rows.map((r) => r.dataset.sym), gone: rows.filter((r) => r.dataset.gone).map(t),
    bars: rows.flatMap((r) => [...r.querySelectorAll('.skeleton, .m2-sk, [class*=skel]')].filter(on).map((b) => r.dataset.sym + ' ' + b.className)),
    n: (tab.textContent.match(/\\d+/) || [''])[0], wide: document.documentElement.scrollWidth - innerWidth,
    cut: rows.filter((r) => r.dataset.gone).flatMap((r) => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('*')].filter(on).filter((e) => { const x = e.getBoundingClientRect(); return x.right > b.right + 12 || x.left < b.left - 1; }).map((e) => e.className); }),
    wrong: rows.filter((r) => r.scrollWidth > r.clientWidth + 13).map((r) => r.dataset.sym) }; }"""


WATCHED = ["PRECISION", "ZOMATO", "TCS", "ETERNAL", "MF_120716"]
# The rows under the Watchlist tab, in order, and what a picture would show wrong.
WROWS = """() => { const g = document.querySelector('.stocks-grid'), rows = [...(g?.querySelectorAll('[data-sym].stock-card') || [])];
  const on = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim(), tab = document.querySelector('[data-kind="watchlist"]');
  return { rows: rows.map((r) => r.dataset.sym), gone: rows.filter((r) => r.dataset.gone).map(t),
    bars: rows.flatMap((r) => [...r.querySelectorAll('.skeleton, .m2-sk, [class*=skel]')].filter(on).map((b) => r.dataset.sym + ' ' + b.className)),
    n: (tab.textContent.match(/\\d+/) || [''])[0], wide: document.documentElement.scrollWidth - innerWidth,
    cut: rows.filter((r) => r.dataset.gone).flatMap((r) => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('*')].filter(on).filter((e) => { const x = e.getBoundingClientRect(); return x.right > b.right + 12 || x.left < b.left - 1; }).map((e) => e.className); }),
    wrong: rows.filter((r) => r.scrollWidth > r.clientWidth + 13).map((r) => r.dataset.sym) }; }"""


WATCHED = ["PRECISION", "ZOMATO", "TCS", "ETERNAL", "MF_120716"]
# The rows under the Watchlist tab, in order, and what a picture would show wrong.
WROWS = """() => { const g = document.querySelector('.stocks-grid'), rows = [...(g?.querySelectorAll('[data-sym].stock-card') || [])];
  const on = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim(), tab = document.querySelector('[data-kind="watchlist"]');
  return { rows: rows.map((r) => r.dataset.sym), gone: rows.filter((r) => r.dataset.gone).map(t),
    bars: rows.flatMap((r) => [...r.querySelectorAll('.skeleton, .m2-sk, [class*=skel]')].filter(on).map((b) => r.dataset.sym + ' ' + b.className)),
    n: (tab.textContent.match(/\\d+/) || [''])[0], wide: document.documentElement.scrollWidth - innerWidth,
    cut: rows.filter((r) => r.dataset.gone).flatMap((r) => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('*')].filter(on).filter((e) => { const x = e.getBoundingClientRect(); return x.right > b.right + 12 || x.left < b.left - 1; }).map((e) => e.className); }),
    wrong: rows.filter((r) => r.scrollWidth > r.clientWidth + 13).map((r) => r.dataset.sym) }; }"""


WATCHED = ["PRECISION", "ZOMATO", "TCS", "ETERNAL", "MF_120716"]
# The rows under the Watchlist tab, in order, and what a picture would show wrong.
WROWS = """() => { const g = document.querySelector('.stocks-grid'), rows = [...(g?.querySelectorAll('[data-sym].stock-card') || [])];
  const on = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim(), tab = document.querySelector('[data-kind="watchlist"]');
  return { rows: rows.map((r) => r.dataset.sym), gone: rows.filter((r) => r.dataset.gone).map(t),
    bars: rows.flatMap((r) => [...r.querySelectorAll('.skeleton, .m2-sk, [class*=skel]')].filter(on).map((b) => r.dataset.sym + ' ' + b.className)),
    n: (tab.textContent.match(/\\d+/) || [''])[0], wide: document.documentElement.scrollWidth - innerWidth,
    cut: rows.filter((r) => r.dataset.gone).flatMap((r) => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('*')].filter(on).filter((e) => { const x = e.getBoundingClientRect(); return x.right > b.right + 12 || x.left < b.left - 1; }).map((e) => e.className); }),
    wrong: rows.filter((r) => r.scrollWidth > r.clientWidth + 13).map((r) => r.dataset.sym) }; }"""


WATCHED = ["PRECISION", "ZOMATO", "TCS", "ETERNAL", "MF_120716"]
# The rows under the Watchlist tab, in order, and what a picture would show wrong.
WROWS = """() => { const g = document.querySelector('.stocks-grid'), rows = [...(g?.querySelectorAll('[data-sym].stock-card') || [])];
  const on = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim(), tab = document.querySelector('[data-kind="watchlist"]');
  return { rows: rows.map((r) => r.dataset.sym), gone: rows.filter((r) => r.dataset.gone).map(t),
    bars: rows.flatMap((r) => [...r.querySelectorAll('.skeleton, .m2-sk, [class*=skel]')].filter(on).map((b) => r.dataset.sym + ' ' + b.className)),
    n: (tab.textContent.match(/\\d+/) || [''])[0], wide: document.documentElement.scrollWidth - innerWidth,
    cut: rows.filter((r) => r.dataset.gone).flatMap((r) => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('*')].filter(on).filter((e) => { const x = e.getBoundingClientRect(); return x.right > b.right + 12 || x.left < b.left - 1; }).map((e) => e.className); }),
    wrong: rows.filter((r) => r.scrollWidth > r.clientWidth + 13).map((r) => r.dataset.sym) }; }"""


WATCHED = ["PRECISION", "ZOMATO", "TCS", "ETERNAL", "MF_120716"]
# The rows under the Watchlist tab, in order, and what a picture would show wrong.
WROWS = """() => { const g = document.querySelector('.stocks-grid'), rows = [...(g?.querySelectorAll('[data-sym].stock-card') || [])];
  const on = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim(), tab = document.querySelector('[data-kind="watchlist"]');
  return { rows: rows.map((r) => r.dataset.sym), gone: rows.filter((r) => r.dataset.gone).map(t),
    bars: rows.flatMap((r) => [...r.querySelectorAll('.skeleton, .m2-sk, [class*=skel]')].filter(on).map((b) => r.dataset.sym + ' ' + b.className)),
    n: (tab.textContent.match(/\\d+/) || [''])[0], wide: document.documentElement.scrollWidth - innerWidth,
    cut: rows.filter((r) => r.dataset.gone).flatMap((r) => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('*')].filter(on).filter((e) => { const x = e.getBoundingClientRect(); return x.right > b.right + 12 || x.left < b.left - 1; }).map((e) => e.className); }),
    wrong: rows.filter((r) => r.scrollWidth > r.clientWidth + 13).map((r) => r.dataset.sym) }; }"""


WATCHED = ["PRECISION", "ZOMATO", "TCS", "ETERNAL", "MF_120716"]
# The rows under the Watchlist tab, in order, and what a picture would show wrong.
WROWS = """() => { const g = document.querySelector('.stocks-grid'), rows = [...(g?.querySelectorAll('[data-sym].stock-card') || [])];
  const on = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim(), tab = document.querySelector('[data-kind="watchlist"]');
  return { rows: rows.map((r) => r.dataset.sym), gone: rows.filter((r) => r.dataset.gone).map(t),
    bars: rows.flatMap((r) => [...r.querySelectorAll('.skeleton, .m2-sk, [class*=skel]')].filter(on).map((b) => r.dataset.sym + ' ' + b.className)),
    n: (tab.textContent.match(/\\d+/) || [''])[0], wide: document.documentElement.scrollWidth - innerWidth,
    cut: rows.filter((r) => r.dataset.gone).flatMap((r) => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('*')].filter(on).filter((e) => { const x = e.getBoundingClientRect(); return x.right > b.right + 12 || x.left < b.left - 1; }).map((e) => e.className); }),
    wrong: rows.filter((r) => r.scrollWidth > r.clientWidth + 13).map((r) => r.dataset.sym) }; }"""


WATCHED = ["PRECISION", "ZOMATO", "TCS", "ETERNAL", "MF_120716"]
# The rows under the Watchlist tab, in order, and what a picture would show wrong.
WROWS = """() => { const g = document.querySelector('.stocks-grid'), rows = [...(g?.querySelectorAll('[data-sym].stock-card') || [])];
  const on = (e) => { const r = e.getBoundingClientRect(); return r.width && r.height; };
  const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim(), tab = document.querySelector('[data-kind="watchlist"]');
  return { rows: rows.map((r) => r.dataset.sym), gone: rows.filter((r) => r.dataset.gone).map(t),
    bars: rows.flatMap((r) => [...r.querySelectorAll('.skeleton, .m2-sk, [class*=skel]')].filter(on).map((b) => r.dataset.sym + ' ' + b.className)),
    n: (tab.textContent.match(/\\d+/) || [''])[0], wide: document.documentElement.scrollWidth - innerWidth,
    cut: rows.filter((r) => r.dataset.gone).flatMap((r) => { const b = r.getBoundingClientRect(); return [...r.querySelectorAll('*')].filter(on).filter((e) => { const x = e.getBoundingClientRect(); return x.right > b.right + 12 || x.left < b.left - 1; }).map((e) => e.className); }),
    wrong: rows.filter((r) => r.scrollWidth > r.clientWidth + 13).map((r) => r.dataset.sym) }; }"""


def _watchlist(browser, look2, w, h, view="tiles", watch=WATCHED):
    asked = []
    ctx = new_context(browser, BASE, w, h, watch=watch)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); localStorage.setItem('ss.stocks-view', '%s'); } catch (e) {}" % (look2, view))
    ctx.route(re.compile(r"/api/ai\?op=search-snapshot"), lambda r: r.continue_())      # the small lines of the rows
    page = ctx.new_page()
    page.errors, page.asked = [], asked
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    page.on("request", lambda r: asked.append(unquote(r.url)) if "/api/live-quote" in r.url or "/api/quote" in r.url else None)
    return page


def _watch_checks(page, name):
    page.goto(BASE + "/stocks", wait_until="domcontentloaded")
    page.wait_for_selector('[data-kind="watchlist"]', timeout=45000)
    page.wait_for_timeout(1000)
    page.locator('[data-kind="watchlist"]').click()
    page.wait_for_selector('[data-gone="1"]', timeout=45000)
    until(page, "() => document.querySelectorAll('.stocks-grid [data-sym].stock-card').length === 4")
    try:
        until(page, "() => !(%s)().bars.length" % WROWS, timeout=12000)
    except TimeoutError:
        pass
    s = page.evaluate(WROWS)
    if "rows" not in name:
        page.locator(".stocks-grid").evaluate("(g) => g.scrollIntoView({ block: 'center', behavior: 'instant' })")
        page.wait_for_timeout(300)
    shot(page, "watch-" + name.replace(" ", "-"))
    check(name + ": four rows, the one that left last, Zomato once under Eternal", sorted(s["rows"]) == ["ETERNAL", "MF_120716", "PRECISION", "TCS"] and s["rows"][-1] == "PRECISION", s["rows"])
    check(name + ": it says Not listed and has no grey bar", len(s["gone"]) == 1 and "Not listed" in s["gone"][0] and not s["bars"], [s["gone"], s["bars"]])
    check(name + ": the number beside the tab is the number of rows", s["n"] == "4", s["n"])
    check(name + ": nothing sticks out", s["wide"] <= 0 and not s["cut"] and not s["wrong"], [s["wide"], s["cut"], s["wrong"]])
    return s


def _sort_all(page, name, old):
    """Every sorting of the list once: the share that left stays last."""
    bad, seen = [], 0
    def open_():
        page.locator("#stocks-sort" if old else '[data-m2-pick="sort"]').first.click()
        page.wait_for_selector(".ps-opt", timeout=5000)
        page.wait_for_timeout(300)
    open_()
    n = page.locator(".ps-opt").count()
    for i in range(n):
        if i:
            open_()
        word = page.locator(".ps-opt").nth(i).inner_text()
        page.locator(".ps-opt").nth(i).click()
        page.wait_for_function("() => !document.querySelector('.ps-opt')", timeout=5000)
        page.wait_for_timeout(250)
        rows = page.evaluate(WROWS)["rows"]
        seen += 1
        if len(rows) != 4 or rows[-1] != "PRECISION":
            bad.append([word, rows])
    check(name + ": last in every one of %d sortings" % seen, seen >= 4 and not bad, bad)


def _star_off(page, name):
    page.evaluate("window.__tcs = document.querySelector('.stocks-grid [data-sym=\"TCS\"]')")
    page.locator('[data-gone="1"] .watchlist-toggle').click()
    page.wait_for_timeout(300)
    s = page.evaluate(WROWS)
    star = page.locator('[data-gone="1"] .watchlist-toggle').get_attribute("aria-label")
    left = page.evaluate("import('/js/state.js').then((m) => m.getState().watchlist)")
    check(name + ": its star takes it off and the number follows at once", s["n"] == "3" and star == "Add" and "PRECISION" not in left, [s["n"], star, left])
    check(name + ": no row is drawn again, a second tap would bring it back", len(s["rows"]) == 4 and page.evaluate("window.__tcs.isConnected"), s["rows"])
    page.locator('[data-kind="EQUITY"]').click()
    page.wait_for_timeout(600)
    page.locator('[data-kind="watchlist"]').click()
    until(page, "() => document.querySelectorAll('.stocks-grid [data-sym].stock-card').length === 3")
    check(name + ": gone the next time the tab opens", not page.evaluate(WROWS)["gone"])


def watch_gone_old(browser):
    print("\n-- old look: a share that left the exchange in the Watchlist")
    for w, h, view in ((360, 740, "tiles"), (420, 800, "cards"), (768, 900, "tiles"), (1280, 800, "tiles"), (1280, 800, "cards"), (768, 900, "cards"), (360, 740, "cards")):
        name = "%s %d" % (view, w)
        page = _watchlist(browser, 0, w, h, view)
        _watch_checks(page, name)
        if (w, view) in ((360, "tiles"), (1280, "cards")):
            _sort_all(page, name, True)
            _star_off(page, name)
        check(name + ": its price is never asked for, no script errors", not [u for u in page.asked if "PRECISION" in u] and page.asked and not page.errors, [page.asked[:3], page.errors])
        page.context.close()


def watch_gone_new(browser):
    print("\n-- new look: a share that left the exchange in the Watchlist, on Explore and in More")
    for w, h in ((360, 740), (1280, 800)):
        name = "rows %d" % w
        page = _watchlist(browser, 1, w, h)
        _watch_checks(page, name)
        _sort_all(page, name, False)
        if w == 360:
            page.locator("[data-mobile-menu]").click()
            page.wait_for_selector('[data-track="more_watchlist"]', timeout=15000)
            n = page.locator('[data-track="more_watchlist"] .u-num').inner_text()
            shot(page, "watch-more")
            check("More shows the same number", n == "4", n)
            page.go_back()
            page.wait_for_selector('[data-gone="1"]', timeout=15000)
        _star_off(page, name)
        check(name + ": its price is never asked for, no script errors", not [u for u in page.asked if "PRECISION" in u] and page.asked and not page.errors, [page.asked[:3], page.errors])
        page.context.close()


def watchlist_late(browser):
    print("\n-- Markets is there before the account: the watchlist shows up when it comes, both looks")
    for look2 in (1, 0):
        for tab in ((False, True) if look2 else (True,)):
            name = ("new look, " if look2 else "old look, ") + ("Watchlist tab" if tab else "Explore")
            page, held = _watchlist(browser, look2, 360, 740, watch=["TCS", "INFY", "ITC", "SBIN"]), []
            page.route(re.compile("/rest/v1/(watchlist|portfolios|holdings)"), lambda r: r.fallback() if getattr(page, "go", 0) else held.append(r))
            page.goto(BASE + "/stocks", wait_until="domcontentloaded")
            page.wait_for_selector("#m2-explore .m2-card .px" if look2 else ".stock-card[data-rendered] .stock-price, .stock-tile .stock-price", timeout=45000)
            page.wait_for_timeout(1500)
            if tab:
                page.locator('[data-kind="watchlist"]').click()
                page.wait_for_timeout(500)
            page.evaluate("window.__first = document.querySelector('#m2-explore .m2-card, #stocks-search')")
            page.go = 1
            for r in held:
                r.fallback()
            rows = '#stocks-grid-host [data-sym]' if tab else '[data-m2-watch] .m2-wrow'
            try:
                page.wait_for_function("([s, n]) => [...document.querySelectorAll(s)].filter((e) => e.offsetWidth).length === n", arg=[rows, 4 if tab else 3], timeout=15000)
            except Exception:
                pass
            n = page.evaluate("(s) => [...document.querySelectorAll(s)].filter((e) => e.offsetWidth).length", rows)
            word = page.locator('[data-kind="watchlist"]').text_content()
            check(name + ": the rows come", n == (4 if tab else 3), n)
            check(name + ": and the number, with nothing else drawn again", "4" in word and page.evaluate("window.__first.isConnected"), word)
            if not tab:
                check(name + ": the way to all four is there", page.locator('a[data-m2-tab="watchlist"]').inner_text().strip() == "See all 4", page.locator('a[data-m2-tab="watchlist"]').inner_text())
            check(name + ": no script errors", not page.errors, page.errors)
            page.context.close()


def explore_gone_fund(browser):
    print("\n-- new look: Explore with a fund that left the fund list")
    # Explore with a fund code nobody has: its row waits until the fund list has come.
    page = _watchlist(browser, 1, 360, 740, watch=["MF_999999", "TCS", "PRECISION", "MF_120716"])
    held = []
    page.route(re.compile("mfFull"), lambda r: held.append(r) if held is not None and not getattr(page, "go", 0) else r.fallback())
    page.goto(BASE + "/stocks", wait_until="domcontentloaded")
    page.wait_for_selector("[data-m2-watch] .m2-wrow", timeout=45000)
    page.wait_for_timeout(3000)
    see = "() => [...document.querySelectorAll('[data-m2-watch] .m2-wrow')].map((r) => [r.dataset.card, r.innerText.replace(/\\s+/g, ' ').trim(), r.querySelectorAll('.m2-sk').length])"
    a = page.evaluate(see)
    page.locator("[data-m2-watch]").scroll_into_view_if_needed()
    page.wait_for_timeout(400)
    shot(page, "explore-before")
    check("before the fund list is here no fund is called gone", not [r for r in a if r[0] == "MF_999999" and "Not listed" in r[1]], a)
    page.go = 1
    for r in held:
        r.fallback()
    until(page, "() => !document.querySelector('[data-m2-watch] .m2-sk')", timeout=25000)
    page.wait_for_timeout(800)
    b = page.evaluate(see)
    shot(page, "explore-after")
    total = page.evaluate("() => { const h = document.querySelector('[data-m2-watch]').closest('section'); return h.innerText.replace(/\\s+/g, ' '); }")
    tab = page.locator('[data-kind="watchlist"]').text_content()
    check("after it three rows with figures or Not listed, none waits", len(b) == 3 and not [r for r in b if r[2]], b)
    check("the tab counts four", "4" in tab, [tab, total])
    check("no script errors", not page.errors, page.errors)
    page.context.close()


GRID = """() => { const g = document.querySelector('#stocks-grid-host'), box = document.querySelector('#stocks-search'), all = [...document.querySelectorAll('#stocks-grid-host [data-sym].stock-card')];
  return { rows: all.map((e) => e.dataset.sym), names: all.map((e) => e.innerText.split('\\n').slice(0, 3).join(' ')), q: box.value, focus: document.activeElement === box, same: box === (window.__box ||= box),
    at: [box.selectionStart, box.selectionEnd], text: g ? g.innerText.replace(/\\s+/g, ' ').trim().slice(0, 300) : '',
    said: document.querySelector('.ai-search-result-card, .m2-ai')?.innerText.replace(/\\s+/g, ' ') || '', wide: document.documentElement.scrollWidth - innerWidth }; }"""
PHONES = {"matches": ["DIXON", "KAYNES", "SYRMA"], "rationale": "These companies make phones or parts of phones."}


GRID = """() => { const g = document.querySelector('#stocks-grid-host'), box = document.querySelector('#stocks-search'), all = [...document.querySelectorAll('#stocks-grid-host [data-sym].stock-card')];
  return { rows: all.map((e) => e.dataset.sym), names: all.map((e) => e.innerText.split('\\n').slice(0, 3).join(' ')), q: box.value, focus: document.activeElement === box, same: box === (window.__box ||= box),
    at: [box.selectionStart, box.selectionEnd], text: g ? g.innerText.replace(/\\s+/g, ' ').trim().slice(0, 300) : '',
    said: document.querySelector('.ai-search-result-card, .m2-ai')?.innerText.replace(/\\s+/g, ' ') || '', wide: document.documentElement.scrollWidth - innerWidth }; }"""
PHONES = {"matches": ["DIXON", "KAYNES", "SYRMA"], "rationale": "These companies make phones or parts of phones."}


GRID = """() => { const g = document.querySelector('#stocks-grid-host'), box = document.querySelector('#stocks-search'), all = [...document.querySelectorAll('#stocks-grid-host [data-sym].stock-card')];
  return { rows: all.map((e) => e.dataset.sym), names: all.map((e) => e.innerText.split('\\n').slice(0, 3).join(' ')), q: box.value, focus: document.activeElement === box, same: box === (window.__box ||= box),
    at: [box.selectionStart, box.selectionEnd], text: g ? g.innerText.replace(/\\s+/g, ' ').trim().slice(0, 300) : '',
    said: document.querySelector('.ai-search-result-card, .m2-ai')?.innerText.replace(/\\s+/g, ' ') || '', wide: document.documentElement.scrollWidth - innerWidth }; }"""
PHONES = {"matches": ["DIXON", "KAYNES", "SYRMA"], "rationale": "These companies make phones or parts of phones."}


GRID = """() => { const g = document.querySelector('#stocks-grid-host'), box = document.querySelector('#stocks-search'), all = [...document.querySelectorAll('#stocks-grid-host [data-sym].stock-card')];
  return { rows: all.map((e) => e.dataset.sym), names: all.map((e) => e.innerText.split('\\n').slice(0, 3).join(' ')), q: box.value, focus: document.activeElement === box, same: box === (window.__box ||= box),
    at: [box.selectionStart, box.selectionEnd], text: g ? g.innerText.replace(/\\s+/g, ' ').trim().slice(0, 300) : '',
    said: document.querySelector('.ai-search-result-card, .m2-ai')?.innerText.replace(/\\s+/g, ' ') || '', wide: document.documentElement.scrollWidth - innerWidth }; }"""
PHONES = {"matches": ["DIXON", "KAYNES", "SYRMA"], "rationale": "These companies make phones or parts of phones."}


GRID = """() => { const g = document.querySelector('#stocks-grid-host'), box = document.querySelector('#stocks-search'), all = [...document.querySelectorAll('#stocks-grid-host [data-sym].stock-card')];
  return { rows: all.map((e) => e.dataset.sym), names: all.map((e) => e.innerText.split('\\n').slice(0, 3).join(' ')), q: box.value, focus: document.activeElement === box, same: box === (window.__box ||= box),
    at: [box.selectionStart, box.selectionEnd], text: g ? g.innerText.replace(/\\s+/g, ' ').trim().slice(0, 300) : '',
    said: document.querySelector('.ai-search-result-card, .m2-ai')?.innerText.replace(/\\s+/g, ' ') || '', wide: document.documentElement.scrollWidth - innerWidth }; }"""
PHONES = {"matches": ["DIXON", "KAYNES", "SYRMA"], "rationale": "These companies make phones or parts of phones."}


TWICE = [("HDFC Bank raises home loan rates by 10 basis points", "Mint", 20), ("Eternal opens hundred Blinkit stores in Pune", "Mint", 30),
         ("HDFC Bank raises its home loan rates 10 basis points from Monday", "Economic Times", 35), ("TCS wins five-year cloud deal from Danish insurer", "BusinessLine", 40),
         ("Eternal opens hundred new Blinkit stores across Pune", "Economic Times", 44), ("TCS wins five-year cloud deal with a Danish insurer", "Mint", 50),
         ("Reliance Retail opens new stores in Kerala", "Mint", 55), ("TVS Motor December sales rise 20%", "Mint", 60), ("Tata Steel December sales rise 9%", "Economic Times", 65),
         ("Rupee ends at record low against dollar on oil worries", "Mint", 70), ("Rupee hits record low against dollar on oil worries", "BusinessLine", 75), ("ICICI Bank names a new finance chief", "Mint", 80),
         ("Bharti Airtel raises prepaid tariffs", "Mint", 90), ("Maruti Suzuki recalls cars over a belt", "Mint", 95)]


TWICE = [("HDFC Bank raises home loan rates by 10 basis points", "Mint", 20), ("Eternal opens hundred Blinkit stores in Pune", "Mint", 30),
         ("HDFC Bank raises its home loan rates 10 basis points from Monday", "Economic Times", 35), ("TCS wins five-year cloud deal from Danish insurer", "BusinessLine", 40),
         ("Eternal opens hundred new Blinkit stores across Pune", "Economic Times", 44), ("TCS wins five-year cloud deal with a Danish insurer", "Mint", 50),
         ("Reliance Retail opens new stores in Kerala", "Mint", 55), ("TVS Motor December sales rise 20%", "Mint", 60), ("Tata Steel December sales rise 9%", "Economic Times", 65),
         ("Rupee ends at record low against dollar on oil worries", "Mint", 70), ("Rupee hits record low against dollar on oil worries", "BusinessLine", 75), ("ICICI Bank names a new finance chief", "Mint", 80),
         ("Bharti Airtel raises prepaid tariffs", "Mint", 90), ("Maruti Suzuki recalls cars over a belt", "Mint", 95)]


def _told_twice(heads):
    """Stories of TWICE that stand in this list with both of their headlines."""
    return [a for a, b in ((0, 2), (1, 4), (3, 5), (9, 10)) if sum(any(h.startswith(TWICE[i][0][:40]) for h in heads) for i in (a, b)) > 1 or sum(h.startswith(TWICE[a][0][:40]) for h in heads) > 1]


def news_once(browser):
    print("\n-- news: an event two papers report stands there once, and the news of a watched share with a new name")
    now = int(time.time() * 1000)
    items = [{"h": h, "s": "Two lines from the paper.", "src": src, "u": "https://example.com/t%d" % i, "ts": now - m * 60000, "take": None} for i, (h, src, m) in enumerate(TWICE)]
    for look2, w, h in ((0, 360, 740), (1, 360, 740), (0, 1366, 768), (1, 1366, 768)):
        name = "%s look %d" % ("new" if look2 else "old", w)
        ctx = new_context(browser, BASE, w, h, watch=["ZOMATO"])
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); } catch (e) {}" % look2)
        ctx.route("**/api/news*", lambda r: json_route(r, {"ok": True, "items": items}))
        ctx.route("**/api/ai?op=news-tldr*", lambda r: json_route(r, {"tldr": "A note.", "sentiment": "neutral", "impacts": []}))
        page = ctx.new_page()
        page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
        page.goto(BASE + "/news", wait_until="domcontentloaded")
        card, head = (".n2-card", ".n2-head") if look2 else (".news-item", ".headline")
        page.wait_for_selector(card, timeout=30000)
        page.wait_for_timeout(2500)
        heads = lambda: page.evaluate("(s) => [...document.querySelectorAll(s)].filter((e) => e.offsetWidth).map((e) => e.innerText.trim())", card + " " + head)
        shot(page, "news-%d-%d" % (look2, w))
        if look2:
            first = heads()
            check(name + ": what he holds and watches first, Eternal among them under its old name", any("Eternal" in x for x in first[:5]), first)
            tag = page.locator(card, has_text="Eternal opens").first.inner_text()
            check(name + ": its story says that he watches it", re.search("watch", tag, re.I), tag)
            if page.locator("[data-open]").count():
                page.locator("[data-open]").click()
                page.wait_for_timeout(400)
            page.evaluate("scrollTo(0, 600)")
            page.wait_for_timeout(300)
            shot(page, "news-rest-%d" % w)
        every = heads()
        check(name + ": the long list tells no event twice and loses none", not _told_twice(every) and len(every) == 10, every)
        if not look2:
            for which, want in (("holdings", 4), ("watchlist", 1)):
                page.locator('[data-filter="%s"]' % which).click()
                page.wait_for_timeout(700)
                got = heads()
                shot(page, "news-%s-%d" % (which, w))
                word = page.locator('[data-filter="%s"]' % which).inner_text()
                check(name + ": " + which + ": each event once, and the number says how many", len(got) == want and "(%d)" % want in word and not _told_twice(got), [word, got])
        for sym in ("ETERNAL", "ZOMATO"):
            page.goto(BASE + "/news?symbol=" + sym, wait_until="domcontentloaded")
            page.wait_for_selector(card, timeout=25000)
            page.wait_for_timeout(1500)
            got = heads()
            if sym == "ETERNAL":
                shot(page, "news-one-%d-%d" % (look2, w))
            check(name + ": one company by " + sym + ": its event once" if look2 else name + ": the link of one company opens the news", len(got) == 1 and "Eternal" in got[0] if look2 else len(got) >= 1, got)
        page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
        mine = ".p2-news" if look2 else "main .news-item"
        try:
            page.wait_for_selector(mine, timeout=15000)
        except Exception:
            print("     no news on Home:", page.evaluate("[...document.querySelectorAll('main [class*=news]')].map((e) => e.className).slice(0, 12)"))
        page.wait_for_timeout(1200)
        got = page.evaluate("(s) => [...document.querySelectorAll(s)].map((e) => e.innerText.replace(/\\s+/g, ' ').trim())", mine)
        if page.locator(mine).count():
            page.locator(mine).first.scroll_into_view_if_needed()
            page.wait_for_timeout(300)
        shot(page, "news-home-%d-%d" % (look2, w))
        seen = [sum(t[0][:30] in " ".join(got) for t in (TWICE[a], TWICE[b])) for a, b in ((0, 2), (1, 4), (3, 5), (9, 10))]
        check(name + ": Home tells no story twice", got and max(seen) <= 1, got)
        check(name + ": nothing sticks out, no script errors", page.evaluate("document.documentElement.scrollWidth <= innerWidth") and not page.errors, page.errors)
        ctx.close()


YES_BANK = [("2020-03-05", 36.8), ("2020-03-06", 16.15), ("2020-03-09", 21.25), ("2020-03-11", 20.7), ("2020-03-12", 18.1), ("2020-03-13", 25.55), ("2020-03-16", 37.1), ("2020-03-17", 58.65),
            ("2020-03-18", 60.8), ("2020-03-19", 53.3), ("2020-03-20", 44.65), ("2020-03-23", 33.75)]


def _satyam():
    """The real closes that api/ai.js keeps for Satyam, from 1 January 2009."""
    src = (Path(ROOT) / "api/ai.js").read_text(encoding="utf-8")
    part = src[src.index("/^SATYAM/i"):]
    return [(d, float(c)) for d, c in re.findall(r'\["(2009-\d\d-\d\d)", ([\d.]+)\]', part[:part.index("],\n  },") if "],\n  },\n" in part else 6000])]


YES_BANK = [("2020-03-05", 36.8), ("2020-03-06", 16.15), ("2020-03-09", 21.25), ("2020-03-11", 20.7), ("2020-03-12", 18.1), ("2020-03-13", 25.55), ("2020-03-16", 37.1), ("2020-03-17", 58.65),
            ("2020-03-18", 60.8), ("2020-03-19", 53.3), ("2020-03-20", 44.65), ("2020-03-23", 33.75)]


def crash_replays(browser):
    print("\n-- crash replays: Satyam, YES Bank and 2008, both looks")
    satyam = _satyam()
    check("the closes of Satyam are read", len(satyam) > 60 and satyam[3] == ("2009-01-06", 178.95), satyam[:5])
    asked = []

    def history(route):
        q = parse_qs(urlparse(route.request.url).query)
        sym, a, b = q["symbol"][0], q["from"][0], q["to"][0]
        asked.append([sym, a, b])
        rows = satyam if sym.startswith("SATYAM") else YES_BANK if "YESBANK" in sym else []
        json_route(route, {"symbol": sym, "points": [{"d": d, "c": c} for d, c in rows if a <= d <= b], "source": "yahoo"})

    def chat(route):
        moments = [{"day": 0, "label": "Start", "narration": "The last close before the news. It opens at the open."}, {"day": 1, "label": "The fall", "narration": "The news is out and the price falls."},
                   {"day": 5, "label": "After", "narration": "Buyers and sellers look for a price."}]
        story = {"title": "The replay", "startLabel": "", "endLabel": "", "description": "What happened, in a few plain words.", "totalDays": 10, "startIndex": 1, "troughIndex": 1, "troughDay": 1,
                 "endIndex": 1, "indexDrop": -1, "recoveryDays": 99, "panicDay": 3, "keyMoments": moments}
        json_route(route, {"choices": [{"message": {"content": json.dumps(story)}}]})
    for look2 in (0, 1):
        look = "new look" if look2 else "old look"
        ctx = new_context(browser, BASE, 360, 740)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); } catch (e) {}" % look2)
        ctx.route("**/api/ai?op=cache-get*", lambda r: json_route(r, {"hit": False}))
        ctx.route("**/api/ai?op=cache-put*", lambda r: json_route(r, {"ok": True}))
        ctx.route("**/api/ai?op=history*", history)
        ctx.route("**/api/chat*", chat)
        page = ctx.new_page()
        page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
        # card, first day, first level, lowest level, held at the end, fall, words about the way back
        for phrase, day, first, low, drop, back in (("Satyam scandal 2009", "6 Jan 2009", "178.95", "20.30", "88.7", None), ("YES Bank moratorium 2020", "5 Mar 2020", "36.80", "16.15", "56.1", 5)):
            page.goto(BASE + "/crash-replay", wait_until="domcontentloaded")
            box = page.wait_for_selector("#custom-crash-input", timeout=25000)
            page.wait_for_timeout(800)
            box.fill(phrase)
            page.locator("#custom-crash-btn").click()
            page.wait_for_selector("#tm-level, #scrubber", timeout=25000)
            tm = page.evaluate("() => [document.querySelector('#tm-date')?.textContent, document.querySelector('#tm-level')?.textContent]")
            shot(page, "replay-intro-%s-%d" % (phrase[:3], look2))
            if page.locator("#tm-skip").count():
                page.locator("#tm-skip").click()
            page.wait_for_selector("#jump-end-btn", timeout=20000)
            page.wait_for_timeout(700)
            if page.locator("#assemble-skip").count():
                page.locator("#assemble-skip").click()
            page.wait_for_timeout(2500)
            meta = page.evaluate("[...document.querySelectorAll('.replay-slider-meta span')].map((e) => e.textContent.trim())")
            check(look + ", " + phrase + ": it begins on " + day, meta[0] == day and (tm[0] in (None, day) or tm[1]), [meta, tm])
            page.locator("#jump-end-btn").click()
            page.wait_for_timeout(1200)
            words = page.locator("#final-banner").inner_text().replace("\n", " ")
            page.locator("#final-banner").scroll_into_view_if_needed()
            page.wait_for_timeout(300)
            shot(page, "replay-end-%s-%d" % (phrase[:3], look2))
            check(look + ", " + phrase + ": the words at the end carry the real fall", ("fell %s%%" % drop) in words, words)
            check(look + ", " + phrase + ": the days back are counted, not the coach's 99", "99" not in words and (("It took %d trading days" % back) in words if back else "It took" not in words), words)
            check(look + ", " + phrase + ": a share is not called the index", "index" not in words and "A single share can stay down for good" in page.locator("#dynamic-callout").inner_text() if phrase[0] == "S" else "index" not in words, [words, page.locator("#dynamic-callout").inner_text()])
            text = page.locator("main").inner_text()
            levels = page.evaluate("""async () => { const all = JSON.parse(localStorage.getItem('ss.customCrashes.v1') || '{}'); const s = Object.values(all).pop(); return s ? [s.frames[0].nifty, Math.min(...s.frames.map((f) => f.nifty)), s.dates[0]] : null; }""")
            check(look + ", " + phrase + ": prices to the paisa", (levels is None or levels[:2] == [float(first), float(low)]), levels)
            bare = [x for x in re.findall(r"₹\d[\d,]*(?:\.\d+)?(?![\d.]*[kL])", text) if "." in x and not re.search(r"\.\d\d$", x)]
            check(look + ", " + phrase + ": no price with one decimal", not bare, bare)
            check(look + ", " + phrase + ": nothing sticks out", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
        page.goto(BASE + "/crash-replay/GFC_2008", wait_until="domcontentloaded")
        page.wait_for_selector("#tm-skip, #jump-end-btn", timeout=25000)
        shot(page, "replay-intro-GFC-%d" % look2)
        if page.locator("#tm-skip").count():
            page.locator("#tm-skip").click()
        page.wait_for_selector("#scrubber", timeout=20000)
        page.wait_for_timeout(700)
        if page.locator("#assemble-skip").count():
            page.locator("#assemble-skip").click()
        page.wait_for_timeout(2500)
        text = page.locator("main").inner_text()
        check(look + ", 2008: trading stopped after a fall at the open, as it was", "so fast at the open" in text and "fast at the close" not in text, re.findall(r"falls so fast.{0,60}", text))
        page.locator("#jump-end-btn").click()
        page.wait_for_timeout(1200)
        words = page.locator("#final-banner").inner_text().replace("\n", " ")
        page.locator("#final-banner").scroll_into_view_if_needed()
        page.wait_for_timeout(300)
        shot(page, "replay-end-GFC-%d" % look2)
        check(look + ", 2008: selling early came out ahead, and it says so", "Selling on day 3 finished ahead by" in words and "fell 59.9%" in words, words)
        check(look + ": no script errors", not page.errors, page.errors)
        ctx.close()
    check("Satyam is asked for under its own name, from 6 January", ["SATYAMCOMP.NS", "2009-01-06", "2009-04-30"] in asked, asked)


def changed_guides(browser):
    print("\n-- guides changed in January: the coach's real limits, both looks, and Ask yourself")
    words = {"overtrading-churning": (["20th hand-placed trade", "6th in-and-out"], ["10th hand", "3rd quick"]), "concentration-risk": (["about 43%", "about 63%"], ["55%"]),
             "stock-market-crash-what-to-do": (["6.5 more points", "eight such falls"], ["nine such falls"])}
    for look2 in (1, 0):
        look = "new look" if look2 else "old look"
        ctx = new_context(browser, BASE, 360, 740)
        ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); } catch (e) {}" % look2)
        page = ctx.new_page()
        page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
        for slug, (there, gone) in words.items():
            page.goto(BASE + "/learn/" + slug, wait_until="domcontentloaded")
            page.wait_for_selector(".n-art1" if look2 else "#main article h1", timeout=25000)
            page.wait_for_timeout(700)
            text = re.sub(r"\s+", " ", page.evaluate("document.querySelector('#main').textContent"))
            check("%s, %s: the limits the coach really has" % (look, slug), all(w in text for w in there) and not any(w in text for w in gone), [[w for w in there if w not in text], [w for w in gone if w in text]])
            check("%s, %s: nothing sticks out" % (look, slug), page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
            shot(page, "guide-%s-%d" % (slug[:8], look2))
            page.evaluate("(w) => { const walk = document.createTreeWalker(document.querySelector('#main'), 4); let n; while ((n = walk.nextNode())) if (n.data.includes(w) && n.parentElement.offsetWidth) { n.parentElement.scrollIntoView({ block: 'center', behavior: 'instant' }); return; } }", there[0].split(" ")[-1])
            page.wait_for_timeout(300)
            shot(page, "guide2-%s-%d" % (slug[:8], look2))
        check(look + ": no script errors", not page.errors, page.errors)
        ctx.close()

    # Ask yourself is for the student about the market: nothing from the guide for parents and teachers.
    grown = [m.group(1) for m in re.finditer(r'^\s*\["([a-z0-9-]+)",.*', (Path(ROOT) / "js/data/guideList.js").read_text(encoding="utf-8"), re.M) if re.search(r"teach|parent", m.group(1))][:1]
    ctx, page = _guide(browser, "/learn/" + grown[0], ".n-art1")
    page.goto(BASE + "/learn", wait_until="domcontentloaded")
    page.wait_for_selector(".n-rd", timeout=20000)
    page.wait_for_timeout(1500)
    check("only a guide for teachers read: no question for the student", page.locator(".n-quiz").count() == 0, grown)
    page.goto(BASE + "/learn/stock-market-crash-what-to-do", wait_until="domcontentloaded")
    page.wait_for_selector(".n-art1", timeout=20000)
    page.wait_for_timeout(500)
    page.goto(BASE + "/learn", wait_until="domcontentloaded")
    page.wait_for_selector(".n-quiz", timeout=20000)
    page.locator(".n-quiz").scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    shot(page, "asks-card")
    page.locator(".n-quiz").click()
    page.wait_for_selector("[data-show]", timeout=5000)
    page.wait_for_timeout(400)
    shot(page, "asks-q")
    page.locator("[data-show]").click()
    page.wait_for_timeout(300)
    shot(page, "asks-a")
    check("the question is about the market and has its answer", "?" in page.locator(".n-ask h3").inner_text() and len(page.locator(".n-answer p").inner_text()) > 40 and "parents" not in page.locator(".n-ask").inner_text().lower(), page.locator(".n-ask").inner_text())
    check("Ask yourself: no script errors", not page.errors, page.errors)
    ctx.close()


def bell_after_failure(browser):
    print("\n-- the bell: a first read that failed is made up for, both looks")
    note = lambda i, title: {"id": "b%d" % i, "kind": "order_filled", "category": "orders", "title": title, "body": "Its text.", "url": "/stocks/TCS",
                             "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 600 * i)), "read_at": None}
    for look2 in (1, 0):
        look = "new look" if look2 else "old look"
        for how in ("online", "focus"):
            ctx = new_context(browser, BASE, 360, 740)
            ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); } catch (e) {}" % look2)
            up = []
            ctx.route(lambda u: "/rest/v1/notifications" in u, lambda r: json_route(r, [note(1, "Buy 3 TCS filled"), note(2, "Buy 1 ITC filled")]) if up else r.abort())
            page = ctx.new_page()
            page.errors = []
            page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
            page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
            page.wait_for_selector("#nav-bell", timeout=25000)
            page.wait_for_timeout(3000)
            check("%s, %s: no number while nothing could be read" % (look, how), page.locator(".nav-bell-n").count() == 0)
            if how == "online":
                ctx.set_offline(True)
                page.wait_for_timeout(300)
                up.append(1)
                ctx.set_offline(False)
            else:
                up.append(1)
                page.evaluate("window.dispatchEvent(new Event('focus'))")
            try:
                page.wait_for_selector(".nav-bell-n", timeout=10000)
            except Exception:
                pass
            got = page.locator(".nav-bell-n").all_inner_texts()
            check("%s, %s: the number comes without a reload" % (look, how), got == ["2"], got)
            if how == "online":
                page.locator("#nav-bell").click()
                page.wait_for_selector("text=Buy 3 TCS filled", timeout=10000)
                page.wait_for_timeout(500)
                shot(page, "bell-%d" % look2)
                check(look + ": and the list is there", page.locator("text=Buy 1 ITC filled").count() >= 1)
            check("%s, %s: no script errors" % (look, how), not page.errors, page.errors)
            ctx.unroute_all(behavior="ignoreErrors")
            ctx.close()


def logout_other_tab(browser):
    print("\n-- log out in one tab without internet: the other tab goes to the login page, both looks")
    for look2 in (1, 0):
        look = "new look" if look2 else "old look"
        for slow in (False, True):
            name = look + (", a line that hangs" if slow else ", no line")
            ctx = new_context(browser, BASE, 360, 740)
            ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); } catch (e) {}" % look2)
            a, b = ctx.new_page(), ctx.new_page()
            errors, held = [], []
            for p, where in ((a, "/settings"), (b, "/portfolio")):
                p.on("pageerror", lambda e: errors.append(str(e)[:200]))
                p.goto(BASE + where, wait_until="domcontentloaded")
                p.wait_for_function("(s) => s ? document.querySelector(s) : document.querySelector('#main').innerText.includes('HDFC')", arg="#logout-btn2" if p is a else "", timeout=25000)
            b.evaluate("import('/js/pages/login.js')")      # the page a real visit has in its store
            b.wait_for_timeout(1500)
            ctx.route(re.compile(r"uistub\.supabase\.test|/sb/|/api/"), lambda r: held.append(r) if slow else r.abort())
            a.bring_to_front()
            a.locator("#logout-btn2").click()
            a.wait_for_timeout(600)
            if a.locator(".choice-go, [data-choice=yes], #choice-ok").count():
                a.locator(".choice-go, [data-choice=yes], #choice-ok").first.click()
            try:
                b.wait_for_function("() => location.pathname === '/login'", timeout=25000)
            except Exception:
                pass
            b.wait_for_timeout(800)
            shot(b, "logout-other-%d-%d" % (look2, slow))
            at = b.evaluate("[location.pathname, !!document.querySelector('#l-handle'), !!localStorage.getItem('ss.sb.session.v1')]")
            check(name + ": the other tab is on the login page", at[0] == "/login" and at[1] and not at[2], at)
            check(name + ": nothing of the student is left on it", "Aarav" not in b.evaluate("document.body.innerText"))
            a.wait_for_timeout(500)
            check(name + ": the first tab is signed out too", a.evaluate("location.pathname") != "/settings", a.evaluate("location.pathname"))
            check(name + ": no script errors", not errors, errors)
            ctx.unroute_all(behavior="ignoreErrors")
            ctx.close()


def _google(browser, look2, w=360, h=740, has=None, **o):
    """Settings of a student whose account was made with Google. has: a list; its last entry is what the
    database says (True, False, None for an error, "wait" to hold the question). Returns page, waiting, log."""
    say, waiting, log = has if has is not None else [True], [], {"sent": []}

    def rpc(name, route):
        if name != "my_password_set":
            return False
        if say[-1] == "wait":
            waiting.append(route)
        elif say[-1] is None:
            json_route(route, {"message": "no"}, 500)
        else:
            json_route(route, say[-1])
        return True

    ctx = new_context(browser, BASE, w, h, on_rpc=rpc, log=log, user=ui_stub.GOOGLE, **o)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); } catch (e) {}" % look2)

    def auth(route):
        if route.request.method == "PUT":
            log["sent"].append(route.request.post_data)
        route.fallback()
    ctx.route(lambda u: "/auth/v1/user" in u, auth)
    page = ctx.new_page()
    page.errors = []
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    page.goto(BASE + "/settings", wait_until="domcontentloaded")
    page.wait_for_selector("[data-password]" if look2 else "#pw-box", timeout=25000)
    return page, waiting, log


ROW = """() => { const r = document.querySelector('[data-password]'), b = r.getBoundingClientRect();
  return { text: r.innerText.replace(/\\s+/g, ' ').trim(), ways: document.querySelector('[data-ways]').textContent,
           h: Math.round(b.height), below: Math.round(document.querySelector('#logout-btn2').getBoundingClientRect().top + scrollY),
           same: r === (window.__row ||= r) }; }"""


def _type_password(page, cur=None, new="greenmango77"):
    if cur:
        page.locator("#pw-cur").fill(cur)
    page.locator("#pw-new").fill(new)
    page.locator("#pw-new2").fill(new)
    page.locator("#pw-form button[type=submit]").click()


def google_password(browser):
    print("\n-- new look: the password of an account made with Google")
    say = ["wait"]
    page, waiting, log = _google(browser, 1, has=say)
    until(page, "() => /Checking/.test(document.querySelector('[data-password]').innerText)")
    page.locator("#account").scroll_into_view_if_needed()
    a = page.evaluate(ROW)
    shot(page, "set-new-checking")
    say.append(True)
    json_route(waiting.pop(), True)
    until(page, "() => /Change password/.test(document.querySelector('[data-password]').innerText)")
    b = page.evaluate(ROW)
    shot(page, "set-new-has")
    check("with a password the row turns from Checking to Change password", "Checking" in a["text"] and b["text"].startswith("Change password") and b["ways"] == "Google, or email and password", [a, b])
    check("it changes in place and nothing below it moves", b["same"] and a["h"] == b["h"] and a["below"] == b["below"], [a, b])
    page.locator("[data-password]").tap()
    page.wait_for_selector("#pw-cur", timeout=5000)
    page.wait_for_timeout(400)
    shot(page, "set-new-has-sheet")
    check("the database is asked once for the page", log["rpc"].count("my_password_set") == 1, log["rpc"])
    check("no script errors", not page.errors, page.errors)
    page.context.close()

    say = [None]
    page, waiting, log = _google(browser, 1, has=say)
    until(page, "() => /could not check/.test(document.querySelector('[data-password]').innerText)")
    a = page.evaluate(ROW)
    page.locator("#account").scroll_into_view_if_needed()
    shot(page, "set-new-no-answer")
    page.locator("[data-password]").tap()
    page.wait_for_timeout(1200)
    check("no answer again: the row says it and no form opens", "Tap to try again" in page.evaluate(ROW)["text"] and not page.locator("#pw-form").count(), page.evaluate(ROW))
    say.append(False)
    page.locator("[data-password]").tap()
    page.wait_for_selector("#pw-form", timeout=8000)
    page.wait_for_timeout(400)
    b = page.evaluate(ROW)
    shot(page, "set-new-first-sheet")
    check("an answer after the tap opens the form for a first password", not page.locator("#pw-cur").count() and b["text"].startswith("Set a password") and b["ways"] == "Google", b)
    check("the row stays the same one", a["same"] and b["same"], [a, b])
    _type_password(page)
    page.wait_for_function("() => !document.querySelector('#pw-form')", timeout=8000)
    until(page, "() => /Change password/.test(document.querySelector('[data-password]').innerText)")
    b = page.evaluate(ROW)
    page.wait_for_timeout(400)
    shot(page, "set-new-first-set")
    check("a first password is saved once and the row asks for a change from now on", len(log["sent"]) == 1 and b["same"] and b["ways"] == "Google, or email and password", [log["sent"], b])
    page.locator("[data-password]").tap()
    page.wait_for_selector("#pw-cur", timeout=5000)
    check("the next change asks for the current password", True)
    check("no script errors", not page.errors, page.errors)
    page.context.close()

    # Closed while the change is on its way: told in one line, no second sheet.
    say = [False]
    page, waiting, log = _google(browser, 1, has=say)
    until(page, "() => /Set a password/.test(document.querySelector('[data-password]').innerText)")
    page.locator("[data-password]").tap()
    page.wait_for_selector("#pw-form", timeout=8000)
    page.wait_for_timeout(400)
    say.append("wait")
    _type_password(page)
    page.wait_for_timeout(300)
    page.keyboard.press("Escape")
    page.wait_for_function("() => !document.querySelector('#pw-form')", timeout=5000)
    json_route(waiting.pop(), True)
    page.wait_for_selector("text=Your password was not changed", timeout=5000)
    page.wait_for_timeout(500)
    b = page.evaluate(ROW)
    shot(page, "set-new-closed")
    check("closed while saving: no sheet opens by itself and nothing was sent", not page.locator("#pw-form").count() and not log["sent"] and b["text"].startswith("Change password"), [log["sent"], b])
    check("no script errors", not page.errors, page.errors)
    page.context.close()


def google_password_old(browser):
    print("\n-- old look: the password of an account made with Google")
    say = ["wait"]
    page, waiting, log = _google(browser, 0, has=say)
    until(page, "() => /Checking/.test(document.querySelector('#pw-box').innerText)")
    page.wait_for_timeout(2000)      # the account itself comes late and draws the page once
    page.evaluate("document.querySelector('#pw-box').scrollIntoView({ block: 'center' })")
    shot(page, "set-old-checking")
    page.evaluate("window.__card = document.querySelector('#pw-box').parentElement")
    say.append(True)
    json_route(waiting.pop(), True)
    page.wait_for_selector("#pw-cur", timeout=8000)
    page.evaluate("document.querySelector('#pw-box').scrollIntoView({ block: 'center' })")
    shot(page, "set-old-has")
    gap = page.evaluate("""() => { const h = document.querySelector('#pw-box h3'), up = document.querySelector('#pw-box').previousElementSibling;
      return [Math.round(h.getBoundingClientRect().top - up.getBoundingClientRect().bottom), ...[...document.querySelectorAll('.st-h3')].map((x) => getComputedStyle(x).marginTop)]; }""")
    check("there is space above Change password", gap[0] >= 16, gap)
    check("only this part is drawn again", page.evaluate("document.contains(window.__card) && window.__card.contains(document.querySelector('#pw-cur'))"))
    check("no script errors", not page.errors, page.errors)
    page.context.close()

    say = [None]
    page, waiting, log = _google(browser, 0, 1366, 768, has=say)
    page.wait_for_selector("#pw-again", timeout=12000)
    page.evaluate("document.querySelector('#pw-box').scrollIntoView({ block: 'center' })")
    shot(page, "set-old-wide-no-answer")
    say.append(False)
    page.locator("#pw-again").click()
    page.wait_for_selector("#pw-form", timeout=8000)
    page.evaluate("document.querySelector('#pw-box').scrollIntoView({ block: 'center' })")
    shot(page, "set-old-wide-first")
    check("try again brings the form for a first password", not page.locator("#pw-cur").count() and "Set a password" in page.locator("#pw-box").inner_text())
    _type_password(page)
    page.wait_for_selector("#pw-cur", timeout=8000)
    check("a first password is saved and the current one is asked for from now on", len(log["sent"]) == 1 and "Password changed." in page.locator("#pw-msg").inner_text(), [log["sent"], page.locator("#pw-box").inner_text()])
    shot(page, "set-old-wide-set")
    check("no script errors", not page.errors, page.errors)
    page.context.close()

    say = [False]
    page, waiting, log = _google(browser, 0, has=say)
    page.wait_for_selector("#pw-form", timeout=12000)
    say.append("wait")
    _type_password(page)
    page.wait_for_timeout(300)
    page.evaluate("import('/js/router.js').then((m) => m.navigate('/learn'))")
    page.wait_for_function("() => !document.querySelector('#pw-box')", timeout=10000)
    json_route(waiting.pop(), True)
    page.wait_for_selector("text=Your password was not changed", timeout=5000)
    shot(page, "set-old-left")
    check("the page left while saving: one line says nothing was changed", not log["sent"] and not page.errors, [log["sent"], page.errors])
    page.context.close()


GRID = """() => { const g = document.querySelector('#stocks-grid-host'), box = document.querySelector('#stocks-search'), all = [...document.querySelectorAll('#stocks-grid-host [data-sym].stock-card')];
  return { rows: all.map((e) => e.dataset.sym), names: all.map((e) => e.innerText.split('\\n').slice(0, 3).join(' ')), q: box.value, focus: document.activeElement === box, same: box === (window.__box ||= box),
    at: [box.selectionStart, box.selectionEnd], text: g ? g.innerText.replace(/\\s+/g, ' ').trim().slice(0, 300) : '',
    said: document.querySelector('.ai-search-result-card, .m2-ai')?.innerText.replace(/\\s+/g, ' ') || '', wide: document.documentElement.scrollWidth - innerWidth }; }"""
PHONES = {"matches": ["DIXON", "KAYNES", "SYRMA"], "rationale": "These companies make phones or parts of phones."}


def _search(browser, look2, w=360, h=740, path="/stocks"):
    """Markets with Saathi's search answered here. page.wait: keeps the answers in page.held instead."""
    ctx = new_context(browser, BASE, w, h)
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%d'); } catch (e) {}" % look2)
    ctx.route(re.compile(r"/api/ai\?op=search-snapshot"), lambda r: r.continue_())
    page = ctx.new_page()
    page.errors, page.held, page.wait, page.asked = [], [], False, []

    def ask(route):
        page.asked.append(json.loads(route.request.post_data)["query"])
        page.held.append(route) if page.wait else json_route(route, PHONES)
    ctx.route(re.compile(r"/api/ai\?op=market-search"), ask)
    page.on("pageerror", lambda e: page.errors.append(str(e)[:200]))
    page.goto(BASE + path, wait_until="domcontentloaded")
    page.wait_for_selector("#stocks-search", timeout=45000)
    until(page, "async () => (await import('/js/data/universeLoader.js')).getAllInstruments().length > 15000 && (await import('/js/features/stockSearch.js')).searchSnapshotReady()", timeout=45000)
    page.wait_for_timeout(800)
    return page


def _write(page, words, enter=False):
    """Writes over what stands in the box, as a student does."""
    page.locator("#stocks-search").click()
    page.locator("#stocks-search").press("Control+a")
    page.keyboard.type(words, delay=45)
    page.wait_for_timeout(700)
    if enter:
        page.keyboard.press("Enter")
        page.wait_for_timeout(900)


def _ask(page):
    """Asks Saathi the way the screen offers it: the row under the box, or the button beside it."""
    row = page.locator(".ss-row", has_text="Ask Saathi")
    (row.first if row.count() and row.first.is_visible() else page.locator("#ask-saathi-btn")).click()


def search_over_answer(browser):
    print("\n-- Markets: other words typed over Saathi's answer, both looks")
    for look2, w, h in ((0, 360, 740), (1, 360, 740), (1, 1366, 768)):
        name = "%s look %d" % ("new" if look2 else "old", w)
        page = _search(browser, look2, w, h)
        _write(page, "companies that make phones")
        _ask(page)
        page.wait_for_function("() => document.querySelectorAll('#stocks-grid-host [data-sym]').length === 3", timeout=15000)
        a = page.evaluate(GRID)
        shot(page, "ask-%d-%d" % (look2, w))
        check(name + ": Saathi's three companies are the list", a["rows"] == PHONES["matches"] and "phones" in a["said"], a)
        page.evaluate("window.__box = document.querySelector('#stocks-search')")
        _write(page, "tata steel")
        b = page.evaluate(GRID)
        shot(page, "ask-over-%d-%d" % (look2, w))
        check(name + ": new words give a new list and the answer is gone", b["rows"][:1] == ["TATASTEEL"] and "DIXON" not in b["rows"] and not b["said"], [b["rows"][:4], b["said"]])
        check(name + ": the words are whole and the cursor stays at their end", b["q"] == "tata steel" and b["focus"] and b["at"] == [10, 10], [b["q"], b["focus"], b["at"]])
        check(name + ": " + ("the box is the same one, the keyboard stays up" if look2 else "nothing sticks out"), b["same"] if look2 else b["wide"] <= 0, b)
        # The same while the answer is still on its way.
        page.wait = True
        _write(page, "companies that make phones")
        _ask(page)
        page.wait_for_timeout(500)
        shot(page, "asking-%d-%d" % (look2, w))
        _write(page, "infosys")
        for r in page.held:
            try:
                json_route(r, PHONES)
            except Exception:
                pass       # the page has dropped the question already
        page.wait_for_timeout(700)
        c = page.evaluate(GRID)
        check(name + ": typed while he waits: a late answer changes nothing", c["rows"][:1] == ["INFY"] and "DIXON" not in c["rows"] and c["q"] == "infosys" and c["focus"] and c["at"] == [7, 7], c)
        check(name + ": and Ask Saathi can be tapped again", page.locator("#ask-saathi-btn").is_enabled() if page.locator("#ask-saathi-btn").count() else not look2)
        check(name + ": no script errors", not page.errors, page.errors)
        page.context.close()


def search_words(browser):
    print("\n-- Markets: what single words open, both looks")
    for look2, w, h in ((1, 360, 740), (0, 360, 740)):
        name = "new look" if look2 else "old look"
        page = _search(browser, look2, w, h)
        go = "(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }"
        _write(page, "companies that make phones")
        _ask(page)
        page.wait_for_function("() => document.querySelectorAll('#stocks-grid-host [data-sym]').length === 3", timeout=15000)
        page.evaluate(go, "/stocks/TCS")
        page.wait_for_function("() => location.pathname === '/stocks/TCS'")
        page.wait_for_timeout(1500)
        page.evaluate(go, "/stocks?q=under%20500")
        page.wait_for_selector("#stocks-grid-host [data-sym]", timeout=20000)
        page.wait_for_timeout(1500)
        a = page.evaluate(GRID)
        shot(page, "under500-%d" % look2)
        prices = page.evaluate("() => [...document.querySelectorAll('#stocks-grid-host .stock-price')].map((e) => e.textContent.trim()).filter(Boolean)")
        check(name + ": a link with other words drops the old answer", not a["said"] and a["q"] == "under 500" and len(a["rows"]) > 20, [a["said"], a["q"], len(a["rows"])])
        check(name + ": all are under 500, with two decimals", len(prices) >= 4 and all(re.fullmatch(r"₹\d{1,3}\.\d\d", p) for p in prices), prices[:8])
        _write(page, "रिलायंस")
        b = page.evaluate(GRID)
        shot(page, "hindi-%d" % look2)
        check(name + ": a Hindi word shows no list and says how to write it", not b["rows"] and "English" in b["text"], [b["rows"][:3], b["text"]])

        for words, want in (("uti nifty 50", "list"), ("oil", None), ("pharma etf", "list"), ("infosys limited", "INFY")):
            # One after the other on the same page: each gets its own tab back.
            n = len(page.asked)
            _write(page, words, enter=True)
            at = unquote(page.evaluate("location.pathname"))
            s = page.evaluate(GRID) if at == "/stocks" else {"rows": [], "names": []}
            print("    ", words, "->", at, s["names"][:4], len(s["rows"]), "asked" if len(page.asked) > n else "")
            if look2:
                shot(page, "enter-" + words.replace(" ", "-"))
            if words == "uti nifty 50":
                check(name + ": Enter on uti nifty 50 is the UTI fund, not Maruti", "MARUTI" not in at and (at.startswith("/stocks/MF_") or (len(s["rows"]) >= 2 and "UTI Nifty 50" in s["names"][0])), [at, s["names"][:3]])
            elif words == "oil":
                check(name + ": Enter on oil lists the industry with Oil India first", s["rows"][:1] == ["OIL"] and len(s["rows"]) > 10, [at, s["names"][:3]])
                top = page.evaluate("document.querySelector('#stocks-grid-host').getBoundingClientRect().top - document.querySelector('#nav-root').getBoundingClientRect().bottom")
                check(name + ": the list stands below the top bar, not under it", top >= 0, top)
            elif words == "pharma etf":
                check(name + ": Enter on pharma etf lists the ETFs", len(s["rows"]) >= 2 and "PHARMABEES" in s["rows"], [at, s["rows"][:5]])
            else:
                check(name + ": Enter on infosys limited opens Infosys", at == "/stocks/INFY", at)
            check(name + ": " + words + " asks no AI", len(page.asked) == n, page.asked)
        check(name + ": no script errors", not page.errors, page.errors)
        page.context.close()


def search_chips(browser):
    print("\n-- Markets: a chip taken off, and the links of the index pages, both looks")
    for look2 in (1, 0):
        name = "new look" if look2 else "old look"
        page = _search(browser, look2)
        _write(page, "top 10 gainers")
        a = page.evaluate(GRID)
        page.keyboard.press("Enter")
        page.wait_for_timeout(1200)
        chips = page.locator("#stocks-grid-host [data-ss-chip]")
        words = chips.all_inner_texts()
        shot(page, "chips-%d" % look2)
        check(name + ": top 10 gainers shows its words as chips", len(words) >= 1 and len(a["rows"]) >= 1, [words, a["text"]])
        chips.first.click()
        page.wait_for_timeout(700)
        b = page.evaluate(GRID)
        shot(page, "chip-off-%d" % look2)
        print("    ", words, "->", repr(b["q"]), page.locator("#stocks-grid-host [data-ss-chip]").all_inner_texts(), b["text"][:120])
        # Nothing is left of these words: the plain page, not a list for "top 10".
        check(name + ": the chip taken off leaves no odd words behind", b["q"] == "" and (b["rows"] or page.locator("#m2-explore .m2-card").count() >= 6), [b["q"], b["text"]])
        for q, want in (("nifty midcap 150", "Midcap 150"), ("nifty 100 quality 30", "Quality 30")):
            page.goto(BASE + "/stocks?q=" + q.replace(" ", "%20"), wait_until="domcontentloaded")
            page.wait_for_selector('[data-ss-kind="MF"]', timeout=45000)
            page.wait_for_timeout(800)
            a = page.evaluate(GRID)
            shot(page, "idx-tab-%s-%d" % (q.replace(" ", "-"), look2))
            check(name + ": " + q + " says it is an index and where its ETFs and funds are", "is an index, not a stock" in a["text"] and re.search(r"See \d+ ETFs? for", a["text"]) and re.search(r"See the mutual funds", a["text"]), a["text"])
            page.locator('[data-ss-kind="MF"]').click()
            page.wait_for_timeout(1500)
            c = page.evaluate(GRID)
            shot(page, "idx-%s-%d" % (q.replace(" ", "-"), look2))
            print("    ", q, "->", c["names"][:4], len(c["rows"]))
            check(name + ": /stocks?q=" + q + " finds the funds of that index", len(c["rows"]) >= 2 and want.lower() in " ".join(c["names"][:3]).lower(), [c["names"][:4], c["text"][:160]])
        check(name + ": no script errors", not page.errors, page.errors)
        page.context.close()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    srv = start_server(ROOT, PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            only = set(sys.argv[2:])
            for part in (quantity_box, order_button, late_name, refresh_button, no_cash, cancel_button, order_paths, price_steps, new_look,
                         new_look_portfolio, pages_twice, no_internet_page, first_questions, wrong_password, reset_link, order_troubles, wide_sale, chart_arrives, back_rules, back_boxes, back_rare, back_old_look, back_new_look, back_pins, back_chat, back_holds, first_moment, signed_in_start, picks_pages, markets_again, leaving, leaving_orders, slash_tools, snow_and_boxes, new_look_markets, top_gainers, new_look_logos, new_look_fund, fund_rules, fund_chart_missing, fund_list_again, new_look_trades, new_look_news, news_about, new_look_settings, new_look_report, report_weeks, new_look_more, new_look_home_wait, new_look_big_chart, new_look_guides, share_and_records, deleted_chat_link, new_look_foot, new_look_search, new_look_pins, google_password, google_password_old, watch_gone_old, watch_gone_new, explore_gone_fund, watchlist_late, search_over_answer, search_words, search_chips, news_once, crash_replays, changed_guides, bell_after_failure, logout_other_tab):
                if not only or part.__name__ in only:
                    # A part that stops in the middle counts as a fault; the others still run.
                    try:
                        part(browser)
                    except Exception as e:
                        at = [f.lineno for f in traceback.extract_tb(e.__traceback__) if f.filename.endswith("test-stock-taps.py")]
                        check("%s stopped" % part.__name__, False, "line %s: %s" % (at, str(e)[:300]))
                        for left in browser.contexts:
                            left.close()
            browser.close()
    finally:
        srv.terminate()
    print("\n%s" % ("ALL PASSED" if not fails else "FAILED: " + "; ".join(fails)))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
