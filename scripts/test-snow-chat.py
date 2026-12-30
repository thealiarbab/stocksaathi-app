"""The snow in Saathi's chat while the list scrolls: a made-up chat of 12 long
answers, on a phone with a finger and on a computer with the wheel, both looks.
Nothing leaves this computer.

Run (about 2 minutes), with the Playwright that scripts/smoke.cmd uses:
  python scripts/test-snow-chat.py [part of a check's name]
SNOW_FILE=<file> tries another snow.js, SNOW_SHOTS=<folder> keeps pictures.
"""
import json
import os
import re
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ui_stub  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get("SNOW_PORT", "7461"))
BASE = "http://127.0.0.1:%d" % PORT
SNOW = Path(os.environ.get("SNOW_FILE") or ROOT / "js/features/snow.js")
SHOTS = os.environ.get("SNOW_SHOTS")
fails = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else "  (%s)" % str(detail)[:300]), flush=True)
    if not ok:
        fails.append(name)


NOW = int(time.time() * 1000)
ANSWER = ("**Question %d.** Here is the short version, then the details.\n\nA share is a small part of a company, so its price is what people pay for that part right now. "
          "It moves when they change their mind about the years ahead, not only about today. Your holding of \u20b9%d,250.00 is one example.\n\n"
          "- First, look at what the company earns and whether that grows.\n- Second, compare it with companies of the same kind.\n- Third, ask what would make you change your mind.\n\n"
          "| Year | Earned | Price |\n|---|---|---|\n| 2024 | \u20b980.00 | \u20b91,240.50 |\n| 2025 | \u20b988.00 | \u20b91,385.75 |\n| 2026 | \u20b997.00 | \u20b91,398.40 |\n\n"
          "So the price rose more slowly than what it earned. Read one more year of numbers before you decide, and write down your reason in one line.")
TURNS = []
for i in range(12):
    at = NOW - (13 - i) * 60000
    TURNS += [{"role": "user", "text": "Question %d: how many shares should I hold?" % (i + 1), "ts": at}, {"role": "assistant", "text": ANSWER % (i + 1, i + 11), "ts": at + 5000}]
ISO = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(NOW / 1000))
THREAD = {"id": "c1", "title": "Shares for beginners", "pinned": False, "archived": False, "trashed": False, "folder": None, "doc": {"messages": TURNS}, "created_at": ISO, "updated_at": ISO}
SAVED = {"activeId": "c1", "sessions": [{"id": "c1", "title": "Shares for beginners", "folder": None, "createdAt": NOW, "updatedAt": NOW, "messages": TURNS}]}


def snow_text():
    """The snow file, with its own numbers readable and without stepping down on a slow computer."""
    t = SNOW.read_text(encoding="utf-8").replace("\r\n", "\n")
    for a, b in (("  function down() {\n", "  function down() {\n    return;\n"), ("const crawl = step < 2 &&", "const crawl = false && step < 2 &&"), ("    if (step > 1) return false;\n", "    return false;\n")):
        assert t.count(a) == 1, a
        t = t.replace(a, b)
    a = "if (!e.bare) paintSnow(l.g, e);"      # the sheet inside the list
    assert t.count(a) == 1
    t = t.replace(a, "e.drawnC = e.cy; " + a)
    t, n = re.subn(r"  function paintEdge\(.*\) \{\n", lambda m: "  window.__sn = { edges: () => edges, lamps: () => lamps.length };\n" + m[0] + "    e.drawnY = e.y;\n", t)
    assert n == 1
    return t


