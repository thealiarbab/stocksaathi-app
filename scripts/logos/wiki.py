"""Step 2d of the logo build: the logo as Wikipedia and Wikidata record it.

For the companies the company-site steps left without a logo. A company's
Wikipedia article names its logo in the infobox ("logo = ..."), and
Wikidata records it as property P154. Both point to a file on Wikimedia,
which is fetched as a PNG drawn at 320 px wide.

An article is used only when it is about this company: its text names the
company's NSE symbol or BSE code, or its title matches the company's name
and it carries a company infobox.

usage: python scripts/logos/wiki.py <work_dir> [--only=KEY,KEY]
  reads  <work_dir>/left.json  [{key, symbol, name, bse, isin, house}]
  writes <work_dir>/raw/<key>/wiki.png and wiki.json {url, file, sha, from, page}
Safe to run again: companies with a wiki.json are skipped.
"""
import hashlib
import json
import re
import ssl
import sys
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

WORK = Path(sys.argv[1]).resolve()
ONLY = set(next((a[7:] for a in sys.argv if a.startswith("--only=")), "").split(",")) - {""}
UA = "StockSaathiLogoBuild/1.0 (https://stocksaathi.co.in)"
API = "https://en.wikipedia.org/w/api.php"
SPARQL = "https://query.wikidata.org/sparql"
try:      # this PC's own certificate list is out of date; certifi's is current
    import certifi
    CTX = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    CTX = ssl.create_default_context()
GENERIC = {"limited", "ltd", "india", "the", "and", "company", "corporation", "industries", "of", "co", "pvt", "private", "mutual", "fund"}


def get(url, params=None, accept="application/json", tries=3):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
            with urllib.request.urlopen(req, timeout=30, context=CTX) as r:
                return r.read()
        except Exception:  # noqa: BLE001
            time.sleep(2 + 3 * i)
    return None


def api(**params):
    params.update(format="json", formatversion="2")
    b = get(API, params)
    return json.loads(b) if b else {}


def words(s):
    return [w for w in re.sub(r"[^a-z0-9 ]+", " ", s.lower()).split() if w not in GENERIC]


def wikidata_logos(isins):
    """ISIN -> (logo file name, enwiki title) from Wikidata, in batches."""
    out = {}
    for i in range(0, len(isins), 150):
        vals = " ".join('"%s"' % x for x in isins[i:i + 150])
        q = """SELECT ?isin ?logo ?article WHERE { VALUES ?isin { %s } ?item wdt:P946 ?isin .
               OPTIONAL { ?item wdt:P154 ?logo } OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> } }""" % vals
        b = get(SPARQL, {"query": q, "format": "json"}, "application/sparql-results+json")
        if not b:
            continue
        for row in json.loads(b)["results"]["bindings"]:
            isin = row["isin"]["value"]
            logo = urllib.parse.unquote(row["logo"]["value"].rsplit("/", 1)[-1]) if "logo" in row else ""
            title = urllib.parse.unquote(row["article"]["value"].rsplit("/wiki/", 1)[-1]).replace("_", " ") if "article" in row else ""
            old = out.get(isin, ("", ""))
            out[isin] = (old[0] or logo, old[1] or title)
        time.sleep(1)
    return out


def lead_wikitext(title):
    d = api(action="parse", page=title, prop="wikitext", section=0, redirects=1)
    p = d.get("parse") or {}
    return p.get("title", title), p.get("wikitext", "")


def infobox_logo(text):
    m = re.search(r"\|\s*logo\s*=\s*(?:\[\[)?\s*(?:File:|Image:)?\s*([^|\]\n{}<]+?\.(?:svg|png|jpg|jpeg|gif|webp))", text, re.I)
    return m.group(1).strip() if m else ""


