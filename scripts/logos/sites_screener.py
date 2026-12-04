"""Step 1c of the logo build: a website address for the companies neither BSE nor Yahoo had one for.

These are mostly NSE SME listings. Screener's public company page names the
company's website; its robots.txt allows /company/<SYMBOL>/. One request at a
time, about one a second.

usage: python scripts/logos/sites_screener.py <work_dir> [limit]
  reads and writes <work_dir>/sites_extra.json  {SYMBOL: address}
  keeps            <work_dir>/sites_screener_asked.json  (symbols already asked)
Safe to stop and run again.
"""
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

WORK = Path(sys.argv[1]).resolve()
LIMIT = int(sys.argv[2]) if len(sys.argv) > 2 else 0
OUT = WORK / "sites_extra.json"
ASKED = WORK / "sites_screener_asked.json"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
LINK = re.compile(r'<a href="(https?://[^"]+)"[^>]*>\s*<i class="icon-link"></i>\s*<span[^>]*>([^<]+)</span>', re.S)


def ask(symbol):
    """The address, "" when the page names none, None when the page could not be read."""
    req = urllib.request.Request("https://www.screener.in/company/" + urllib.request.quote(symbol, safe="") + "/", headers={"User-Agent": UA, "Accept": "text/html"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            html = r.read(600_000).decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        return "" if e.code == 404 else None
    except Exception:  # noqa: BLE001
        return None
    m = LINK.search(html)
    site = m.group(1).strip() if m else ""
    # Some pages carry a web-search link or an exchange's page in place of a website.
    if "?" in site or re.search(r"//[^/]*(google|bing|yahoo|bseindia|nseindia|facebook|linkedin|twitter|instagram|youtube|justdial|indiamart|zaubacorp)\.", site, re.I):
        return ""
    return site


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    have = json.loads(OUT.read_text(encoding="utf-8"))
    asked = set(json.loads(ASKED.read_text(encoding="utf-8"))) if ASKED.exists() else set()
    todo = [s for s, v in sorted(have.items()) if not v and s not in asked]
    if LIMIT:
        todo = todo[:LIMIT]
    print("without a website", sum(1 for v in have.values() if not v), "| to ask now", len(todo), flush=True)
    found = refused = 0
    for i, symbol in enumerate(todo, 1):
        site = ask(symbol)
        if site is None:
            refused += 1
            if refused >= 6:
                print("stopping: the site is turning requests away", flush=True)
                break
            time.sleep(20)
            continue
        refused = 0
        asked.add(symbol)
        if site:
            have[symbol] = site
            found += 1
        if i % 50 == 0 or i == len(todo):
            OUT.write_text(json.dumps(have, indent=0, sort_keys=True), encoding="utf-8")
            ASKED.write_text(json.dumps(sorted(asked)), encoding="utf-8")
            print("asked", i, "| found", found, flush=True)
        time.sleep(0.9)
    OUT.write_text(json.dumps(have, indent=0, sort_keys=True), encoding="utf-8")
    ASKED.write_text(json.dumps(sorted(asked)), encoding="utf-8")
    print("FINISHED | found", found, "| with a website now", sum(1 for v in have.values() if v), "of", len(have), flush=True)


main()