# Looked at right after each painted frame. head: snow over the bar above the list. beside: how far snow stands from its
# box. button: snow over the round button that floats over the list. balls: how far one reaches over the bar above.
LOOK = r"""(() => { window.__log = []; const look = () => {
  const list = document.querySelector('#chat-messages'), cv = document.querySelector('#xmas-snow > canvas'), bar = document.querySelector('.cc-head'), jump = document.querySelector('#cc-jump');
  if (!window.__sn || !list || !cv || !bar) return;
  const L = list.getBoundingClientRect(), C = cv.getBoundingClientRect(), k = cv.width / C.width, g = cv.getContext('2d');
  const snow = (x0, y0, x1, y1) => { const x = (x0 - C.left) * k | 0, y = Math.max(0, (y0 - C.top) * k | 0), w = (x1 - x0) * k | 0, h = ((y1 - C.top) * k | 0) - y; if (w < 1 || h < 1) return 0; const d = g.getImageData(x, y, w, h).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 60) n++; return Math.round(n / k / k); };
  let beside = 0; const all = new Set(__sn.edges());
  for (const e of all) if (!window.__had?.has(e)) e.drawnY = undefined;      // back in sight, and not painted yet
  window.__had = all;
  for (const e of __sn.edges()) if (e.sheet && list.contains(e.el) && !e.bare && !e.hot && e.max > 0) { const y = e.el.getBoundingClientRect().top + (e.off || 0); if (y > L.top - 40 && y < L.bottom + 40) beside = Math.max(beside, e.drawnC === undefined ? 99 : Math.abs(e.sheet.box.getBoundingClientRect().top + e.drawnC - y)); }
  // A question in sight without snow, and snow that its sheet does not reach.
  const have = new Set(__sn.edges().map((e) => e.el)), sheet = list.shadowRoot && list.shadowRoot.querySelector('canvas'), S = sheet && sheet.getBoundingClientRect();
  const bald = [...list.querySelectorAll('.cc-bubble.cc-user')].filter((e) => { const q = e.getBoundingClientRect(); return q.bottom > L.top + 12 && q.top < L.bottom - 12 && !have.has(e); }).length;
  const short = !S || (S.top > L.top && list.scrollTop > 0) || S.bottom < L.bottom;
  for (const e of __sn.edges()) if (!e.sheet && list.contains(e.el) && !e.bare && e.max > 0 && e.drawnY !== undefined) { const y = e.el.getBoundingClientRect().top + (e.off || 0) + scrollY; if (y - scrollY > L.top - 40 && y - scrollY < L.bottom + 40) beside = Math.max(beside, Math.abs(e.drawnY - y)); }
  if (!window.__rec) return;
  const j = jump && jump.getBoundingClientRect();
  __log.push({ room: __sn.edges().filter((e) => e.sheet && e.thick && !e.bare && e.w > 300).map((e) => Math.round(Math.min(...e.cap))), laid: __sn.edges().filter((e) => e.sheet && !e.out && !e.bare).length, bald, short, end: list.scrollHeight, top: list.scrollTop, head: snow(L.left, L.top - 40, L.right, L.top - 12), beside, button: j && j.width ? snow(j.left + 9, j.top + 9, j.right - 9, j.bottom - 9) : 0, lamps: __sn.lamps(),
    balls: Math.max(0, ...[...document.querySelectorAll('#xmas-play b')].map((b) => b.getBoundingClientRect()).filter((q) => q.width).map((q) => L.top - q.top)) }); };
  const mc = new MessageChannel(); mc.port1.onmessage = look; const loop = () => { mc.port2.postMessage(0); requestAnimationFrame(loop); }; requestAnimationFrame(loop); })();"""


