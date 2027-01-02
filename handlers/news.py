"""GET /api/news — a few hundred recent Indian market headlines in one cached reply.

WHY THIS EXISTS

The News page used to fetch six RSS feeds from the browser through rss2json,
whose free tier returns ~10 items per feed, and then kept 8 of each: about 40
headlines for the whole market. Fetched directly, the same publishers return
35-200 items per feed, and they publish one feed per sector. This endpoint
reads ~45 of them server-side, keeps the last three days (up to 1,000), and
is CDN-cached, so the feeds are read a few times an hour no matter how many
people open the page.

It also attaches every Saathi take already generated (ai_response_cache,
bucket news_tldr, written by /api/ai?op=news-tldr). A headline someone has
already looked at shows its take straight away, with no AI call at all.
That is one Supabase read per CDN refresh, not one per visitor.

Reply: {"ok": true, "n": <count>, "items": [{"h": headline, "s": summary,
        "src": source, "u": url, "ts": ms, "img": thumbnail|null,
        "take": {"sentiment", "tldr", "impacts": [{"ticker", "effect", "why"}],
                 "about": [company names]|absent}|absent}]}
?lang=hi returns the Hinglish takes instead (cached separately).
?n=60 returns only the newest 60 (coach panel, portfolio card), ~12 KB
instead of ~190 KB; any n from 1 to 1000 works, each is its own CDN copy.

?sym=SJVN returns news about ONE listed company from the last 45 days
({"ok", "sym", "brand", "items": [{h, s, src, u, ts}]}), read from Bing News'
RSS search. The general feeds above hold three days of market news and name
about half of a day's biggest movers; this finds the report on the other half.
Only a listed symbol is accepted (404 otherwise), so this is not an open
search proxy. The results still hold loosely related stories: the browser
keeps those that name the company (js/data/companyNews.js).

?sym=SJVN&day=2026-12-23 returns the stories around one finished trading day,
and keeps them for good (ai_response_cache, bucket news_day): the search forgets
a story after about 45 days. See company_day().

?topic=market (or sebi, rbi, budget, oil ...; a fixed list) returns the news on
one subject for Saathi, the first few with the article's own words, what SEBI
or the RBI published themselves, and the markets abroad. See _news_topics.py.

Stock tips ("5 stocks to buy", target prices, brokers' ratings) never leave
here, in either reply: is_tip() below, with the rules in js/data/newsTips.js.
"""

import gzip
import hashlib
import html
import json
import os
import re
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
from itertools import islice

import _news_topics
import _supa_http

