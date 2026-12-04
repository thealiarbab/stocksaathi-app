"""Step 3 of the logo build: look at the files collect.mjs saved for each
company, pick the best one, and write our own 128x128 WebP for it.

usage: python -I scripts/logos/make.py <work_dir> [--only=KEY,KEY] [--junk=<json list of sha>]
  reads  <work_dir>/raw/<key>/meta.json and the files beside it
  writes <work_dir>/out/<key>.webp       the first choice
         <work_dir>/alt/<key>.webp       the second choice, when there is one
         <work_dir>/made.json            what was chosen for every company, and why

The raw files are untrusted. They are opened only by PIL (bitmaps) or drawn
as an <img> in a browser page with scripts and network off (SVG), and what
is written is always re-encoded by us.

A picture is made to sit in a circle: an app-style icon (a square filled
edge to edge) is kept whole; anything else is trimmed to its ink and
fitted inside the circle on white, or on dark when the logo itself is light.
A wide logo made of a symbol and a name is also tried as the symbol alone,
which reads far better at 40 px; the whole logo stays as the second choice.
"""
import base64
import json
import math
import statistics
import sys
import warnings
from collections import Counter
from pathlib import Path

from PIL import Image, ImageChops, ImageOps

warnings.filterwarnings("ignore", category=DeprecationWarning)
Image.MAX_IMAGE_PIXELS = 30_000_000
WORK = Path(sys.argv[1]).resolve()
ONLY = set(next((a[7:] for a in sys.argv if a.startswith("--only=")), "").split(",")) - {""}
JUNK_FILE = next((a[7:] for a in sys.argv if a.startswith("--junk=")), "")
RAW, OUT, ALT = WORK / "raw", WORK / "out", WORK / "alt"
SIZE = 128
SAFE = 0.90            # the ink's diagonal may use this much of the circle
WHITE, DARK = (255, 255, 255), (27, 31, 42)
KIND = {"hand": 30.0, "wiki": 20.0, "shot": 3.4, "apple": 3.0, "manifest": 3.0, "tile": 2.5, "icon": 2.0, "svgicon": 2.2, "favicon": 1.5, "page": 2.0}
BITMAPS = ["PNG", "JPEG", "GIF", "WEBP", "ICO", "BMP", "AVIF"]


def lum(c):
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]


def open_bitmap(path):
    im = Image.open(path, formats=BITMAPS)
    if getattr(im, "n_frames", 1) > 1:
        im.seek(0)
    im.load()
    return im.convert("RGBA")


