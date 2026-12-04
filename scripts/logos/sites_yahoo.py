"""Step 1b of the logo build: a website address for the companies BSE gave none for.

Most of these are listed on NSE only. Yahoo's company profile carries the
address; it is asked the same way the site's own server asks it
(handlers/_yahoo_session.py).

usage: python scripts/logos/sites_yahoo.py <repo_root> <work_dir> [limit]
  reads  <work_dir>/targets.json (written by collect.mjs)
  writes <work_dir>/sites_extra.json  {SYMBOL: address}   ("" = Yahoo has none)
Safe to stop and run again: symbols already in the file are skipped.
"""
import json
import sys
import threading
import time
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve()
WORK = Path(sys.argv[2]).resolve()
LIMIT = int(sys.argv[3]) if len(sys.argv) > 3 else 0
sys.path.insert(0, str(ROOT / "handlers"))
from _yahoo_session import fetch_with_crumb  # noqa: E402

OUT = WORK / "sites_extra.json"


def website(symbol):
    for suffix in (".NS", ".BO"):
        data = fetch_with_crumb("https://query1.finance.yahoo.com/v10/finance/quoteSummary/" + symbol.replace("&", "%26") + suffix, params={"modules": "assetProfile"}, timeout=12)
        result = (((data or {}).get("quoteSummary") or {}).get("result") or [None])[0]
        site = ((result or {}).get("assetProfile") or {}).get("website") or ""
        if site:
            return site.strip()
    return ""


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    targets = [t for t in json.loads((WORK / "targets.json").read_text(encoding="utf-8")) if not t.get("sites")]
    have = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    todo = [t for t in targets if t["symbol"] not in have]
    if LIMIT:
        todo = todo[:LIMIT]
    print("no website yet", len(targets), "| to ask now", len(todo), flush=True)
    lock = threading.Lock()
    n = {"done": 0}

    def work():
        while True:
            with lock:
                if not todo:
                    return
                t = todo.pop()
            site = ""
            try:
                site = website(t["symbol"])
            except Exception:  # noqa: BLE001
                pass
            with lock:
                have[t["symbol"]] = site
                n["done"] += 1
                if n["done"] % 100 == 0:
                    OUT.write_text(json.dumps(have, indent=0, sort_keys=True), encoding="utf-8")
                    print("asked", n["done"], "| with a website", sum(1 for v in have.values() if v), flush=True)
            time.sleep(0.15)

    threads = [threading.Thread(target=work) for _ in range(4)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    OUT.write_text(json.dumps(have, indent=0, sort_keys=True), encoding="utf-8")
    print("FINISHED", len(have), "| with a website", sum(1 for v in have.values() if v), flush=True)


main()