# Checked 18 Oct 2026, fetched directly: 30-200 items each. Market, company
# and every sector section these publishers publish, so news on most listed
# companies turns up somewhere. Moneycontrol, NDTV Profit's own feed, Zee
# Business and Financial Express refuse or serve HTML; all left out.
FEEDS = [
    # Economic Times: markets + every industry section with a working feed
    ("https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/markets/stocks/earnings/rssfeeds/2143429.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/markets/ipos/fpos/rssfeeds/14655708.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/markets/commodities/rssfeeds/1808152121.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/mf/rssfeeds/359241701.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/industry/rssfeeds/13352306.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/industry/banking/finance/rssfeeds/13358259.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/industry/auto/rssfeeds/13359412.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/industry/energy/rssfeeds/13358350.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/industry/healthcare/biotech/rssfeeds/13358050.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/industry/telecom/rssfeeds/13357555.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/industry/services/rssfeeds/13354120.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/tech/rssfeeds/13357270.cms", "Economic Times"),
    ("https://economictimes.indiatimes.com/small-biz/rssfeeds/5575607.cms", "Economic Times"),
    # LiveMint
    ("https://www.livemint.com/rss/markets", "LiveMint"),
    ("https://www.livemint.com/rss/companies", "LiveMint"),
    ("https://www.livemint.com/rss/economy", "LiveMint"),
    ("https://www.livemint.com/rss/money", "LiveMint"),
    ("https://www.livemint.com/rss/industry", "LiveMint"),
    # Business Standard
    ("https://www.business-standard.com/rss/markets-106.rss", "Business Standard"),
    ("https://www.business-standard.com/rss/companies-101.rss", "Business Standard"),
    ("https://www.business-standard.com/rss/economy-102.rss", "Business Standard"),
    ("https://www.business-standard.com/rss/finance-103.rss", "Business Standard"),
    ("https://www.business-standard.com/rss/industry-217.rss", "Business Standard"),
    ("https://www.business-standard.com/rss/markets/ipo-10601.rss", "Business Standard"),
    # BusinessLine
    ("https://www.thehindubusinessline.com/markets/feeder/default.rss", "BusinessLine"),
    ("https://www.thehindubusinessline.com/markets/stock-markets/feeder/default.rss", "BusinessLine"),
    ("https://www.thehindubusinessline.com/companies/feeder/default.rss", "BusinessLine"),
    ("https://www.thehindubusinessline.com/economy/feeder/default.rss", "BusinessLine"),
    ("https://www.thehindubusinessline.com/money-and-banking/feeder/default.rss", "BusinessLine"),
    # CNBC-TV18
    ("https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml", "CNBC-TV18"),
    ("https://www.cnbctv18.com/commonfeeds/v1/cne/rss/business.xml", "CNBC-TV18"),
    ("https://www.cnbctv18.com/commonfeeds/v1/cne/rss/economy.xml", "CNBC-TV18"),
    # Others
    ("https://www.thehindu.com/business/markets/feeder/default.rss", "The Hindu"),
    ("https://www.thehindu.com/business/feeder/default.rss", "The Hindu"),
    ("https://indianexpress.com/section/business/market/feed/", "Indian Express"),
    ("https://indianexpress.com/section/business/feed/", "Indian Express"),
    ("https://feeds.feedburner.com/ndtvprofit-latest", "NDTV Profit"),
    ("https://www.businesstoday.in/rssfeeds/?id=225346", "Business Today"),
]
# Business Today's home feed and Goodreturns' news feed were dropped on
# 18 Oct: they are mostly world and general news (riots, rallies), not markets.

# Sections that are never market news, even inside a business feed
# (NDTV Profit's "latest" carries /india/ stories, Business Today /world/).
OFF_TOPIC = re.compile(
    r"/(world|india|lifestyle|entertainment|sports?|cricket|photo|photos|videos?|"
    r"trending|cities|politics|education|technology/gadgets|auto/reviews|"
    r"sponsored[^/]*|latest/trends)/", re.I)   # advertisements; greetings for New Year

# Business Standard 403s anything that doesn't look like a browser.
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/141.0 Safari/537.36")
FEED_TIMEOUT = 8
MAX_AGE_MS = 3 * 24 * 3600 * 1000   # some feeds carry items from 2025
MAX_ITEMS = 1000
TAKE_CHUNK = 120                    # keys per PostgREST in.() query, keeps URLs < 4 KB

_ITEM = re.compile(r"<item\b[^>]*>(.*?)</item>", re.S | re.I)
_TAG = re.compile(r"<[^>]+>")
_WS = re.compile(r"\s+")


def _field(block, name):
    m = re.search(r"<" + name + r"\b[^>]*>(.*?)</" + name + r">", block, re.S | re.I)
    if not m:
        return ""
    v = m.group(1).strip()
    if v.startswith("<![CDATA["):
        v = v[9:]
        if v.endswith("]]>"):
            v = v[:-3]
    return v


def _attr_url(block, tag):
    m = re.search(r"<" + tag + r"\b[^>]*\burl=\"([^\"]+)\"", block, re.I)
    return html.unescape(m.group(1)) if m else None


def _clean(s):
    # Twice: feeds often entity-escape their HTML (&lt;p&gt;...).
    s = html.unescape(s or "")
    s = _TAG.sub(" ", s)
    s = html.unescape(s)
    return _WS.sub(" ", s).strip()


def _ts(s):
    s = _clean(s)
    if not s:
        return None
    try:
        return int(parsedate_to_datetime(s).timestamp() * 1000)
    except Exception:
        pass
    try:
        return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp() * 1000)
    except Exception:
        return None


