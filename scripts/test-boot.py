"""Browser test: the start-up script at the top of every page.

The app script is blocked in every case here, so whatever the page shows was
set by the small inline script in <head> alone, before the first paint:

  1. Theme: the saved choice wins; with none saved, the phone's setting. A
     dark-mode visitor gets the dark page without the app script running.
  2. New-look switch: off by default, ?ui2=1 turns it on and it stays on,
     ?ui2=0 turns it off and it stays off. css/ui.css gives its values only
     while it is on.
  3. The way in on the site: seven quick taps on the logo turn it on, the
     same turns it off; six taps, or slow ones, do nothing.

Usage: python scripts/test-boot.py <repo root>. BOOT_PORT picks the local port
(default 7393). Exit code 1 on any failure.
"""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ui_stub import start_server  # noqa: E402

ROOT = Path(sys.argv[1]).resolve()
PORT = int(os.environ.get("BOOT_PORT", "7393"))
BASE = "http://127.0.0.1:%d" % PORT
DARK_BG, LIGHT_BG = "rgb(10, 11, 15)", "rgb(248, 249, 251)"

fails = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ((" :: " + str(detail)) if detail and not ok else ""))
    if not ok:
        fails.append(name)


def open_page(browser, scheme, saved=None, ui2=None):
    """A page whose app script never runs. saved: the settings object in storage."""
    ctx = browser.new_context(viewport={"width": 360, "height": 668}, color_scheme=scheme)
    seed = []
    if saved is not None:
        seed.append("localStorage.setItem('ss.settings.v1', %s);" % json.dumps(json.dumps(saved)))
    if ui2 is not None:
        seed.append("if (!sessionStorage.getItem('seeded')) localStorage.setItem('ss.ui2', %s);" % json.dumps(ui2))
    seed.append("sessionStorage.setItem('seeded', '1');")
    ctx.add_init_script("try { %s } catch (e) {}" % " ".join(seed))
    page = ctx.new_page()
    page.route("**/js/app.js", lambda r: r.abort())
    page.route("**/*google*/**", lambda r: r.abort())
    return ctx, page


LOOK = """() => {
  const d = document.documentElement, cs = getComputedStyle(d);
  return { theme: d.getAttribute('data-theme'), ui: d.getAttribute('data-ui'),
    bg: getComputedStyle(document.body).backgroundColor,
    fs15: cs.getPropertyValue('--fs-15').trim(), saathi: cs.getPropertyValue('--saathi').trim().toUpperCase(),
    stored: localStorage.getItem('ss.ui2') };
}"""


def look(page, path):
    page.goto(BASE + path, wait_until="load")
    return page.evaluate(LOOK)


def theme(browser):
    print("\n-- theme before the app script")
    cases = [
        ("dark phone, nothing saved", "dark", None, "dark"),
        ("light phone, nothing saved", "light", None, "light"),
        ("dark phone, light chosen", "dark", {"theme": "light", "themeChosen": True}, "light"),
        ("light phone, dark chosen", "light", {"theme": "dark", "themeChosen": True}, "dark"),
        ("dark phone, a theme saved but never chosen", "dark", {"theme": "light", "themeChosen": False}, "dark"),
        ("dark phone, broken saved settings", "dark", "not an object", "dark"),
    ]
    for name, scheme, saved, want in cases:
        ctx, page = open_page(browser, scheme, saved)
        for path in ("/", "/stocks/RELIANCE", "/portfolio"):
            s = look(page, path)
            ok = s["theme"] == want and s["bg"] == (DARK_BG if want == "dark" else LIGHT_BG)
            check("%s: %s on %s" % (name, want, path), ok, s)
        ctx.close()


def switch(browser):
    print("\n-- new-look switch")
    ctx, page = open_page(browser, "dark")
    s = look(page, "/")
    check("off by default, and ui.css gives no values", s["ui"] is None and s["fs15"] == "" and s["stored"] is None, s)
    s = look(page, "/?ui2=1")
    check("?ui2=1 turns it on", s["ui"] == "2" and s["stored"] == "1", s)
    check("on: ui.css values apply (dark)", s["fs15"] == "0.9375rem" and s["saathi"] == "#6C7BFF", s)
    s = look(page, "/stocks/RELIANCE")
    check("stays on for the next page", s["ui"] == "2" and s["fs15"] == "0.9375rem", s)
    s = look(page, "/portfolio?tab=x&ui2=0")
    check("?ui2=0 turns it off", s["ui"] is None and s["stored"] == "0" and s["fs15"] == "", s)
    s = look(page, "/")
    check("stays off for the next page", s["ui"] is None, s)
    s = look(page, "/?ui22=1&xui2=1")
    check("a look-alike address does not turn it on", s["ui"] is None and s["stored"] == "0", s)
    ctx.close()
    ctx, page = open_page(browser, "light", ui2="1")
    s = look(page, "/")
    check("on: ui.css values apply (light)", s["ui"] == "2" and s["saathi"] == "#5367FF" and s["bg"] == LIGHT_BG, s)
    ctx.close()


def logo_taps(browser):
    print("\n-- seven taps on the logo")
    ctx, page = open_page(browser, "dark")
    look(page, "/")
    # The app script is blocked, so put its listener and a logo on the page.
    setup = """async () => { const m = await import('/js/features/ui2.js'); m.watchLogoTaps();
      document.body.insertAdjacentHTML('afterbegin', '<a class="brand-logo" id="t" href="/stocks"><b>x</b></a>');
      document.getElementById('t').addEventListener('click', (e) => e.preventDefault()); }"""
    tap = """async ([n, gap]) => { const b = document.querySelector('#t b');
      for (let i = 0; i < n; i++) { b.click(); await new Promise(r => setTimeout(r, gap)); } }"""
    page.evaluate(setup)
    page.evaluate(tap, [6, 60])
    page.wait_for_timeout(900)
    check("six taps do nothing", page.evaluate("localStorage.getItem('ss.ui2')") is None)
    page.evaluate(tap, [7, 760])
    check("slow taps do nothing", page.evaluate("localStorage.getItem('ss.ui2')") is None)
    page.wait_for_timeout(800)
    with page.expect_navigation(wait_until="domcontentloaded"):
        page.evaluate("() => { const b = document.querySelector('#t b'); for (let i = 0; i < 7; i++) b.click(); }")
    s = look(page, "/")
    check("seven taps turn it on, and it stays on", s["ui"] == "2" and s["stored"] == "1", s)
    page.evaluate(setup)
    with page.expect_navigation(wait_until="domcontentloaded"):
        page.evaluate("() => { const b = document.querySelector('#t b'); for (let i = 0; i < 7; i++) b.click(); }")
    s = look(page, "/")
    check("seven more turn it off", s["ui"] is None and s["stored"] == "0", s)
    ctx.close()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    srv = start_server(ROOT, PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            only = set(sys.argv[2:])
            for part in (theme, switch, logo_taps):
                if not only or part.__name__ in only:
                    part(browser)
            browser.close()
    finally:
        srv.terminate()
    print("\n%s" % ("ALL PASSED" if not fails else "FAILED: " + "; ".join(fails)))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
