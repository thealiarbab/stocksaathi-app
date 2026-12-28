"""POST /api/admin-ingest-eod — store NSE's end-of-day bhavcopy, apply it.

A second, official price source behind Yahoo. See
supabase/migrations/2026-09-27c_nse_eod_second_price_source.sql for why.

NSE blocks Vercel, so this handler never fetches from NSE. The GitHub runner
in .github/workflows/nse-eod.yml downloads the bhavcopy (NSE does not block
runners) and posts the parsed rows here:

  {"trade_date": "2026-09-25",
   "rows": [["RELIANCE", "EQ", open, high, low, close, prev_close, volume], ...]}

Prices are rupees as NSE publishes them; stored as paise. Then
public.apply_nse_eod(trade_date) adds missing quote_cache rows, replaces
prices from before that trading day, and returns every stock where a same-day
Yahoo price disagrees with the exchange close by more than 15%.

With "exchange": "BSE" (bse-eod.yml) the rows are BSE closes for our
BSE-only stocks and go to bse_eod_prices only (see ingest_bse). Waiting orders
of those shares then get their evening check (admin_eod_sweep), as the NSE
ones do inside apply_nse_eod.

After every import, admin_refresh_instrument_status() marks rights
entitlements that have stopped trading as expired (migration 2026-10-19b).

With "kind": "status" the body is the exchanges' listing status instead
(universe-refresh.yml): {"kind": "status", "rows": [{"symbol", "status":
"suspended"|"delisted"|"active", "effective_date", "reason", "source"}]}.
A stock that is not active can no longer be traded (trigger on transactions
and limit_orders); its pending orders are closed and holders are told.

With "kind": "market_extras" the body carries "fii_dii" (daily institutional
flows) and "ipos" (the IPO list) from scripts/market_extras.py, stored by
admin_ingest_market_extras() (migration 2026-11-24j).

With "share_events": [[symbol, ex_date, factor, subject], ...] (splits and
bonus issues, scripts/sync_share_events.py), or {rows, from, to, unclear} when
the list came whole: stored and applied by admin_ingest_share_events()
(migrations 2026-12-24b and 2027-01-04c).
With "symbol_changes": [[old, new, day], ...] (same script): shares with a new
name, moved by admin_ingest_symbol_changes() (migration 2026-12-28h).

With "trade_rules": [[symbol, band in percent or null, step in paise or null],
...] (scripts/sync_trade_rules.py): how far a limit may lie from the last close
and in which steps, stored by admin_ingest_trade_rules() (migration 2026-12-31f).

With "dividends": {"from", "to", "rows": [[symbol, ex_date, kind, number, rupees
or null, words], ...]} (scripts/sync_dividends.py): every dividend NSE names
between the two days, stored by admin_ingest_dividends() (migration 2027-01-02i).

With "nse_holidays": [[YYYY-MM-DD, name], ...] (the whole calendar,
scripts/sync_nse_holidays.py --push): public.nse_holidays is made equal to it
for the years it covers. send_daily_recap() sends nothing on those days.

Auth: Authorization: Bearer <CRON_SECRET> (or ADMIN_TOKEN). Stdlib only.
"""

import json
import os
import re
import urllib.request
from http.server import BaseHTTPRequestHandler

SUPA_URL = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
SUPA_SRV = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "").strip()
CRON_SECRET = os.environ.get("CRON_SECRET", "").strip()

CHUNK = 1000
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_SYM_RE = re.compile(r"^[A-Z0-9&\-_.]{1,24}$")


def _auth_ok(header):
    if not header or not header.startswith("Bearer "):
        return False
    tok = header[7:].strip()
    ok = False
    for secret in (ADMIN_TOKEN, CRON_SECRET):
        if secret and tok and len(tok) == len(secret):
            diff = 0
            for a, b in zip(tok, secret):
                diff |= ord(a) ^ ord(b)
            if diff == 0:
                ok = True
    return ok


def _paise(v):
    try:
        f = float(v)
        return int(round(f * 100)) if f > 0 else None
    except (TypeError, ValueError):
        return None


