"""Step 2f of the logo build: logo files on Wikimedia Commons, for a company still without one.

Commons often has the clean version of a logo (the symbol alone, or the
mark without its long name) that a company's own site does not serve.
Searches Commons for "<short name> logo" and saves the first four files,
drawn at 320 px, as raw/<key>/-c0.png ... for candidates.py; choose.py
takes the one picked by eye.

usage: python scripts/logos/commons.py <work_dir> KEY,KEY,...
"""
import json
import re
import ssl
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

try:
    import certifi
    CTX = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    CTX = ssl.create_default_context()
WORK = Path(sys.argv[1]).resolve()
KEYS = sys.argv[2].split(",")
UA = "StockSaathiLogoBuild/1.0 (https://stocksaathi.co.in)"
API = "https://commons.wikimedia.org/w/api.php"


def get(url, params=None):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    for i in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=30, context=CTX) as r:
                return r.read()
        except Exception:  # noqa: BLE001
            time.sleep(2 + 2 * i)
    return None


def short(name):
    n = re.sub(r"\b(limited|ltd|india|the|company|corporation|of)\b", " ", name, flags=re.I)
    return " ".join(n.split())


targets = {t["key"]: t for t in json.loads((WORK / "targets.json").read_text(encoding="utf-8"))}
for key in KEYS:
    t = targets[key]
    d = WORK / "raw" / key
    d.mkdir(parents=True, exist_ok=True)
    for old in d.glob("-c*.png"):
        old.unlink()
    b = get(API, {"action": "query", "list": "search", "srnamespace": 6, "srlimit": 6, "format": "json", "srsearch": short(t["name"]) + " logo"})
    hits = [h["title"] for h in json.loads(b)["query"]["search"]] if b else []
    hits = [h for h in hits if re.search(r"\.(svg|png|jpe?g|gif|webp)$", h, re.I)][:4]
    n = 0
    for title in hits:
        ib = get(API, {"action": "query", "titles": title, "prop": "imageinfo", "iiprop": "url", "iiurlwidth": 320, "format": "json"})
        pages = json.loads(ib)["query"]["pages"] if ib else {}
        info = next(iter(pages.values()), {}).get("imageinfo", [{}])[0]
        url = info.get("thumburl") or info.get("url")
        data = get(url) if url else None
        if data and data[:4] == b"\x89PNG":
            (d / ("-c%d.png" % n)).write_bytes(data)
            n += 1
    print(key, t["symbol"], "|", n, "files |", "; ".join(h[5:60] for h in hits), flush=True)
