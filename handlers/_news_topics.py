"""One subject for Saathi: /api/news?topic=<key>[&day=YYYY-MM-DD].

"Why is the market down?" used to be answered from headlines alone, so the
answers were vague. This reads, for one of the fixed subjects below:

  items     a news search on that subject (Bing's RSS, as for one company),
            the first few with the text of the article itself in `b`
  official  what SEBI or the RBI published themselves, from their own feeds
  world     crude oil, the rupee, gold and the markets abroad (topic=market
            and topic=global)

The subjects are a fixed list, so this is not an open search proxy, and only
pages of the publishers in HOSTS are ever opened (the list of api/ai.js).

Test: api-backup/tests/test_news_topics.py
"""

import html
import json
import re
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
DAY = 86400_000
NEWEST, WEEK, MONTH = 'sortbydate="1"', 'interval="8"', 'interval="9"'

# key: (searches, days to look back, feeds of the body itself, articles to read)
TOPICS = {
    "market": ([("Sensex Nifty today", NEWEST), ("why stock market fall rise today Sensex Nifty reasons", 'interval="7"'),
                ("Sensex Nifty closing bell factors", WEEK)], 7, (), 4),
    "global": ([("Wall Street Asian markets today", NEWEST), ("Fed interest rates global markets", WEEK)], 7, (), 2),
    "sebi": ([("SEBI", NEWEST), ("SEBI board meeting decisions new rules investors", WEEK),
              ("SEBI approves changes", MONTH)], 35, ("sebi",), 3),
    "rbi": ([("RBI repo rate monetary policy", NEWEST), ("RBI MPC decision repo rate", MONTH),
             ("Reserve Bank of India new rules", WEEK)], 35, ("rbi", "rbi_rules"), 3),
    # The figure itself first: opinion pieces on inflation never say what it is.
    "economy": ([("CPI retail inflation {month} per cent", MONTH), ("India GDP growth {quarter} quarter per cent", MONTH),
                 ("India inflation GDP economy", NEWEST)], 45, (), 3),
    "budget": ([("Union Budget 2027 stock market", NEWEST), ("Union Budget expectations", MONTH)], 45, (), 2),
    "tax": ([("capital gains tax STT income tax rules investors India", NEWEST), ("income tax change investors", MONTH)], 45, (), 2),
    "oil": ([("crude oil price Brent today", NEWEST), ("crude oil OPEC India", WEEK)], 10, (), 2),
    "rupee": ([("rupee dollar today", NEWEST), ("rupee RBI dollar reason", WEEK)], 10, (), 2),
    "gold": ([("gold silver price today India", NEWEST), ("gold price reason", WEEK)], 10, (), 2),
    "trade": ([("tariff India US trade", NEWEST), ("India trade deal exports", MONTH)], 35, (), 2),
    "results": ([("quarterly results profit India companies", NEWEST), ("results season Nifty companies earnings", WEEK)], 14, (), 2),
    "ipo": ([("IPO subscription listing", NEWEST), ("upcoming IPO mainboard", WEEK)], 14, (), 2),
    "foreign_investors": ([("FII DII selling buying Indian stocks", NEWEST), ("foreign investors outflow India reason", MONTH)], 35, (), 2),
}

FEEDS = {
    "sebi": ("https://www.sebi.gov.in/sebirss.xml", "SEBI"),
    "rbi": ("https://www.rbi.org.in/pressreleases_rss.xml", "Reserve Bank of India"),
    "rbi_rules": ("https://www.rbi.org.in/notifications_rss.xml", "Reserve Bank of India"),
}
# The daily paperwork of both: auctions, orders against one party, tenders.
ROUTINE = re.compile(
    r"auction|treasury bill|t-bill|money market operations|variable rate|\bVRRR?\b|state government securit|"
    r"recovery certificate|attachment|in the matter of|adjudication|settlement order|tender|recruitment|"
    r"employees|exemption order|under section 35A|monetary penalty|notice of demand|unserved|corrigendum|"
    r"release order|\bappeal\b|\bRC No|refund of|certificate of registration|weekly statistical|reserve money|holding of|cancell?ed? licen[cs]e", re.I)

HOSTS = {
    "economictimes.indiatimes.com", "www.livemint.com", "www.business-standard.com",
    "www.thehindubusinessline.com", "www.cnbctv18.com", "www.thehindu.com",
    "indianexpress.com", "www.ndtvprofit.com", "www.businesstoday.in",
    "bazaar.businesstoday.in", "www.goodreturns.in",
}
WORDS = 230          # of each article: the reasons stand at the top
MAX_ITEMS = 16

