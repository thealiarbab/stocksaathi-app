"""Real-browser check of the fixed ad slots (js/ads.js) and the script load (js/ga.js).

The rules are unit-tested in scripts/test-ads.mjs. This runs the real pages
from the local dev server with ADS_MODE switched to "manual" and every slot
given a test ID (both rewritten in the response, never in the repo), and a
stand-in for Google's adsbygoogle.js that fills each <ins> it is pushed (IDs
ending in 9 come back unfilled). Then, on a phone and a desktop, in the
current look and the new one:
  - ten in-app moves (ad pages, a blocked page, a "not found" page), each
    page scrolled top to bottom so every lazy slot loads;
  - after each move: the old <ins> are gone, every new <ins> was pushed
    exactly once, no push found no <ins> to fill, no slot takes space unless
    filled, unfilled slots are gone, no slot sits near a Buy, Sell or Confirm
    button, a form or the coach, nothing scrolls sideways;
  - three moves inside one second: only the last page gets slots;
  - the stock page redrawing itself for 15 s keeps its slots and its layout,
    and asks for no new ad;
  - a Back that lands on the same address (the coach drawer) asks for no ad.

Run (about 4 minutes), with the Playwright that scripts/smoke.cmd uses:
  "%LOCALAPPDATA%/claude-seo/.venv/Scripts/python.exe" scripts/test-ads-browser.py [shots_dir]
(set PLAYWRIGHT_BROWSERS_PATH=%LOCALAPPDATA%/claude-seo/ms-playwright first, as smoke.cmd does)
With shots_dir, a phone-size picture of every filled slot and its
surroundings is saved there.
"""
import re, subprocess, sys, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 7398
BASE = "http://127.0.0.1:%d" % PORT
SHOTS = Path(sys.argv[1]) if len(sys.argv) > 1 else None
fails = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok or not detail else "  (%s)" % detail), flush=True)
    if not ok:
        fails.append(name)


GA = (ROOT / "js" / "ga.js").read_text(encoding="utf8")
assert 'var ADS_MODE = "auto";' in GA, "ga.js no longer ships ADS_MODE = \"auto\""
GA_MANUAL = GA.replace('var ADS_MODE = "auto";', 'var ADS_MODE = "manual";')

ADS = (ROOT / "js" / "ads.js").read_text(encoding="utf8")
_n = [1000000000]


def _id(m):
    _n[0] += 1
    # Every third slot comes back unfilled, to check it leaves the page.
    return '%s: "%d"' % (m.group(1), _n[0] * 10 + (9 if _n[0] % 3 == 0 else 1))


ADS_TEST = re.sub(r'(\b[a-zA-Z0-9]+): ""', _id, ADS)
assert ADS_TEST != ADS

STUB = r"""
(function () {
  var queued = window.adsbygoogle || [];
  var st = window.__ad = window.__ad || { pushes: 0, log: [], empty: 0 };
  function handle() {
    st.pushes++;
    var free = Array.prototype.filter.call(document.querySelectorAll("ins.adsbygoogle"),
      function (i) { return !i.hasAttribute("data-adsbygoogle-status"); });
    if (!free.length) { st.empty++; return; }
    var ins = free[0];
    ins.setAttribute("data-adsbygoogle-status", "done");
    var slot = ins.getAttribute("data-ad-slot");
    var w = ins.closest("[data-ss-ad]");
    st.log.push({ key: w ? w.getAttribute("data-ss-ad") : null, slot: slot, unfilled: /9$/.test(slot) });
    setTimeout(function () {
      if (/9$/.test(slot)) { ins.setAttribute("data-ad-status", "unfilled"); return; }
      var d = document.createElement("div");
      d.className = "stub-ad";
      d.textContent = "TEST AD " + slot;
      d.style.height = "250px";
      d.style.background = "#d9d9d9";
      d.style.color = "#333";
      d.style.display = "flex";
      d.style.alignItems = "center";
      d.style.justifyContent = "center";
      ins.appendChild(d);
      ins.setAttribute("data-ad-status", "filled");
    }, 60);
  }
  window.adsbygoogle = { push: handle, loaded: true };
  for (var i = 0; i < queued.length; i++) handle();
})();
"""

