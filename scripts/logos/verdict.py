"""Step 4b of the logo build: record what the eye check saw.

A sheet drawn by sheet.py is looked at; the cells that are wrong are named here.

usage: python -I scripts/logos/verdict.py <work_dir> <sheet> [bad=3,17] [alt=..] [none=..] [ok=..]
  on a first-look sheet (s001):  every cell is right except the ones in bad=
                                 (none= says wrong and not worth a second look)
  on a both-choices sheet (b001): alt= the second choice is right, ok= the first
                                 is right after all, every other cell gets no logo
  writes <work_dir>/verdicts.json  {key: {"v": ok|alt|bad|none, "sha": the picture judged}}

publish.py ships a company only when its verdict is ok or alt and the picture
is still the one that was judged.
"""
import json
import sys
from pathlib import Path

WORK = Path(sys.argv[1]).resolve()
SHEET = sys.argv[2]


def main():
    cells = dict(c.split("=", 1) for c in (WORK / "sheets" / (SHEET + ".txt")).read_text(encoding="utf-8").split())
    marks = {}
    for a in sys.argv[3:]:
        kind, nums = a.split("=", 1)
        for n in filter(None, nums.split(",")):
            if n not in cells:
                sys.exit("no cell %s on %s" % (n, SHEET))
            marks[n] = kind
    made = json.loads((WORK / "made.json").read_text(encoding="utf-8"))
    vp = WORK / "verdicts.json"
    verdicts = json.loads(vp.read_text(encoding="utf-8")) if vp.exists() else {}
    both = SHEET.startswith("b")
    for n, key in cells.items():
        v = marks.get(n, "none" if both else "ok")
        m = made.get(key, {})
        if v in ("bad", "alt") and not m.get("alt"):
            v = "none"            # there is no second choice to fall back on
        judged = m.get("alt" if v == "alt" else "pick", {})
        verdicts[key] = {"v": v, "sha": judged.get("sha", "")}
    # Written beside the file and swapped in, so a power cut cannot leave it half-written.
    tmp = vp.with_suffix(".tmp")
    tmp.write_text(json.dumps(verdicts, sort_keys=True), encoding="utf-8")
    tmp.replace(vp)
    (WORK / "verdicts.bak.json").write_text(json.dumps(verdicts, sort_keys=True), encoding="utf-8")
    tally = {}
    for r in verdicts.values():
        tally[r["v"]] = tally.get(r["v"], 0) + 1
    print(SHEET, "recorded", len(cells), "| all so far:", " ".join("%s %d" % kv for kv in sorted(tally.items())))


main()
