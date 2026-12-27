"""The last minutes of the day chart on the page, both looks. A page that was in
the background from 14:00 to the evening asks once for each share when it is
looked at again, and one that stayed open asks once some minutes after the close.
Not again when it worked, and a load that fails leaves the line that was there.

Thursday 24 December 2026, under a clock of our own. Every price comes from here.

Run (about 100 s), with the Playwright that scripts/smoke.cmd uses:
  python scripts/test-day-end-page.py [part of a name]
"""
import datetime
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
PORT = int(os.environ.get("DAYEND_PORT", "7426"))
BASE = "http://127.0.0.1:%d" % PORT
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
at = lambda h, m, s=0, d=24: datetime.datetime(2026, 12, d, h, m, s, tzinfo=IST)
ms = lambda t: int(t.timestamp() * 1000)
PX = {"RELIANCE": 1300, "HDFCBANK": 900, "BHARTIARTL": 2000, "ICICIBANK": 1600}
SHOTS = os.environ.get("DAYEND_SHOTS")
ONLY = sys.argv[1] if len(sys.argv) > 1 else ""
fails = []
# What is drawn: the points of the canvas charts, or how long the drawn line is (old look).
DRAWN = r"""() => { if (window.__big && document.querySelector('[data-big]')) return __big().length;
  if (document.querySelector('.vc canvas')) return (window.__pts || []).length;
  const host = document.querySelector('#stock-chart-host, #pf-chart-host'); if (!host) return 0;
  return Math.max(0, ...[...host.querySelectorAll('path')].map((p) => ((p.getAttribute('d') || '').match(/[\d.]+/g) || []).length / 2)); }"""


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok or detail == "" else "  (%s)" % str(detail)[:400]), flush=True)
    if not ok:
        fails.append(name)


class Day:
    def __init__(self, browser, look, start):
        self.now, self.asked, self.broken, self.empty_1d, self.errors = start, [], False, False, []
        self.ctx = ui_stub.new_context(browser, BASE, 360, 740)
        self.ctx.add_init_script("localStorage.setItem('ss.ui2', '%d');" % (look - 1))
        # The worker is off in here; the page asks its registration for news in the evening.
        self.ctx.add_init_script("if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.resolve({ update: () => Promise.resolve(), addEventListener() {} });")
        self.ctx.route("**/api/**", self.api)
        self.ctx.route("**/js/components/valueChart.js*", lambda r: self.probe(r, "js/components/valueChart.js", "  function measure() {", " window.__pts = o.pts.map((p) => p.t);"))
        self.ctx.route("**/js/pages/stock/bigChart.js*", lambda r: self.probe(r, "js/pages/stock/bigChart.js", "  const count = () =>", " window.__big = () => (bars ? bars.map((b) => b.t) : [...data.t]);", before=True))
        self.page = self.ctx.new_page()
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.clock.install(time=start)

    def probe(self, route, path, mark, more, before=False):
        text = (ROOT / path).read_text(encoding="utf-8")
        assert text.count(mark) == 1, path
        route.fulfill(status=200, content_type="text/javascript", body=text.replace(mark, more + mark if before else mark + more))

    def bars(self, sym, rng, step):
        out = []
        for d in ([23, 24] if rng == "5d" else [24]):
            t = at(9, 15, d=d)
            while t < at(15, 30, d=d) and t <= self.now:
                m = (t - at(9, 15, d=d)).seconds // 60
                c = int(PX[sym] * 100 * (1 + (m % 17) / 4000 + (0.03 if 345 <= m < 355 else 0)))
                out.append({"t": ms(t), "o": c, "h": c + 50, "l": c - 50, "c": c, "v": 1000})
                t += datetime.timedelta(minutes=step)
        return out

    def api(self, route, request):
        u = urlparse(request.url)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path.startswith("/api/config"):
            return route.fallback()
        if u.path.startswith("/api/history"):
            sym, rng, step = q.get("symbol", ""), q.get("range"), q.get("interval", "")
            if sym not in PX or not step.endswith("m"):
                return json_route(route, {"ok": False, "error": "no_data"})
            self.asked.append((self.now, sym, rng, step))
            if self.broken or (self.empty_1d and rng == "1d"):
                return json_route(route, {"ok": False, "error": "yahoo_unreachable"})
            return json_route(route, {"ok": True, "ohlc": self.bars(sym, rng, int(step[:-1])), "host": "here"})
        quote = lambda s: {"price": PX[s], "prev_close": PX[s] * 0.99, "change_pct": 0.0101, "ts_ms": ms(min(self.now, at(15, 30))), "source": "yahoo"}
        if u.path.startswith("/api/live-quote") or u.path.startswith("/api/quotes"):
            return json_route(route, {"ok": True, "quotes": {s: quote(s) for s in q.get("symbols", "").split(",") if s in PX}, "failed": []})
        if u.path.startswith("/api/quote") and q.get("symbol") in PX:
            return json_route(route, {"ok": True, **quote(q["symbol"])})
        return route.fulfill(status=503, content_type="application/json", body="{}")

    def hidden(self, yes):
        self.page.evaluate("(h) => { Object.defineProperty(document, 'hidden', { get: () => h, configurable: true }); Object.defineProperty(document, 'visibilityState', { get: () => (h ? 'hidden' : 'visible'), configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }", yes)

    def to(self, when, ticks=3):
        """The clock moves on. A few beats after it, so that the page's timers run."""
        old, self.now = self.now, when
        self.page.clock.fast_forward(int((when - old).total_seconds() * 1000))
        for _ in range(ticks):
            self.page.wait_for_timeout(350)
            self.now += datetime.timedelta(seconds=20)
            self.page.clock.fast_forward(20000)
        self.page.wait_for_timeout(500)

    def since(self, when):
        return [(sym, rng, step) for t, sym, rng, step in self.asked if t >= when]

    def drawn(self):
        return self.page.evaluate(DRAWN)

    def until(self, more_than):
        for _ in range(40):
            if self.drawn() > more_than:
                return True
            self.page.wait_for_timeout(200)
        return False

    def shot(self, name):
        if SHOTS:
            self.page.wait_for_timeout(900)
            self.page.screenshot(path=str(Path(SHOTS) / (name.replace(" ", "-").replace(",", "") + ".png")))

    def done(self, name):
        check(name + ": no error on the page", not self.errors, self.errors[:2])
        self.ctx.close()


