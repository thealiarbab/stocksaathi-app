"""Share splits and bonus issues for the price endpoints: which size a price is in.

The list is js/data/shareEvents.js, the same one the pages use: [ex-date,
shares after for each share before]. A price from before an event is for the
old share, so it is divided by the factor from 09:13 on the day of the event.
At 09:14 the database changes holdings, waiting orders and quote_cache (job
share-events, migration 2026-12-24b).

A split of a share that only BSE has is found on its own morning (migration
2027-01-06a), hours before the list in this file is written and deployed. Those
come out of the database: _prev_close.learn_bse_events() puts them into `found`.
"""

import json
import math
import os
import re
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
_DIRS = [os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "js", "data"),
         os.path.join(os.getcwd(), "js", "data"), "/var/task/js/data"]
_events = None   # {symbol: [(ex-date, factor), ...]}, oldest first
found = {}       # the same, out of the database: see learn_bse_events()
asked = False    # has the database answered yet

MINUTE = 60_000
DAY = 24 * 60 * MINUTE
# How long a price from before the event is still brought to the new size.
# After two weeks the source has it right.
WINDOW_MS = 14 * DAY
# How long before the event the source is watched for having changed too early.
EARLY_MS = 5 * DAY


def events():
    global _events
    if _events is None:
        _events = {}
        for d in _DIRS:
            try:
                with open(os.path.join(d, "shareEvents.js"), encoding="utf-8") as f:
                    text = f.read()
            except OSError:
                continue
            for sym, rows in re.findall(r'^\s*"([^"]+)":\s*(\[\[.*\]\]),?\s*$', text, re.M):
                _events[sym] = sorted((r[0], float(r[1])) for r in json.loads(rows))
            break
        if not _events:
            print("[share-events] no list of share splits: prices are handed on as they come")
    return _events


def day_of(ms):
    """The date in India, "2026-12-28"."""
    return datetime.fromtimestamp(ms / 1000, tz=IST).date().isoformat()


def at(day, minutes):
    """Milliseconds of that many minutes after midnight in India."""
    return int(datetime.fromisoformat(day).replace(tzinfo=IST).timestamp() * 1000) + minutes * MINUTE


def opens(day):
    return at(day, 9 * 60 + 15)


def turns(day):
    """From here on a price is for the new share: two minutes before the open."""
    return at(day, 9 * 60 + 13)


def of(symbol):
    """The events of a share. One that is in the file as well counts once: the two
    can lie some days apart when NSE or the owner named another day."""
    filed = events().get(symbol) or []
    more = [e for e in found.get(symbol, ()) if not any(abs(at(e[0], 0) - at(d, 0)) <= 5 * DAY for d, _ in filed)]
    return sorted([*filed, *more]) if more else filed


def unfiled():
    """{symbol: [[ex-date, factor], ...]}: what the database has and the file the
    pages read does not, for the answer to a page. None: not known yet."""
    if not asked:
        return None
    out = {s: [[d, f] for d, f in found[s] if (d, f) in of(s) and (d, f) not in (events().get(s) or [])] for s in found}
    return {s: rows for s, rows in out.items() if rows}


def near(symbol, now_ms):
    """The events of a share whose morning matters now."""
    return [(d, f) for d, f in of(symbol)
            if opens(d) - EARLY_MS <= now_ms < opens(d) + WINDOW_MS]


def size_day(now_ms):
    """The day whose share size counts now: today from 09:13, before that yesterday."""
    today = day_of(now_ms)
    return today if now_ms >= turns(today) else day_of(at(today, -1))


def factor(symbol, after_day, upto_day):
    """How many shares of upto_day one share of after_day has become."""
    out = 1.0
    for d, f in of(symbol):
        if after_day < d <= upto_day:
            out *= f
    return out


def divided(paise, by):
    """Whole paise, .5 up, as the database and the page round."""
    return int(math.floor(paise / by + 0.5 + 1e-9))


def next_change_s(symbols, now_ms):
    """Seconds until an answer about these shares is out of date, or None."""
    marks = [m for s in symbols for d, _ in near(s, now_ms) for m in (turns(d), opens(d)) if m > now_ms]
    return max(1, int((min(marks) - now_ms) / 1000)) if marks else None