def chat(browser, text, look, light, w, h):
    ctx = ui_stub.new_context(browser, BASE, w, h, light=light)
    ctx.add_init_script("localStorage.setItem('ss.ui2', '%d'); localStorage.setItem('ss.chat.sessions.v1', %s); localStorage.setItem('ss.chat.owner.v1', %s); sessionStorage.setItem('xmas.snow.grown', '30'); Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 });"
                        % (look - 1, json.dumps(json.dumps(SAVED)), json.dumps(ui_stub.UID)))
    ctx.add_init_script(LOOK)
    ctx.route("**/js/features/snow.js*", lambda route: route.fulfill(status=200, content_type="text/javascript", body=text))
    ctx.route(re.compile(r"/rest/v1/chat_threads"), lambda route: ui_stub.json_route(route, [THREAD]) if route.request.method == "GET" else route.fallback())
    page = ctx.new_page()
    page.broken = []
    page.on("pageerror", lambda e: page.broken.append(str(e)))
    page.on("console", lambda m: page.broken.append(m.text) if "[snow]" in m.text else None)
    page.goto(BASE + "/chat", wait_until="domcontentloaded")
    page.wait_for_selector("#chat-messages .cc-bubble.cc-user", timeout=25000)
    page.wait_for_function("window.__sn", timeout=20000)
    page.wait_for_timeout(3000)
    return ctx, page


def recorded(page, run):
    for _ in range(3):      # a stroke that began on the button that turns the snow off moves nothing: then once more
        page.evaluate("__log.length = 0; __rec = true")
        run()
        page.wait_for_timeout(250)
        log = page.evaluate("__rec = false, __log")
        if len({q["top"] for q in log}) > 5:
            break
        page.wait_for_timeout(600)
    return log


def clear(page, y):
    """An x at this height where the finger comes down on the list, not on a button that floats over it."""
    return page.evaluate("(y) => [30, 90, 150, 210, 270, 330].find((x) => document.querySelector('#chat-messages').contains(document.elementFromPoint(x, y))) || 30", y)


def finger(cdp, points, seconds):
    touch = lambda kind, p=None: cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": p[0], "y": p[1]}] if p else []})
    (x0, y0), (x1, y1) = points
    n, t0 = max(8, int(seconds * 60)), time.time()
    touch("touchStart", (x0, y0))
    for i in range(1, n + 1):
        touch("touchMove", (x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n))
        time.sleep(max(0, t0 + i / 60 - time.time()))
    touch("touchEnd")


def judge(name, log):
    moved = len({q["top"] for q in log})
    check(name + ": the list moved", moved > 5, moved)
    own = min(q["head"] for q in log)
    check(name + ": no snow of the list over the bar above it", max(q["head"] for q in log) - own <= 60, [own, max(q["head"] for q in log)])
    late = sum(q["beside"] > 2 for q in log)
    check(name + ": snow stays on its box", late == 0, "%d of %d frames, up to %.0f px" % (late, len(log), max(q["beside"] for q in log)))
    check(name + ": there is snow in the list", max(q["laid"] for q in log) > 0)
    check(name + ": a box comes into view with its snow", not any(q["bald"] for q in log), "%d of %d frames" % (sum(q["bald"] > 0 for q in log), len(log)))
    rooms = {v for q in log for v in q["room"]}       # every table of this chat has the same room above it
    check(name + ": the bar above the list and the button over it press no dent into its snow", len(rooms) <= 1, sorted(rooms))
    check(name + ": the snow is painted inside the list, all the way", not any(q["short"] for q in log), "%d of %d frames" % (sum(q["short"] for q in log), len(log)))
    check(name + ": the snow makes the list no longer", len({q["end"] for q in log}) == 1, sorted({q["end"] for q in log}))
    check(name + ": no snow over the button that floats over the list", max(q["button"] for q in log) == 0, max(q["button"] for q in log))
    lamps = {q["lamps"] for q in log}
    check(name + ": the lights stay as they are", len(lamps) == 1, sorted(lamps))