def stock(browser, look, start):
    d = Day(browser, look, start)
    d.page.goto(BASE + "/stocks/RELIANCE", wait_until="domcontentloaded")
    d.page.click(".tf-btn[data-tf='1D']")
    if look == 1:
        d.page.click(".chart-mode-btn[data-mode='area']")
    return d


def home(browser, look, start):
    d = Day(browser, look, start)
    d.page.goto(BASE + "/portfolio", wait_until="domcontentloaded")
    d.page.wait_for_selector("[data-pf-range='1D']", timeout=20000)
    d.page.wait_for_timeout(1500)
    d.page.evaluate("document.querySelector(\"[data-pf-range='1D']\").click()")
    return d


def slept_stock(browser, look, name):
    d = stock(browser, look, at(14, 0))
    check(name + ": the day up to 14:00", d.until(250), d.drawn())
    was = d.drawn()
    d.hidden(True)
    d.to(at(19, 0))
    check(name + ": nothing is asked while nobody looks", not d.since(at(19, 0)), d.since(at(19, 0)))
    d.hidden(False)
    check(name + ": then the line has its last minutes", d.until(was + 80), (was, d.drawn()))
    d.shot("%s-look%d" % ("stock", look))
    d.to(at(19, 30))
    d.to(at(21, 0))
    check(name + ": one load for the share, not repeated", len(d.since(at(19, 0))) == 1, d.since(at(19, 0)))
    d.done(name)


def open_stock(browser, look, name):
    d = stock(browser, look, at(15, 28))
    d.until(330)
    d.to(at(15, 30), ticks=1)
    d.to(at(15, 33), ticks=3)
    check(name + ": not right at the close", not d.since(at(15, 30, 5)), d.since(at(15, 30, 5)))
    d.to(at(15, 46))
    got = d.since(at(15, 30, 5))
    check(name + ": once, a quarter of an hour later at most", len(got) == 1 and d.until(373), (got, d.drawn()))
    d.to(at(16, 30))
    d.to(at(20, 0))
    check(name + ": not repeated", len(d.since(at(15, 30, 5))) == 1, d.since(at(15, 30, 5)))
    d.done(name)