# Runs in the page: the state of every slot, and what sits near each one.
PROBE = r"""
() => {
  const vw = innerWidth;
  const wraps = [...document.querySelectorAll("[data-ss-ad]")];
  const ins = [...document.querySelectorAll("ins.adsbygoogle")];
  const ORDER = /\b(buy|sell|confirm|place order|invest|trade)\b/i;
  const floats = (el) => { for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === "fixed" || p === "sticky") return true; } return false; };
  const near = [];
  for (const w of wraps) {
    if (!w.classList.contains("is-filled")) continue;
    const a = w.getBoundingClientRect();
    for (const el of document.querySelectorAll("button, a, input, select, textarea, form, summary, [role=button], .trade-box, #coach-root")) {
      if (w.contains(el) || el.matches(".stock-card, .u-row")) continue;   // list rows: in-feed slots sit between them
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0) || floats(el)) continue;
      const strict = el.matches("form, input, select, textarea, .trade-box, #coach-root") || ORDER.test(el.textContent || el.value || el.getAttribute("aria-label") || "");
      const h = Math.max(0, r.left - a.right, a.left - r.right);
      const v = r.bottom <= a.top ? a.top - r.bottom : r.top >= a.bottom ? r.top - a.bottom : 0;
      if (strict && h < 24 && v < 100) near.push(w.dataset.ssAd + " ~ " + el.tagName + " " + (el.textContent || "").trim().slice(0, 30) + " v=" + Math.round(v));
      if (!strict && el.matches("button, a.btn, .u-pb, input, select, textarea, summary, [role=button]") && h < 1 && v < 24) near.push(w.dataset.ssAd + " ~ " + el.tagName + "." + el.className + " " + (el.textContent || "").trim().slice(0, 30) + " v=" + Math.round(v));
    }
  }
  return {
    path: location.pathname,
    wraps: wraps.map((w) => ({ key: w.dataset.ssAd, filled: w.classList.contains("is-filled"), h: Math.round(w.getBoundingClientRect().height), marginTop: getComputedStyle(w).marginTop, hasIns: !!w.querySelector("ins") })),
    ins: ins.length,
    insOutside: ins.filter((i) => !i.closest("[data-ss-ad]")).length,
    insPushed: ins.filter((i) => i.getAttribute("data-adsbygoogle-status") === "done").length,
    unfilledLeft: ins.filter((i) => i.getAttribute("data-ad-status") === "unfilled").length,
    pushes: (window.__ad || {}).pushes || 0,
    log: (window.__ad || {}).log || [],
    emptyPushes: (window.__ad || {}).empty || 0,
    sideways: document.scrollingElement.scrollWidth - vw,
    near,
    script: !!document.querySelector('script[src*="adsbygoogle.js"]'),
  };
}
"""


def settle(page, ms=1700):
    page.wait_for_timeout(ms)


def scroll_through(page):
    """Top to bottom a screen at a time, so each lazy slot loads."""
    page.evaluate("window.scrollTo(0, 0)")
    for _ in range(80):
        at_end = page.evaluate("() => { const s = document.scrollingElement; s.scrollBy(0, innerHeight * 0.8); return s.scrollTop + innerHeight >= s.scrollHeight - 2; }")
        page.wait_for_timeout(120)
        if at_end:
            break
    page.wait_for_timeout(500)


def pageprefix(path):
    p = path.rstrip("/") or "/"
    if p == "/":
        return "home."
    if p == "/stocks":
        return "stocksList."
    if p.startswith("/stocks/"):
        return "stock."
    if p.startswith("/crash-replay"):
        return "crashReplay."
    return "learn."


def click_to(page, path):
    # A real link click: navigation.js intercepts it like any in-app link.
    page.evaluate("""p => { const a = document.createElement('a'); a.href = p; a.textContent = 'x';
      document.body.appendChild(a); a.click(); a.remove(); }""", path)


def shoot(page, tag, label):
    if not SHOTS:
        return
    SHOTS.mkdir(parents=True, exist_ok=True)
    keys = page.evaluate("() => [...document.querySelectorAll('[data-ss-ad].is-filled')].map(w => w.dataset.ssAd)")
    for k in keys:
        page.evaluate("k => document.querySelector(`[data-ss-ad='${k}']`).scrollIntoView({block: 'center', behavior: 'instant'})", k)
        page.wait_for_timeout(250)
        name = re.sub(r"[^a-zA-Z0-9]+", "_", "%s_%s_%s" % (tag, label, k)).strip("_")
        page.screenshot(path=str(SHOTS / (name + ".png")))


