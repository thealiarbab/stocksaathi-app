"""js/data/guideList.js: every guide with its name, one line, topic and minutes,
for the new look (topic page, reading page, search). Made from partials/learn.

    python scripts/build_guide_list.py          writes it
    python scripts/build_guide_list.py --check  fails when it is out of date
"""
import html
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prerender  # noqa: E402

OUT = prerender.ROOT / "js" / "data" / "guideList.js"
FIRST = ("learn-stock-market", "How to learn the stock market as a teenager in India",
         "The starting point: key words, whether under-18s can invest, and how to practise with virtual money.")


def minutes(body):
    words = html.unescape(re.sub(r"<[^>]+>", " ", re.sub(r"<!--.*?-->", " ", body, flags=re.S))).split()
    return max(1, round(len(words) / 200))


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
    print("guide list: %d guides" % want.count("\n  ["))