def fails_first(browser, look, name):
    d = stock(browser, look, at(14, 0))
    d.until(250)
    was = d.drawn()
    d.hidden(True)
    d.to(at(19, 0))
    d.broken = True
    d.hidden(False)
    d.page.wait_for_timeout(1500)
    check(name + ": the line that was there stays", d.drawn() == was, (was, d.drawn()))
    first = len(d.since(at(19, 0)))
    d.broken = False
    d.to(at(19, 3))
    check(name + ": the next try brings it", first >= 1 and d.until(was + 80), (first, was, d.drawn()))
    n = len(d.since(at(19, 0)))
    d.to(at(20, 0))
    check(name + ": and that was the last", len(d.since(at(19, 0))) == n and len(d.since(at(19, 2))) == 1, d.since(at(19, 0)))
    d.done(name)


def slept_home(browser, look, name):
    d = home(browser, look, at(14, 0))
    check(name + ": the day up to 14:00", d.until(50), d.drawn())
    was = d.drawn()
    d.hidden(True)
    d.to(at(19, 0))
    d.hidden(False)
    for _ in range(20):
        if len(d.since(at(19, 0))) >= 4:
            break
        d.page.wait_for_timeout(200)
    d.to(at(19, 5))
    d.to(at(21, 0))
    got = d.since(at(19, 0))
    check(name + ": one load for each share held", sorted(g[0] for g in got) == sorted(PX), got)
    high = d.page.evaluate("import('/js/data/portfolioDay.js').then((m) => Object.values(m.pfDay.bars || {}).map((b) => new Date(b[b.length - 1].t + 19800000).toISOString().slice(11, 16)))")
    check(name + ": every share up to its last minute", high == ["15:25"] * 4 and d.until(74), (high, was, d.drawn()))
    d.shot("%s-look%d" % ("home", look))
    d.done(name)


def later_day(browser, look, name):
    """Looked at again on Saturday, when "1d" can come back empty."""
    d = home(browser, look, at(14, 0))
    d.until(50)
    d.hidden(True)
    d.empty_1d = True
    d.to(at(11, 0, d=26))
    d.hidden(False)
    d.page.wait_for_timeout(1500)
    d.to(at(12, 0, d=26))
    got = d.since(at(11, 0, d=26))
    check(name + ": one load for each share held", sorted(g[0] for g in got) == sorted(PX), got)
    check(name + ": the whole of Thursday is drawn", d.until(74), d.drawn())
    d.done(name)


def saathi(browser, look, name):
    if look == 1:
        return
    d = Day(browser, look, at(14, 0))
    d.page.goto(BASE + "/chat", wait_until="domcontentloaded")
    d.page.wait_for_selector("[data-hero] .line", timeout=20000, state="attached")
    d.page.wait_for_timeout(1500)
    line = "document.querySelector('[data-hero] .line').getAttribute('d')"
    was = d.page.evaluate(line)
    d.hidden(True)
    d.to(at(19, 0))
    d.hidden(False)
    d.page.wait_for_timeout(1500)
    d.to(at(20, 0))
    got = d.since(at(19, 0))
    check(name + ": one load for each share held", sorted(g[0] for g in got) == sorted(PX), got)
    check(name + ": the line is drawn again", d.page.evaluate(line) != was)
    d.done(name)


def full_screen(browser, look, name):
    if look == 1:
        return
    d = stock(browser, look, at(14, 0))
    d.until(250)
    d.page.click("#chart-fs-btn")
    d.page.wait_for_selector("[data-big] canvas", timeout=15000)
    d.page.wait_for_timeout(1200)
    was = d.drawn()
    d.hidden(True)
    d.to(at(19, 0))
    d.hidden(False)
    check(name + ": the line has its last minutes", was > 250 and d.until(was + 80), (was, d.drawn()))
    d.shot("full-look%d" % look)
    d.to(at(20, 0))
    check(name + ": one load, the page under it asks for none", len(d.since(at(19, 0))) == 1, d.since(at(19, 0)))
    d.page.keyboard.press("Escape")
    d.page.wait_for_selector("[data-big]", state="detached", timeout=10000)
    d.to(at(20, 10))
    check(name + ": and the page has them too", d.until(was + 80), d.drawn())
    d.done(name)


def main():
    srv = ui_stub.start_server(ROOT, PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for look in (1, 2):
                for part in (slept_stock, open_stock, fails_first, slept_home, later_day, saathi, full_screen):
                    name = "%s, look %d" % (part.__name__.replace("_", " "), look)
                    if ONLY not in name:
                        continue
                    try:
                        part(browser, look, name)
                    except Exception as e:
                        check(name + ": ran to the end", False, e)
            browser.close()
    finally:
        srv.terminate()
    print("\n%s" % ("ALL OK" if not fails else "%d FAILED" % len(fails)))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
