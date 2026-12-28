"""Keep js/data/nseCalendar.js equal to NSE's official trading holiday list.

Run by .github/workflows/nse-eod.yml on a GitHub runner (NSE blocks Vercel).
NSE publishes next year's holidays by circular, usually in December; the same
list is served by its holiday master. Until 2026 someone had to remember to
copy it in by hand, and from the first holiday of a year that was forgotten
the order matcher would have filled orders on a closed exchange.

What it does
  - fetches /api/holiday-master?type=trading and reads the cash segment (CM)
  - for every year NSE returns in full, makes the calendar's dates for that
    year equal to NSE's (adds new ones, drops ones NSE dropped)
  - leaves years NSE did not return untouched, and drops years older than
    last year
  - rewrites the generated block in js/data/nseCalendar.js and the
    _HOLIDAY_FALLBACK set in handlers/match-orders.py from the same data, then
    re-reads both and checks they agree

It never guesses a date, and it refuses to write when the answer looks wrong
(too few holidays, or a year suddenly losing several).

  python scripts/sync_nse_holidays.py                fetch and write
  python scripts/sync_nse_holidays.py --dry-run      fetch and report only
  python scripts/sync_nse_holidays.py --from FILE    use a saved JSON answer, or a year typed from
                                                     NSE's circular in the same form
  python scripts/sync_nse_holidays.py --push         send the calendar file to the database (CRON_SECRET)

Exit code 0 = calendar is right (changed or not). 1 = needs a person.
Stdlib only.
"""
import datetime as dt
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAL = ROOT / "js" / "data" / "nseCalendar.js"
MATCHER = ROOT / "handlers" / "match-orders.py"
PAGE = "/resources/exchange-communication-holidays"
MIN_PER_YEAR = 8        # NSE lists 14 to 20 a year; fewer means a partial answer
MAX_DROP = 3            # a year losing more than this in one run is not believable
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))

BLOCK = re.compile(r"(// BEGIN NSE HOLIDAYS[^\n]*\n)(.*?)(// END NSE HOLIDAYS)", re.S)
ENTRY = re.compile(r'^\s*"(\d{4}-\d{2}-\d{2})"\s*:\s*("(?:[^"\\]|\\.)*")', re.M)
FALLBACK = re.compile(r"(_HOLIDAY_FALLBACK = \{\n)(.*?)(\})", re.S)


def say(kind, text):
    print(f"::{kind}::{text}" if os.environ.get("GITHUB_ACTIONS") else f"{kind.upper()}: {text}")


def fetch():
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import market_extras as mx      # NSE cookie handling lives there
    mx._get(mx.BASE + PAGE, "text/html,application/xhtml+xml")
    return json.loads(mx._get(mx.BASE + "/api/holiday-master?type=trading",
                              "application/json, text/plain, */*", mx.BASE + PAGE))


def official(data):
    """{year: {iso_date: name}} for the cash segment."""
    out = {}
    for row in (data.get("CM") or []):
        try:
            d = dt.datetime.strptime(str(row["tradingDate"]).strip(), "%d-%b-%Y").date()
        except Exception:
            continue
        name = re.sub(r"\s+", " ", str(row.get("description") or "")).strip().rstrip("*").strip()
        out.setdefault(d.year, {})[d.isoformat()] = name or "Trading holiday"
    return out


def read_calendar(src):
    m = BLOCK.search(src)
    if not m:
        raise SystemExit("nseCalendar.js has no BEGIN/END NSE HOLIDAYS block")
    return {d: json.loads(n) for d, n in ENTRY.findall(m.group(2))}


def merge(current, nse, today):
    """Returns (new calendar, lines describing the change). Raises SystemExit on a refusal."""
    new = dict(current)
    notes = []
    for year in sorted(nse):
        want = nse[year]
        have = {d: n for d, n in current.items() if d.startswith(f"{year}-")}
        if len(want) < MIN_PER_YEAR:
            if have or year >= today.year:
                notes.append(f"{year}: NSE returned only {len(want)} dates, ignored")
            continue
        if have and len(want) < len(have) - MAX_DROP:
            raise SystemExit(f"refusing: NSE lists {len(want)} holidays for {year}, the calendar has {len(have)}")
        added = sorted(set(want) - set(have))
        dropped = sorted(set(have) - set(want))
        for d in dropped:
            del new[d]
        for d in added:
            new[d] = want[d]            # a date already in the file keeps its name
        if added or dropped:
            notes.append(f"{year}: +{len(added)} -{len(dropped)}"
                         + (" (new year)" if not have else "")
                         + (f" added {', '.join(added)}" if have and added else "")
                         + (f" dropped {', '.join(dropped)}" if dropped else ""))
    for d in [d for d in new if int(d[:4]) < today.year - 1]:
        del new[d]
    return new, notes