def _post(path, payload, prefer=None, timeout=20):
    headers = {"apikey": SUPA_SRV, "Authorization": f"Bearer {SUPA_SRV}",
               "Content-Type": "application/json", "Accept": "application/json"}
    if prefer:
        headers["Prefer"] = prefer
    req = urllib.request.Request(f"{SUPA_URL}/rest/v1/{path}", data=json.dumps(payload).encode("utf-8"),
                                 headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        body = r.read().decode("utf-8")
        return json.loads(body) if body else None


def ingest_bse(trade_date, rows):
    """BSE bhavcopy rows for our BSE-only stocks (bse-eod.yml):
    [symbol, scrip_code, group, open, high, low, close, prev_close, volume].
    Stored in bse_eod_prices only; quote_cache is not touched."""
    best = {}
    for r in rows:
        if not isinstance(r, (list, tuple)) or len(r) < 9:
            continue
        sym = str(r[0]).strip().upper()
        close = _paise(r[6])
        try:
            code = int(r[1])
        except (TypeError, ValueError):
            continue
        if not _SYM_RE.match(sym) or close is None:
            continue
        try:
            vol = int(float(r[8] or 0))
        except (TypeError, ValueError):
            vol = 0
        best[sym] = {"symbol": sym, "trade_date": trade_date, "scrip_code": code,
                     "bse_group": str(r[2] or "").strip()[:4] or None,
                     "open_paise": _paise(r[3]), "high_paise": _paise(r[4]), "low_paise": _paise(r[5]),
                     "close_paise": close, "prev_close_paise": _paise(r[7]), "volume": vol}
    records = list(best.values())
    for i in range(0, len(records), CHUNK):
        _post("bse_eod_prices?on_conflict=symbol,trade_date", records[i:i + CHUNK],
              prefer="resolution=merge-duplicates,return=minimal")
    return {"ok": True, "exchange": "BSE", "stored": len(records), "eod_sweep": evening_check(trade_date),
            "status": refresh_status()}


def evening_check(trade_date):
    """Waiting orders against the day's own prices. Never fails an import: the
    next one looks again, and an order that is filled is not looked at twice."""
    try:
        return _post("rpc/admin_eod_sweep", {"p_trade_date": trade_date}, timeout=30)
    except Exception as e:
        return {"ok": False, "error": str(e)[:200]}


def set_holidays(rows):
    """Make public.nse_holidays equal to the site's calendar, year by year.
    Refuses a list that looks cut off: NSE has 14 to 20 holidays a year."""
    days = {}
    for r in rows if isinstance(rows, list) else []:
        if not isinstance(r, (list, tuple)) or len(r) != 2:
            raise ValueError("each holiday is [day, name]")
        day, name = str(r[0]), str(r[1]).strip()[:120]
        if not _DATE_RE.match(day) or not name:
            raise ValueError("bad holiday: %s" % day[:20])
        days[day] = name
    years = sorted({d[:4] for d in days})
    if not years or any(sum(d[:4] == y for d in days) < 8 for y in years):
        raise ValueError("too few holidays, nothing changed")
    _post("nse_holidays?on_conflict=day", [{"day": d, "name": n} for d, n in sorted(days.items())],
          prefer="resolution=merge-duplicates,return=minimal")
    # Dates NSE has dropped since, only in the years this list covers.
    for y in years:
        keep = ",".join(sorted(d for d in days if d[:4] == y))
        req = urllib.request.Request(
            f"{SUPA_URL}/rest/v1/nse_holidays?and=(day.gte.{y}-01-01,day.lte.{y}-12-31)&day=not.in.({keep})",
            headers={"apikey": SUPA_SRV, "Authorization": f"Bearer {SUPA_SRV}", "Prefer": "return=minimal"}, method="DELETE")
        with urllib.request.urlopen(req, timeout=20) as r:
            r.read()
    return {"ok": True, "holidays": len(days), "years": years}


def refresh_status():
    """Rights entitlements that stopped trading -> expired. Never fails an import."""
    try:
        return _post("rpc/admin_refresh_instrument_status", {}, timeout=30)
    except Exception as e:
        return {"ok": False, "error": str(e)[:200]}


def set_status(rows):
    clean = [r for r in rows if isinstance(r, dict) and _SYM_RE.match(str(r.get("symbol") or "").strip().upper())]
    return _post("rpc/admin_set_instrument_status", {"p_rows": clean}, timeout=40)


def ingest(trade_date, rows):
    records = []
    for r in rows:
        if not isinstance(r, (list, tuple)) or len(r) < 8:
            continue
        sym, series = str(r[0]).strip().upper(), str(r[1]).strip().upper()
        close = _paise(r[5])
        if not _SYM_RE.match(sym) or close is None:
            continue
        try:
            vol = int(float(r[7] or 0))
        except (TypeError, ValueError):
            vol = 0
        records.append({"symbol": sym, "trade_date": trade_date, "series": series,
                        "open_paise": _paise(r[2]), "high_paise": _paise(r[3]), "low_paise": _paise(r[4]),
                        "close_paise": close, "prev_close_paise": _paise(r[6]), "volume": vol})
    # One row per symbol per day. NSE lists a few symbols under two series;
    # keep the tradeable equity series when that happens.
    rank = {"EQ": 0, "BE": 1, "BZ": 2, "SM": 3, "ST": 4}
    best = {}
    for rec in records:
        cur = best.get(rec["symbol"])
        if cur is None or rank.get(rec["series"], 9) < rank.get(cur["series"], 9):
            best[rec["symbol"]] = rec
    records = list(best.values())
    for i in range(0, len(records), CHUNK):
        _post("nse_eod_prices?on_conflict=symbol,trade_date", records[i:i + CHUNK],
              prefer="resolution=merge-duplicates,return=minimal")
    applied = _post("rpc/apply_nse_eod", {"p_trade_date": trade_date}, timeout=40)
    return {"ok": True, "stored": len(records), **(applied or {}), "status": refresh_status()}


class handler(BaseHTTPRequestHandler):
    def _respond(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if not _auth_ok(self.headers.get("Authorization")):
            return self._respond(401, {"ok": False, "error": "unauthorized"})
        if not (SUPA_URL and SUPA_SRV):
            return self._respond(500, {"ok": False, "error": "supabase_not_configured"})
        try:
            length = int(self.headers.get("Content-Length", 0) or 0)
            data = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        except Exception:
            return self._respond(400, {"ok": False, "error": "bad_json"})
        rows = data.get("rows")
        if data.get("kind") == "market_extras":
            # FII/DII flows and the IPO list (scripts/market_extras.py).
            try:
                out = _post("rpc/admin_ingest_market_extras", {
                    "p": {"fii_dii": data.get("fii_dii") or [], "ipos": data.get("ipos") or []}}, timeout=30)
                if data.get("meetings"):      # board meetings (migration 2026-12-30j)
                    out = {**(out or {}), **_post("rpc/admin_ingest_company_meetings", {"p": data["meetings"]}, timeout=30)}
                return self._respond(200, out)
            except Exception as e:
                return self._respond(500, {"ok": False, "error": str(e)[:300]})
        if data.get("share_events") is not None:
            # Splits and bonus issues (scripts/sync_share_events.py). Stores
            # them and applies the ones whose day has come.
            try:
                return self._respond(200, _post("rpc/admin_ingest_share_events", {"p": data["share_events"]}, timeout=55))
            except Exception as e:
                return self._respond(500, {"ok": False, "error": str(e)[:300]})
        if data.get("dividends") is not None:
            # NSE's list of dividends. The database pays them by itself (cron job dividends).
            try:
                return self._respond(200, _post("rpc/admin_ingest_dividends", {"p": data["dividends"]}, timeout=30))
            except Exception as e:
                return self._respond(500, {"ok": False, "error": str(e)[:300]})
        if data.get("symbol_changes") is not None:
            # Shares that got a new name (same script).
            try:
                return self._respond(200, _post("rpc/admin_ingest_symbol_changes", {"p": data["symbol_changes"]}, timeout=55))
            except Exception as e:
                return self._respond(500, {"ok": False, "error": str(e)[:300]})
        if data.get("trade_rules") is not None:
            # Price bands and price steps of the exchange.
            try:
                return self._respond(200, _post("rpc/admin_ingest_trade_rules", {"p": data["trade_rules"]}, timeout=30))
            except Exception as e:
                return self._respond(500, {"ok": False, "error": str(e)[:300]})
        if data.get("nse_holidays") is not None:
            try:
                return self._respond(200, set_holidays(data["nse_holidays"]))
            except ValueError as e:
                return self._respond(400, {"ok": False, "error": str(e)[:300]})
            except Exception as e:
                return self._respond(500, {"ok": False, "error": str(e)[:300]})
        if data.get("kind") == "status":
            if not isinstance(rows, list):
                return self._respond(400, {"ok": False, "error": "need rows"})
            try:
                return self._respond(200, set_status(rows))
            except Exception as e:
                return self._respond(500, {"ok": False, "error": str(e)[:300]})
        trade_date = str(data.get("trade_date") or "")
        if not _DATE_RE.match(trade_date) or not isinstance(rows, list) or not rows:
            return self._respond(400, {"ok": False, "error": "need trade_date YYYY-MM-DD and rows"})
        try:
            if str(data.get("exchange") or "NSE").upper() == "BSE":
                return self._respond(200, ingest_bse(trade_date, rows))
            self._respond(200, ingest(trade_date, rows))
        except Exception as e:
            self._respond(500, {"ok": False, "error": str(e)[:300]})
