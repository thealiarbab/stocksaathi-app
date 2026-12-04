"""Step 2e of the logo build: the logo from a site that turns a headless browser away.

Opens each site in a real, visible Chrome window, one at a time, finds the
logo where it sits on the page (top left, linked to the home page, called a
logo) and saves the file itself: the picture the page loaded, fetched from
inside the page, or the drawing for a logo drawn inline. Saved as the
company's hand pick, so make.py ranks it first and the eye check sees it.

usage: python scripts/logos/realchrome.py <work_dir> --only=KEY,KEY [--site=KEY=address,...]
  writes <work_dir>/raw/<key>/hand.<ext> and hand.json
"""
import base64
import hashlib
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

WORK = Path(sys.argv[1]).resolve()
ONLY = [k for k in next((a[7:] for a in sys.argv if a.startswith("--only=")), "").split(",") if k]
LIST = next((a[7:] for a in sys.argv if a.startswith("--list=")), "")
if LIST:      # a file of keys, one run for many companies
    ONLY = [k for k in Path(LIST).read_text(encoding="utf-8").split(",") if k]
PART = next((a[7:] for a in sys.argv if a.startswith("--part=")), "")
if PART:      # "1/2": every second key, so two windows can share one list
    i, n = (int(x) for x in PART.split("/"))
    ONLY = ONLY[i - 1::n]
SITES = dict(x.split("=", 1) for x in next((a[7:] for a in sys.argv if a.startswith("--site=")), "").split(",") if "=" in x)

FIND = r"""async () => {
  await new Promise((r) => setTimeout(r, 1800));
  const W = innerWidth;
  const B = /award|certif|badge|partner|client|payment|google|facebook|twitter|linkedin|instagram|youtube|whatsapp|flag|banner|slide|arrow|g20|azadi|emblem|anniversar|years|(^|[^a-z])(menu|search|cart|user|login|close|phone|mail|chat)([^a-z]|$)/i;
  const A = (e) => ' ' + (e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className || '') + ' ' + (e.id || '') + ' ' + (e.getAttribute('alt') || '') + ' ' + ((e.getAttribute('src') || '').split('?')[0].split('/').pop());
  const Wd = (el) => { let s = ''; let e = el; for (let i = 0; i < 4 && e && e !== document.body; i++, e = e.parentElement) s += A(e); return s.toLowerCase(); };
  const H = (a) => { try { const u = new URL(a.href, location.href); return u.origin === location.origin && (u.pathname === '/' || /^\/(index|home|default)(\.\w+)?$/i.test(u.pathname) || /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(u.pathname)); } catch (e) { return false; } };
  const o = []; const S = new Set();
  const C = (el, k) => {
    if (S.has(el)) return; S.add(el);
    const r = el.getBoundingClientRect();
    if (r.width < 24 || r.height < 14 || r.top < -2 || r.top > 260 || r.width > 0.62 * W || r.height > 230) return;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity < 0.3) return;
    const w = Wd(el); const l = el.closest('a[href]');
    let s = 0;
    if (/logo|brand/.test(w) && !/logout/.test(w)) s += 3;
    if (l && H(l)) s += 3;
    if (r.left < 0.34 * W) s += 2;
    if (r.top < 120) s += 1;
    if (el.closest('header, nav, [class*="header" i]')) s += 1;
    if (B.test(A(el).toLowerCase())) s -= 6;
    let src = '';
    if (k === 'img') src = el.currentSrc || el.src;
    if (k === 'bg') { const m = cs.backgroundImage.match(/url\(["']?([^"')]+)/); src = m ? new URL(m[1], location.href).href : ''; }
    o.push({ el, s, k, src, w: Math.round(r.width), h: Math.round(r.height) });
  };
  document.querySelectorAll('img').forEach((e) => C(e, 'img'));
  document.querySelectorAll('svg').forEach((e) => { if (!e.parentElement.closest('svg')) C(e, 'svg'); });
  document.querySelectorAll('header a, nav a, [class*="logo" i], [id*="logo" i]').forEach((e) => { const b = getComputedStyle(e).backgroundImage; if (b && /url\(/.test(b) && !e.querySelector('img, svg')) C(e, 'bg'); });
  o.sort((a, b) => b.s - a.s);
  const x = o[0];
  if (!x || x.s < 4) return { none: true, title: document.title };
  x.el.setAttribute('data-logo-pick', '1');
  const r = { s: x.s, k: x.k, src: x.src, w: x.w, h: x.h, title: document.title };
  if (x.k === 'svg') {
    const c = x.el.cloneNode(true); const a = [x.el, ...x.el.querySelectorAll('*')]; const b = [c, ...c.querySelectorAll('*')];
    a.forEach((e, i) => { const s = getComputedStyle(e); if (b[i].setAttribute) { b[i].setAttribute('fill', s.fill); if (s.stroke && s.stroke !== 'none') b[i].setAttribute('stroke', s.stroke); } });
    if (!c.getAttribute('viewBox')) c.setAttribute('viewBox', '0 0 ' + x.w + ' ' + x.h);
    c.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); c.setAttribute('width', x.w); c.setAttribute('height', x.h);
    r.svg = c.outerHTML;
  } else if (r.src) {
    try {
      const res = await fetch(r.src, { credentials: 'include' });
      const buf = new Uint8Array(await res.arrayBuffer());
      let bin = ''; for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
      r.b64 = btoa(bin);
    } catch (e) { r.fetchErr = String(e).slice(0, 60); }
  }
  return r;
}"""