def render_calendar(src, cal):
    nl = "\r\n" if "\r\n" in src else "\n"
    years = sorted({int(d[:4]) for d in cal})
    body = ["export const NSE_HOLIDAYS = Object.freeze({"]
    body += [f"  {json.dumps(d)}: {json.dumps(cal[d], ensure_ascii=False)}," for d in sorted(cal)]
    body += ["});",
             "// Years NSE has published. A date in any other year is not known either way.",
             f"export const NSE_HOLIDAY_YEARS = Object.freeze([{', '.join(map(str, years))}]);", ""]
    flat = src.replace("\r\n", "\n")
    flat = BLOCK.sub(lambda m: m.group(1) + "\n".join(body) + m.group(3), flat, count=1)
    return flat.replace("\n", nl)


def render_matcher(src, cal):
    nl = "\r\n" if "\r\n" in src else "\n"
    dates = sorted(cal)
    rows = ["    " + " ".join(f'"{d}",' for d in dates[i:i + 5]) for i in range(0, len(dates), 5)]
    if not FALLBACK.search(src.replace("\r\n", "\n")):
        raise SystemExit("match-orders.py has no _HOLIDAY_FALLBACK set")
    flat = src.replace("\r\n", "\n")
    flat = FALLBACK.sub(lambda m: m.group(1) + "\n".join(rows) + "\n" + m.group(3), flat, count=1)
    return flat.replace("\n", nl)


def push():
    """The calendar as it stands -> public.nse_holidays, so the daily note stays
    away on a holiday. Sent every evening: a night that failed heals itself."""
    secret = os.environ.get("CRON_SECRET")
    if not secret:
        raise SystemExit("CRON_SECRET is not set")
    rows = sorted(read_calendar(CAL.read_text(encoding="utf-8")).items())
    req = urllib.request.Request("https://stocksaathi.co.in/api/admin-ingest-eod",
                                 data=json.dumps({"nse_holidays": rows}).encode(), method="POST",
                                 headers={"Authorization": "Bearer " + secret, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        res = json.loads(r.read())
    if not res.get("ok") or res.get("holidays") != len(rows):
        say("error", "the database did not take the holiday list")
        sys.exit(1)
    print(f"database: {len(rows)} dates, years {res.get('years')}")


def main():
    if "--push" in sys.argv:
        return push()
    dry = "--dry-run" in sys.argv
    today = dt.datetime.now(IST).date()
    cal_src = CAL.read_text(encoding="utf-8")
    current = read_calendar(cal_src)

    try:
        if "--from" in sys.argv:
            data = json.loads(Path(sys.argv[sys.argv.index("--from") + 1]).read_text(encoding="utf-8"))
        else:
            data = fetch()
        nse = official(data)
        if sum(len(v) for v in nse.values()) < MIN_PER_YEAR:
            raise ValueError(f"only {sum(len(v) for v in nse.values())} cash-segment holidays in the answer")
    except SystemExit:
        raise
    except Exception as e:
        # NSE not answering is routine (it blocks, it times out). It only
        # matters once next year's list is overdue.
        next_year = today.year + 1
        overdue = (today.month == 12 and today.day >= 20) and not any(d.startswith(f"{next_year}-") for d in current)
        this_year_missing = not any(d.startswith(f"{today.year}-") for d in current)
        if overdue or this_year_missing:
            say("error", f"NSE holiday list not fetched ({e}) and the calendar has no dates for "
                         f"{today.year if this_year_missing else next_year}. Add them by hand from NSE's circular.")
            sys.exit(1)
        say("warning", f"NSE holiday list not fetched ({e}); calendar left as it is")
        return

    new, notes = merge(current, nse, today)
    covered = sorted({int(d[:4]) for d in new})
    print(f"NSE returned years {sorted(nse)}; calendar covers {covered}, {len(new)} dates")
    for n in notes:
        print("  " + n)

    this_year_missing = today.year not in covered
    late = today.month == 12 and today.day >= 20 and (today.year + 1) not in covered
    if this_year_missing or late:
        say("error" if this_year_missing else "warning",
            f"the calendar has no dates for {today.year if this_year_missing else today.year + 1}: NSE has not published them here yet")

    changed = new != current
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as fh:
            fh.write(f"changed={'true' if changed else 'false'}\n")
            fh.write("summary=" + ("; ".join(notes) if notes else "no change") + "\n")
    if not changed:
        print("calendar already matches NSE")
        if this_year_missing:
            sys.exit(1)
        return
    if dry:
        print("dry run: nothing written")
        return

    CAL.write_text(render_calendar(cal_src, new), encoding="utf-8", newline="")
    MATCHER.write_text(render_matcher(MATCHER.read_text(encoding="utf-8"), new), encoding="utf-8", newline="")

    # Both files must now say the same thing, read the way their users read them.
    js = set(re.findall(r'^\s*"(\d{4}-\d{2}-\d{2})"\s*:', CAL.read_text(encoding="utf-8"), re.M))
    block = MATCHER.read_text(encoding="utf-8").split("_HOLIDAY_FALLBACK = {")[1].split("}")[0]
    fb = set(re.findall(r'"(\d{4}-\d{2}-\d{2})"', block))
    if js != set(new) or fb != set(new):
        raise SystemExit("refusing: the written files do not match the merged calendar")
    print("written: js/data/nseCalendar.js and handlers/match-orders.py")


if __name__ == "__main__":
    main()