def about_this(t, title, text):
    sym = re.escape(t["symbol"])
    if re.search(r"(NSE|nse)[^}\n]{0,25}\|\s*%s\s*[|}]" % sym, text) or re.search(r"NSE\s*:\s*%s\b" % sym, text):
        return True
    if t.get("bse") and re.search(r"BSE[^}\n]{0,25}\|\s*%s\s*[|}]" % re.escape(str(t["bse"])), text):
        return True
    a, b = set(words(t["name"])), set(words(title))
    return bool(a) and a <= b | {"ltd"} and re.search(r"\{\{\s*Infobox\s+(company|bank|mutual fund|financial)", text, re.I) is not None


def file_url(name):
    d = api(action="query", titles="File:" + name, prop="imageinfo", iiprop="url|mime", iiurlwidth=320)
    pages = (d.get("query") or {}).get("pages") or []
    if not pages or not pages[0].get("imageinfo"):
        return ""
    ii = pages[0]["imageinfo"][0]
    return ii.get("thumburl") or ii.get("url") or ""


def one(t, wd):
    d = WORK / "raw" / t["key"]
    d.mkdir(parents=True, exist_ok=True)
    rec = {"from": "", "page": "", "file": "", "url": ""}
    logo, page = wd.get(t.get("isin") or "", ("", ""))
    if logo:
        rec.update(source_file=logo, **{"from": "wikidata"})
    titles = [page] if page else []
    if not titles:
        s = api(action="query", list="search", srsearch=t["name"].replace(" Limited", "").replace(" Ltd", ""), srlimit=3)
        titles = [x["title"] for x in (s.get("query") or {}).get("search", [])]
    for title in titles:
        real, text = lead_wikitext(title)
        if not text or not (page == title or about_this(t, real, text)):
            continue
        rec["page"] = real
        f = infobox_logo(text)
        if f and not logo:
            logo = f
            rec["from"] = "wikipedia infobox"
        break
    if logo:
        url = file_url(logo)
        b = get(url, accept="image/png,image/*") if url else None
        if b and len(b) > 200 and b[:4] in (b"\x89PNG", b"\xff\xd8\xff\xe0", b"\xff\xd8\xff\xe1", b"\xff\xd8\xff\xdb", b"GIF8"):
            ext = "png" if b[:4] == b"\x89PNG" else "gif" if b[:4] == b"GIF8" else "jpg"
            for old in d.glob("wiki.*"):
                old.unlink()
            (d / ("wiki." + ext)).write_bytes(b)
            rec.update(file="wiki." + ext, url=url, sha=hashlib.sha1(b).hexdigest()[:12], source_file=logo)
    tmp = d / "wiki.tmp"
    tmp.write_text(json.dumps(rec), encoding="utf-8")
    tmp.replace(d / "wiki.json")
    return rec


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    left = json.loads((WORK / "left.json").read_text(encoding="utf-8"))
    if ONLY:
        left = [t for t in left if t["key"] in ONLY or t["symbol"] in ONLY]
    todo = [t for t in left if ONLY or not (WORK / "raw" / t["key"] / "wiki.json").exists()]
    print("companies", len(left), "| to do", len(todo), flush=True)
    wd = wikidata_logos(sorted({t["isin"] for t in todo if t.get("isin")}))
    print("wikidata: matched", len(wd), "| with a logo", sum(1 for v in wd.values() if v[0]), "| with an article", sum(1 for v in wd.values() if v[1]), flush=True)
    lock = threading.Lock()
    n = {"done": 0, "page": 0, "logo": 0}

    def work():
        while True:
            with lock:
                if not todo:
                    return
                t = todo.pop(0)
            try:
                r = one(t, wd)
            except Exception:  # noqa: BLE001
                r = {}
            with lock:
                n["done"] += 1
                n["page"] += 1 if r.get("page") else 0
                n["logo"] += 1 if r.get("file") else 0
                if n["done"] % 100 == 0:
                    print("done", n["done"], "| article found", n["page"], "| logo fetched", n["logo"], flush=True)

    threads = [threading.Thread(target=work) for _ in range(4)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    print("FINISHED", n, flush=True)


main()
