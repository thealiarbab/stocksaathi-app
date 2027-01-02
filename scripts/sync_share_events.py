"""Share splits and bonus issues from NSE -> js/data/shareEvents.js,
and the database through /api/admin-ingest-eod.

Run daily by .github/workflows/nse-eod.yml. The site file corrects the charts
and the profit on past trades; the database side (public.share_events,
admin_apply_share_events) gives students their new share count just before the
market opens on the day.

Ratios and dates come from the exchange only, never from a price move. An
entry whose wording gives no clear ratio is printed as a warning and left out.
BSE answers scripts with 403. The splits of shares listed only there are found by
the database on their own morning (split_watch(), migration 2027-01-06a: Yahoo
names it and our own prices show the same ratio). This run only brings them into the
site's file, out of the answer of the database ("by_hand"), for the charts. What
nobody names stays an alarm to the owner (admin_share_event_gaps()); he can enter
ratio and day on his page (Tools, Markets).

An event that is moved or called off leaves NSE's list. The database gets the
days the list covers and takes such an event out (migration 2027-01-04c); its
answer takes it out here. A list that came only in part takes nothing out. When
students had got it before it was moved, the answer says so ("given_before"), and the
page does not count their shares a second time on the new day.

An ETF stands on the site twice, as a share (GOLDADD) and in the fund list
(MF_151737). Its unit splits (NSE's list "mf") are stored for both.

  python scripts/sync_share_events.py            update the file, POST when CRON_SECRET is set
  python scripts/sync_share_events.py --print    fetch and print, change nothing
  python scripts/sync_share_events.py --since 2026-03-01
  python scripts/sync_share_events.py --names    shares with a new name -> js/data/newNames.js and the database

Stdlib only.
"""
import csv
import datetime as dt
import io
import json
import os
import re
import sys
import urllib.request
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILE = ROOT / "js" / "data" / "shareEvents.js"
START, END = "// <events> written by scripts/sync_share_events.py", "// </events>"
GIVEN_START, GIVEN_END = "// <given> written by scripts/sync_share_events.py", "// </given>"
NAMES_FILE = ROOT / "js" / "data" / "newNames.js"
NAMES_START, NAMES_END = "// <names> written by scripts/sync_share_events.py --names", "// </names>"
COMPANIES_START, COMPANIES_END = "// <companies>", "// </companies>"
NAMES_SINCE = dt.date(2025, 1, 1)      # older names nobody searches for any more
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
NAMES = "https://nsearchives.nseindia.com/content/equities/symbolchange.csv"
AHEAD, BACK = 45, 10          # days
WORDS = re.compile(r"bonus|split|sub-?\s*division|consolidat", re.I)
NOT_SHARES = re.compile(r"debenture|preference|ncrps|warrant", re.I)
BONUS = re.compile(r"bonus[^0-9]*(\d+)\s*:\s*(\d+)", re.I)
FACE = re.compile(r"from\s*r[se]\.?\s*(\d+(?:\.\d+)?).*?to\s*r[se]\.?\s*(\d+(?:\.\d+)?)", re.I)


def ratio(subject):
    """Shares held after the event for each one held before, or None."""
    if NOT_SHARES.search(subject):
        return None
    f, found = Fraction(1), False
    bonus, face = BONUS.search(subject), FACE.search(subject)
    if bonus and int(bonus[2]):
        f *= Fraction(int(bonus[1]) + int(bonus[2]), int(bonus[2]))
        found = True
    elif re.search("bonus", subject, re.I):
        return None           # a bonus with no ratio beside a split: do not guess half of it
    if face and Fraction(face[1]) > 0 and Fraction(face[2]) > 0:
        f *= Fraction(face[1]) / Fraction(face[2])
        found = True
    elif re.search(r"split|sub-?\s*division|consolidat", subject, re.I):
        return None
    return f if found and f != 1 and Fraction(1, 100) <= f <= 100 else None


