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
check("window over a holiday", news.day_window("2026-12-28"), (int(at("2026-12-24 15:30") * 1000), int(at("2026-12-30 00:00") * 1000)))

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

print(f"{failed} faults" if failed else "news of a finished day: ok")
sys.exit(1 if failed else 0)