# Ad pages and how many slots each must get (at least). None = must get none.
MOVES = [
    ("/stocks", 1),
    ("/stocks/RELIANCE", 1),
    ("/register", None),
    ("/learn/2008-crash-india", 1),
    ("/crash-replay/COVID_2020", 1),
    ("/learn-stock-market", 1),
    ("/learn", 1),
    ("/stocks/ZZZZNOTREAL", None),
    ("/", 1),
    ("/crash-replay", 1),
]


def run(pw, tag, mobile, ui2):
    b = pw.chromium.launch()
    if mobile:
        ctx = b.new_context(service_workers="block", viewport={"width": 375, "height": 812}, is_mobile=True, has_touch=True, device_scale_factor=2)
    else:
        ctx = b.new_context(service_workers="block", viewport={"width": 1366, "height": 900})
    ctx.add_init_script("try { localStorage.setItem('ss.ui2', '%s'); } catch (e) {}" % ("1" if ui2 else "0"))
    page = ctx.new_page()
    errors = []
    loads = []
    page.on("pageerror", lambda ex: errors.append(str(ex)))
    # Every in-app move must stay in-app: a full page load mid-test is a bug.
    page.on("load", lambda: loads.append(page.url.replace(BASE, "")))
    page.route("**/js/ga.js*", lambda r: r.fulfill(status=200, content_type="text/javascript", body=GA_MANUAL))
    page.route("**/js/ads.js*", lambda r: r.fulfill(status=200, content_type="text/javascript", body=ADS_TEST))
    page.route(re.compile(r"https://pagead2\.googlesyndication\.com/.*"), lambda r: r.fulfill(status=200, content_type="text/javascript", body=STUB))
    page.route(re.compile(r"https://(www\.googletagmanager\.com|www\.clarity\.ms)/.*"), lambda r: r.fulfill(status=200, content_type="text/javascript", body=""))

    # The first page of the visit is blocked: no script, no slots.
    page.goto(BASE + "/register", wait_until="domcontentloaded", timeout=45000)
    settle(page, 2500)
    s = page.evaluate(PROBE)
    check("%s: blocked landing page fetches no ad script" % tag, not s["script"])
    check("%s: blocked landing page has no slots" % tag, not s["wraps"] and not s["ins"])

    prev_pushes = 0
    for path, want in MOVES:
        try:
            page.evaluate("window.__prevIns = [...document.querySelectorAll('ins.adsbygoogle, [data-ss-ad]')]")
            click_to(page, path)
            page.wait_for_function("p => location.pathname === p", arg=path, timeout=10000)
            settle(page, 2600 if "crash-replay/" not in path else 1500)
            if "crash-replay/" in path:
                page.evaluate("document.getElementById('tm-skip')?.click()")
                settle(page, 3500)
            scroll_through(page)
            settle(page, 600)
            s = page.evaluate(PROBE)
            gone = page.evaluate("() => window.__prevIns.every(e => !e.isConnected)")
            label = "%s %s" % (tag, path)
            check(label + ": the last page's slots are gone", gone)
            n = len(s["wraps"])
            if want is None:
                check(label + ": no slots", n == 0 and s["ins"] == 0, str(s["wraps"]))
            else:
                check(label + ": at least %d slot(s)" % want, n >= want, str(s["wraps"]))
            log = s["log"][prev_pushes:]
            prev_pushes = len(s["log"])
            keys = [x["key"] for x in log]
            want_keys = sorted([w["key"] for w in s["wraps"] if w["hasIns"]] + [x["key"] for x in log if x["unfilled"]])
            # Each <ins> is pushed once: every <ins> on the page was handled,
            # and no push ever found nothing to handle (checked below). A key
            # twice means the page redrew itself and the slots went back once.
            check(label + ": exactly one push per new slot", set(want_keys) <= set(keys) and s["insPushed"] == s["ins"]
                  and all(k.startswith(pageprefix(path)) for k in keys), "pushed %s, slots %s" % (keys, want_keys))
            if len(keys) != len(set(keys)):
                print("     %s: slots put back after the page redrew itself: %s" % (label, keys), flush=True)
            check(label + ": no push found nothing to fill", s["emptyPushes"] == 0, str(s["emptyPushes"]))
            check(label + ": every <ins> sits in a slot", s["insOutside"] == 0)
            check(label + ": unfilled units leave the page", s["unfilledLeft"] == 0)
            check(label + ": no slot takes space unless filled", all(w["filled"] or (w["h"] == 0 and w["marginTop"] == "0px") for w in s["wraps"]), str(s["wraps"]))
            check(label + ": nothing near a slot", not s["near"], "; ".join(s["near"])[:400])
            check(label + ": nothing scrolls sideways", s["sideways"] <= 0, str(s["sideways"]))
            print("     %s -> %s" % (label, ", ".join("%s%s" % (w["key"], "" if w["filled"] else "(waiting)") for w in s["wraps"]) or "none"), flush=True)
            shoot(page, tag, path)
        except Exception as ex:
            check("%s %s: ran to the end" % (tag, path), False, str(ex)[:300])
            page.wait_for_timeout(3000)

    # Three moves inside a second: only the last page gets slots.
    before = len(page.evaluate(PROBE)["log"])
    click_to(page, "/learn")
    page.wait_for_timeout(300)
    click_to(page, "/stocks")
    page.wait_for_timeout(300)
    click_to(page, "/learn-stock-market")
    settle(page, 2600)
    scroll_through(page)
    s = page.evaluate(PROBE)
    check(tag + ": rapid moves: slots only for the last page", s["wraps"] and all(w["key"].startswith("learn.") for w in s["wraps"]) and s["path"] == "/learn-stock-market", str(s["wraps"]))
    keys = [x["key"] for x in s["log"][before:]]
    check(tag + ": rapid moves: pushes only for the last page", keys and all(k.startswith("learn.") for k in keys) and len(keys) == len(set(keys)), str(keys))
    prev = s

    # A Back that lands on the same address (the phone coach drawer pushes
    # one) is not a page move.
    page.evaluate("history.pushState(null, '', location.pathname + location.search)")
    page.go_back()
    settle(page, 2500)
    s = page.evaluate(PROBE)
    check(tag + ": same-address Back asks for no ad", s["pushes"] == prev["pushes"] and len(s["wraps"]) == len(prev["wraps"]))

    # The stock page redraws itself on every price poll: slots and layout survive.
    click_to(page, "/stocks/TCS")
    page.wait_for_function("() => location.pathname === '/stocks/TCS'")
    settle(page, 2600)
    scroll_through(page)
    a = page.evaluate(PROBE)
    page.evaluate("window.__keep = [...document.querySelectorAll('[data-ss-ad]')]")
    shape_a = page.evaluate("() => document.querySelectorAll('.chart-block').length")
    page.wait_for_timeout(15000)
    b2 = page.evaluate(PROBE)
    kept = page.evaluate("() => window.__keep.every(e => e.isConnected)")
    check(tag + ": stock page redraws keep the slots", kept and len(b2["wraps"]) == len(a["wraps"]), "%s -> %s" % (a["wraps"], b2["wraps"]))
    check(tag + ": stock page redraws ask for no ad", b2["pushes"] == a["pushes"])
    check(tag + ": stock page keeps one chart", shape_a == 1 and page.evaluate("() => document.querySelectorAll('.chart-block').length") == 1)
    check(tag + ": slot content untouched by redraws", page.evaluate("() => window.__keep.filter(w => w.classList.contains('is-filled')).every(w => w.querySelector('.stub-ad'))"))

    # Back (popstate to another address) is a real move.
    page.go_back()
    settle(page, 2600)
    scroll_through(page)
    s = page.evaluate(PROBE)
    check(tag + ": Back to an ad page gets fresh slots", s["path"] == "/learn-stock-market" and len(s["wraps"]) >= 1 and s["emptyPushes"] == 0, str(s["wraps"]))

    check(tag + ": no full page loads after the first", len(loads) == 1, str(loads))
    real = [e for e in errors if "TEST AD" not in e]
    check(tag + ": no page errors", not real, "; ".join(real)[:400])
    b.close()


srv = subprocess.Popen([sys.executable, str(ROOT / "scripts" / "dev_server.py"), str(PORT), "-q"], cwd=ROOT,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(50):
        try:
            urllib.request.urlopen(BASE + "/robots.txt", timeout=1)
            break
        except Exception:
            time.sleep(0.2)
    with sync_playwright() as pw:
        for tag, mobile, ui2 in (("phone-old", True, False), ("phone-new", True, True),
                                 ("desktop-old", False, False), ("desktop-new", False, True)):
            run(pw, tag, mobile, ui2)
finally:
    srv.terminate()

print("\n%d failed" % len(fails) if fails else "\nall passed")
sys.exit(1 if fails else 0)
