"""Step 2b of the logo build: the logo as the company's own page shows it.

collect.mjs reads a page's markup, which misses a logo drawn inline, set as
a background, or added by script, and on a large company's site it is often
fooled by a campaign logo. This opens the page in a real browser and takes
the picture from where a site's logo sits: the first graphic at the top
left of the page, usually a link to the home page.

usage: python scripts/logos/shots.py <work_dir> [--first=N] [--count=N] [--only=KEY,KEY] [--workers=6]
  reads  <work_dir>/targets.json (written by collect.mjs)
  writes <work_dir>/raw/<key>/shot0.png, shot1.png and shot.json
Safe to stop and run again: companies with a shot.json are skipped.

The pictures are screenshots this script takes itself; nothing a site sends is saved.
"""
import json
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

WORK = Path(sys.argv[1]).resolve()


def arg(name, default=""):
    return next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--" + name + "=")), default)


FIRST, COUNT, WORKERS = int(arg("first", "0")), int(arg("count", "0")), int(arg("workers", "6"))
ONLY = set(arg("only").split(",")) - {""}
RULES = 2
REFUSED = ("access denied", "forbidden", "attention required", "just a moment", "request blocked", "not acceptable", "are you a robot", "captcha", "pardon our interruption", "security check")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

# Runs in the page: mark the two most likely logo elements and say why.
FIND = r"""(tokens) => {
  const vw = innerWidth;
  // Words on the picture itself that say it is something else.
  const BLOCK = /trust-?seal|award|certif|badge|partner|client|sponsor|payment|google|facebook|twitter|linkedin|instagram|youtube|whatsapp|flag|banner|slider|slide|arrow|sprite|loader|play-?store|app-?store|g20|azadi|swachh|make-?in-?india|khelo|tiranga|emblem|gov(t|ernment)?[-_ ]|helpline|caution|accessib|(^|[^a-z])(menu|search|cart|user|login|account|close|hamburger|toggle|phone|call|mail|chat|lang|language)([^a-z]|$)/i;
  // Words on what holds the picture that say the whole strip is something else.
  const BLOCK_NEAR = /partner|client|sponsor|award|certif|carousel|slider|swiper|banner|footer|social|cookie|consent|popup|modal/i;
  const attrs = (e) => ' ' + (e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className || '') + ' ' + (e.id || '') + ' ' + (e.getAttribute('alt') || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('title') || '') + ' ' + ((e.getAttribute('src') || '').split(/[?#]/)[0].split('/').pop());
  const words = (el) => { let s = ''; let e = el; for (let i = 0; i < 4 && e && e !== document.body; i++, e = e.parentElement) s += attrs(e); return s.toLowerCase(); };
  const isHome = (a) => { try { const u = new URL(a.href, location.href); return u.origin === location.origin && (u.pathname === '/' || u.pathname === location.pathname || /^\/(index|home|default)(\.\w+)?$/i.test(u.pathname) || /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(u.pathname)); } catch (e) { return false; } };
  const out = [];
  const seen = new Set();
  const consider = (el, kind) => {
    if (seen.has(el)) return; seen.add(el);
    const r = el.getBoundingClientRect();
    if (r.width < 24 || r.height < 14 || r.top < -2 || r.top > 260 || r.left < -2 || r.right > vw + 2) return;
    if (r.width > 0.62 * vw || r.height > 230 || r.width * r.height < 500) return;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity < 0.3) return;
    const w = words(el);
    const link = el.closest('a[href]');
    let score = 0; const why = [];
    if (/logo|brand/.test(w) && !/logout/.test(w)) { score += 3; why.push('named'); }
    if (link && isHome(link)) { score += 3; why.push('home link'); }
    if (tokens.some((t) => w.replace(/[^a-z0-9]/g, '').includes(t))) { score += 2; why.push('name'); }
    if (r.left < 0.34 * vw) { score += 2; why.push('left'); } else if (Math.abs((r.left + r.right) / 2 - vw / 2) < 0.08 * vw && r.top < 130) { score += 1; why.push('centre'); }
    if (r.top < 120) { score += 1; }
    if (el.closest('header, nav, [class*="header" i], [class*="navbar" i], [id*="header" i]')) { score += 1; why.push('header'); }
    if (BLOCK.test(attrs(el).toLowerCase()) || BLOCK_NEAR.test(w)) { score -= 6; why.push('blocked'); }
    if (kind === 'svg' && r.width < 40 && r.height < 40) score -= 2;      // an icon button, not a logo
    out.push({ el, score, why: why.join('+'), kind, top: r.top, left: r.left, w: Math.round(r.width), h: Math.round(r.height) });
  };
  document.querySelectorAll('img').forEach((el) => consider(el, 'img'));
  document.querySelectorAll('svg').forEach((el) => { if (!el.closest('svg svg') && !el.parentElement.closest('svg')) consider(el, 'svg'); });
  document.querySelectorAll('header a, nav a, [class*="logo" i], [class*="brand" i], [id*="logo" i]').forEach((el) => { const bg = getComputedStyle(el).backgroundImage; if (bg && bg !== 'none' && /url\(/.test(bg) && !el.querySelector('img, svg')) consider(el, 'background'); });
  out.sort((a, b) => b.score - a.score || a.top - b.top || a.left - b.left);
  const best = out.filter((o) => o.score >= 5).slice(0, 2);
  best.forEach((o, i) => o.el.setAttribute('data-logo-shot', String(i)));
  return best.map((o) => ({ score: o.score, why: o.why, kind: o.kind, w: o.w, h: o.h, top: Math.round(o.top), left: Math.round(o.left) }));
}"""

