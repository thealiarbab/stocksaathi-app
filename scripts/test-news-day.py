#!/usr/bin/env python3
"""The stories of one finished day (handlers/news.py, ?sym=&day=): which are kept,
when, and that a kept day is there after the news search has forgotten it.

No network: the search and the store are stand-ins.
Usage: python scripts/test-news-day.py   (exit 1 on a fault)
"""
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "handlers"))
import news  # noqa: E402

IST = timezone(timedelta(hours=5, minutes=30))
at = lambda s: datetime.strptime(s, "%Y-%m-%d %H:%M").replace(tzinfo=IST).timestamp()
store, searches, failed = {}, [], 0


def check(name, got, want):
    global failed
    if got != want:
        failed += 1
        print(f"FAIL  {name}\n      got {got!r}, want {want!r}")


def story(h, when, s=""):
    return {"h": h, "s": s, "src": "Mint", "u": "https://example.test/" + str(abs(hash(h + when))), "ts": int(at(when) * 1000)}


news._day_row = lambda sym, day: store.get((sym, day))
news._save_day = lambda sym, day, payload: store.__setitem__((sym, day), payload)
found = []


def search(sym):
    searches.append(sym)
    return found


news.build_company = search
heads = lambda items: [i["h"] for i in items or []]

# Trading days: a weekend and Christmas are none.
check("trading days", [news.is_session(d) for d in ("2026-12-23", "2026-12-25", "2026-12-26", "2026-12-27")], [True, False, False, False])
# Monday's window begins on Thursday after the close: Friday was Christmas.
check("window over a holiday", news.day_window("2026-12-28"), (int(at("2026-12-24 15:30") * 1000), int(at("2026-12-29 09:15") * 1000)))
check("before a weekend: until the second midnight", news.day_window("2026-12-18")[1], int(at("2026-12-20 00:00") * 1000))

DAY = "2026-12-23"
evening = story("TCS shares fall 3% after weak outlook", "2026-12-23 17:00")
morning = story("Why TCS fell: order cuts in the US", "2026-12-24 08:00")
old = story("TCS wins an order", "2026-12-20 10:00")
other = story("Markets close lower", "2026-12-23 16:00", "Mehul Shah on what is next")
found[:] = [evening, old, other]

items, final = news.company_day("TCS", DAY, at("2026-12-23 20:00"))
check("first evening: shown", heads(items), [evening["h"]])
check("first evening: not kept", store, {})
found[:] = [morning, evening, old]
items, final = news.company_day("TCS", DAY, at("2026-12-24 13:00"))
check("next noon: kept, not closed", (heads(items), final, store[("TCS", DAY)]["done"]), ([morning["h"], evening["h"]], False, False))
# The search has dropped the evening's story: the kept one stays.
found[:] = [morning]
items, final = news.company_day("TCS", DAY, at("2026-12-26 10:00"))
check("after 48 hours: closed with both", (heads(items), final, store[("TCS", DAY)]["done"]), ([morning["h"], evening["h"]], True, True))
searches.clear()
items, final = news.company_day("TCS", DAY, at("2027-06-01 10:00"))
check("half a year later: still there, no search", (heads(items), final, searches), ([morning["h"], evening["h"]], True, []))

# Nothing found is not a fact: never kept. Nor is a search that failed.
found[:] = []
check("empty day", (news.company_day("SBIN", DAY, at("2026-12-27 10:00")), ("SBIN", DAY) in store), (([], False), False))
news.build_company = lambda sym: None
check("search failed", (news.company_day("SBIN", DAY, at("2026-12-27 10:00")), ("SBIN", DAY) in store), ((None, False), False))
check("whole words only", [news._names_it("HINDUNILVR", {"h": h, "s": ""}) for h in ("Mehul Shah sees gains", "HUL shares slip")], [False, True])
check("the papers' spelling", news._names_it("SPICEJET", {"h": "SpiceJet denies fund diversion", "s": ""}), True)

# A company with much news: the next day's stories must not push out the day's own.
FULL = "2026-12-30"
own = [story(f"Yes Bank story {i}", f"{FULL} 1{i}:00") for i in range(6)]
early = [story(f"Yes Bank early report {i}", f"2026-12-31 08:{i + 10}") for i in range(9)]
late = [story(f"Yes Bank falls again {i}", f"2026-12-31 1{i % 10}:{i + 20}") for i in range(13)]
news.build_company = search
found[:] = sorted(own + early + late, key=lambda x: -x["ts"])
items, final = news.company_day("YESBANK", FULL, at("2027-01-01 10:00"))
check("much news: the day's own stories are kept", (final, len(items), [h for h in heads(own) if h not in heads(items)], [h for h in heads(items) if h in heads(late)]), (True, 12, [], []))
# A day closed before 2 January 2027 with the next day's stories is looked up once more.
store[("YESBANK", FULL)] = {"items": late[:12], "done": True, "clock": 2}
items, final = news.company_day("YESBANK", FULL, at("2027-01-02 10:00"))
check("a day saved with the wrong stories heals", (final, [h for h in heads(own) if h not in heads(items)], [h for h in heads(items) if h in heads(late)]), (True, [], []))

# Advertisements and greetings inside a business feed.
check("no market news", [bool(news.OFF_TOPIC.search(u)) for u in (
    "https://indianexpress.com/article/sponsored-business/your-goals-1/", "https://www.businesstoday.in/latest/trends/story/new-year-1",
    "https://www.businesstoday.in/latest/corporate/story/tcs-1", "https://www.livemint.com/market/trends-in-gold-1.html")], [True, True, False, False])

# Saathi's notes: one under the same headline but older than the feeds is another story's.
asked_for = []
news._supa_key = lambda: "k"
news._supa_http.request = lambda method, path, **kw: (asked_for.append(path), (200, b"[]"))[1]
news.load_takes(["a_1"])
since = news.urllib.parse.parse_qs(news.urllib.parse.urlparse(asked_for[0]).query).get("created_at", [""])[0]
check("only notes of the last four days", since[:4] == "gte." and abs(datetime.fromisoformat(since[4:].replace("Z", "+00:00")).timestamp() - (news.time.time() - 4 * 86400)) < 60, True)

print(f"{failed} faults" if failed else "news of a finished day: ok")
sys.exit(1 if failed else 0)