def off_button(name, page):
    """"Turn snow off" has its own place in the bar above the list. It never lies over the list."""
    see = """() => { const s = document.querySelector('#xmas-switch'), r = s.getBoundingClientRect(), L = document.querySelector('#chat-messages').getBoundingClientRect(),
      others = [...document.querySelectorAll('.cc-head > *')].filter((e) => e !== s).map((e) => e.getBoundingClientRect()).filter((q) => q.width);
      const hit = [[1, 1], [r.width - 1, 1], [1, r.height - 1], [r.width - 1, r.height - 1], [r.width / 2, r.height / 2]].filter(([x, y]) => s.contains(document.elementFromPoint(r.left + x, r.top + y))).length;
      return { bar: !!s.closest('#main .cc-head'), size: [r.width, r.height], over: r.bottom > L.top, hit, side: r.right > innerWidth, icon: s.querySelector('svg').getBoundingClientRect().width,
        off: s.getAttribute('aria-label'), at: Math.round(r.left), title: Math.round(document.querySelector('.cc-id').getBoundingClientRect().width), head: document.querySelector('.cc-head').scrollWidth <= document.querySelector('.cc-head').clientWidth, n: others.length }; }"""
    d = page.evaluate(see)
    check(name + ": the snow's button stands in the bar, 44 px to tap", d["bar"] and min(d["size"]) >= 44 and d["hit"] == 5 and d["icon"] == 18 and not d["over"] and not d["side"] and d["head"], d)
    page.evaluate("document.querySelector('#chat-messages').scrollTop -= 700")
    page.wait_for_timeout(2300)
    e = page.evaluate(see)
    check(name + ": it stays there while the list goes on", [e["bar"], e["at"]] == [True, d["at"]], [d, e])
    page.locator("#xmas-switch").click()
    page.wait_for_timeout(400)
    e = page.evaluate(see)
    check(name + ": a tap turns the snow off", e["off"] == "Turn snow on" and e["at"] == d["at"] and page.locator("#xmas-snow").count() == 0, e)
    page.locator("#xmas-switch").click()
    page.wait_for_function("document.querySelector('#xmas-snow')", timeout=5000)
    # A new chat draws the bar anew: no frame without the button.
    page.evaluate("""() => { window.__gone = 0; const f = () => { const s = document.querySelector('#xmas-switch'); if (!s || !s.closest('.cc-head') || !s.getClientRects().length) __gone++; window.__f = requestAnimationFrame(f); }; f(); document.querySelector('#chat-new-btn').click(); }""")
    page.wait_for_timeout(1500)
    e = page.evaluate("[__gone, !!document.querySelector('.cc-panel.is-empty'), !!document.querySelector('#main .cc-head #xmas-switch')]")
    check(name + ": a new chat keeps it in its place", e == [0, True, True], e)
    page.evaluate("(to) => { const a = document.createElement('a'); a.href = to; document.body.append(a); a.click(); a.remove(); }", "/learn")
    page.wait_for_function("!document.querySelector('#main .cc-head') && document.querySelector('#xmas-switch:not([hidden])')?.parentNode === document.body", timeout=9000)
    check(name + ": on the next page it stands where it always did", page.evaluate("getComputedStyle(document.querySelector('#xmas-switch')).position") == "absolute")


