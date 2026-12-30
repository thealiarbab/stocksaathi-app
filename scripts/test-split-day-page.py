"""The morning of a split on the page, both looks: Home, the figure in the menu,
More, the stock page, an order and what Saathi is told. From 09:13 until the first
trade the price is the last close divided by the split, as the server sends it. The
server changes the number of shares at 09:14, and a page left open reads them again.
The total is right all the way; a wrong one never stands on the page, not for a
moment. Only with no close known at all does it say that the price is on its way.

HDFCBANK splits 1 to 2 in here, on 28 December 2026, under a clock of our own.
Every price comes from this file.

Run (about 90 s), with the Playwright that scripts/smoke.cmd uses:
  python scripts/test-split-day-page.py
"""
import datetime
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ui_stub  # noqa: E402
from ui_stub import json_route  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("SPLIT_PORT", "7425"))
BASE = "http://127.0.0.1:%d" % PORT
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
at = lambda d, h, m, s=0: datetime.datetime(2026, 12, d, h, m, s, tzinfo=IST)
ms = lambda t: int(t.timestamp() * 1000)
PX = {"RELIANCE": 1300, "HDFCBANK": 900, "BHARTIARTL": 2000, "ICICIBANK": 1600}
RIGHT, NEW_X_OLD, OLD_X_NEW = "99,980", "1,10,780", "94,580"
WAY = "Price on its way"
SHOTS = os.environ.get("SPLIT_SHOTS")
fails = []
# Every total the page ever shows.
WATCH = """(() => { window.__totals = []; const look = () => { for (const e of document.querySelectorAll('.pf-value, .p2-total .big, [data-pf-value]')) {
    const t = (e.getAttribute('aria-label') || e.textContent).trim(); if (t && __totals[__totals.length - 1] !== t) __totals.push(t); } };
  new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true, attributes: true }); })();"""


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok or detail == "" else "  (%s)" % str(detail)[:400].encode("ascii", "backslashreplace").decode()), flush=True)
    if not ok:
        fails.append(name)