def _fetch(feed):
    url, source = feed
    try:
        req = urllib.request.Request(url, headers={
            "User-Agent": UA, "Accept": "application/rss+xml, application/xml, text/xml, */*",
            "Accept-Encoding": "gzip"})
        with urllib.request.urlopen(req, timeout=FEED_TIMEOUT) as r:
            raw = r.read()
            if r.headers.get("Content-Encoding") == "gzip":
                raw = gzip.decompress(raw)
        text = raw.decode("utf-8", "replace")
    except Exception as e:
        print(f"[news] {source} {url} failed: {e}", flush=True)
        return []
    out = []
    for block in _ITEM.findall(text):
        headline = _clean(_field(block, "title"))
        link = _clean(_field(block, "link")) or _clean(_field(block, "guid"))
        if not headline or not link.startswith("http") or OFF_TOPIC.search(link):
            continue
        out.append({
            "h": headline,
            "s": _clean(_field(block, "description"))[:220],
            "src": source,
            "u": link,
            "ts": _ts(_field(block, "pubDate")) or _ts(_field(block, "dc:date")),
            "img": _attr_url(block, "media:content") or _attr_url(block, "media:thumbnail")
                   or _attr_url(block, "enclosure"),
        })
    return out


_tip = None


def is_tip(headline, summary="", url=""):
    """Does this story tell people what to buy or sell? Same rules and same
    answer as isTip() in js/data/newsTips.js, read from that file. Without the
    rules nothing goes out: the reply is an error, and the site then reads its
    backup feeds, which it checks itself."""
    global _tip
    if _tip is None:
        rules = re.findall(r"String\.raw`([^`]*)`", _js_text("newsTips.js"))
        if not rules:
            raise RuntimeError("js/data/newsTips.js not found: no news without the tip rules")
        _tip = re.compile("|".join(rules), re.I)
    slug = re.sub(r"[-_/]+", " ", re.sub(r"^https?://[^/]*", "", re.split(r"[?#]", url or "")[0], flags=re.I))
    return any(_tip.search(t or "") for t in (headline, summary, slug))


def take_key(headline, hinglish):
    # Must match sha12() + opNewsTldr in api/ai.js: headline trimmed and cut
    # to 300, then lowercased, whitespace collapsed, SHA-256, first 12 bytes.
    # "a_" = takes written from the articles (since 18 Oct). The older "h_"
    # rows were written from the headline alone and are deliberately ignored.
    h = str(headline or "").strip()[:300]
    norm = _WS.sub(" ", h.strip().lower())[:400]
    return "a_" + hashlib.sha256(norm.encode("utf-8")).hexdigest()[:24] + ("_hi" if hinglish else "")


def _supa_key():
    return (os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
            or os.environ.get("SUPABASE_ANON_KEY", "").strip())


def load_takes(keys):
    """{cache_key: {"sentiment", "tldr", "impacts"}} for keys that already have a take."""
    key = _supa_key()
    if not key or not keys:
        return {}
    headers = {"apikey": key, "Authorization": "Bearer " + key}
    found = {}
    # An older note was written for an older story with the same headline.
    since = (datetime.now(timezone.utc) - timedelta(days=4)).strftime("%Y-%m-%dT%H:%M:%SZ")
    for i in range(0, len(keys), TAKE_CHUNK):
        chunk = keys[i:i + TAKE_CHUNK]
        q = ("/rest/v1/ai_response_cache?select=cache_key,payload&bucket=eq.news_tldr"
             "&created_at=gte." + since
             + "&cache_key=in.(" + ",".join(urllib.parse.quote(k) for k in chunk) + ")")
        try:
            status, body = _supa_http.request("GET", q, headers=headers, timeout=5)
        except Exception as e:
            print(f"[news] takes read failed: {e}", flush=True)
            return found
        if status != 200:
            print(f"[news] takes read {status}", flush=True)
            return found
        for row in json.loads(body):
            p = row.get("payload") or {}
            if p.get("tldr") and p.get("sentiment"):
                found[row["cache_key"]] = {"sentiment": p["sentiment"], "tldr": p["tldr"],
                                           "impacts": p.get("impacts") or []}
                if isinstance(p.get("about"), list):
                    found[row["cache_key"]]["about"] = p["about"]
    return found