def border_colour(rgb):
    """The colour round the edge of the picture, and how much of the edge has it."""
    w, h = rgb.size
    px = rgb.load()
    edge = [px[x, y] for x in range(w) for y in (0, h - 1)] + [px[x, y] for y in range(h) for x in (0, w - 1)]
    common = Counter((r // 8, g // 8, b // 8) for r, g, b in edge).most_common(1)[0][0]
    near = [c for c in edge if abs(c[0] // 8 - common[0]) <= 2 and abs(c[1] // 8 - common[1]) <= 2 and abs(c[2] // 8 - common[2]) <= 2]
    avg = tuple(sum(c[i] for c in near) // len(near) for i in range(3))
    return avg, len(near) / len(edge)


def study(im):
    """How to place this picture: {mode, ink, mask, bg, ...} or None when it is empty."""
    w, h = im.size
    if w < 16 or h < 16:
        return None
    alpha = im.getchannel("A")
    see_through = sum(alpha.histogram()[:40]) / (w * h)
    info = {}
    if see_through > 0.02:
        mask = alpha.point(lambda a: 255 if a > 40 else 0)
        box = mask.getbbox()
        if not box:
            return None
        whole = box[2] - box[0] >= 0.96 * w and box[3] - box[1] >= 0.96 * h
        if see_through < 0.30 and whole and 0.8 <= w / h <= 1.25:
            # An app-style icon: a filled square with its corners rounded off.
            main = main_colour(im)
            if main:
                return measure(on_one_colour(Image.alpha_composite(Image.new("RGBA", im.size, main + (255,)), im).convert("RGB"), main) or {"mode": "cover", "ink": im, "bg": main})
            rgb = Image.alpha_composite(Image.new("RGBA", im.size, WHITE + (255,)), im).convert("RGB")
            return measure({"mode": "cover", "ink": rgb.crop((round(0.10 * w), round(0.10 * h), round(0.90 * w), round(0.90 * h))).convert("RGBA"), "bg": WHITE})
        ink = im.crop(box)
        small = ink.resize((min(64, ink.width), min(64, ink.height)))
        pts = [p for p in small.getdata() if p[3] > 40]
        if not pts:
            return None
        white = sum(1 for p in pts if lum(p) > 232) / len(pts)
        black = sum(1 for p in pts if lum(p) < 45) / len(pts)
        # White parts vanish on white: such a logo was drawn for a dark page.
        info.update(mode="fit", ink=ink, mask=mask.crop(box), bg=DARK if (white > 0.25 and white > black) else WHITE)
    else:
        rgb = Image.alpha_composite(Image.new("RGBA", im.size, WHITE + (255,)), im).convert("RGB")
        edge, same = border_colour(rgb)
        squarish = 0.8 <= w / h <= 1.25
        if same > 0.9:
            placed = on_one_colour(rgb, edge)
            if not placed:
                return None
            info.update(placed)
        elif squarish:
            main = main_colour(im)
            placed = on_one_colour(rgb, main) if main else None
            info.update(placed or {"mode": "cover", "ink": rgb.convert("RGBA"), "bg": edge})      # fills its square: an icon, or a photograph
        else:
            info.update(mode="fit", ink=rgb.convert("RGBA"), bg=WHITE, photo=True)
    return measure(info)


def on_one_colour(rgb, edge):
    """A picture with one colour all round its edge: the ink, trimmed, to be fitted on that colour.
    A square icon on its own colour is handled here too, so the circle never cuts what is in it."""
    mask = ImageChops.difference(rgb, Image.new("RGB", rgb.size, edge)).convert("L").point(lambda v: 255 if v > 26 else 0)
    box = mask.getbbox()
    if not box:
        return None
    return {"mode": "fit", "ink": rgb.crop(box).convert("RGBA"), "mask": mask.crop(box), "bg": WHITE if min(edge) > 236 else edge}


def main_colour(im):
    """The one colour that covers at least 45% of the picture, or None. An app icon is
    such a colour with a mark on it, and the mark may run right to the edge."""
    small = im.resize((64, 64))
    pts = [p[:3] for p in small.getdata() if p[3] > 200]
    if len(pts) < 1000:
        return None
    (bin_, n), = Counter((r // 12, g // 12, b // 12) for r, g, b in pts).most_common(1)
    if n < 0.45 * len(pts):
        return None
    near = [c for c in pts if (c[0] // 12, c[1] // 12, c[2] // 12) == bin_]
    return tuple(sum(c[i] for c in near) // len(near) for i in range(3))


def measure(info):
    ink = info["ink"]
    iw, ih = ink.size
    info["res"] = min(iw, ih) if info["mode"] == "cover" else max(iw, ih)
    info["aspect"] = round(max(iw, ih) / max(1, min(iw, ih)), 2)
    info["tall"] = ih > 1.6 * iw
    tiny = ink.convert("RGB").resize((48, 48))
    info["colours"] = len(set((r // 16, g // 16, b // 16) for r, g, b in tiny.getdata()))
    return info


def runs(flags):
    out, start = [], None
    for i, f in enumerate(flags):
        if f and start is None:
            start = i
        elif not f and start is not None:
            out.append((start, i)); start = None
    if start is not None:
        out.append((start, len(flags)))
    return out


def symbol_of(info):
    """For a wide logo made of a symbol and a name: the symbol alone, or None.
    The symbol is the first or last block of ink, about as wide as it is tall,
    set apart by a gap wider than the gaps between letters, or taller than the name."""
    mask = info.get("mask")
    if info["mode"] != "fit" or mask is None or info.get("photo"):
        return None
    w, h = mask.size
    if w < 2.2 * h or h < 44:
        return None
    px = mask.load()
    floor = max(1, round(0.02 * h))
    cols = runs([sum(1 for y in range(h) if px[x, y]) >= floor for x in range(w)])
    if len(cols) < 4:
        return None
    gaps = [cols[i + 1][0] - cols[i][1] for i in range(len(cols) - 1)]

    def rows_of(x0, x1):
        r = runs([any(px[x, y] for x in range(x0, x1, max(1, (x1 - x0) // 40))) for y in range(h)])
        return (r[0][0], r[-1][1]) if r else (0, 0)

    for side in ("left", "right"):
        seg = cols[0] if side == "left" else cols[-1]
        gap = gaps[0] if side == "left" else gaps[-1]
        rest_gaps = gaps[1:] if side == "left" else gaps[:-1]
        mw = seg[1] - seg[0]
        if not (0.45 * h <= mw <= 1.7 * h) or not rest_gaps:
            continue
        top, bottom = rows_of(*seg)
        mh = bottom - top
        if mh < 0.6 * h:
            continue
        other = (cols[1][0], cols[-1][1]) if side == "left" else (cols[0][0], cols[-2][1])
        rt, rb = rows_of(*other)
        apart = gap >= 1.6 * statistics.median(rest_gaps) and gap >= 0.03 * w
        taller = mh >= 1.2 * max(1, rb - rt)
        if apart or taller:
            box = (seg[0], top, seg[1], bottom)
            return measure({"mode": "fit", "ink": info["ink"].crop(box), "bg": info["bg"], "symbol": True})
    return None


def score(kind, page_score, s):
    v = KIND.get(kind, 1.5)
    if kind == "page" and page_score:
        v += min(1.0, (page_score - 3) * 0.25)
    if kind == "shot" and page_score:
        v += min(1.0, (page_score - 5) * 0.15)
    r = s["res"]
    v += 3.0 if r >= 160 else 2.5 if r >= 96 else 1.5 if r >= 64 else 0.5 if r >= 48 else -3.0
    if s["mode"] == "cover":
        # Only an icon may fill its square. A page picture that does is a banner or a photograph.
        v += 1.5 if kind not in ("page", "shot") else -10.0
        if r < 64:
            v -= 3.0
    else:
        a = s["aspect"]
        v += 2.0 if a <= 1.3 else 1.2 if a <= 2 else 0.4 if a <= 3.2 else -0.6 if a <= 5 else -2.0
        if s["tall"]:
            v -= 1.0
    if s.get("symbol"):
        v -= 0.4            # a cut can be wrong; the eye check sees it beside the name
    if s.get("photo"):
        v -= 4.0
    if s["colours"] > (500 if kind in ("page", "shot") else 900):          # a photograph, not a logo
        v -= 10.0 if kind in ("page", "shot") else 3.0
    if s["colours"] <= 1:
        v -= 6.0
    if kind in ("hand", "wiki"):
        v = max(v, KIND[kind] - (0.4 if s.get("symbol") else 0))
    return round(v, 2)


def render(s):
    ink = s["ink"]
    if s["mode"] == "cover":
        return ImageOps.fit(Image.alpha_composite(Image.new("RGBA", ink.size, s["bg"] + (255,)), ink).convert("RGB"), (SIZE, SIZE), Image.LANCZOS)
    canvas = Image.new("RGB", (SIZE, SIZE), s["bg"])
    iw, ih = ink.size
    k = SAFE * SIZE / math.hypot(iw, ih)
    nw, nh = max(1, round(iw * k)), max(1, round(ih * k))
    ink = ink.resize((nw, nh), Image.LANCZOS)
    canvas.paste(ink, ((SIZE - nw) // 2, (SIZE - nh) // 2), ink)
    return canvas


def draw_svgs(jobs):
    """SVG files drawn to PNG by a browser page that can run no script and reach no network."""
    if not jobs:
        return
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(java_script_enabled=False, offline=True, viewport={"width": 1400, "height": 900}, device_scale_factor=1)
        page = ctx.new_page()
        for n, (src, dst) in enumerate(jobs):
            try:
                data = base64.b64encode(src.read_bytes()).decode()
                page.set_content('<html><body style="margin:0;background:transparent"><img id="i" style="height:256px;max-width:1300px;display:block" src="data:image/svg+xml;base64,%s"></body></html>' % data)
                page.wait_for_timeout(60)
                page.locator("#i").screenshot(path=str(dst), omit_background=True, timeout=5000)
            except Exception:  # noqa: BLE001
                pass
            if n % 200 == 199:
                print("  drawn", n + 1, "of", len(jobs), "SVG files", flush=True)
        browser.close()


def describe(v, f, s):
    bg = s["bg"]
    return {"kind": f["kind"] + ("+symbol" if s.get("symbol") else ""), "url": f["url"], "sha": f["sha"], "score": v, "res": s["res"], "aspect": s["aspect"], "mode": s["mode"],
            "bg": "dark" if bg == DARK else "white" if bg == WHITE else "#%02x%02x%02x" % bg}


def read(path):
    """A record file, or None when it is missing or was cut off while being written."""
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return None


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    OUT.mkdir(exist_ok=True)
    ALT.mkdir(exist_ok=True)
    junk = set(json.loads(Path(JUNK_FILE).read_text(encoding="utf-8"))) if JUNK_FILE else set()
    metas = []
    names = {t["key"]: t for t in json.loads((WORK / "targets.json").read_text(encoding="utf-8"))}
    for d in sorted(RAW.iterdir()):
        if ONLY and d.name not in ONLY:
            continue
        mp, sp = d / "meta.json", d / "shot.json"
        meta, shot, hand, wiki = read(mp), read(sp), read(d / "hand.json"), read(d / "wiki.json")
        if wiki and not wiki.get("file"):
            wiki = None
        if not meta and not shot and not hand and not wiki:
            continue
        t = names.get(d.name, {})
        m = meta if meta else {"symbol": t.get("symbol", ""), "name": t.get("name", ""), "up": False, "files": []}
        if shot:          # the logo as the page shows it, taken by shots.py
            m["up"] = m["up"] or bool(shot.get("site"))
            m.setdefault("site", shot.get("site", ""))
            for sh in shot.get("shots", []):
                m["files"].append({"file": sh["file"], "kind": "shot", "url": "as shown on " + shot.get("site", ""), "sha": "shot-" + d.name + "-" + sh["file"], "score": sh["score"]})
        if wiki:          # the logo the company's Wikipedia article or Wikidata entry names (wiki.py)
            m["up"] = True
            m["files"].append({"file": wiki["file"], "kind": "wiki", "url": wiki["url"], "sha": wiki["sha"], "score": 0})
        if hand:          # a picture chosen by hand (hand.mjs)
            m["up"] = True
            m["files"].append({"file": hand["file"], "kind": "hand", "url": hand["url"], "sha": hand["sha"], "score": 0})
        metas.append((d, m))
    jobs = [(d / f["file"], d / (f["file"] + ".png")) for d, m in metas for f in m["files"] if f["file"].endswith(".svg") and not (d / (f["file"] + ".png")).exists()]
    print("companies", len(metas), "| SVG files to draw", len(jobs), flush=True)
    draw_svgs(jobs)

    made, tally = {}, Counter()
    for n, (d, m) in enumerate(metas):
        best = []
        for f in m["files"]:
            if f["sha"] in junk:
                continue
            path = d / (f["file"] + ".png" if f["file"].endswith(".svg") else f["file"])
            try:
                s = study(open_bitmap(path))
                sym = symbol_of(s) if s else None
            except Exception:  # noqa: BLE001
                s = sym = None
            for one in (s, sym):
                if one:
                    best.append((score(f["kind"], f.get("score") or 0, one), f, one))
        best.sort(key=lambda b: -b[0])
        rec = {"symbol": m["symbol"], "name": m["name"], "site": m.get("site", ""), "up": m["up"]}
        good = [b for b in best if b[2]["res"] >= 40 and b[0] >= 3.5]
        if good:
            # The second choice is the best one that is a different picture, not the same file cut another way first.
            if good[0][2].get("symbol"):      # a cut can be wrong: keep the whole logo it was cut from
                second = next((b for b in good[1:] if b[1]["sha"] == good[0][1]["sha"]), None)
            else:
                second = next((b for b in good[1:] if b[1]["sha"] != good[0][1]["sha"] and not b[2].get("symbol")), None)
            for slot, b, folder in (("pick", good[0], OUT), ("alt", second, ALT)):
                if b:
                    render(b[2]).save(folder / (d.name + ".webp"), "WEBP", quality=88, method=6)
                    rec[slot] = describe(*b)
                else:
                    (folder / (d.name + ".webp")).unlink(missing_ok=True)
            tally["made"] += 1
            tally["made from " + rec["pick"]["kind"]] += 1
        else:
            for folder in (OUT, ALT):
                (folder / (d.name + ".webp")).unlink(missing_ok=True)
            tally["nothing usable" if m["up"] else "site did not open"] += 1
        made[d.name] = rec
        if n % 500 == 499:
            print("  studied", n + 1, "of", len(metas), flush=True)
    if ONLY and (WORK / "made.json").exists():
        old = json.loads((WORK / "made.json").read_text(encoding="utf-8"))
        old.update(made)
        made = old
    (WORK / "made.json").write_text(json.dumps(made), encoding="utf-8")
    print(" | ".join("%s %d" % kv for kv in sorted(tally.items(), key=lambda kv: -kv[1])), flush=True)
    sizes = [p.stat().st_size for p in OUT.glob("*.webp")]
    if sizes:
        print("files", len(sizes), "| total %.1f MB | average %.1f KB | largest %.1f KB" % (sum(sizes) / 1e6, sum(sizes) / len(sizes) / 1024, max(sizes) / 1024), flush=True)


if __name__ == "__main__":
    main()
