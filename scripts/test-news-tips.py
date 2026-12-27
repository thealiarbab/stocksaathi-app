"""The server's half of scripts/test-news-tips.mjs: handlers/news.py reads the
rules out of js/data/newsTips.js and must give the same answers."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "handlers")]
import news  # noqa: E402

c = json.loads((ROOT / "scripts" / "news-tips-cases.json").read_text(encoding="utf-8"))
bad = ["still shown: " + h for h in c["out"] if not news.is_tip(h)] + ["dropped: " + h for h in c["stay"] if news.is_tip(h)]
if not news.is_tip("Three names", "", "https://x.example/market/stocks-to-buy-today-1.html"):
    bad.append("the address counts")
real, news._tip, news._JS_DATA = news._JS_DATA, None, ["/nowhere"]
try:
    news.is_tip("anything")
    bad.append("without the rules news still goes out")
except RuntimeError:
    pass
for b in bad:
    print("FAIL " + b)
print("test-news-tips.py: %s" % ("%d FAILED" % len(bad) if bad else "ok (%d headlines)" % (len(c["out"]) + len(c["stay"]))))
sys.exit(1 if bad else 0)
