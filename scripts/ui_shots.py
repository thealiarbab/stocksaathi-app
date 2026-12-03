"""Phone screenshots of the local site, signed in as the made-up sample student
from ui_stub.py (nothing is written to production).

    python scripts/ui_shots.py <repo_root> <out_dir> [WxH ...]

Default size is 360x668, the most common phone in web_events. UI_PORT picks the
local port (default 7391). UI_LIGHT=1 shoots the light theme. Prints, per page,
how far down the main controls sit, so a layout change can be measured.
"""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ui_stub import new_context, start_server  # noqa: E402

ROOT = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]).resolve()
SIZES = [tuple(int(n) for n in s.lower().split("x")) for s in sys.argv[3:]] or [(360, 668)]
PORT = int(os.environ.get("UI_PORT", "7391"))
LIGHT = os.environ.get("UI_LIGHT") == "1"
BASE = "http://127.0.0.1:%d" % PORT

# path, file tag, seconds to settle, also shoot the whole page
PAGES = [("/portfolio", "portfolio", 9, True), ("/stocks/RELIANCE", "stock", 9, True),
         ("/stocks", "markets", 9, False), ("/chat", "coach", 6, False)]

MEASURE = """() => {
  const y = (sel) => { const e = document.querySelector(sel); return e ? Math.round(e.getBoundingClientRect().top + scrollY) : null; };
  return { path: location.pathname, vh: innerHeight, pageH: document.documentElement.scrollHeight,
           overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
           buyButtonY: y('#place-trade-btn'), qtyY: y('#qty-container'), listY: y('#stocks-grid-host'),
           holdingsY: y('main table'), h1: document.querySelectorAll('h1').length };
}"""


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    OUT.mkdir(parents=True, exist_ok=True)
    srv = start_server(ROOT, PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for w, h in SIZES:
                log = {}
                ctx = new_context(browser, BASE, w, h, light=LIGHT, log=log)
                page = ctx.new_page()
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)[:160]))
                for path, tag, settle, full in PAGES:
                    page.goto(BASE + path, wait_until="domcontentloaded")
                    page.wait_for_timeout(settle * 1000)
                    name = "%dx%d__%s%s" % (w, h, tag, "-light" if LIGHT else "")
                    page.screenshot(path=str(OUT / (name + ".png")))
                    if full:
                        page.screenshot(path=str(OUT / (name + "-full.png")), full_page=True)
                    info = page.evaluate(MEASURE)
                    if tag == "stock" and info.get("buyButtonY"):
                        page.evaluate("y => window.scrollTo(0, y)", max(0, info["buyButtonY"] - h + 190))
                        page.wait_for_timeout(600)
                        page.screenshot(path=str(OUT / (name + "-order.png")))
                    print(json.dumps(info), "JS " + str(errors) if errors else "")
                    errors.clear()
                print("blocked:", sorted(set(log["blocked"]))[:6])
                ctx.close()
            browser.close()
    finally:
        srv.terminate()


if __name__ == "__main__":
    main()