class Day:
    """The server. size: how it sends HDFCBANK before the first trade: "old", "new" (the
    divided close, marked) or "unknown" (no close known). split() changes the holding,
    traded is the time of the first trade."""

    def __init__(self, browser, look, start, w=360, h=668, light=False):
        self.has_split, self.traded, self.size = False, None, "old"
        self.rows = ui_stub.tables()
        self.ctx = ui_stub.new_context(browser, BASE, w, h, light=light)
        self.ctx.add_init_script("localStorage.setItem('ss.ui2', '%d');" % (look - 1))
        self.ctx.add_init_script(WATCH)
        self.ctx.route(re.compile(r"/rest/v1/holdings"), lambda r, _q: json_route(r, self.rows["holdings"]))
        self.ctx.route("**/api/**", self.api)
        self.ctx.route("**/js/data/shareEvents.js*", self.events)
        self.ctx.route("**/js/coach/agent.js*", self.agent)
        self.page = self.ctx.new_page()
        self.errors = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.clock.install(time=start)

    def events(self, route, request):
        text = (ROOT / "js/data/shareEvents.js").read_text(encoding="utf-8")
        route.fulfill(status=200, content_type="text/javascript", body=text.replace("export const SHARE_EVENTS = {", 'export const SHARE_EVENTS = {\n  "HDFCBANK": [["2026-12-28", 2]],', 1))

    def agent(self, route, request):
        # The lookups Saathi can make, reachable from here.
        text = (ROOT / "js/coach/agent.js").read_text(encoding="utf-8")
        route.fulfill(status=200, content_type="text/javascript", body=text + "\nexport { EXECUTORS as lookups };\n")

    def looked_up(self, name):
        return self.page.evaluate("(n) => import('/js/coach/agent.js').then((m) => m.lookups[n]({}))", name)

    def split(self, when):
        h = next(x for x in self.rows["holdings"] if x["symbol"] == "HDFCBANK")
        h.update(qty=24, avg_cost_paise=42560, updated_at=when.astimezone(datetime.timezone.utc).isoformat())
        self.has_split = True

    def quote(self, sym):
        mine = sym == "HDFCBANK"
        new = mine and (self.traded or self.size == "new")
        px = PX[sym] / 2 if new else PX[sym]
        ts = self.traded if self.traded else at(24, 15, 30)
        q = {"price": px, "prev_close": px, "change_pct": 0, "ts_ms": ms(ts), "source": "yahoo"}
        if new:
            q.update(size_day="2026-12-28", split_done=self.has_split, source="yahoo" if self.traded else "nse_eod")
        return q

    def history(self):
        """Daily prices that end before the split, for the old share."""
        days = [datetime.datetime(2026, 12, 1, 9, 15, tzinfo=IST) + datetime.timedelta(days=i) for i in range(24)]
        bars = [{"t": ms(d), "o": 90000, "h": 90500, "l": 89500, "c": 90000, "v": 1000} for d in days if d.weekday() < 5]
        return {"ok": True, "ohlc": bars, "host": "test"}

    def api(self, route, request):
        u = urlparse(request.url)
        if u.path.startswith("/api/config"):
            return route.fallback()
        if u.path.startswith("/api/live-quote") or u.path.startswith("/api/quotes"):
            syms = parse_qs(u.query).get("symbols", [""])[0].split(",")
            return json_route(route, {"ok": True, "quotes": {s: self.quote(s) for s in syms if s in PX}, "failed": []})
        if u.path.startswith("/api/quote") and parse_qs(u.query).get("symbol", [""])[0] in PX:
            return json_route(route, {"ok": True, **self.quote(parse_qs(u.query)["symbol"][0])})
        if u.path.startswith("/api/fundamentals"):
            return json_route(route, {"ok": True, "symbol": "HDFCBANK", "fifty_two_week_low": 700, "fifty_two_week_high": 1100, "eps": 45, "pe_ratio": 20, "pb_ratio": 2, "market_cap": 9e12})
        if u.path.startswith("/api/history") and parse_qs(u.query).get("symbol", [""])[0].startswith("HDFCBANK"):
            return json_route(route, self.history())
        return route.fulfill(status=503, content_type="application/json", body="{}")

    def total(self):
        return self.page.evaluate("(() => { const e = document.querySelector('.pf-value, .p2-total .big'); return e ? (e.getAttribute('aria-label') || e.textContent).trim() : ''; })()")

    def wait_total(self, want):
        try:
            self.page.wait_for_function("(w) => { const e = document.querySelector('.pf-value, .p2-total .big'); return e && (e.getAttribute('aria-label') || e.textContent).includes(w); }", arg=want, timeout=15000)
        except Exception:
            pass
        return want in self.total()

    def go(self, path):
        self.page.evaluate("(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }", path)
        self.page.wait_for_timeout(1200)


def never_wrong(d, name, words=False):
    seen = d.page.evaluate("__totals")
    if not words:
        check(name + ": and never the words", not [t for t in seen if WAY in t], seen)
    check(name + ": no wrong total, not for a moment", not [t for t in seen if NEW_X_OLD in t or OLD_X_NEW in t or "1.10" in t or "1.11" in t or "94,5" in t], seen)
    check(name + ": no error on the page", not d.errors, d.errors[:2])