def build(hinglish, limit=MAX_ITEMS):
    with ThreadPoolExecutor(max_workers=16) as pool:
        results = list(pool.map(_fetch, FEEDS))
    now = int(time.time() * 1000)
    seen, items = set(), []
    for it in (x for feed in results for x in feed):
        k = it["h"].lower()
        if k in seen:
            continue
        seen.add(k)
        if not it["ts"] or it["ts"] > now + 3600_000:
            continue   # undated or dated in the future: can't place it in time
        if now - it["ts"] > MAX_AGE_MS:
            continue
        items.append(it)
    items.sort(key=lambda x: x["ts"], reverse=True)
    # Tips go out here, newest first until the reply is full: the next story moves up.
    items = list(islice((it for it in items if not is_tip(it["h"], it["s"], it["u"])), limit))
    keys = [take_key(it["h"], hinglish) for it in items]
    takes = load_takes(keys)
    for it, k in zip(items, keys):
        if k in takes:
            it["take"] = takes[k]
        if not it["img"]:
            del it["img"]
    return items, sum(1 for r in results if r)


# ---- News about one company (?sym=) -------------------------------------------
SYM_RE = re.compile(r"^[A-Z0-9][A-Z0-9&.-]{0,19}$")
SYM_MAX_AGE_MS = 45 * 24 * 3600 * 1000
SYM_MAX_ITEMS = 40
_JS_DATA = [os.path.join(os.path.dirname(__file__), "..", "js", "data"),
            os.path.join(os.getcwd(), "js", "data"), "/var/task/js/data"]

# What the papers call a company whose legal name they never print. The big
# ones are in ALIASES of js/data/newsMatch.js, which is read below.
BRANDS = {
    "PRISMOYO": "OYO", "GROWW": "Groww", "FIRSTCRY": "FirstCry", "HONASA": "Mamaearth",
    "CORDELIA": "Cordelia Cruises", "BLACKBUCK": "BlackBuck", "IXIGO": "ixigo",
    "EASEMYTRIP": "EaseMyTrip", "PAYTM": "Paytm", "NYKAA": "Nykaa", "ETERNAL": "Zomato",
    "POLICYBZR": "Policybazaar", "PWL": "PhysicsWallah", "INDIGO": "IndiGo", "DMART": "DMart",
}

# Quote pages, result tables and texts written by a program from the price
# alone ("Hits Intraday Low Amid Price Pressure"): they never hold a reason.
NOT_NEWS = re.compile(
    r"share price\s*$|share price (?:today )?live|stock price\s*$|^stock research report|"
    r"\bq[1-4] (?:results|earnings)\s*$|trading window|"
    r"intraday (?:low|high)|price pressure|technical (?:momentum|indicator|improvement|trend|shift)|"
    r"derivatives activity|open interest|(?:upgraded|downgraded) to (?:hold|sell|buy|strong)|"
    r"mojo ?score|technical weakness|disclosures?[- ]under[- ]reg|price target today|share price target 20", re.I)
NOT_NEWS_URL = re.compile(r"//(?:www\.)?msn\.com/|/stockpricequote/|/share-price/|/stock-share-price", re.I)

_names = None
_short = {}      # {SYMBOL: every short name the papers use}, filled by company_names()


def _js_text(name):
    for d in _JS_DATA:
        try:
            with open(os.path.join(d, name), encoding="utf-8") as f:
                return f.read()
        except OSError:
            continue
    return ""


def clean_name(name):
    """'Info Edge (India) Limited' -> 'Info Edge'. Mirrors cleanName() in newsMatch.js."""
    s = _WS.sub(" ", re.sub(r"\([^)]*\)", " ", str(name or ""))).strip()
    while True:
        t = re.sub(r"[\s,.-]+(?:limited|ltd\.?|ltd-\$)$", "", s, flags=re.I).strip()
        if t == s:
            break
        s = t
    return re.sub(r"^the\s+", "", s, flags=re.I).strip()


def company_names():
    """{SYMBOL: [names to search for, best first]} for every listed company."""
    global _names
    if _names:
        return _names
    out = {}
    raw = _js_text("universeFull.json")
    rows = json.loads(raw) if raw else []
    if isinstance(rows, dict):
        rows = next((v for v in rows.values() if isinstance(v, list)), [])
    for r in rows:
        if r.get("symbol") and (r.get("kind") or "EQUITY") == "EQUITY":
            n = clean_name(r.get("name"))
            if n:
                out[r["symbol"]] = [n]
    block = re.search(r"export const ALIASES = \{(.*?)\n\};", _js_text("newsMatch.js"), re.S)
    for m in re.finditer(r'^\s*"?([A-Z0-9&-]+)"?: \[([^\]]*)\]', block.group(1) if block else "", re.M):
        names = re.findall(r'"([^"]+)"', m.group(2))
        _short[m.group(1)] = names
        if m.group(1) in out and names:
            # The longest name says most: "Tata Consultancy" over "TCS".
            best = max(names, key=len) if len(names[0]) < 4 else names[0]
            if best.lower() not in out[m.group(1)][0].lower():
                out[m.group(1)].insert(0, best)
    for sym, brand in BRANDS.items():
        if sym in out:
            out[sym] = [brand] + [n for n in out[sym] if n != brand]
    if out:
        _names = out
    return out


