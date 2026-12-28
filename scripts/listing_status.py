"""Shares that can no longer be traded -> public.instrument_status, through
/api/admin-ingest-eod (migration 2026-10-19b): the database then refuses the
order, closes waiting ones with the money back and tells the holders.

Run by .github/workflows/universe-refresh.yml after the list of companies is new.

  BSE: the exchange's own Suspended and Delisted lists, for BSE-only shares.
  NSE: a share that the build carries as "listed": false. Until December 2026
       only a share missing in the file counted, and the build keeps each one
       there for a year, so none was ever found. It is sent when it trades on
       neither exchange any more. A share with a new name is not one of them.

Every share still listed is sent as active, which lifts an old block; active
rows never create new table rows.

  python scripts/listing_status.py OLD.json           OLD.json: the list before this build
  python scripts/listing_status.py OLD.json --print   send nothing

Stdlib only.
"""
import csv
import datetime as dt
import http.cookiejar
import io
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sync_share_events import IST, UA, post  # noqa: E402
from sync_trade_rules import closes_of  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BSE_CLOSES = "https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_%s_F_0000.CSV"
BSE_LIST = ("https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry="
            "&segment=Equity&status=%s")
MANY = 60          # more shares gone at once is a download that was cut off


def today():
    return dt.datetime.now(IST).date().isoformat()


def status_rows(new, old, nse_traded, bse_traded, bse_status=None):
    """new, old: rows of universeFull.json. nse_traded: symbols in NSE's newest
    closes, bse_traded: ISINs in BSE's; None: not read."""
    rows = {}
    for s, status in (bse_status or {}).items():
        rows[s] = {"symbol": s, "status": status, "source": "bse_%s_list" % status,
                   "reason": "BSE lists it as %s" % status.capitalize(), "effective_date": today()}

    listed = {r["symbol"] for r in new if r.get("listed") is not False}
    isins = {r.get("isin") for r in new if r["symbol"] in listed and r.get("isin")} - {"NA"}
    before = {r["symbol"] for r in old if r.get("listed") is not False}
    # An ETF has no ISIN in our list, so a new name cannot be told from an end.
    gone = [r for r in new if r["symbol"] not in listed and r.get("exchange") in ("NSE", "NSE_SME")
            and r.get("kind") != "ETF" and not re.search(r"-RE\d*$", r["symbol"])]
    fresh = [r["symbol"] for r in gone if r["symbol"] in before]
    if len(fresh) > MANY:
        print("%d NSE shares gone at once: that is a cut-off list, none of them is marked" % len(fresh))
        gone = [r for r in gone if r["symbol"] not in before]
    left = []
    for r in gone if nse_traded else []:
        if r.get("isin") in isins or r["symbol"] in nse_traded:
            continue                       # a new name, or another series of NSE
        if r.get("isin") in bse_traded if bse_traded else r.get("bseScripCd"):
            continue                       # still at BSE, or that could not be looked up
        left.append(r["symbol"])
        rows.setdefault(r["symbol"], {"symbol": r["symbol"], "status": "delisted", "source": "nse_master",
                                      "reason": "removed from the NSE equity list", "effective_date": r["unlistedSince"]})
    print("NSE: %d shares off the list, %d of them new, %d trade nowhere: %s" % (len(gone), len(fresh), len(left), " ".join(left)))
    for s in sorted(listed):
        rows.setdefault(s, {"symbol": s, "status": "active", "source": "universe"})
    return list(rows.values())


def newest(fetch, what):
    """The rows of the last published day, or None."""
    day = dt.datetime.now(IST).date()
    for _ in range(8):
        if day.weekday() < 5:
            try:
                rows = fetch(day)
                print("%s closes of %s: %d rows" % (what, day, len(rows)))
                return rows if len(rows) > 1000 else None
            except Exception as e:
                print("  %s %s: %s" % (what, day, e))
        day -= dt.timedelta(days=1)
    return None


def bse_browser():
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    op.addheaders = [("User-Agent", UA), ("Referer", "https://www.bseindia.com/"), ("Accept", "application/json, text/plain, */*")]
    try:
        op.open("https://www.bseindia.com/", timeout=30).read()
    except Exception as e:
        print("warm bseindia:", e)
    return op


def bse_lists(op, companies):
    """{symbol: "suspended" or "delisted"} of our BSE-only shares, by code or ISIN."""
    ours = [r for r in companies if r.get("exchange") == "BSE"]
    by_code = {str(r["bseScripCd"]): r["symbol"] for r in ours if r.get("bseScripCd")}
    by_isin = {r["isin"]: r["symbol"] for r in ours if r.get("isin")}
    out = {}
    for status in ("suspended", "delisted"):
        try:
            text = op.open(BSE_LIST % status.capitalize(), timeout=60).read().decode("utf-8", "replace")
            rows = json.loads(text) if text.strip().startswith("[") else []
        except Exception as e:
            print("BSE %s list failed: %s" % (status, e))
            rows = []
        hit = {by_code.get(str(r.get("SCRIP_CD") or "").strip()) or by_isin.get(str(r.get("ISIN_NUMBER") or "").strip().upper())
               for r in rows} - {None}
        out.update(dict.fromkeys(hit, status))
        print("BSE %s: %d listed, %d in our universe" % (status, len(rows), len(hit)))
    return out


def main():
    new = json.loads((ROOT / "js" / "data" / "universeFull.json").read_text(encoding="utf-8"))
    old = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    op = bse_browser()
    nse = newest(closes_of, "NSE")
    bse = newest(lambda day: list(csv.DictReader(io.StringIO(
        op.open(BSE_CLOSES % day.strftime("%Y%m%d"), timeout=60).read().decode("utf-8", "replace")))), "BSE")
    rows = status_rows(new, old, nse and {r["TckrSymb"].strip() for r in nse}, bse and {r["ISIN"].strip() for r in bse},
                       bse_lists(op, new + old))
    secret = os.environ.get("CRON_SECRET", "").strip()
    if "--print" in sys.argv or not secret:
        return 0
    return 0 if post({"kind": "status", "rows": rows}, secret) is not None else 1


if __name__ == "__main__":
    sys.exit(main())