def morning(browser, look):
    name = "opened before the first price, look %d" % look
    d = Day(browser, look, at(28, 9, 15, 20))
    d.split(at(28, 9, 14, 4))
    d.size = "new"
    d.page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    check(name + ": the total is right at once", d.wait_total(RIGHT), d.total())
    d.page.wait_for_timeout(2000)
    menu = d.page.evaluate("[...document.querySelectorAll('[data-pf-value]')].map((e) => e.textContent.trim())")
    check(name + ": the menu says the same", bool(menu) and all(RIGHT in t for t in menu), menu)
    if SHOTS:
        d.page.screenshot(path=str(Path(SHOTS) / ("split-look%d.png" % look)))
    pf = d.looked_up("get_user_portfolio")
    held = next(h for h in pf["holdings"] if h["symbol"] == "HDFCBANK")
    check(name + ": Saathi has price, worth and no move", pf["total_value_inr"] == 99980 and held["qty"] == 24 and held["current_price_inr"] == 450 and held["value_inr"] == 10800 and not held.get("day_change_pct"), [pf["total_value_inr"], held])
    d.ctx.route("**/rpc/coach_screen_stocks_v3", lambda r, _q: json_route(r, {"ok": True, "results": [
        {"symbol": "HDFCBANK", "price_inr": 900, "change_pct": 3.5}, {"symbol": "RELIANCE", "price_inr": 1300, "change_pct": 1.5}]}))
    d.ctx.route("**/rpc/coach_market_movers", lambda r, _q: json_route(r, {"ok": True, "session": "2026-12-24", "results": [
        {"symbol": "HDFCBANK", "close_inr": 900, "prev_close_inr": 870, "change_pct": 3.45}, {"symbol": "RELIANCE", "close_inr": 1300, "prev_close_inr": 1280, "change_pct": 1.56}]}))
    screen = [(x["price_inr"], x["change_pct"]) for x in d.looked_up("screen_stocks")["results"]]
    movers = [(x["close_inr"], x["prev_close_inr"], x["change_pct"]) for x in d.looked_up("get_market_movers")["results"]]
    check(name + ": Saathi's lists have the same price", screen == [(450, 0), (1300, 0)]   # the move every page shows now, not the stored one
           and movers == [(450, 435, 3.45), (1300, 1280, 1.56)], [screen, movers])
    closes = d.page.evaluate("import('/js/data/marketData.js').then((m) => m.getHistory('HDFCBANK', '1mo', '1d')).then((h) => [...new Set(h.ohlc.map((k) => k.c))])")
    check(name + ": the line ends at that price, with no jump", closes == [45000], closes)
    d.go("/stocks/HDFCBANK")
    d.page.wait_for_function("document.querySelector('#main').innerText.replace(/\\s/g, '').includes('450.00')", timeout=15000)
    text = d.page.evaluate("document.querySelector('#main').innerText")
    check(name + ": the stock page has it too", "900.00" not in text and WAY not in text and "-50" not in text, text[:500])
    try:
        d.page.wait_for_function("document.querySelector('#main').innerText.includes('550.00')", timeout=8000)
    except Exception:
        pass
    text = d.page.evaluate("document.querySelector('#main').textContent")
    check(name + ": the 52 weeks and the profit per share are for the new share", all(x in text for x in ("350.00", "550.00", "22.50")) and "1,100.00" not in text and "700.00" not in text, [x for x in ("350.00", "550.00", "22.50", "1,100.00", "700.00") if x in text])
    if look == 2:
        pos = d.page.locator(".s2-sec[aria-label='Your position']").inner_text()
        check(name + ": with the worth of 24 shares", "10,800.00" in pos and "24" in pos, pos)
    d.go("/portfolio")
    d.traded = at(28, 9, 16, 30)
    d.page.clock.fast_forward(75000)
    d.page.wait_for_timeout(1500)
    check(name + ": and stays right with the first trade", d.wait_total(RIGHT), d.total())
    never_wrong(d, name)
    d.ctx.close()