def get(url, referer):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json", "Referer": referer})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def with_funds(rows, funds):
    """[(symbol, ISIN, day, subject), ...] -> the same without ISIN, and once more
    for the fund of the fund list with that ISIN. The ISIN changes with the split,
    so the two are only found as long as the day has not come."""
    by_isin = {i: f["symbol"] for f in funds for i in (f.get("isin_growth"), f.get("isin_idcw")) if i}
    out = [(s, day, subject) for s, _, day, subject in rows]
    return out + [(by_isin[i], day, subject) for _, i, day, subject in rows if i in by_isin]


def nse(a, b, seen):
    out, count = [], {}
    for index in ("equities", "sme", "mf"):
        try:
            rows = get("https://www.nseindia.com/api/corporates-corporateActions?index=%s&from_date=%s&to_date=%s"
                       % (index, a.strftime("%d-%m-%Y"), b.strftime("%d-%m-%Y")),
                       "https://www.nseindia.com/companies-listing/corporate-filings-actions")
        except Exception as e:
            if index != "mf":
                raise
            print("::warning::the list of ETFs was not read, the shares go on: %s" % e)
            rows = None
        count[index] = rows and len(rows)
        for x in rows or []:
            out.append((x["symbol"], x.get("isin"), dt.datetime.strptime(x["exDate"], "%d-%b-%Y").date(), " ".join(x["subject"].split())))
    # Shares and SME always have something in 55 days; ETFs may have nothing.
    seen["whole"] = bool(count["equities"] and count["sme"] and count["mf"] is not None)
    return with_funds(out, json.loads((ROOT / "js" / "data" / "mfFull.json").read_text(encoding="utf-8")))


def combine(rows, warn, seen=None):
    """One row per share and day. A split and a bonus on one day multiply; the same
    split in two wordings counts once, two different splits are not clear."""
    seen = {} if seen is None else seen
    seen["unclear"] = []
    days = {}
    for sym, day, subject in rows:
        if WORDS.search(subject):
            days.setdefault((sym, day), {})[subject] = ratio(subject)
    out = {}
    for (sym, day), parts in days.items():
        each = {(bool(BONUS.search(w)), bool(FACE.search(w)), f) for w, f in parts.items()}
        if any(f is None for f in parts.values()) or any(sum(e[k] for e in each) > 1 for k in (0, 1)):
            warn("%s %s: no clear ratio in %s" % (sym, day, "; ".join(parts)))
            seen["unclear"].append([sym, day.isoformat()])
            continue
        f = Fraction(1)
        for _, _, p in each:
            f *= p
        out[(sym, day)] = (f, ", and ".join(parts))
    return out


def fetch(a, b, warn, seen=None):
    seen = {} if seen is None else seen
    try:
        rows = nse(a, b, seen)
    except Exception as e:
        print("::error::NSE's list not read: %s" % e)
        return None
    print("NSE: %d corporate actions" % len(rows))
    return combine(rows, warn, seen)


def name_changes(text, today, back=120):
    """[[old, new, day], ...] out of NSE's symbolchange.csv. NSE lists a
    change ahead of its day; the database waits for the day and the prices."""
    out = []
    for row in csv.reader(io.StringIO(text)):
        try:
            old, new, day = row[-3].strip(), row[-2].strip(), dt.datetime.strptime(row[-1].strip(), "%d-%b-%Y").date()
        except (IndexError, ValueError):
            continue          # the heading
        if old and new and old != new and today - dt.timedelta(days=back) <= day <= today + dt.timedelta(days=AHEAD):
            out.append([old, new, day.isoformat()])
    return out


def names_for_site(changes, companies):
    """{old: [new, day]} of the shares and ETFs the site has. A name that is in
    use again for another company is left out: DRL is one since 2 January 2026."""
    listed = {r["symbol"]: r for r in companies if r.get("listed") is not False}
    known = {r["symbol"] for r in companies}
    after = {old: new for old, new, _ in sorted(changes, key=lambda c: c[2])}
    out = {}
    for old, new, day in sorted(changes, key=lambda c: c[2]):
        end, seen = new, {old}
        while end in after and end not in seen and end not in listed:
            seen.add(end)
            end = after[end]
        soon = old in listed and new not in known and day > dt.datetime.now(IST).date().isoformat()
        if (end in listed and old not in listed) or soon:
            out[old] = [new, day]
    return out


