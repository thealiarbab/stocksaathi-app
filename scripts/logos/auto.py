"""The logo build for new listings, with no person in the loop.

A stock the daily universe refresh adds goes on NO_LOGO (sync-list.mjs) and
shows its letters. This takes up to --max of those companies a run, runs the
same steps a person ran for the first 3,700 logos (website address, the
site's own logo files, a screenshot of its header, Wikipedia, then make.py's
two best pictures) and, in place of the person's eye check, asks the site's
judge (/api/ai?op=logo-judge) which picture is the company's logo, if any.
A picture the judge passes with enough confidence is published; every other
company keeps its letters and is tried again after RETRY_DAYS.

usage: python -I scripts/logos/auto.py <repo_root> <work_dir> [--max=40] [--min=0.8] [--dry]
  env  CRON_SECRET     the judge answers only with it
       LOGO_JUDGE_URL  default https://stocksaathi.co.in/api/ai?op=logo-judge
  --dry   judge, but write nothing in the repo
  tried.json entries with "by": "person" (refused in the eye check) are never retried
  --eval=<dir>  no build: judge <dir>/key.json ({key: {name, symbol, site, want}}),
                pictures <dir>/<key>.a.webp and <dir>/<key>.b.webp, and print how
                often the judge agrees with the person (want: "A", "B" or "none")

Writes in the repo: logos/<FILE>.webp, js/data/logoList.js (NO_LOGO only),
scripts/logos/manifest.json and scripts/logos/tried.json. LOGO_SET stays: a
stock on NO_LOGO was never asked for, so no browser holds an old copy.
"""
import base64
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve()
WORK = Path(sys.argv[2]).resolve()


def arg(name, default=""):
    return next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--" + name + "=")), default)


MAX = int(arg("max", "40"))
MIN = float(arg("min", "0.8"))
DRY = "--dry" in sys.argv
EVAL = arg("eval")
RETRY_DAYS = 30
JUDGE = os.environ.get("LOGO_JUDGE_URL", "https://stocksaathi.co.in/api/ai?op=logo-judge")
SECRET = os.environ.get("CRON_SECRET", "").strip()
LIST = ROOT / "js/data/logoList.js"
TRIED = ROOT / "scripts/logos/tried.json"
MANIFEST = ROOT / "scripts/logos/manifest.json"
BLOCK = re.compile(r"export const NO_LOGO = new Set\(`\n([\s\S]*?)\n`\.trim\(\)\.split\(/\\s\+/\)\);")
PY = sys.executable


def file_name(symbol):
    return re.sub(r"[^A-Z0-9]", "_", symbol.upper())


def issuer_key(isin):          # as collect.mjs
    return "INE" + isin[3:7] if isin.startswith("IN9") else isin[:7]


def wrap(words, width=118):    # as publish.py and sync-list.mjs
    lines, line = [], ""
    for w in words:
        if line and len(line) + 1 + len(w) > width:
            lines.append(line)
            line = w
        else:
            line = (line + " " + w).strip()
    return "\n".join("  " + x for x in lines + ([line] if line else []))


def run(cmd, timeout):
    print("$", " ".join(str(c) for c in cmd), flush=True)
    try:
        subprocess.run([str(c) for c in cmd], cwd=ROOT, timeout=timeout, check=False)
    except subprocess.TimeoutExpired:
        print("  stopped after %d s; going on with what it saved" % timeout, flush=True)


def data_uri(path):
    return "data:image/webp;base64," + base64.b64encode(path.read_bytes()).decode() if path and path.exists() else None


