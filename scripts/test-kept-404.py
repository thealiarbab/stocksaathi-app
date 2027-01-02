"""A "not found" kept for a year by the browser must not keep a page dead.

/assets/ answers are immutable, a 404 too. A page's code asked for in the seconds
a deploy goes out can get one, and a plain reload finds it in the browser's cache
again. js/features/styles.js reloadFresh() asks past the cache first.
Own small server, real browser cache, no network. Usage: python scripts/test-kept-404.py
"""
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

FEATURES = Path(__file__).resolve().parent.parent / "js/features"
FILES = {"/" + n: (FEATURES / n).read_bytes() for n in ("styles.js", "orderWay.js")}     # styles.js loads the other one
state = {"deploying": True, "asked": 0}
PAGE = b"""<!doctype html><p id=o>-</p><script type=module>
import { reloadForNewBuild, reloadFresh } from "/styles.js";
const o = document.getElementById("o");
try { o.textContent = (await import(NAME)).default; }
catch (e) { window.failed = e; o.textContent = "broken"; if (location.pathname === "/auto") reloadForNewBuild(e); window.again = () => reloadFresh(e); }
</script>"""


class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def do_GET(self):
        code, kind, body, keep = 200, "text/javascript", FILES.get(self.path), "no-store"
        if self.path.startswith("/assets/"):
            state["asked"] += 1
            keep = "public, max-age=31536000, immutable"
            inner = self.path.endswith("inner.js")
            if inner and state["deploying"]: code, body = 404, b"no"
            else: body = b'export default "fine";' if inner else b'export { default } from "/assets/inner.js";'
        elif body is None:
            name = b'"/assets/inner.js"' if self.path != "/nested" else b'"/assets/outer.js"'
            kind, body = "text/html", PAGE.replace(b"NAME", name)
        self.send_response(code)
        for k, v in (("Content-Type", kind), ("Cache-Control", keep), ("Content-Length", str(len(body)))): self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)


srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
base, bad = f"http://127.0.0.1:{srv.server_port}", 0


def check(name, ok, got=""):
    global bad
    bad += not ok
    print("ok  " if ok else "FAIL", name, "" if ok else got)


with sync_playwright() as pw:
    b = pw.chromium.launch()
    for path in ("/page", "/nested"):
        state.update(deploying=True, asked=0)
        c = b.new_context(); p = c.new_page(); text = lambda: p.locator("#o").inner_text()
        p.goto(base + path); p.wait_for_function("o.textContent !== '-'")
        check(f"{path}: broken while the deploy goes out", text() == "broken", text())
        state["deploying"] = False
        p.reload(); p.wait_for_function("o.textContent !== '-'")
        check(f"{path}: a plain reload stays broken (the fault itself)", text() == "broken", text())
        p.evaluate("void again()")
        p.wait_for_function("o.textContent === 'fine'", timeout=8000)
        check(f"{path}: Reload page brings it back", True); c.close()
    state.update(deploying=True)
    c = b.new_context(); p = c.new_page()
    p.goto(base + "/page"); p.wait_for_function("o.textContent === 'broken'"); state["deploying"] = False
    p.goto(base + "/auto"); p.wait_for_function("o.textContent === 'fine'", timeout=8000)
    check("the page's own one reload brings it back", True); c.close(); b.close()
print("FAILED" if bad else "ALL PASSED")
raise SystemExit(1 if bad else 0)
