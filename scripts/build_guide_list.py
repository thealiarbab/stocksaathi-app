"""js/data/guideList.js: every guide with its name, one line, topic and minutes,
for the new look (topic page, reading page, search). Made from partials/learn.

    python scripts/build_guide_list.py          writes it
    python scripts/build_guide_list.py --check  fails when it is out of date

It also writes js/data/guideShares.js, the shares each guide names. That one
is not checked: company names change without the guides changing.
"""
import html
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prerender  # noqa: E402

OUT = prerender.ROOT / "js" / "data" / "guideList.js"
SHARES = prerender.ROOT / "js" / "data" / "guideShares.js"
FIRST = ("learn-stock-market", "How to learn the stock market as a teenager in India",
         "The starting point: key words, whether under-18s can invest, and how to practise with virtual money.")


def minutes(body):
    words = html.unescape(re.sub(r"<[^>]+>", " ", re.sub(r"<!--.*?-->", " ", body, flags=re.S))).split()
    return max(1, round(len(words) / 200))


# In the guides these are the exchange and the two depositories, not a company's share.
NOT_SHARES = {"BSE", "NSDL", "CDSL"}
SHORT = {"TCS": "TCS", "LT": "L&T", "YESBANK": "YES Bank"}


def shares():
    """The shares each guide names in its text, in the order they come."""
    rows = json.loads((prerender.ROOT / "js" / "data" / "universeFull.json").read_text(encoding="utf-8"))
    names = {}
    for r in rows:
        if r.get("kind") == "EQUITY" and r["symbol"] not in NOT_SHARES:
            name = re.sub(r"[\s,]+(Limited|Ltd\.?)$", "", r["name"], flags=re.I).strip()
            if len(name) > 2:
                names[name] = r["symbol"]
            if r["symbol"] in SHORT:
                names[SHORT[r["symbol"]]] = r["symbol"]
    show = {}
    for name, sym in names.items():
        if len(name) >= len(show.get(sym, "")):
            show[sym] = name
    out = {}
    for a in prerender.load_articles():
        if a["status"] != "live":
            continue
        # Links to other guides and the sources are not part of the text.
        body = re.sub(r"<a [^>]*href=\"/learn[^>]*>.*?</a>", " ", re.split(r"<h2[^>]*>\s*(?:Sources|Related guides|Read next)", a["body"])[0], flags=re.S)
        text = html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", re.sub(r"<!--.*?-->", " ", body, flags=re.S))))
        taken, found = [], {}
        for name in sorted((n for n in names if n in text), key=len, reverse=True):
            for m in re.finditer(r"(?<![A-Za-z&])" + re.escape(name) + r"(?![A-Za-z&])", text):
                if not any(m.start() < e and m.end() > s for s, e in taken):
                    taken.append(m.span())
                    found[names[name]] = min(m.start(), found.get(names[name], m.start()))
        if found:
            out[a["slug"]] = [[s, show[s]] for s in sorted(found, key=found.get)][:8]
    return ("// Made by scripts/build_guide_list.py: the shares each guide names in its text.\n"
            "// { guide: [[symbol, name], ...] } in the order they come, 8 at most.\n"
            "export const GUIDE_SHARES = {\n" + ",\n".join("  " + json.dumps(k) + ": " + json.dumps(v, ensure_ascii=False) for k, v in out.items()) + "\n};\n")


def build():
    page = (prerender.ROOT / "partials" / "pages" / "learn-stock-market.html").read_text(encoding="utf-8")
    rows = [[*FIRST, 0, minutes(page)]]
    for a in prerender.load_articles():
        if a["status"] == "live":
            rows.append([a["slug"], a["headline"], a["summary"], prerender.LEARN_CATEGORIES.index(a["category"]), minutes(a["body"])])
    text = lambda r: "  " + json.dumps(r, ensure_ascii=False)
    return ("// Made by scripts/build_guide_list.py from partials/learn. Do not edit by hand.\n"
            "// [address, name, one line, topic, minutes at 200 words a minute]\n"
            "export const GUIDE_TOPICS = " + json.dumps(prerender.LEARN_CATEGORIES, ensure_ascii=False) + ";\n"
            "export const GUIDES = [\n" + ",\n".join(map(text, rows)) + "\n]"
            ".map(([slug, title, sum, cat, min]) => ({ slug, title, sum, cat, min }));\n")


if __name__ == "__main__":
    want = build()
    have = OUT.read_text(encoding="utf-8").replace("\r\n", "\n") if OUT.exists() else ""
    if "--check" in sys.argv:
        print("guide list: ok" if have == want else "guide list: out of date, run python scripts/build_guide_list.py")
        sys.exit(have != want)
    OUT.write_text(want, encoding="utf-8", newline="\n")
    named = shares()
    SHARES.write_text(named, encoding="utf-8", newline="\n")
    print("guide list: %d guides, %d name a share" % (want.count("\n  ["), named.count("\": [[")))
