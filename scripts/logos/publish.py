"""Step 5 of the logo build: copy the approved logos into the app.

Only a company whose picture was looked at and passed (verdicts.json: ok or
alt), and whose picture is still the one that was judged, gets a file.

usage: python -I scripts/logos/publish.py <repo_root> <work_dir> [--set=N]
  writes <repo>/logos/<SYMBOL>.webp          one per stock symbol ("M&M" -> M_M)
         <repo>/logos/amc/<house>.webp       one per fund house
         <repo>/js/data/logoList.js          what the app needs to know
         <repo>/scripts/logos/manifest.json  where each picture came from
  removes files in <repo>/logos/ that are no longer approved.
The set number in logoList.js goes up by one whenever a file changed, unless --set gives it.
"""
import csv
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve()
WORK = Path(sys.argv[2]).resolve()
SET = next((int(a[6:]) for a in sys.argv if a.startswith("--set=")), 0)
LOGOS = ROOT / "logos"
LIST = ROOT / "js/data/logoList.js"


def file_name(symbol):
    return re.sub(r"[^A-Z0-9]", "_", symbol.upper())


def load(name, default=None):
    p = WORK / name
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    targets = load("targets.json")
    made = load("made.json")
    verdicts = load("verdicts.json", {})
    universe = json.loads((ROOT / "js/data/universeFull.json").read_text(encoding="utf-8"))
    funds = json.loads((ROOT / "js/data/mfFull.json").read_text(encoding="utf-8"))
    houses = json.loads((ROOT / "scripts/logos/fund_houses.json").read_text(encoding="utf-8"))

    want, manifest, stale = {}, {}, 0      # path under logos/ -> bytes
    amc_file = {}
    for t in targets:
        v, m = verdicts.get(t["key"]), made.get(t["key"], {})
        if not v or v["v"] not in ("ok", "alt"):
            continue
        slot = "alt" if v["v"] == "alt" else "pick"
        src = WORK / ("alt" if slot == "alt" else "out") / (t["key"] + ".webp")
        if not src.exists() or m.get(slot, {}).get("sha") != v["sha"]:
            stale += 1          # the picture changed after it was judged: it has to be looked at again
            continue
        data = src.read_bytes()
        if t["key"].startswith("AMC_"):
            names = ["amc/" + t["key"][4:].lower() + ".webp"]
            amc_file[t["name"]] = t["key"][4:].lower()
        else:
            names = [file_name(s) + ".webp" for s in t["symbols"]]
        for n in names:
            want[n] = data
            manifest[n] = {"from": m[slot]["url"], "kind": m[slot]["kind"], "site": m.get("site", "")}

    # ETF -> fund house, by the first 7 characters of the ISIN (the house's own prefix).
    prefix = {}
    for f in funds:
        for isin in (f.get("isin_growth"), f.get("isin_idcw")):
            if isin:
                prefix.setdefault(isin[:7], Counter())[f["amc"]] += 1
    by_house = {}
    etf_csv = WORK / "etf.csv"
    etf_symbols = {r["symbol"] for r in universe if r.get("kind") == "ETF"}
    unmatched = 0
    if etf_csv.exists():
        with etf_csv.open(encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                row = {k.strip(): (v or "").strip() for k, v in row.items() if k}
                sym, isin = row.get("Symbol", ""), row.get("ISINNumber", "")
                if sym not in etf_symbols:
                    continue
                votes = prefix.get(isin[:7])
                house = amc_file.get(votes.most_common(1)[0][0]) if votes else None
                if house:
                    by_house.setdefault(house, []).append(sym)
                else:
                    unmatched += 1

    files = {s: file_name(s) + ".webp" for s in (r["symbol"] for r in universe if r.get("kind") != "ETF")}
    assert len(set(files.values())) == len(files), "two symbols share a file name"
    no_logo = sorted(s for s, f in files.items() if f not in want)

    LOGOS.mkdir(exist_ok=True)
    (LOGOS / "amc").mkdir(exist_ok=True)
    changed = removed = 0
    for n, data in want.items():
        p = LOGOS / n
        if not p.exists() or p.read_bytes() != data:
            p.write_bytes(data)
            changed += 1
    for p in list(LOGOS.rglob("*.webp")):
        if p.relative_to(LOGOS).as_posix() not in want:
            p.unlink()
            removed += 1

    old = re.search(r"LOGO_SET = (\d+)", LIST.read_text(encoding="utf-8")) if LIST.exists() else None
    number = SET or ((int(old.group(1)) if old else 0) + (1 if changed or removed or not old else 0))

    def wrap(words, width=118):
        lines, line = [], ""
        for w in words:
            if line and len(line) + 1 + len(w) > width:
                lines.append(line)
                line = w
            else:
                line = (line + " " + w).strip()
        return "\n".join("  " + x for x in lines + ([line] if line else []))

    out = [
        "// Written by scripts/logos/publish.py. Do not edit by hand: run the logo build.",
        "// The pictures are the files in /logos/. How they are made and checked:",
        "// docs/agents/design.md, \"Company logos\".",
        "",
        "// In every logo address. A new set of files gets a new number.",
        "export const LOGO_SET = %d;" % number,
        "",
        "// Stocks with no logo file: the pin keeps its letters and asks for nothing.",
        "export const NO_LOGO = new Set(`\n%s\n`.trim().split(/\\s+/));" % wrap(no_logo),
        "",
        "// Fund house, as named in mfFull.json -> its file in /logos/amc/.",
        "export const AMC_FILE = {\n%s\n};" % "\n".join("  %s: %s," % (json.dumps(k), json.dumps(v)) for k, v in sorted(amc_file.items())),
        "",
        "// ETF symbol -> its fund house's file.",
        "const ETFS = {\n%s\n};" % "\n".join("  %s: `\n%s`," % (json.dumps(h), wrap(sorted(s), 112).replace("  ", "    ", 1).replace("\n  ", "\n    ")) for h, s in sorted(by_house.items())),
        "export const ETF_HOUSE = new Map(Object.entries(ETFS).flatMap(([house, list]) => list.trim().split(/\\s+/).map((s) => [s, house])));",
        "",
    ]
    LIST.write_text("\n".join(out), encoding="utf-8", newline="\n")
    (ROOT / "scripts/logos/manifest.json").write_text(json.dumps(manifest, indent=0, sort_keys=True), encoding="utf-8", newline="\n")

    sizes = [len(d) for d in want.values()]
    digest = hashlib.md5("".join(n + hashlib.md5(want[n]).hexdigest() for n in sorted(want)).encode()).hexdigest()[:12]
    listed = [r for r in universe if r.get("kind") != "ETF" and r.get("listed") is not False]
    print("set", number, "| files", len(want), "| changed", changed, "| removed", removed, "| judged but changed since", stale)
    print("listed stocks with a logo", sum(1 for r in listed if files[r["symbol"]] in want), "of", len(listed))
    print("fund houses with a logo", len(amc_file), "of", len(houses), "| ETFs with a house logo", sum(len(v) for v in by_house.values()), "of", len(etf_symbols), "| ETFs unmatched", unmatched)
    print("funds with a house logo", sum(1 for f in funds if f["amc"] in amc_file), "of", len(funds))
    if sizes:
        print("total %.2f MB | average %.1f KB | largest %.1f KB | fingerprint %s" % (sum(sizes) / 1e6, sum(sizes) / len(sizes) / 1e3, max(sizes) / 1e3, digest))


main()