def _words(name):
    return re.sub(r"[^a-z0-9]", "", re.sub(r"\b(limited|ltd)\b", "", str(name or "").lower()))


def write_old_companies(names, companies):
    """The name a company had until then, beside its old ticker, as long as the list still
    knows it: the search finds the share by it. Only adds, and only where it changed."""
    t = NAMES_FILE.read_bytes().decode("utf-8").replace("\r\n", "\n")
    if COMPANIES_START not in t:
        return []
    i, j = t.index(COMPANIES_START), t.index(COMPANIES_END)
    have = dict(re.findall(r'^  "([^"]+)": "([^"]+)",$', t[i:j], re.M))
    rows = {r["symbol"]: r for r in companies}
    new = {}
    for old, (now, _) in names.items():
        was, name = rows.get(old, {}), rows.get(now, {}).get("name")
        if (old not in have and was.get("kind") == "EQUITY" and name and was.get("name")
                and not set('"\\') & set(was["name"]) and _words(was["name"]) != _words(name)):
            new[old] = was["name"]
    if new:
        lines = ["const OLD_COMPANIES = {"] + ['  "%s": "%s",' % x for x in sorted({**have, **new}.items())] + ["};"]
        NAMES_FILE.write_bytes((t[:i] + COMPANIES_START + "\n" + "\n".join(lines) + "\n" + t[j:]).encode("utf-8"))
    return sorted(new)


def write_names(names, companies):
    """Adds and corrects. An entry is only dropped when another company has its name now."""
    t = NAMES_FILE.read_bytes().decode("utf-8").replace("\r\n", "\n")
    listed = {r["symbol"] for r in companies if r.get("listed") is not False}
    i, j = t.index(NAMES_START), t.index(NAMES_END)
    have = {o: [n, d] for o, n, d in re.findall(r'^  "([^"]+)": \["([^"]+)", "([\d-]+)"\],$', t[i:j], re.M)}
    new = {**{o: v for o, v in have.items() if o not in listed}, **names}
    if new == have:
        return []
    lines = ["export const NEW_NAMES = {"] + ['  "%s": ["%s", "%s"],' % (o, n, d) for o, (n, d) in sorted(new.items())] + ["};"]
    NAMES_FILE.write_bytes((t[:i] + NAMES_START + "\n" + "\n".join(lines) + "\n" + t[j:]).encode("utf-8"))
    return sorted(o for o in {**have, **new} if new.get(o) != have.get(o))


def post(body, secret):
    req = urllib.request.Request("https://stocksaathi.co.in/api/admin-ingest-eod", data=json.dumps(body).encode(),
                                 headers={"Authorization": "Bearer " + secret, "Content-Type": "application/json"},
                                 method="POST")
    with urllib.request.urlopen(req, timeout=60) as r:
        res = json.loads(r.read())
    print(json.dumps(res)[:600])
    return res if res.get("ok") else None


def sync_names(today, secret):
    """Shares that got a new name on the exchange. True when all went well."""
    try:
        req = urllib.request.Request(NAMES, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=30) as r:
            text = r.read().decode("latin-1")
        changes = name_changes(text, today)
        print("NSE: %d new names" % len(changes))
        if not changes:
            raise ValueError("the list is empty")
        companies = json.loads((ROOT / "js" / "data" / "universeFull.json").read_text(encoding="utf-8"))
        for_site = names_for_site(name_changes(text, today, (today - NAMES_SINCE).days), companies)
        added = write_names(for_site, companies)
        write_old_companies(for_site, companies)
        print("site file: %s" % (", ".join(added)[:600] or "unchanged"))
        if not secret or post({"symbol_changes": changes}, secret):
            return True
        print("::error::the database did not take the new names")
    except Exception as e:
        print("::error::new names of shares: %s" % e)
    return False


def num(f):
    """4/3 with all its digits: with six of them 30 shares became 39.99999."""
    return int(f) if f.denominator == 1 else float(f)


def to_send(events, seen, a, b):
    """The events, and the days the list covers when it came whole. The first day of the
    window does not count: it is not known whether NSE's list has its edge in it."""
    rows = [[s, d.isoformat(), num(f), why[:300]] for (s, d), (f, why) in events.items()]
    return {"rows": rows, "from": (a + dt.timedelta(days=1)).isoformat(), "to": b.isoformat(), "unclear": seen["unclear"]} if seen["whole"] else rows