def judge(name, symbol, site, first, second):
    """{pick, confidence, reason} from the site's judge, or None when it did not answer."""
    body = json.dumps({"name": name, "symbol": symbol, "site": site, "first": first, "second": second}).encode()
    req = urllib.request.Request(JUDGE, data=body, method="POST", headers={
        "Content-Type": "application/json", "Authorization": "Bearer " + SECRET, "User-Agent": "StockSaathiLogoBuild/1.0"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:200]
            print("  judge said %d for %s: %s" % (e.code, symbol, detail), flush=True)
            if e.code in (400, 401, 403):
                return None
        except Exception as e:  # noqa: BLE001
            print("  judge did not answer for %s: %s" % (symbol, str(e)[:120]), flush=True)
        time.sleep(5 * (attempt + 1))
    return None


def evaluate():
    d = Path(EVAL).resolve()
    key = json.loads((d / "key.json").read_text(encoding="utf-8"))
    rows = []                  # (key, want, judge's pick, confidence, reason)
    for k, t in key.items():
        a, b = d / (k + ".a.webp"), d / (k + ".b.webp")
        got = judge(t["name"], t.get("symbol", ""), t.get("site", ""), data_uri(a), data_uri(b) if b.exists() else None)
        rows.append((k, t["want"], got["pick"], float(got.get("confidence") or 0), got.get("reason", "")) if got
                    else (k, t["want"], "no answer", 0.0, ""))
        time.sleep(0.5)
    answered = [r for r in rows if r[2] != "no answer"]
    could = sum(1 for r in rows if r[1] in ("A", "B"))
    lines = ["cases %d | answered %d | person passed A %d, B %d, neither %d" % (
        len(rows), len(answered), *(sum(1 for r in rows if r[1] == w) for w in ("A", "B", "none")))]
    # "refused": a picture the person turned down is published (the harm).
    # "other crop": both were the company's own mark; the judge chose the other.
    lines.append("bar   publishes  refused  other crop  good logos found")
    table = []
    for bar in (0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95):
        shipped = [r for r in answered if r[2] in ("A", "B") and r[3] >= bar]
        refused = sum(1 for r in shipped if r[1] == "none")
        other = sum(1 for r in shipped if r[1] != "none" and r[2] != r[1])
        good = len(shipped) - refused - other
        table.append((bar, len(shipped), refused, other, good))
        lines.append("%.2f  %9d  %7d  %10d  %d of %d" % (bar, len(shipped), refused, other, good, could))
    lines.append("judge disagrees with the person (any confidence):")
    for r in rows:
        if r[2] != r[1]:
            lines.append("  %-10s person %-4s judge %-9s %.2f  %s" % (r[0], r[1], r[2], r[3], r[4][:100]))
    print("\n".join(lines), flush=True)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write("## Logo judge against the eye check\n\n%s\n\n| Bar | Publishes | Refused picture published | Other crop of the own mark | Good logos found |\n|---|---|---|---|---|\n" % lines[0])
            for bar, n, h, o, g in table:
                fh.write("| %.2f | %d | %d | %d | %d of %d |\n" % (bar, n, h, o, g, could))


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if not SECRET:
        print("::error::CRON_SECRET is not set: the judge will not answer")
        sys.exit(1)
    if EVAL:
        evaluate()
        return
    universe = json.loads((ROOT / "js/data/universeFull.json").read_text(encoding="utf-8"))
    source = LIST.read_text(encoding="utf-8")
    m = BLOCK.search(source)
    if not m:
        print("::error::NO_LOGO not found in js/data/logoList.js")
        sys.exit(1)
    no_logo = set(m.group(1).split())
    tried = json.loads(TRIED.read_text(encoding="utf-8")) if TRIED.exists() else {}
    today = date.today()
    # A company a person refused in the eye check ("by": "person") is never
    # tried again here: the judge does not overrule a person. Others wait
    # RETRY_DAYS.
    fresh = lambda s: s in tried and (tried[s].get("by") == "person"
                                      or date.fromisoformat(tried[s]["on"]) > today - timedelta(days=RETRY_DAYS))

    # One logo per issuer (the first 7 characters of the ISIN), shown on each of its symbols.
    groups = {}
    for r in universe:
        s = r["symbol"]
        if r.get("kind") == "ETF" or r.get("listed") is False or not r.get("isin") or s not in no_logo or fresh(s):
            continue
        g = groups.setdefault(issuer_key(r["isin"]), {"key": issuer_key(r["isin"]), "symbols": [], "symbol": s, "name": r.get("name", s),
                                                       "mc": -1, "bse": str(r.get("bseScripCd") or ""), "isin": r["isin"]})
        g["symbols"].append(s)
        if (r.get("mc") or 0) > g["mc"]:
            g.update(mc=r.get("mc") or 0, symbol=s, name=r.get("name", s), bse=str(r.get("bseScripCd") or ""), isin=r["isin"])
    todo = sorted(groups.values(), key=lambda g: -g["mc"])[:MAX]
    print("companies on NO_LOGO, not refused by a person, not tried in %d days: %d | this run: %d" % (RETRY_DAYS, len(groups), len(todo)), flush=True)
    if not todo:
        return
    keys = ",".join(g["key"] for g in todo)
    WORK.mkdir(parents=True, exist_ok=True)
    if not (WORK / "sites_bse.json").exists():
        (WORK / "sites_bse.json").write_text("{}", encoding="utf-8")
    nos = [{"key": g["key"], "symbol": g["symbol"], "name": g["name"]} for g in todo]
    (WORK / "nosite.json").write_text(json.dumps(nos), encoding="utf-8")
    (WORK / "left.json").write_text(json.dumps([{"key": g["key"], "symbol": g["symbol"], "name": g["name"], "bse": g["bse"],
                                                 "isin": g["isin"], "house": False} for g in todo]), encoding="utf-8")

    here = ROOT / "scripts/logos"
    run([PY, "-I", here / "sites_sa.py", WORK], 60 * 10)
    run(["node", here / "collect.mjs", ROOT, WORK, "--only=" + keys], 60 * 15)
    run([PY, "-I", here / "shots.py", WORK, "--only=" + keys, "--workers=2"], 60 * 25)
    run([PY, "-I", here / "wiki.py", WORK, "--only=" + keys], 60 * 10)
    run([PY, "-I", here / "make.py", WORK, "--only=" + keys], 60 * 15)

    made = json.loads((WORK / "made.json").read_text(encoding="utf-8")) if (WORK / "made.json").exists() else {}
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    published, report = [], []
    for g in todo:
        rec = made.get(g["key"], {})
        a, b = WORK / "out" / (g["key"] + ".webp"), WORK / "alt" / (g["key"] + ".webp")
        verdict, why = "nothing", "the build found no usable picture"
        if rec.get("pick") and a.exists():
            got = judge(g["name"], g["symbol"], rec.get("site", ""), data_uri(a), data_uri(b) if b.exists() and rec.get("alt") else None)
            if got is None:
                report.append((g, "no answer", ""))
                continue          # not recorded as tried: asked again next run
            verdict, why = got["pick"], got.get("reason", "")
            if verdict in ("A", "B") and got.get("confidence", 0) < MIN:
                why = "unsure (%.2f): %s" % (got.get("confidence", 0), why)
                verdict = "none"
        report.append((g, verdict, why))
        for s in g["symbols"]:
            tried[s] = {"on": today.isoformat(), "got": verdict, "why": why[:160]}
        if verdict not in ("A", "B"):
            continue
        slot, src = ("pick", a) if verdict == "A" else ("alt", b)
        data = src.read_bytes()
        for s in g["symbols"]:
            name = file_name(s) + ".webp"
            if not DRY:
                (ROOT / "logos" / name).write_bytes(data)
            manifest[name] = {"from": rec[slot]["url"], "kind": rec[slot]["kind"], "site": rec.get("site", ""), "judge": "ai"}
            no_logo.discard(s)
        published.append(g)

    print("\npublished %d of %d" % (len(published), len(todo)))
    for g, v, why in report:
        print("  %-12s %-5s %s" % (g["symbol"], v, why[:100]))
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write("## New listings: logos\n\n%d of %d companies got a logo.\n\n| Symbol | Company | Judge | Why |\n|---|---|---|---|\n" % (len(published), len(todo)))
            for g, v, why in report:
                fh.write("| %s | %s | %s | %s |\n" % (g["symbol"], g["name"].replace("|", "/"), v, why.replace("|", "/")[:120]))
    if DRY:
        return
    TRIED.write_text(json.dumps(tried, indent=0, sort_keys=True), encoding="utf-8", newline="\n")
    if published:
        LIST.write_text(BLOCK.sub(lambda _: "export const NO_LOGO = new Set(`\n%s\n`.trim().split(/\\s+/));" % wrap(sorted(no_logo)), source),
                        encoding="utf-8", newline="\n")
        MANIFEST.write_text(json.dumps(manifest, indent=0, sort_keys=True), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