def bing_ts(s):
    """Bing writes "GMT" behind its times, but they are the time on the US west
    coast: 8 hours early in winter, 7 in summer (checked on 30 Dec 2026 against
    the papers' own times). Read as they stood, a story of today's fall belonged
    to the night before, and so to the wrong session."""
    ts = _ts(s)
    if ts is None:
        return None
    d = datetime.fromtimestamp(ts / 1000, timezone.utc)
    def sunday(month, n):      # the n-th Sunday, when their clocks change
        first = datetime(d.year, month, 1, 2, tzinfo=timezone.utc)
        return first + timedelta(days=(6 - first.weekday()) % 7 + 7 * (n - 1))
    summer = sunday(3, 2) <= d < sunday(11, 1)
    return ts + (7 if summer else 8) * HOUR * 1000


def _bing(query, flt):
    url = ("https://www.bing.com/news/search?q=" + urllib.parse.quote(query)
           + "&format=rss&setmkt=en-IN&setlang=en-IN&qft=" + urllib.parse.quote(flt))
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/rss+xml, text/xml, */*"})
    with urllib.request.urlopen(req, timeout=6) as r:
        text = r.read().decode("utf-8", "replace")
    if "<rss" not in text[:2000]:
        raise ValueError("not a feed")
    out = []
    for block in _ITEM.findall(text):
        link = _clean(_field(block, "link"))
        # The link goes through Bing; the paper's own address is in ?url=.
        real = (urllib.parse.parse_qs(urllib.parse.urlparse(link).query).get("url") or [link])[0]
        h = _clean(_field(block, "title"))
        if not h or not real.startswith("http") or NOT_NEWS.search(h) or NOT_NEWS_URL.search(real):
            continue
        about = _clean(_field(block, "description"))[:320]
        if is_tip(h, about, real):
            continue
        out.append({"h": h, "s": about,
                    "src": _clean(_field(block, "News:Source")) or urllib.parse.urlparse(real).netloc,
                    "u": real, "ts": bing_ts(_field(block, "pubDate"))})
    return out


def build_company(sym):
    """Items about one company, newest first. None when no search answered."""
    names = company_names()[sym]
    jobs = [(f'"{names[0]}" shares', 'sortbydate="1"'),
            # By relevance over the last month: reaches a session of last week,
            # which the dozen newest stories no longer cover.
            (f'"{names[0]}" shares why jump fall reason', 'interval="9"')]
    if len(names) > 1:
        jobs.append((f'"{names[1]}" shares', 'sortbydate="1"'))

    def run(job):
        try:
            return _bing(*job)
        except Exception as e:
            print(f"[news] company search failed for {sym}: {e}", flush=True)
            return None
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(run, jobs))
    if all(r is None for r in results):
        return None
    now = int(time.time() * 1000)
    seen, items = set(), []
    for it in (x for r in results for x in (r or [])):
        k = re.sub(r"[^a-z0-9]+", " ", it["h"].lower()).strip()
        if k in seen or not it["ts"] or it["ts"] > now + 3600_000 or now - it["ts"] > SYM_MAX_AGE_MS:
            continue
        seen.add(k)
        items.append(it)
    items.sort(key=lambda x: x["ts"], reverse=True)
    return items[:SYM_MAX_ITEMS]


# ---- One finished day of one company (?sym=&day=) ------------------------------
DAY_RE = re.compile(r"^\d{4}-\d\d-\d\d$")
DAY_MAX_ITEMS = 12
HOUR = 3600
IST = timezone(timedelta(hours=5, minutes=30))
_holidays = None


def _midnight(day):
    return datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=IST)


def is_session(day):
    """Was this a trading day? Holidays from js/data/nseCalendar.js."""
    global _holidays
    if _holidays is None:
        _holidays = set(re.findall(r'"(\d{4}-\d\d-\d\d)":', _js_text("nseCalendar.js")))
    return _midnight(day).weekday() < 5 and day not in _holidays


def day_window(day):
    """(from, to) in ms: after the close of the session before, until the next
    session opens at 9:15, at most until the second midnight after the day. The
    same as newsForSession() in js/data/companyNews.js."""
    before = _midnight(day) - timedelta(days=1)
    while not is_session(before.strftime("%Y-%m-%d")):
        before -= timedelta(days=1)
    start = before.timestamp() + 15.5 * HOUR
    is_next_open = is_session((_midnight(day) + timedelta(days=1)).strftime("%Y-%m-%d"))
    end = _midnight(day).timestamp() + (33.25 if is_next_open else 48) * HOUR
    return int(start * 1000), int(end * 1000)


def day_state(day, now):
    """'open': too early to keep anything. The evening papers and the next morning
    still bring reports, so a day is kept from noon of the day after ('early')
    and closed 48 hours after its midnight ('done')."""
    age = now - _midnight(day).timestamp()
    return "open" if age < 36 * HOUR else "early" if age < 48 * HOUR else "done"


def _names_it(sym, item):
    # Whole words; short names with their capitals ("ITC"), long ones in any
    # ("Spicejet" in the list is SpiceJet in the papers).
    text = item["h"] + " " + item["s"]
    names = company_names()[sym] + _short.get(sym, [])
    names += [" ".join(n.split()[:2]) for n in names if len(n.split()) > 2]
    return any(re.search(r"(?<!\w)" + re.escape(n) + r"(?!\w)", text, re.I if len(n) > 5 else 0) for n in names)


def _day_row(sym, day):
    key = _supa_key()
    if not key:
        return None
    q = ("/rest/v1/ai_response_cache?select=payload&bucket=eq.news_day&cache_key=eq."
         + urllib.parse.quote(f"{sym}:{day}", safe=""))
    try:
        status, body = _supa_http.request("GET", q, headers={"apikey": key, "Authorization": "Bearer " + key}, timeout=4)
        rows = json.loads(body) if status == 200 else []
        saved = rows[0]["payload"] if rows else None
        if saved and not saved.get("clock"):
            # Saved before 30 Dec 2026 with Bing's times as they stood.
            saved = {"items": [{**x, "ts": x["ts"] + 8 * HOUR * 1000} for x in saved.get("items") or []], "done": False}
        return saved
    except Exception as e:
        print(f"[news] saved day not read: {e}", flush=True)
        return None


def _save_day(sym, day, payload):
    key = _supa_key()
    if not key:
        return
    body = json.dumps({"bucket": "news_day", "cache_key": f"{sym}:{day}", "display_key": f"{sym} {day}",
                       "payload": payload}, ensure_ascii=False).encode("utf-8")
    try:
        status, _ = _supa_http.request("POST", "/rest/v1/ai_response_cache", body=body, timeout=4, headers={
            "apikey": key, "Authorization": "Bearer " + key, "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates,return=minimal"})
        if status >= 300:
            print(f"[news] saved day not written: {status}", flush=True)
    except Exception as e:
        print(f"[news] saved day not written: {e}", flush=True)


def company_day(sym, day, now=None):
    """(items, is_final) of one session. None as items: the search did not answer
    and nothing is saved. An empty day is never saved: tomorrow's search may know more."""
    now = now or time.time()
    state = day_state(day, now)
    saved = _day_row(sym, day) if state != "open" else None
    start, end = day_window(day)
    kept = (saved or {}).get("items") or []
    old = [x for x in kept if start <= x["ts"] < end]
    # A day saved before 2 Jan 2027 can hold the next session's stories, and
    # miss its own: that one is looked up once more.
    if saved and saved.get("done") and len(old) == len(kept):
        return old, True
    found = build_company(sym) if now * 1000 - start < SYM_MAX_AGE_MS else []
    if found is None:
        return (old, False) if old else (None, False)
    seen, items = set(), []
    for it in old + [x for x in found if start <= x["ts"] < end and _names_it(sym, x)]:
        if it["u"] not in seen and not seen.add(it["u"]):
            items.append(it)
    # The day's own stories first: a company with much news has more than fit.
    own = _midnight(day).timestamp() * 1000
    items.sort(key=lambda x: (own <= x["ts"] < own + 24 * HOUR * 1000, x["ts"]), reverse=True)
    items = sorted(items[:DAY_MAX_ITEMS], key=lambda x: x["ts"], reverse=True)
    if items and state != "open" and (state == "done" or len(items) > len(old)):
        _save_day(sym, day, {"items": items, "done": state == "done", "clock": 2})
    return items, bool(items) and state == "done"


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query, keep_blank_values=True)
        if "sym" in qs:
            self._company((qs["sym"][0] or "").strip().upper(), (qs.get("day") or [""])[0].strip())
            return
        if "topic" in qs:
            self._topic((qs["topic"][0] or "").strip().lower(), (qs.get("day") or [""])[0].strip())
            return
        hinglish = (qs.get("lang") or [""])[0] == "hi"
        try:
            limit = max(1, min(MAX_ITEMS, int((qs.get("n") or [MAX_ITEMS])[0])))
        except ValueError:
            limit = MAX_ITEMS
        try:
            items, feeds_ok = build(hinglish, limit)
        except Exception as e:
            print(f"[news] build failed: {e}", flush=True)
            self._json(502, {"ok": False, "error": "build_failed"}, cache=False)
            return
        if not items:
            self._json(502, {"ok": False, "error": "no_items"}, cache=False)
            return
        self._json(200, {"ok": True, "n": len(items), "feeds": feeds_ok, "items": items}, cache=True)

    def _company(self, sym, day=""):
        # Browser 5 min, CDN 15 min, an old copy up to 6 h while it refetches.
        ok_cache = "public, max-age=300, s-maxage=900, stale-while-revalidate=21600"
        if not SYM_RE.match(sym) or sym not in company_names():
            self._json(404, {"ok": False, "error": "unknown_symbol"}, cache="public, max-age=3600, s-maxage=86400")
            return
        if day:
            try:
                now = time.time()
                ok = DAY_RE.match(day) and "2026-01-01" <= day and is_session(day) and _midnight(day).timestamp() <= now
            except ValueError:
                ok = False
            if not ok:
                self._json(404, {"ok": False, "error": "no_session"}, cache="public, max-age=3600")
                return
            items, is_final = company_day(sym, day, now)
            if is_final:
                ok_cache = "public, max-age=86400, s-maxage=2592000"
        else:
            items = build_company(sym)
        if items is None:
            self._json(502, {"ok": False, "error": "search_failed"}, cache=False)
            return
        self._json(200, {"ok": True, "sym": sym, "brand": BRANDS.get(sym, ""), "items": items}, cache=ok_cache)

    def _topic(self, key, day=""):
        if key not in _news_topics.TOPICS or (day and key != "market"):
            self._json(404, {"ok": False, "error": "unknown_topic"}, cache="public, max-age=3600, s-maxage=86400")
            return
        if day:
            try:
                ago = (time.time() - _midnight(day).timestamp()) / 86400 if DAY_RE.match(day) else -1
            except ValueError:
                ago = -1
            if not 0 <= ago <= 45:
                self._json(404, {"ok": False, "error": "no_session"}, cache="public, max-age=3600")
                return
        out = _news_topics.build_topic(key, _bing, UA, day)
        if not out:
            self._json(502, {"ok": False, "error": "search_failed"}, cache=False)
            return
        # The market's own day turns fast; a SEBI rule does not.
        fresh = 86400 if day and ago > 2 else 420 if key in ("market", "global") else 1200
        if len(out["items"]) < 5:       # a search did not answer: ask again soon
            fresh = 90
        self._json(200, out, cache=f"public, max-age=120, s-maxage={fresh}, stale-while-revalidate={fresh * 2}")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.end_headers()

    def _json(self, code, obj, cache):
        body = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if isinstance(cache, str):
            self.send_header("Cache-Control", cache)
        elif cache:
            # Browser 2 min, CDN 10 min, and the CDN may hand out a copy up to
            # 30 min old while it refetches in the background. Each refetch is
            # ~45 feed reads + ~9 small Supabase reads, whatever the traffic.
            self.send_header("Cache-Control",
                             "public, max-age=120, s-maxage=600, stale-while-revalidate=1800")
        else:
            self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)
