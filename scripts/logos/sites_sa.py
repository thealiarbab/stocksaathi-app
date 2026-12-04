"""Step 1d of the logo build: a website address for the companies no other source had one for.

Mostly NSE SME listings: BSE does not list them, and Yahoo and Screener carry
no website for them. stockanalysis.com's company page does ("contact:
{... website: ...}"); its robots.txt allows /quote/. One request every
1.5 seconds.

usage: python scripts/logos/sites_sa.py <work_dir>
  reads  <work_dir>/nosite.json  [{key, symbol, name}]
  writes <work_dir>/sites_first.json  {SYMBOL: address}   (adds; keeps what is there)
  collect.mjs tries these addresses first: an address in BSE's file can be
  years old, and some old addresses now belong to someone else.
"""
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

WORK = Path(sys.argv[1]).resolve()
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
BAD = re.compile(r"//[^/]*(google|bing|yahoo|bseindia|nseindia|facebook|linkedin|twitter|instagram|youtube|justdial|indiamart|zaubacorp|tofler|wikipedia)\.", re.I)


def ask(symbol):
    url = "https://stockanalysis.com/quote/nse/%s/company/" % urllib.request.quote(symbol, safe="")
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html"}), timeout=25) as r:
            html = r.read(800_000).decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        return "" if e.code == 404 else None
    except Exception:  # noqa: BLE001
        return None
    m = re.search(r'contact:\{[^}]*?website:"([^"]+)"', html) or re.search(r'>Website</td><td[^>]*><a href="([^"]+)"', html)
    site = m.group(1).strip() if m else ""
    return "" if not site or BAD.search(site) else site


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    todo = json.loads((WORK / "nosite.json").read_text(encoding="utf-8"))
    out_path = WORK / "sites_first.json"
    have = json.loads(out_path.read_text(encoding="utf-8")) if out_path.exists() else {}
    found = 0
    for i, t in enumerate(todo, 1):
        site = ask(t["symbol"])
        if site is None:
            time.sleep(8)
            site = ask(t["symbol"])
        if site:
            have[t["symbol"]] = site
            found += 1
        if i % 25 == 0:
            out_path.write_text(json.dumps(have, indent=0, sort_keys=True), encoding="utf-8")
            print("asked", i, "| found", found, flush=True)
        time.sleep(1.5)
    out_path.write_text(json.dumps(have, indent=0, sort_keys=True), encoding="utf-8")
    print("FINISHED | asked", len(todo), "| found", found, flush=True)


main()
