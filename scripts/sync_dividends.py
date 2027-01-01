"""Dividends from NSE's list of corporate actions -> the database, through
/api/admin-ingest-eod (admin_ingest_dividends, migration 2027-01-02i).

Run daily by .github/workflows/nse-eod.yml. The database works out who held the
share before the ex-date and pays 30 days later (cron job dividends, 09:16).

A line is only taken when every part of it reads "<kind> dividend, rupees,
amount". Any other line that speaks of a dividend is sent without an amount: it
is not paid, and the owner is told when a student holds the share.

Not read: payouts of trusts (REIT, InvIT; the site has none of them) and lines
for a partly paid share or a bond, which stand under the symbol of the share
with a series of their own.

  python scripts/sync_dividends.py           fetch, and POST when CRON_SECRET is set
  python scripts/sync_dividends.py --print   fetch and print, send nothing

Stdlib only.
"""
import datetime as dt
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sync_share_events import IST, get, post  # noqa: E402

# Back: 29 days, so every line on file is read again until the day before its money comes.
BACK, AHEAD = 29, 60
SERIES = {"EQ", "BE", "BZ", "SM", "ST", "SZ"}
PART = r"(?:(interim|int|special|final)\s*)?dividend\s*-?\s*r[se]\.?\s*(\d+(?:\.\d+)?)(?:/-)?(?:\s*per\s*(?:share|sh|unit))?"
JOIN = r"\s*(?:/|&|and|\+)\s*"
LINE = re.compile("%s(?:%s%s)*" % (PART, JOIN, PART), re.I)
SPEAKS = re.compile(r"divid|\bdiv\b|\bidcw\b|income distribution", re.I)
# "Rs.05" and "Re.50" are paise, and would be read as 5 and 50 rupees.
PAISE = re.compile(r"rs\.0\d|re\.(?!1(?!\d))\d+(?![\d.])", re.I)


def parts(subject):
    """[(kind, rupees as written), ...] of one line, or None when a part is not clear."""
    if not LINE.fullmatch(subject.strip()) or PAISE.search(subject):
        return None
    out = [({"int": "interim"}.get(k.lower(), k.lower()) or "dividend", n) for k, n in re.findall(PART, subject, re.I)]
    return out if all(0 < float(n) < 1_000_000 for _, n in out) else None


def lines(rows):
    """NSE's rows -> [[symbol, ex-date, kind, number, rupees or None, NSE's words], ...].
    number: two interim dividends of one day are 1 and 2. The same kind with the same
    amount in two lines ("Rs 5", "RS 5/-") is one dividend written twice."""
    seen = {}
    for x in rows:
        subject = " ".join((x.get("subject") or "").split())
        if not SPEAKS.search(subject) or x.get("series") not in SERIES or re.match("distribut", subject, re.I):
            continue
        try:
            day = dt.datetime.strptime(x.get("exDate"), "%d-%b-%Y").date().isoformat()
        except (TypeError, ValueError):
            continue                     # no ex-date yet
        if x.get("symbol"):
            seen.setdefault((x["symbol"], day), set()).add(subject)
    out = []
    for (symbol, day), subjects in sorted(seen.items()):
        count, had = {}, {}
        for subject in sorted(subjects):
            here = {}
            for kind, rupees in parts(subject) or [("unclear", None)]:
                same = (kind, float(rupees) if rupees else subject.lower())
                here[same] = here.get(same, 0) + 1
                if here[same] <= had.get(same, 0):
                    continue             # another line of that day said it
                had[same] = here[same]
                count[kind] = count.get(kind, 0) + 1
                out.append([symbol, day, kind, count[kind], rupees, subject[:300]])
    return out


def fetch(a, b):
    out = []
    for index in ("equities", "sme", "mf"):
        out += get("https://www.nseindia.com/api/corporates-corporateActions?index=%s&from_date=%s&to_date=%s"
                   % (index, a.strftime("%d-%m-%Y"), b.strftime("%d-%m-%Y")),
                   "https://www.nseindia.com/companies-listing/corporate-filings-actions")
    return out


def main():
    today = dt.datetime.now(IST).date()
    a, b = today - dt.timedelta(days=BACK), today + dt.timedelta(days=AHEAD)
    try:
        got = lines(fetch(a, b))
    except Exception as e:
        # Half a list would read as "the others were called off".
        print("::error::NSE's list of dividends was not read: %s" % e)
        return 1
    unclear = [r for r in got if r[4] is None]
    print("NSE, %s to %s: %d dividends, %d not clear" % (a, b, len(got) - len(unclear), len(unclear)))
    for r in unclear:
        print("::warning::%s %s: no clear amount in %s" % (r[0], r[1], r[5]))
    if "--print" in sys.argv:
        for r in got:
            print(*r, sep="|")
        return 0
    secret = os.environ.get("CRON_SECRET", "").strip()
    if not secret:
        return 0
    if post({"dividends": {"from": a.isoformat(), "to": b.isoformat(), "rows": got}}, secret):
        return 0
    print("::error::the database did not take the dividends")
    return 1


if __name__ == "__main__":
    sys.exit(main())