def sniff(b):
    if b[:4] == b"\x89PNG": return "png"
    if b[:3] == b"\xff\xd8\xff": return "jpg"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP": return "webp"
    if b[:3] == b"GIF": return "gif"
    if b"<svg" in b[:800].lower(): return "svg"
    if b[4:12].find(b"ftypavif") >= 0: return "avif"
    return ""


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    targets = {t["key"]: t for t in json.loads((WORK / "targets.json").read_text(encoding="utf-8"))}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=False, args=["--window-size=1366,850", "--window-position=-2400,0"])
        ctx = browser.new_context(viewport={"width": 1366, "height": 800}, device_scale_factor=2, locale="en-IN")
        for key in ONLY:
            page = ctx.new_page()      # a fresh tab each time: a stuck page cannot block the next site
            t = targets.get(key, {})
            site = SITES.get(key) or (t.get("sites") or [""])[0]
            d = WORK / "raw" / key
            d.mkdir(parents=True, exist_ok=True)
            try:
                page.goto("https://" + site if not site.startswith("http") else site, wait_until="domcontentloaded", timeout=20000)
                page.wait_for_timeout(700)
                r = page.evaluate(FIND)
            except Exception as e:  # noqa: BLE001
                print(key, "| did not open:", str(e).splitlines()[0][:70], flush=True)
                page.close()
                continue
            if r.get("none"):
                print(key, "| no logo found |", r.get("title", "")[:50], flush=True)
                page.close()
                continue
            data, url = b"", r.get("src") or ("inline drawing on " + site)
            if r.get("svg"):
                data = r["svg"].encode("utf-8")
            elif r.get("b64"):
                data = base64.b64decode(r["b64"])
            ext = sniff(data) if data else ""
            if not ext:
                # The file could not be read: keep the logo as the page draws it.
                page.locator("[data-logo-pick]").first.screenshot(path=str(d / "hand.png"))
                data, ext, url = (d / "hand.png").read_bytes(), "png", "as shown on " + site
            for old in d.glob("hand.*"):
                if old.name != "hand." + ext:
                    old.unlink()
            (d / ("hand." + ext)).write_bytes(data)
            (d / "hand.json").write_text(json.dumps({"url": url[:300], "file": "hand." + ext, "sha": hashlib.sha1(data).hexdigest()[:12]}), encoding="utf-8")
            print(key, "|", r["k"], ext, r["w"], "x", r["h"], "|", url[:90], flush=True)
            page.close()
        browser.close()


main()