def nobody_knows(browser, look):
    name = "no close known, look %d" % look
    d = Day(browser, look, at(28, 9, 15, 20))
    d.split(at(28, 9, 14, 4))
    d.page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    check(name + ": the price is on its way", d.wait_total(WAY), d.total())
    d.page.wait_for_timeout(2500)
    text = d.page.evaluate("document.querySelector('#main').innerText")
    check(name + ": it says which share, and why", "HDFCBANK: the number of shares has changed. Your total comes with its first new price." in text and "since start" not in text and "since you started" not in text, text[:300])
    menu = d.page.evaluate("[...document.querySelectorAll('[data-pf-value]')].map((e) => e.textContent.trim())")
    check(name + ": the menu says the same", bool(menu) and all(t == WAY for t in menu), menu)
    if SHOTS:
        d.page.screenshot(path=str(Path(SHOTS) / ("split-look%d.png" % look)))
    told = d.page.evaluate("import('/js/coach/dossier.js').then((m) => (m.buildDossier || m.buildUserDossier || Object.values(m).find((f) => typeof f === 'function' && /dossier/i.test(f.name)))()).then((x) => typeof x === 'string' ? x : JSON.stringify(x))")
    check(name + ": Saathi gets no total", "NOT KNOWN YET" in told and "1,10,780" not in told and "TOTAL ₹" not in told, told[:600])
    d.page.evaluate("localStorage.setItem('ss.nifty50.v1', JSON.stringify({ from: '2026-09-01', day: '2026-12-28', rows: [['2026-09-28', 24000], ['2026-10-06', 24100], ['2026-10-21', 24200], ['2026-11-03', 24300], ['2026-11-17', 24400], ['2026-12-24', 24500]] }))")
    pf, pl = d.looked_up("get_user_portfolio"), d.looked_up("get_profit_and_loss")
    held = next(h for h in pf["holdings"] if h["symbol"] == "HDFCBANK")
    check(name + ": Saathi's lookup has no price, worth or profit for it", pf["total_value_inr"] is None and held["qty"] == 24 and not [k for k in held if k in ("current_price_inr", "value_inr", "pl_pct", "day_change_pct", "share_of_holdings_pct")], held)
    check(name + ": nor a sum over all holdings, nor a card of them", "holdings_summary" not in pf and "how_to_show" not in pf, list(pf))
    check(name + ": nor a profit beside the Nifty's", not [k for k in pl if k in ("against_nifty_50", "yearly_return_xirr_pct")] and pl["paper_profit_on_holdings_inr"] is None, pl)
    if look == 2:
        bar = d.page.evaluate("document.querySelector('[data-nav-sub]')?.textContent || ''")
        check(name + ": the bar at the top has no total either", WAY in bar and "\u20b9" not in bar, bar)
        d.go("/portfolio?view=more")
        more = d.page.evaluate("document.querySelector('#main [data-pf-value]')?.textContent || document.querySelector('#main').innerText.slice(0, 200)")
        check(name + ": More says it too", WAY in more, more)
        d.go("/stocks/HDFCBANK")
        d.page.wait_for_selector(".s2-sec[aria-label='Your position']", timeout=15000)
        pos = d.page.locator(".s2-sec[aria-label='Your position']").inner_text()
        check(name + ": the stock page too", pos.count(WAY) == 2 and "24" in pos, pos)
        d.go("/portfolio")
    d.traded = at(28, 9, 16, 30)
    d.page.clock.fast_forward(75000)
    check(name + ": with the first new price the total is right", d.wait_total(RIGHT), d.total())
    pf, pl = d.looked_up("get_user_portfolio"), d.looked_up("get_profit_and_loss")
    check(name + ": and Saathi has it all again", pf["total_value_inr"] == 99980 and "holdings_summary" in pf and "against_nifty_50" in pl, [pf["total_value_inr"], list(pf), list(pl)])
    d.page.wait_for_timeout(500)
    never_wrong(d, name, words=True)
    d.ctx.close()


def sale(browser, look):
    """In the minute before the open an order can already be queued."""
    if look == 1:
        return            # the old look names no profit before a sale
    name = "a sale at 9:14, look %d" % look
    d = Day(browser, look, at(28, 9, 14, 8))
    d.split(at(28, 9, 14, 4))
    d.size = "new"
    open_order(d, "SELL")
    d.page.wait_for_function("import('/js/state.js').then((m) => m.getState().holdings.HDFCBANK?.qty === 24)", timeout=15000)
    said = to_check(d)
    check(name + ": profit in one share size", "You keep 23 shares." in said and "Profit on these: \u20b924.40." in said, said)
    check(name + ": no error on the page", not d.errors, d.errors[:2])
    d.ctx.close()


def open_order(d, side):
    d.page.goto(BASE + "/stocks/HDFCBANK", wait_until="domcontentloaded")
    d.page.wait_for_selector('.s2 [data-open-side="%s"]' % side, timeout=20000)
    d.page.locator('.s2 [data-open-side="%s"]' % side).first.click()
    d.page.wait_for_selector("#o2")
    d.page.wait_for_timeout(600)