GENERIC = {"limited", "ltd", "india", "indian", "industries", "industry", "company", "corporation", "corp", "enterprises", "enterprise", "international", "the", "and", "services", "service", "technologies", "technology", "solutions", "holdings", "holding", "finance", "financial", "bank", "group", "global", "products", "private", "pvt", "infra", "infrastructure", "projects", "engineering", "chemicals", "pharma", "pharmaceuticals", "steel", "power", "energy", "capital", "investments", "trading", "exports", "textiles", "mills"}


def tokens_of(t):
    words = [w for w in "".join(c if c.isalnum() else " " for c in t["name"].lower()).split() if len(w) >= 4 and w not in GENERIC][:2]
    sym = "".join(c for c in t["symbol"].lower() if c.isalnum())
    return words + ([sym] if len(sym) >= 3 else [])


def work(todo, lock, counts):
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        while True:
            with lock:
                if not todo:
                    break
                t = todo.pop()
            d = WORK / "raw" / t["key"]
            d.mkdir(parents=True, exist_ok=True)
            rec = {"site": "", "shots": [], "rules": RULES}
            ctx = browser.new_context(user_agent=UA, viewport={"width": 1366, "height": 800}, device_scale_factor=3, locale="en-IN", accept_downloads=False, ignore_https_errors=True)
            ctx.set_default_timeout(9000)
            try:
                page = ctx.new_page()
                page.on("dialog", lambda dlg: dlg.dismiss())
                for site in t["sites"][:2]:
                    try:
                        page.goto("https://" + site, wait_until="domcontentloaded", timeout=22000)
                    except Exception:  # noqa: BLE001
                        try:
                            page.goto("http://" + site, wait_until="domcontentloaded", timeout=18000)
                        except Exception:  # noqa: BLE001
                            continue
                    rec["site"] = site
                    break
                if rec["site"]:
                    try:
                        page.wait_for_load_state("load", timeout=7000)
                    except Exception:  # noqa: BLE001
                        pass
                    page.wait_for_timeout(1500)
                    title = (page.title() or "").lower()
                    if any(r in title for r in REFUSED):
                        # The site turns an automated browser away. Leave it alone; its logo comes from another route.
                        rec["refused"] = True
                if rec["site"] and not rec.get("refused"):
                    try:
                        page.keyboard.press("Escape")
                    except Exception:  # noqa: BLE001
                        pass
                    found = page.evaluate(FIND, tokens_of(t))
                    if not found:      # a header that is put in after the page loads
                        page.wait_for_timeout(2800)
                        found = page.evaluate(FIND, tokens_of(t))
                    for i, f in enumerate(found):
                        try:
                            page.locator('[data-logo-shot="%d"]' % i).screenshot(path=str(d / ("shot%d.png" % i)), timeout=6000)
                            f["file"] = "shot%d.png" % i
                            rec["shots"].append(f)
                        except Exception:  # noqa: BLE001
                            pass
            except Exception as e:  # noqa: BLE001
                rec["err"] = str(e)[:80]
            finally:
                try:
                    ctx.close()
                except Exception:  # noqa: BLE001
                    pass
            (d / "shot.json").write_text(json.dumps(rec), encoding="utf-8")
            with lock:
                counts["done"] += 1
                counts["opened"] += 1 if rec["site"] else 0
                counts["shot"] += 1 if rec["shots"] else 0
                counts["refused"] += 1 if rec.get("refused") else 0
                if counts["done"] % 100 == 0:
                    print("done", counts["done"], "| opened", counts["opened"], "| logo found", counts["shot"], "| refused us", counts["refused"], flush=True)
        browser.close()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    targets = [t for t in json.loads((WORK / "targets.json").read_text(encoding="utf-8")) if t["sites"]]
    if ONLY:
        targets = [t for t in targets if t["key"] in ONLY or t["symbol"] in ONLY]
    else:
        targets = targets[FIRST:FIRST + COUNT] if COUNT else targets[FIRST:]
    def done(t):
        f = WORK / "raw" / t["key"] / "shot.json"
        try:
            return json.loads(f.read_text(encoding="utf-8")).get("rules") == RULES
        except Exception:  # noqa: BLE001
            return False

    todo = [t for t in targets if ONLY or not done(t)]
    print("companies", len(targets), "| to do now", len(todo), flush=True)
    todo.reverse()      # pop() takes the largest company first
    lock, counts = threading.Lock(), {"done": 0, "opened": 0, "shot": 0, "refused": 0}
    threads = [threading.Thread(target=work, args=(todo, lock, counts)) for _ in range(WORKERS)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    print("FINISHED", counts, flush=True)


main()
