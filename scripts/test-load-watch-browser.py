"""Real-browser check of the held stylesheet report (js/features/loadWatch.js).

The rules are unit-tested in scripts/test-load-watch.mjs. This checks what
only a browser can show (29 Nov 2026: Chrome gives a failed <link> an empty
`sheet`, and an element's load event never reaches window listeners).

Loads the home page from the local dev server with every /api call answered
locally, so it needs no network, then:
  A. a stylesheet that fails and is not recovered -> ONE error event, sent
     only after the hold (about 8 s), with the same text as before;
  B. a stylesheet that fails and the page says it is recovering (what
     styles.js does before reloading onto a new build) -> no error event,
     one "recovered" event;
  C. a stylesheet that fails once and loads on the second request (the
     retry in styles.js) -> no error event, one "recovered" event.

Run (about 45 s), with the Playwright that scripts/smoke.cmd uses:
  "%LOCALAPPDATA%/claude-seo/.venv/Scripts/python.exe" scripts/test-load-watch-browser.py
(set PLAYWRIGHT_BROWSERS_PATH=%LOCALAPPDATA%/claude-seo/ms-playwright first, as smoke.cmd does)
"""
import json, subprocess, sys, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = 7397
BASE = "http://127.0.0.1:%d" % PORT
srv = subprocess.Popen([sys.executable, str(ROOT / "scripts" / "dev_server.py"), str(PORT), "-q"], cwd=ROOT,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
fails = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + ("" if ok or not detail else "  (%s)" % detail))
    if not ok:
        fails.append(name)


try:
    for _ in range(50):
        try:
            urllib.request.urlopen(BASE + "/robots.txt", timeout=1)
            break
        except Exception:
            time.sleep(0.2)
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context(service_workers="block")
        # Telemetry switches itself off for automated browsers; this check is about telemetry.
        ctx.add_init_script("Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false })")
        page = ctx.new_page()
        events, page_errors = [], []

        def api(route):
            req = route.request
            if "op=ev" in req.url and req.method == "POST":
                try:
                    body = json.loads(req.post_data or "{}")
                    for e in body.get("e") or body.get("events") or []:
                        events.append(e)
                except Exception as ex:
                    page_errors.append("could not read an event batch: %s" % ex)
                return route.fulfill(status=204, body="")
            return route.fulfill(status=503, content_type="application/json", body='{"ok":false}')

        page.route("**/api/**", api)
        tries = {"n": 0}

        def flaky(route):
            tries["n"] += 1
            if tries["n"] == 1:
                return route.abort()
            return route.fulfill(status=200, content_type="text/css", body="body{}")
        page.route("**/css/zz-test-retry.css", flaky)
        page.on("pageerror", lambda ex: page_errors.append(str(ex)))
        page.goto(BASE + "/", wait_until="domcontentloaded", timeout=30000)
        page.wait_for_timeout(4000)
        check("the page's scripts load and throw nothing", not page_errors, "; ".join(page_errors)[:300])

        # A. fails, nothing recovers it.
        t_a = page.evaluate("""() => { const l = document.createElement('link'); l.rel = 'stylesheet';
            l.href = '/css/zz-test-missing-a.css'; document.head.appendChild(l); return Date.now(); }""")
        # C. fails once, and the second request for the same address loads (what the retry in styles.js does).
        page.evaluate("""() => { const add = () => { const l = document.createElement('link'); l.rel = 'stylesheet';
            l.href = '/css/zz-test-retry.css'; document.head.appendChild(l); }; add(); setTimeout(add, 700); }""")
        page.wait_for_timeout(10000)          # past the 8 s hold: A is decided on its own
        # B. fails, and the page then says it is recovering (it settles everything still held).
        page.evaluate("""() => { const l = document.createElement('link'); l.rel = 'stylesheet';
            l.href = '/css/zz-test-missing-b.css'; document.head.appendChild(l); }""")
        page.wait_for_timeout(1500)
        page.evaluate("() => window.dispatchEvent(new CustomEvent('ss:recovering', { detail: { how: 'reload' } }))")
        page.wait_for_timeout(17000)          # the next 15 s batch
        # Leaving sends whatever is still queued.
        page.goto("about:blank")
        page.wait_for_timeout(1500)

        # An event row is [time, kind, path, target, props, session].
        def rows(kind, needle):
            return [e for e in events if isinstance(e, list) and len(e) > 4 and e[1] == kind and needle in str(e[3])]
        a_err = rows("error", "zz-test-missing-a.css")
        b_err = rows("error", "zz-test-missing-b.css")
        b_rec = rows("recovered", "zz-test-missing-b.css")
        a_rec = rows("recovered", "zz-test-missing-a.css")
        c_err = rows("error", "zz-test-retry.css")
        c_rec = rows("recovered", "zz-test-retry.css")
        print("   events received: %d (kinds: %s)" % (len(events), ", ".join(sorted({str(e[1]) for e in events if isinstance(e, list) and len(e) > 1}))))
        check("A: not recovered -> one error event, same text as before", len(a_err) == 1 and a_err[0][3] == "load failed: link /css/zz-test-missing-a.css", json.dumps(a_err)[:300])
        if a_err:
            held = a_err[0][0] - t_a
            check("A: it was held about 8 seconds before being reported", 7000 <= held <= 12000, "%d ms" % held)
        check("A: no 'recovered' note for a file that never loaded", len(a_rec) == 0)
        check("B: recovering -> no error event", len(b_err) == 0, json.dumps(b_err)[:300])
        check("B: recovering -> one 'recovered' event, how = reload", len(b_rec) == 1 and (b_rec[0][4] or {}).get("how") == "reload", json.dumps(b_rec)[:300])
        check("C: the retry loaded it -> no error event", len(c_err) == 0 and tries["n"] == 2, "%s after %d request(s)" % (json.dumps(c_err)[:200], tries["n"]))
        check("C: the retry loaded it -> one 'recovered' event, how = retry", len(c_rec) == 1 and (c_rec[0][4] or {}).get("how") == "retry", json.dumps(c_rec)[:200])
        check("unbuilt source: no build id is sent (it is only set by the bundler)", all("b" not in (e[4] or {}) for e in a_err))
        b.close()
finally:
    srv.terminate()
print("\n%d failed" % len(fails) if fails else "\nall passed")
sys.exit(1 if fails else 0)