def to_check(d):
    """My price, then on to the second step: what Saathi says there."""
    d.page.locator('[data-o2-type="LIMIT"]').click()
    d.page.locator(".o2-next").click()
    try:
        d.page.wait_for_function("document.querySelector('#o2')?.dataset.step === '2'", timeout=8000)
    except Exception:
        pass
    return d.page.evaluate("document.querySelector('#o2')?.dataset.step === '2' ? document.querySelector('.o2-said').textContent : 'not there: ' + document.body.innerText")


def order(browser, look):
    """The buy page open since 09:05: new price at 09:13, and no order until the server is done."""
    if look == 1:
        return            # the same check stands before every order of both looks (test-split-day.mjs)
    name = "an order over the change, look %d" % look
    d = Day(browser, look, at(28, 9, 5))
    open_order(d, "BUY")
    cost = lambda: d.page.locator(".o2-cost").inner_text().replace("\u00a0", " ")
    most = lambda: (d.page.locator('[data-o2-pct="100"]').click(), d.page.wait_for_timeout(300), int(d.page.locator(".o2-n").inner_text().replace(",", "")))[2]
    check(name + ": before it all is in the old share", "1,080.00 set aside" in cost(), cost())
    before = most()
    d.size = "new"
    d.page.clock.fast_forward(490000)          # 9:13:10
    d.page.wait_for_timeout(1500)
    d.page.clock.fast_forward(5000)
    d.page.wait_for_timeout(1000)
    after = most()
    check(name + ": Max is twice as many shares", before > 0 and after in (before * 2, before * 2 + 1), [before, after, cost()])
    d.page.locator('[data-o2-key="5"]').click()
    said = to_check(d)
    check(name + ": it waits while the shares change", "The number of shares of HDFCBANK is changing right now. Try again in a minute." in said, said[-400:])
    d.page.clock.fast_forward(max(0, ms(at(28, 9, 14, 6)) - d.page.evaluate("Date.now()")))
    d.split(at(28, 9, 14, 4))
    for _ in range(2):
        d.page.clock.fast_forward(11000)
        d.page.wait_for_timeout(1500)
    said = to_check(d)
    check(name + ": and goes on when they have", "of your money" in said, said[-400:])
    check(name + ": no error on the page", not d.errors, d.errors[:2])
    d.ctx.close()


def left_open(browser, look):
    name = "page open since before, look %d" % look
    d = Day(browser, look, at(28, 9, 5))
    d.page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    check(name + ": before the change all is as always", d.wait_total(RIGHT), d.total())
    d.size = "new"
    for minute, s, what in ((13, 10, "at 09:13"), (14, 20, "at 09:14"), (15, 0, "at the open"), (15, 30, "with the first trade")):
        if minute == 14:
            d.split(at(28, 9, 14, 4))
        if s == 30:
            d.traded = at(28, 9, 15, 10)
        now = d.page.evaluate("Date.now()")
        d.page.clock.fast_forward(max(0, ms(at(28, 9, minute, s)) - now))
        d.page.wait_for_timeout(1500)
        check(name + ": the total is right " + what, d.wait_total(RIGHT), d.total())
    d.page.clock.fast_forward(20000)
    d.page.wait_for_timeout(1500)
    qty = d.page.evaluate("import('/js/state.js').then((m) => m.getState().holdings.HDFCBANK.qty)")
    check(name + ": 24 shares now", qty == 24, qty)
    never_wrong(d, name)
    d.ctx.close()


def other_day(browser, look):
    name = "another day, look %d" % look
    d = Day(browser, look, at(24, 18, 0))
    d.page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    check(name + ": nothing is held up", d.wait_total(RIGHT) and WAY not in json.dumps(d.page.evaluate("__totals")), d.total())
    d.ctx.close()


def main():
    srv = ui_stub.start_server(ROOT, PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for look in [int(x) for x in os.environ.get("SPLIT_LOOKS", "12")]:
                for part in (morning, nobody_knows, sale, order, left_open, other_day):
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
