"""Step 4 of the logo build: contact sheets for the eye check.

Every logo is looked at beside the company's name before it ships. A sheet
shows each picture the way the app draws it (in a circle, on the app's dark
page) with a number and the name under it.

usage: python -I scripts/logos/sheet.py <work_dir> <first> <count> [--alt] [--keys=KEY,KEY] [--out=name]
       python -I scripts/logos/sheet.py <work_dir> 0 0 --next=120 [--sheets=3]
       python -I scripts/logos/sheet.py <work_dir> 0 0 --bad
  companies are in targets.json order (largest first); <first> is 0-based.
  --alt     draw the second choice beside the first for each company
  --next=N  the next N companies that have a file, whose page has been opened by
            shots.py, and that have no verdict yet; named s001, s002, ...
  --bad     both choices for every company marked wrong and not settled yet; named b001, ...
  writes <work_dir>/sheets/<name>.png and <name>.txt (the key of every cell).
  verdict.py records what was seen.
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

WORK = Path(sys.argv[1]).resolve()
FIRST, COUNT = int(sys.argv[2]), int(sys.argv[3])
BAD = "--bad" in sys.argv
ALT = "--alt" in sys.argv or BAD
NEXT = int(next((a[7:] for a in sys.argv if a.startswith("--next=")), "0"))
SHEETS = int(next((a[9:] for a in sys.argv if a.startswith("--sheets=")), "1"))
KEYS = next((a[7:] for a in sys.argv if a.startswith("--keys=")), "").split(",")
NAME = next((a[6:] for a in sys.argv if a.startswith("--out=")), "")
PAGE, TEXT, DIM = (10, 12, 18), (226, 229, 236), (150, 156, 170)
LOGO = 92
F = "C:/Windows/Fonts/"
font = ImageFont.truetype(F + "segoeui.ttf", 15)
bold = ImageFont.truetype(F + "segoeuib.ttf", 15)


def circle(path):
    im = Image.open(path).convert("RGB").resize((LOGO * 2, LOGO * 2), Image.LANCZOS)
    mask = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask).ellipse([0, 0, im.width - 1, im.height - 1], fill=255)
    out = Image.new("RGB", im.size, PAGE)
    out.paste(im, (0, 0), mask)
    return out.resize((LOGO, LOGO), Image.LANCZOS)


def draw(rows, name, numbers=None):
    cols = 6 if ALT else 12
    cw = (LOGO * 2 + 26 if ALT else LOGO) + 18
    ch = LOGO + 46
    lines = (len(rows) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * cw + 18, lines * ch + 14), PAGE)
    d = ImageDraw.Draw(sheet)
    listing = []
    for i, t in enumerate(rows):
        x, y = 18 + (i % cols) * cw, 12 + (i // cols) * ch
        sheet.paste(circle(WORK / "out" / (t["key"] + ".webp")), (x, y))
        alt = WORK / "alt" / (t["key"] + ".webp")
        if ALT and alt.exists():
            sheet.paste(circle(alt), (x + LOGO + 14, y))
        num = str(numbers[i] if numbers else i)
        d.text((x, y + LOGO + 4), num, font=bold, fill=DIM)
        label = t["name"].replace(" Limited", "").replace(" Ltd", "").replace(" Mutual Fund", " MF")
        room = cw - 20 - d.textlength(num + " ", font=bold)
        while label and d.textlength(label, font=font) > room:
            label = label[:-1]
        d.text((x + d.textlength(num + " ", font=bold), y + LOGO + 4), label, font=font, fill=TEXT)
        d.text((x, y + LOGO + 22), t["symbol"][:14], font=font, fill=DIM)
        listing.append("%s=%s" % (num, t["key"]))
    (WORK / "sheets").mkdir(exist_ok=True)
    sheet.save(WORK / "sheets" / (name + ".png"))
    (WORK / "sheets" / (name + ".txt")).write_text(" ".join(listing), encoding="utf-8")
    print(name, sheet.size, "cells", len(rows), flush=True)


def numbered(prefix):
    used = [int(f.stem[len(prefix):]) for f in (WORK / "sheets").glob(prefix + "[0-9][0-9][0-9].png")] if (WORK / "sheets").exists() else []
    return max(used, default=0) + 1


def opened(key):
    try:
        return json.loads((WORK / "raw" / key / "shot.json").read_text(encoding="utf-8")).get("rules") == 2
    except Exception:  # noqa: BLE001
        return False


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    targets = json.loads((WORK / "targets.json").read_text(encoding="utf-8"))
    have = [t for t in targets if (WORK / "out" / (t["key"] + ".webp")).exists()]
    vp = WORK / "verdicts.json"
    verdicts = json.loads(vp.read_text(encoding="utf-8")) if vp.exists() else {}
    if NEXT:
        # A sheet already drawn and not yet judged holds its companies: they are not drawn twice.
        held = set()
        for f in (WORK / "sheets").glob("s[0-9][0-9][0-9].txt") if (WORK / "sheets").exists() else []:
            held.update(c.split("=", 1)[1] for c in f.read_text(encoding="utf-8").split())
        todo = [t for t in have if t["key"] not in verdicts and t["key"] not in held and opened(t["key"])]
        print("with a file", len(have), "| judged", sum(1 for t in have if t["key"] in verdicts), "| ready and not judged", len(todo), flush=True)
        n = numbered("s")
        for k in range(SHEETS):
            rows = todo[k * NEXT:(k + 1) * NEXT]
            if rows:
                draw(rows, "s%03d" % (n + k))
        return
    if BAD:
        rows = [t for t in have if verdicts.get(t["key"], {}).get("v") == "bad"]
        print("marked wrong and not settled", len(rows), flush=True)
        n = numbered("b")
        for k in range(0, len(rows), 60):
            draw(rows[k:k + 60], "b%03d" % (n + k // 60))
        return
    if KEYS != [""]:
        want = set(KEYS)
        rows = [t for t in have if t["key"] in want]
        draw(rows, NAME or "keys")
    else:
        rows = have[FIRST:FIRST + COUNT]
        draw(rows, NAME or ("sheet_%05d%s" % (FIRST, "_alt" if ALT else "")), list(range(FIRST, FIRST + len(rows))))


main()