WORLD = [
    ("BZ=F", "Brent crude oil", "US dollars a barrel"), ("INR=X", "US dollar in rupees", "rupees; higher = weaker rupee"),
    ("GC=F", "Gold (world price)", "US dollars an ounce"), ("^GSPC", "S&P 500 (US)", "points"),
    ("^IXIC", "Nasdaq (US)", "points"), ("^N225", "Nikkei 225 (Japan)", "points"),
    ("^HSI", "Hang Seng (Hong Kong)", "points"), ("^TNX", "US 10-year bond yield", "percent a year"),
]
_SPACE = re.compile(r"\s+")


# A question about oil, gold or the rupee is also one about its price.
PRICE_OF = {"oil": ("BZ=F",), "gold": ("GC=F", "INR=X"), "rupee": ("INR=X",)}


def _text(s):
    s = html.unescape(re.sub(r"<!\[CDATA\[|\]\]>", "", s or ""))
    return _SPACE.sub(" ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


def when(s):
    """Milliseconds of a feed's date. SEBI writes "30 Dec, 2026 +0530" and the
    RBI "Wed, 30 Dec 2026 14:45:00", both in India's time."""
    m = re.search(r"(\d{1,2}) ([A-Z][a-z]{2}),? (\d{4})(?: (\d\d):(\d\d))?", s or "")
    if not m:
        return None
    try:
        d = datetime.strptime(f"{m[1]} {m[2]} {m[3]} {m[4] or '12'}:{m[5] or '00'}", "%d %b %Y %H:%M")
    except ValueError:
        return None
    return int(d.replace(tzinfo=IST).timestamp() * 1000)


def official_items(xml, source, now):
    """The entries of one official feed that say something new to an investor."""
    out = []
    for block in re.findall(r"<item\b[^>]*>(.*?)</item>", xml, re.S | re.I):
        def f(name):
            m = re.search(rf"<{name}\b[^>]*>(.*?)</{name}>", block, re.S | re.I)
            return _text(m[1]) if m else ""
        h, ts, u = f("title"), when(f("pubDate")), f("link")
        if not h or not ts or ROUTINE.search(h) or not (now - 45 * DAY < ts < now + DAY):
            continue
        # One rule for seven kinds of bank comes as seven entries.
        tail = re.sub(r"[^a-z]+", " ", h.lower())[-50:]
        if any(x["tail"] == tail for x in out):
            continue
        s = f("description")
        out.append({"h": h[:240], "s": "" if s == h else s[:420], "src": source, "ts": ts, "tail": tail,
                    **({"u": u} if u.startswith("https://") else {})})
    for x in out:
        del x["tail"]
    return out


def article_text(page):
    """The words of an article: its schema.org body, else its paragraphs."""
    best = ""
    for block in re.findall(r"<script[^>]*application/ld\+json[^>]*>(.*?)</script>", page, re.S | re.I):
        for m in re.finditer(r'"articleBody"\s*:\s*"((?:[^"\\]|\\.)*)"', block):
            try:
                v = json.loads('"' + m[1] + '"', strict=False)
            except ValueError:
                v = m[1]
            v = _text(v)
            if len(v) > len(best):
                best = v
    if len(best.split()) < 90:
        bare = re.sub(r"<(script|style|noscript)\b.*?</\1>", " ", page, flags=re.S | re.I)
        joined = " ".join(p for p in map(_text, re.findall(r"<p\b[^>]*>(.*?)</p>", bare, re.S | re.I)) if len(p) > 60)
        if len(joined) > len(best):
            best = joined
    return " ".join(re.sub(r"https?://\S+", " ", best).split()[:WORDS])


def _ours(url):
    u = urllib.parse.urlparse(url)
    return u.scheme == "https" and u.hostname in HOSTS


class _SameHosts(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, newurl) if _ours(newurl) else None


def _open(url, ua, timeout, opener=None):
    req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept": "text/html, application/xml, application/json, */*"})
    with (opener.open if opener else urllib.request.urlopen)(req, timeout=timeout) as r:
        return r.read(1_500_000).decode("utf-8", "replace")


def world_row(symbol, name, unit, reply):
    """The last price against the close before it, or None."""
    res = reply["chart"]["result"][0]
    closes = [(t, c) for t, c in zip(res.get("timestamp") or [], res["indicators"]["quote"][0].get("close") or []) if c]
    if len(closes) < 2:
        return None
    (_, was), (t, now) = closes[-2:]
    # The bar of a day carries the time that day opened; the last trade is in meta.
    # The close of New York stood there as "8:00 pm", in the middle of its session.
    meta = res.get("meta") or {}
    last, hours = meta.get("regularMarketTime") or t, (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    row = {"name": name, "level": round(now, 2), "change_pct": round((now / was - 1) * 100, 2), "unit": unit, "ts": last * 1000}
    if hours and not (hours.get("start", 0) <= time.time() < hours.get("end", 0) and last >= hours.get("start", 0)):
        row["closed"] = True
    return row


def _quiet(what, fn, *args):
    try:
        return fn(*args)
    except Exception as e:
        print(f"[news] topic {what} failed: {e}", flush=True)
        return None


def last_published(now):
    """The month and the quarter whose inflation and GDP figures are out (12th of the next month; two months later)."""
    d = datetime.fromtimestamp(now / 1000, IST)
    back = 1 if d.day >= 13 else 2
    month = datetime(2000, (d.month - 1 - back) % 12 + 1, 1).strftime("%B")
    quarter = {12: "September", 3: "December", 6: "March", 9: "June"}[(d.month // 3 * 3) or 12]
    return {"month": month, "quarter": quarter}


def build_topic(key, search, ua, day="", now=None):
    """The reply for one subject, or None when nothing answered."""
    now = now or int(time.time() * 1000)
    queries, days, feeds, read = TOPICS[key]
    queries = [(q.format(**last_published(now)), flt) for q, flt in queries]
    if day:
        d = datetime.strptime(day, "%Y-%m-%d")
        words = f"{d.day} {d:%B %Y}"
        queries = [(f"{queries[0][0].replace(' today', '')} {words}", MONTH), (f"stock market closing {words} why", MONTH)]
        days = 46
    pool = ThreadPoolExecutor(max_workers=14)
    try:
        def look(q, flt):
            # A search that fails or comes back empty gets one more try: on
            # 30 Dec 2026 SEBI once had 2 stories instead of 16 because of that.
            return _quiet(f"{key} search", search, q, flt) or _quiet(f"{key} search again", search, q, flt)
        found = [pool.submit(look, q, flt) for q, flt in queries]
        own = [pool.submit(_quiet, f"{f} feed", lambda f=f: official_items(_open(FEEDS[f][0], ua, 6), FEEDS[f][1], now)) for f in feeds]
        abroad = [pool.submit(_quiet, sym, lambda s=sym, n=name, u=unit: world_row(s, n, u, json.loads(_open(
            f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(s)}?interval=1d&range=10d", ua, 5))))
            for sym, name, unit in ([] if day else [w for w in WORLD if key in ("market", "global") or w[0] in PRICE_OF.get(key, ())])]
        # A student is waiting: what is not back in time is left out.
        def got_by(futures, seconds):
            wait(futures, timeout=seconds)
            return [f.result() if f.done() else None for f in futures]
        lists = got_by(found, 6)
        seen, items = set(), []
        # In turns, the best of each search first: newest alone brings ten
        # copies of the live blog and not the story with the reasons.
        for row in range(20):
            for got in lists:
                if not got or row >= len(got):
                    continue
                it = got[row]
                k = re.sub(r"[^a-z0-9]+", " ", it["h"].lower()).strip()[:70]
                if k in seen or not it["ts"] or it["ts"] > now + 3600_000 or now - it["ts"] > days * DAY:
                    continue
                if day and abs(it["ts"] - datetime.strptime(day, "%Y-%m-%d").replace(hour=16, tzinfo=IST).timestamp() * 1000) > 1.6 * DAY:
                    continue
                seen.add(k)
                items.append(dict(it))
        items = items[:MAX_ITEMS]
        opener = urllib.request.build_opener(_SameHosts)
        # A story about reasons is worth opening before one about levels.
        # A subject of its own, or a story about one small share or about opening hours.
        off = re.compile(r"holiday|open or closed|trading hours|muhurat|small-?cap|multibagger|penny", re.I)
        items = [it for it in items if not off.search(it["h"])] or items
        why = re.compile(r"\bwhy\b|reason|factor|behind|decision|approve|explained|key takeaways|big (?:change|decision)", re.I)
        todo = sorted((it for it in items if _ours(it["u"])), key=lambda it: not why.search(it["h"]))[:read + 2]
        texts = got_by([pool.submit(_quiet, "article", lambda u=it["u"]: article_text(_open(u, ua, 4, opener))) for it in todo], 3.5)
        for it, text in zip(todo, texts):
            if text and len(text.split()) > 50 and read > 0:
                it["b"], read = text, read - 1
        official = [x for got in got_by(own, 1) for x in (got or [])]
        world = [x for x in got_by(abroad, 1) if x]
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    if not items and not official:
        return None
    official.sort(key=lambda x: x["ts"], reverse=True)
    out = {"ok": True, "topic": key, "items": items}
    if official:
        out["official"] = official[:12]
    if world:
        out["world"] = world
    return out
