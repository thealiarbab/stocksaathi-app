"""Step 4c of the logo build: every picture a company has, side by side, to choose one by hand.

For a big company whose automatic pick was refused. Each cell is one picture
already collected for it (markup files, page screenshots, Wikipedia, hand
picks), drawn the way the app would draw it, plus its symbol alone when the
picture is a wide logo with a symbol at one end.

usage: python -I scripts/logos/candidates.py <work_dir> KEY,KEY,... --out=name
  writes <work_dir>/sheets/<name>.png and <name>.json  {"<row>.<col>": [key, file, "whole"|"symbol"]}
choose.py then copies the chosen picture in as the company's hand pick.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import make  # noqa: E402  (study, symbol_of, render, open_bitmap)
from PIL import Image, ImageDraw, ImageFont  # noqa: E402

WORK = Path(sys.argv[1]).resolve()
KEYS = sys.argv[2].split(",")
NAME = next((a[6:] for a in sys.argv if a.startswith("--out=")), "cand")
PAGE, TEXT, DIM = (10, 12, 18), (226, 229, 236), (150, 156, 170)
LOGO, COLS = 80, 9
font = ImageFont.truetype("C:/Windows/Fonts/segoeui.ttf", 14)
bold = ImageFont.truetype("C:/Windows/Fonts/segoeuib.ttf", 14)
targets = {t["key"]: t for t in json.loads((WORK / "targets.json").read_text(encoding="utf-8"))}


def circle(im):
    im = im.convert("RGB").resize((LOGO * 2, LOGO * 2), Image.LANCZOS)
    m = Image.new("L", im.size, 0)
    ImageDraw.Draw(m).ellipse([0, 0, im.width - 1, im.height - 1], fill=255)
    out = Image.new("RGB", im.size, PAGE)
    out.paste(im, (0, 0), m)
    return out.resize((LOGO, LOGO), Image.LANCZOS)


rows, index = [], {}
for r, key in enumerate(KEYS):
    d = WORK / "raw" / key
    cells = []
    for f in sorted(d.iterdir()):
        n = f.name
        if f.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".avif", ".bmp") or n.endswith(".svg.png") and False:
            continue
        try:
            s = make.study(make.open_bitmap(f))
        except Exception:  # noqa: BLE001
            continue
        if not s or s["res"] < 24:
            continue
        cells.append((n, "whole", make.render(s)))
        sym = make.symbol_of(s)
        if sym:
            cells.append((n, "symbol", make.render(sym)))
        if len(cells) >= COLS:
            break
    rows.append((key, cells[:COLS]))
    for c, (n, part, _) in enumerate(cells[:COLS]):
        index["%d.%d" % (r, c)] = [key, n, part]

cw, ch, lw = LOGO + 12, LOGO + 8, 230
sheet = Image.new("RGB", (lw + COLS * cw + 10, len(rows) * ch + 10), PAGE)
dr = ImageDraw.Draw(sheet)
for r, (key, cells) in enumerate(rows):
    y = 6 + r * ch
    t = targets.get(key, {})
    dr.text((8, y + 18), "%d  %s" % (r, (t.get("name") or key).replace(" Limited", "")[:26]), font=bold, fill=TEXT)
    dr.text((8, y + 40), t.get("symbol", key), font=font, fill=DIM)
    for c, (_, _, im) in enumerate(cells):
        x = lw + c * cw
        sheet.paste(circle(im), (x, y))
        dr.text((x + 2, y + LOGO - 16), str(c), font=bold, fill=(255, 80, 80))
(WORK / "sheets").mkdir(exist_ok=True)
sheet.save(WORK / "sheets" / (NAME + ".png"))
(WORK / "sheets" / (NAME + ".json")).write_text(json.dumps(index), encoding="utf-8")
print(NAME, sheet.size, "companies", len(rows), "pictures", len(index))
