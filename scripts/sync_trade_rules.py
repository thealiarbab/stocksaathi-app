"""How far a limit order may lie from the last close, and in which steps:
NSE's own numbers -> public.trade_rules, through /api/admin-ingest-eod.

Run by .github/workflows/nse-eod.yml (NSE blocks Vercel, not GitHub's runners).

Band: sec_list.csv, 2, 5, 10, 20 or 40 percent. "No Band" is sent as nothing:
those are the shares with futures and most ETFs, the site keeps 20% for them.

Step: by the close of the last trading day of the month before, as published,
not divided for a later split. Checked on 28 December 2026 against the opening,
high, low and last price of 3,264 of our shares: no price between two steps.
ETFs have 0.01 at every price, SME shares 0.05 at most. A share that was not
listed then is sent without a step; the database then takes the small one.

  python scripts/sync_trade_rules.py           fetch, and POST when CRON_SECRET is set
  python scripts/sync_trade_rules.py --print   fetch and count, send nothing

Stdlib only.
"""
import collections
import csv
import datetime as dt
import io
import json
import os
import sys
import urllib.request
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sync_nse_holidays import read_calendar  # noqa: E402
from sync_share_events import IST, UA, post  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BANDS = "https://nsearchives.nseindia.com/content/equities/sec_list.csv"
CLOSES = "https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_%s_F_0000.csv.zip"
# One name can be there in two series. The one that is traded normally counts.
SERIES = ["EQ", "BE", "BZ", "SM", "ST", "SZ"]
STEPS = ((25000, 1), (100000, 5), (500000, 10), (1000000, 50), (2000000, 100))   # close up to, step, in paise


def rank(series):
    return SERIES.index(series) if series in SERIES else len(SERIES)


def step_of(close, kind, exchange):
    """In paise. close: the last one of the month before, in paise."""
    if kind == "ETF":
        return 1
    if not close:
        return None
    step = 1 if close < 25000 else next((s for top, s in STEPS[1:] if close <= top), 500)
    return min(step, 5) if exchange == "NSE_SME" else step


def rules(bands, closes, ours):
    """[[symbol, band or None, step or None], ...]. bands, closes: rows of the
    two files; ours: rows of universeFull.json."""
    best = {}
    for r in bands:
        s, series, band = r["Symbol"].strip(), r["Series"].strip(), r["Band"].strip()
        if s not in best or rank(series) < rank(best[s][0]):
            best[s] = (series, float(band) if band.replace(".", "", 1).isdigit() and float(band) > 0 else None)
    last = {}
    for r in closes:
        s, series = r["TckrSymb"].strip(), r["SctySrs"].strip()
        if s not in last or rank(series) < rank(last[s][0]):
            last[s] = (series, round(float(r["ClsPric"] or 0) * 100))
    out = []
    for u in ours:
        s = u["symbol"]
        if u["exchange"] != "BSE" and s in best:
            out.append([s, best[s][1], step_of(last.get(s, ("", 0))[1], u["kind"], u["exchange"])])
    return out


def session_for(now, holidays):
    """The trading day the numbers are for: today until 15:30, then the next one."""
    day = now.date()
    if now.time() >= dt.time(15, 30):
        day += dt.timedelta(days=1)
    while not trades(day, holidays):
        day += dt.timedelta(days=1)
    return day


def trades(day, holidays):
    return day.weekday() < 5 and day.isoformat() not in holidays


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=60) as r:
        return r.read()


def closes_of(day):
    z = zipfile.ZipFile(io.BytesIO(get(CLOSES % day.strftime("%Y%m%d"))))
    return list(csv.DictReader(io.TextIOWrapper(z.open(z.namelist()[0]), encoding="utf-8")))


def month_before(session, today, holidays, fetch):
    """(day, rows) of the last trading day before the month of `session`. On the
    last evening of a month that file may not be out yet: then the running
    month's numbers stay for now, and a later run brings the new ones."""
    for first in (session.replace(day=1), today.replace(day=1)):
        day, tries = first - dt.timedelta(days=1), 0
        while tries < 5:
            if trades(day, holidays):
                try:
                    return day, fetch(day)
                except Exception as e:
                    print("  %s: %s" % (day, e))
                    if day == today:
                        break
                    tries += 1
            day -= dt.timedelta(days=1)
    raise SystemExit("::error::no closes of the month before")


def main():
    now = dt.datetime.now(IST)
    holidays = read_calendar((ROOT / "js" / "data" / "nseCalendar.js").read_text(encoding="utf-8"))
    ours = json.loads((ROOT / "js" / "data" / "universeFull.json").read_text(encoding="utf-8"))
    session = session_for(now, holidays)
    day, closes = month_before(session, now.date(), holidays, closes_of)
    out = rules(csv.DictReader(io.StringIO(get(BANDS).decode("utf-8", "replace"))), closes, ours)
    print("for %s, steps by the closes of %s: %d shares" % (session, day, len(out)))
    print("bands", dict(collections.Counter(r[1] for r in out)))
    print("steps", dict(collections.Counter(r[2] for r in out)))
    secret = os.environ.get("CRON_SECRET", "").strip()
    if "--print" in sys.argv or not secret:
        return 0
    return 0 if post({"trade_rules": out}, secret) else 1


if __name__ == "__main__":
    sys.exit(main())
