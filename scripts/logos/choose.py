"""Step 4d of the logo build: take the picture chosen on a candidates.py sheet as the company's hand pick.

usage: python -I scripts/logos/choose.py <work_dir> c01:5.0 c02:6.2 ...
  <sheet>:<row>.<col> as numbered on the sheet. The chosen picture, the whole
  logo or the symbol cut from it, exactly as the sheet drew it, is saved as
  raw/<key>/hand.png (drawn at 512 px); make.py then ranks it first.
  The eye check still follows.
"""
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import make  # noqa: E402

WORK = Path(sys.argv[1]).resolve()
make.SIZE = 512
for pick in sys.argv[2:]:
    # "c05:6.0:left" keeps only the left end of a wide logo, about as wide as it is tall:
    # where its symbol sits when the cut in make.py cannot find the gap after it.
    sheet, cell, *how = pick.split(":")
    key, name, part = json.loads((WORK / "sheets" / (sheet + ".json")).read_text(encoding="utf-8"))[cell]
    d = WORK / "raw" / key
    s = make.study(make.open_bitmap(d / name))
    if part == "symbol":
        s = make.symbol_of(s)
    if how and how[0].startswith("left"):
        mask = s.get("mask")
        ink = s["ink"]
        box = mask.getbbox() if mask is not None else ink.getbbox()
        ink = ink.crop(box)
        f = float(how[0][4:] or 1.15)
        ink = ink.crop((0, 0, min(ink.width, round(ink.height * f)), ink.height))
        s = make.measure({"mode": "fit", "ink": ink, "bg": s["bg"]})
    im = make.render(s)
    for old in d.glob("hand.*"):
        old.unlink()
    im.save(d / "hand.png")
    b = (d / "hand.png").read_bytes()
    (d / "hand.json").write_text(json.dumps({"url": "chosen by eye: %s (%s)" % (name, part), "file": "hand.png", "sha": hashlib.sha1(b).hexdigest()[:12]}), encoding="utf-8")
    print(key, "<-", name, part)