def phone(browser, text, look, light):
    name = "phone, look %d, %s" % (look, "light" if light else "dark")
    ctx, page = chat(browser, text, look, light, 360, 720)
    cdp = ctx.new_cdp_session(page)
    top, bottom = page.evaluate("(() => { const q = document.querySelector('#chat-messages').getBoundingClientRect(); return [q.top, q.bottom]; })()")
    mid = (top + bottom) / 2
    page.evaluate("document.querySelector('#chat-messages').scrollTop -= 1500")
    finger(cdp, [(30, mid), (30, mid + 60)], .5)      # the first touch wakes the page
    page.wait_for_timeout(900)
    def stroke(y0, y1, seconds):
        x = clear(page, y0)
        finger(cdp, [(x, y0), (x, y1)], seconds)
    for how, run in (("slowly down", lambda: stroke(mid - 150, mid + 150, 2.7)), ("slowly up", lambda: [stroke(mid + 180, mid - 180, 3) for _ in range(2)]), ("quickly up", lambda: stroke(mid + 200, mid - 200, .5))):
        judge(name + ", " + how, recorded(page, run))
        if SHOTS:
            page.screenshot(path=str(Path(SHOTS) / re.sub(r"\W+", "-", name + " " + how + ".png").replace("-png", ".png")))
    # A ball that lies on a box of the list does not ride over the bar above it.
    page.evaluate("document.querySelector('#chat-messages').scrollTop = 99999")
    page.wait_for_timeout(1500)
    free = page.evaluate("__sn.edges().filter((e) => e.wide && !e.slides && !e.bare && !e.row).map((e) => [e.x, e.y - scrollY, e.w]).sort((a, b) => b[2] - a[2])[0]")
    finger(cdp, [(free[0] + 25, free[1] - 3), (free[0] + min(free[2] - 10, 220), free[1] - 3)], 1)
    made = page.evaluate("[...document.querySelectorAll('#xmas-play b')].map((e) => e.getBoundingClientRect()).filter((q) => q.width).map((q) => [q.left, q.top, q.width].map(Math.round))")
    page.evaluate("document.querySelector('#chat-messages').scrollTop -= 1500")
    page.wait_for_timeout(1500)
    ball = page.evaluate("(() => { const b = [...document.querySelectorAll('#xmas-play b')].map((e) => e.getBoundingClientRect()).find((q) => q.width); return b && [b.left + b.width / 2, b.top + b.height / 2]; })()")
    box = page.evaluate("__sn.edges().filter((e) => e.slides && !e.bare).map((e) => [e.x + e.w / 2, e.y - scrollY]).pop()")
    if ball and box:
        finger(cdp, [ball, (box[0], box[1] - 40)], .7)
        page.wait_for_timeout(900)
        log = recorded(page, lambda: [finger(cdp, [(8, mid + 60), (8, mid - 60)], 1) for _ in range(5)])
        over = [q["balls"] for q in log if q["balls"] > 8]
        check(name + ": a ball stays under the bar above the list", not over, "%d frames, up to %.0f px" % (len(over), max(over or [0])))
    else:
        check(name + ": a ball could be rolled and put on a box", False, [free, made, ball, box])
    off_button(name, page)
    check(name + ": no error", not page.broken, page.broken)
    ctx.close()


def computer(browser, text, look, light):
    name = "computer, look %d, %s" % (look, "light" if light else "dark")
    ctx, page = chat(browser, text, look, light, 1366, 768)
    page.mouse.move(800, 400)
    page.evaluate("document.querySelector('#chat-messages').scrollTop -= 1500")
    page.wait_for_timeout(900)

    def wheel(n, by, wait):
        for _ in range(n):
            page.mouse.wheel(0, by)
            page.wait_for_timeout(wait)
    judge(name + ", slow wheel", recorded(page, lambda: wheel(60, -8, 70)))
    judge(name + ", quick wheel", recorded(page, lambda: wheel(9, 100, 90)))
    if SHOTS:
        page.screenshot(path=str(Path(SHOTS) / re.sub(r"\W+", "-", name + ".png").replace("-png", ".png")))
    off_button(name, page)
    check(name + ": no error", not page.broken, page.broken)
    ctx.close()


def main():
    text, want = snow_text(), sys.argv[1] if len(sys.argv) > 1 else ""
    parts = [("phone 2 dark", phone, 2, False), ("phone 1 light", phone, 1, True), ("computer 2 light", computer, 2, True), ("computer 1 dark", computer, 1, False)]
    srv = ui_stub.start_server(ROOT, PORT)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for name, run, look, light in parts:
                if want in name:
                    try:
                        run(browser, text, look, light)
                    except Exception as e:
                        check(name + ": ran to the end", False, e)
            browser.close()
    finally:
        srv.terminate()
    print("\n%s" % ("ALL OK" if not fails else "%d FAILED" % len(fails)))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