def read_file():
    text = FILE.read_bytes().decode("utf-8").replace("\r\n", "\n")
    i, j = text.index(START), text.index(END)
    have = {}
    for sym, body in re.findall(r'^  "([^"]+)": \[(.*)\],$', text[i:j], re.M):
        for day, f in re.findall(r'\["(\d{4}-\d\d-\d\d)", ([\d.]+)\]', body):
            have[(sym, day)] = float(f)
    return text, i, j, have


def write_file(events, gone=()):
    """Adds and corrects; old charts need the old entries, so only "gone" is dropped:
    what the exchange moved or called off, or the owner took out again."""
    text, i, j, have = read_file()
    new = {k: f for k, f in have.items() if k not in gone}
    new.update({(s, d.isoformat()): float(num(f)) for (s, d), (f, _) in events.items()})
    if new == have:
        return []
    by = {}
    for (s, d), f in sorted(new.items()):
        by.setdefault(s, []).append('["%s", %s]' % (d, int(f) if f == int(f) else repr(f)))
    lines = ["export const SHARE_EVENTS = {"] + ['  "%s": [%s],' % (s, ", ".join(v)) for s, v in by.items()] + ["};"]
    FILE.write_bytes((text[:i] + START + "\n" + "\n".join(lines) + "\n" + text[j:]).encode("utf-8"))
    return sorted(k for k in {**have, **new} if new.get(k) != have.get(k))


def write_given(rows):
    """[[symbol, new day, [old days]], ...]: the whole block, as the database has it."""
    t = FILE.read_bytes().decode("utf-8").replace("\r\n", "\n")
    i, j = t.index(GIVEN_START), t.index(GIVEN_END)
    by = {}
    for s, day, old in sorted(rows):
        by.setdefault(s, []).append('"%s": %s' % (day, json.dumps(sorted(old))))
    lines = ["export const GIVEN_BEFORE = {"] + ['  "%s": { %s },' % (s, ", ".join(v)) for s, v in by.items()] + ["};"]
    new = t[:i] + GIVEN_START + "\n" + "\n".join(lines) + "\n" + t[j:]
    if new != t:
        FILE.write_bytes(new.encode("utf-8"))


def by_hand(res):
    """The owner's own entries out of the answer of the database."""
    events = {(s, dt.date.fromisoformat(d)): (Fraction(str(f)), "by hand") for s, d, f in res.get("by_hand") or []}
    return events, {(s, d) for s, d in res.get("taken_out") or []}


def main():
    def warn(m):
        print("::warning::" + m)
    today = dt.datetime.now(IST).date()
    if "--names" in sys.argv:
        return 0 if sync_names(today, os.environ.get("CRON_SECRET")) else 1
    since = today - dt.timedelta(days=BACK)
    if "--since" in sys.argv:
        since = dt.date.fromisoformat(sys.argv[sys.argv.index("--since") + 1])
    seen, until = {}, today + dt.timedelta(days=AHEAD)
    events = fetch(since, until, warn, seen)
    if events is None:
        return 1
    if "--print" in sys.argv:
        for (s, d), (f, why) in sorted(events.items(), key=lambda x: x[0][1]):
            print(s, d, num(f), why, sep="|")
        return 0
    secret, taken = os.environ.get("CRON_SECRET"), True
    added = write_file(events)
    if secret:
        res = post({"share_events": to_send(events, seen, since, until)}, secret)
        taken = res is not None
        added += [k for k in write_file(*by_hand(res or {})) if k not in added]
        if res and res.get("given_before") is not None:      # the database before 2027-01-04c does not say
            write_given(res["given_before"])
    summary = ", ".join("%s %s" % k for k in added)
    print("site file: %s" % (summary or "unchanged"))
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as fh:
            fh.write("summary=%s\n" % summary[:180])
    if not taken:
        print("::error::the database did not take the events")
    return 0 if taken else 1


if __name__ == "__main__":
    sys.exit(main())
