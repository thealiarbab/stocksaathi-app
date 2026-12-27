"""The morning of a split on the page, both looks: Home, the figure in the menu,
More, the stock page and what Saathi is told. On that morning the server has the
new number of shares while the newest price is still yesterday's, and a page left
open has it the other way round. The total is right or it says that the price is
on its way; a wrong one never stands on the page, not for a moment.

HDFCBANK splits 1 to 2 in here, on 28 December 2026, under a clock of our own.
Every price comes from this file.

Run (about 60 s), with the Playwright that scripts/smoke.cmd uses:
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
    print(("ok   " if ok else "FAIL ") + name + ("" if ok or detail == "" else "  (%s)" % str(detail)[:400]), flush=True)
    if not ok:
        fails.append(name)


class Day:
    """The server: split() changes the holding, first_trade() brings the first new price."""

    def __init__(self, browser, look, start, w=360, h=668, light=False):
        self.has_split, self.traded = False, None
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
        new = self.traded and sym == "HDFCBANK"
        px = PX[sym] / 2 if new else PX[sym]
        ts = self.traded if self.traded else at(24, 15, 30)
        return {"price": px, "prev_close": px, "change_pct": 0, "ts_ms": ms(ts), "source": "yahoo"}

    def api(self, route, request):
        u = urlparse(request.url)
        if u.path.startswith("/api/config"):
            return route.fallback()
        if u.path.startswith("/api/live-quote") or u.path.startswith("/api/quotes"):
            syms = parse_qs(u.query).get("symbols", [""])[0].split(",")
            return json_route(route, {"ok": True, "quotes": {s: self.quote(s) for s in syms if s in PX}, "failed": []})
        if u.path.startswith("/api/quote") and parse_qs(u.query).get("symbol", [""])[0] in PX:
            return json_route(route, {"ok": True, **self.quote(parse_qs(u.query)["symbol"][0])})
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


def never_wrong(d, name):
    seen = d.page.evaluate("__totals")
    check(name + ": no wrong total, not for a moment", not [t for t in seen if NEW_X_OLD in t or OLD_X_NEW in t or "1.10" in t or "1.11" in t or "94,5" in t], seen)
    check(name + ": no error on the page", not d.errors, d.errors[:2])


def morning(browser, look):
    name = "opened before the first price, look %d" % look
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
    never_wrong(d, name)
    d.ctx.close()


def sale(browser, look):
    """In the minute before the open an order can already be queued: new shares, yesterday's price."""
    if look == 1:
        return            # the old look names no profit before a sale
    name = "a sale at 9:14, look %d" % look
    d = Day(browser, look, at(28, 9, 14, 8))
    d.split(at(28, 9, 14, 4))
    d.page.goto(BASE + "/stocks/HDFCBANK", wait_until="domcontentloaded")
    d.page.wait_for_selector('.s2 [data-open-side="SELL"]', timeout=20000)
    d.page.wait_for_function("import('/js/state.js').then((m) => m.getState().holdings.HDFCBANK?.qty === 24)", timeout=15000)
    d.page.locator('.s2 [data-open-side="SELL"]').first.click()
    d.page.wait_for_selector("#o2")
    d.page.wait_for_timeout(600)
    d.page.locator('[data-o2-type="LIMIT"]').click()
    d.page.locator(".o2-next").click()
    try:
        d.page.wait_for_function("document.querySelector('#o2')?.dataset.step === '2'", timeout=10000)
    except Exception:
        pass
    said = d.page.evaluate("document.querySelector('#o2')?.dataset.step === '2' ? document.querySelector('.o2-said').textContent : 'not there: ' + document.querySelector('#o2')?.innerText")
    check(name + ": it names no profit that is not there", "You keep 23 shares." in said and "Profit" not in said and "Loss" not in said, said)
    check(name + ": no error on the page", not d.errors, d.errors[:2])
    d.ctx.close()


def left_open(browser, look):
    name = "page open since before, look %d" % look
    d = Day(browser, look, at(28, 9, 5))
    d.page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    check(name + ": before the change all is as always", d.wait_total(RIGHT), d.total())
    d.split(at(28, 9, 14, 4))
    d.traded = at(28, 9, 15, 10)
    d.page.clock.fast_forward(630000)          # 9:15:30
    d.page.wait_for_timeout(1500)
    d.page.clock.fast_forward(20000)
    check(name + ": the shares are read again, the total is right", d.wait_total(RIGHT), d.total())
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
                for part in (morning, sale, left_open, other_day):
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
