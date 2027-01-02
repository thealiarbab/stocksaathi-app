"""GET /api/screener?metric=pe_ratio&order=asc&limit=12&max_pe=20

Ask Saathi's sorted questions ("lowest P/E", "debt free companies", "biggest
market cap"), without the AI: it has no figures to sort by.

Shares: last night's figures, the same file the Markets page searches in
(search_snapshot(), /api/ai?op=search-snapshot), so both give one answer. It
leaves out rows that carry another company's numbers, P/E of 2,000 and more,
and says which day it is from. Profit per share and price to book are not in
it: they come from fundamentals_cache, for companies of that file only. The
same companies as in the search box's ranked lists: in a Nifty index or worth
10,000 crore. Until 28 December 2026 these questions were answered from
js/data/fundamentals_full.json of 26 April: P/E 8,718,223,749,690,932 first.

ETFs: size, cost and tracking error only, and those are in no other place than
that file of April. The answer says so.

Parameters
  metric   a name of METRICS or ETF_METRICS, else 400
  order    asc or desc
  kind     STOCK or ETF, or nothing
  limit    up to 50
  near=1   with a 52-week metric: sorted by the distance to it in percent
  min_x, max_x   limits; x is a key of METRICS ("pe", "dy", ...) or "p", the
           last close. Numbers as shown: percent, crore, rupees.

Answers { matches: [SYMBOL...], rationale, metric, order, source, as_of }, the
shape of opMarketSearch.
"""

import json
import math
import os
import re
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse, parse_qs

SUPA_URL = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
SUPA_KEY = os.environ.get("SUPABASE_ANON_KEY", "").strip() or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
SUPA_SRV = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
PUBLIC_ORIGIN = (os.environ.get("PUBLIC_ORIGIN") or "https://stocksaathi.co.in").rstrip("/")

# metric -> (key, name in a sentence)
METRICS = {
    "fifty_two_week_high": ("hi", "52-week high"),
    "fifty_two_week_low":  ("lo", "52-week low"),
    "market_cap":          ("mc", "market value"),
    "pe_ratio":            ("pe", "P/E"),
    "pb_ratio":            ("pb", "price to book"),
    "dividend_yield":      ("dy", "dividend"),
    "beta":                ("b", "beta"),
    "roe":                 ("roe", "return on equity"),
    "eps":                 ("eps", "profit per share"),
    "debt_to_equity":      ("de", "debt compared with the company's own money"),
}
ETF_METRICS = {
    "aum":            "assets",
    "expense_ratio":  "yearly cost",
    "tracking_error": "tracking error",
}
ALLOWED_METRICS = set(METRICS) | set(ETF_METRICS)
LIMIT_NAMES = {k: name for k, name in METRICS.values()} | {"p": "last price"}
ALLOWED_KINDS = {"STOCK", "ETF"}
ALLOWED_ORDER = {"asc", "desc"}
DEFAULT_LIMIT = 12
MAX_LIMIT = 50
BIG_CRORE = 10000
_NIGHTLY_TTL_S = 30 * 60


def _allowed_origin(req_headers):
    origin = req_headers.get("origin", "") or req_headers.get("Origin", "")
    # Mirror the same allowlist as ai.js. Hardcoded for sub-handler simplicity.
    if origin in (
        "https://stocksaathi.co.in",
        "https://www.stocksaathi.co.in",
        "https://stocksaathi.vercel.app",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ):
        return origin
    return ""


def _cors_headers(origin):
    return {
        "Access-Control-Allow-Origin": origin or "*",
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Cache-Control": "no-store",
        "Vary": "Origin",
    }


def _send_json(self, status, body, origin):
    self.send_response(status)
    for k, v in _cors_headers(origin).items():
        self.send_header(k, v)
    self.send_header("Content-Type", "application/json")
    payload = json.dumps(body).encode("utf-8")
    self.send_header("Content-Length", str(len(payload)))
    self.end_headers()
    self.wfile.write(payload)


def _data_text(name):
    """js/data/<name>, wherever the server keeps it, or None."""
    here = os.path.dirname(os.path.abspath(__file__))
    for d in (os.path.join(here, "..", "js", "data"), os.path.join(os.getcwd(), "js", "data"), "/var/task/js/data"):
        try:
            with open(os.path.join(d, name), encoding="utf-8") as f:
                return f.read()
        except FileNotFoundError:
            continue
    return None


def _data_file(name):
    text = _data_text(name)
    return None if text is None else json.loads(text)


_renamed = None


def _ticker_now(symbol):
    """The ticker of today. The file of April has SETFNIF50, the list SBINIFTY50
    (js/data/newNames.js)."""
    global _renamed
    if _renamed is None:
        _renamed = dict(re.findall(r'^  "([^"]+)": \["([^"]+)", "\d{4}-', _data_text("newNames.js") or "", re.M))
    here, seen = _companies(), set()
    while symbol not in here and symbol in _renamed and symbol not in seen:
        seen.add(symbol)
        symbol = _renamed[symbol]
    return symbol


_listed = None


def _companies():
    """{symbol: row of the site's list}, without what has left the exchange."""
    global _listed
    if _listed is None:
        rows = _data_file("universeFull.json")
        if not rows:
            raise RuntimeError("no list of companies")
        _listed = {r["symbol"]: r for r in rows if r.get("listed") is not False}
    return _listed


def _fetch_json(url, headers=None, body=None, timeout=6):
    req = urllib.request.Request(url, data=body, headers={
        "Accept": "application/json", "User-Agent": "StockSaathi-server", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def _read_snapshot():
    """The nightly file: from the site's own address, where it is kept for
    hours, else from the database."""
    try:
        d = _fetch_json(f"{PUBLIC_ORIGIN}/api/ai?op=search-snapshot&v=3")
        if d.get("rows"):
            return d
    except Exception:
        pass
    if not (SUPA_URL and SUPA_SRV):
        raise RuntimeError("no nightly figures")
    return _fetch_json(f"{SUPA_URL}/rest/v1/rpc/search_snapshot", {
        "apikey": SUPA_SRV, "Authorization": f"Bearer {SUPA_SRV}", "Content-Type": "application/json"}, b"{}")


_night = None   # (when read, day, {symbol: figures})


def _nightly():
    """(day, {symbol: figures}). An old copy is better than none."""
    global _night
    if _night and time.monotonic() - _night[0] < _NIGHTLY_TTL_S:
        return _night[1:]
    try:
        d = _read_snapshot()
        cols = d["cols"]
        rows = {r[0]: {c: v for c, v in zip(cols[1:], r[1:]) if v is not None} for r in d["rows"]}
        if not rows:
            raise RuntimeError("no rows")
        _night = (time.monotonic(), d.get("asOf"), rows)
    except Exception:
        if not _night:
            raise
        _night = (time.monotonic() - _NIGHTLY_TTL_S + 60, *_night[1:])
    return _night[1:]


def _more_figures(column, order):
    """Profit per share or price to book, best 1,000 first: {symbol: value}."""
    if not (SUPA_URL and SUPA_KEY):
        raise RuntimeError("no database")
    rows = _fetch_json(
        f"{SUPA_URL}/rest/v1/fundamentals_cache?select=symbol,{column}&{column}=not.is.null"
        f"{'&pb_ratio=gt.0' if column == 'pb_ratio' else ''}&order={column}.{order}&limit=1000",
        {"apikey": SUPA_KEY, "Authorization": f"Bearer {SUPA_KEY}"}, timeout=4)
    return {r["symbol"]: float(r[column]) for r in rows}


def _eps_fits(f):
    """Price / P/E is the profit per share. More than double off, or a profit
    without a P/E: it is from other accounts, or no profit at all."""
    if f["eps"] <= 0:
        return "pe" not in f
    return "pe" in f and 0.5 <= f["eps"] * f["pe"] / f["p"] <= 2


def _is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _shares(metric, order, limit, near, limits):
    """([(symbol, value, figures)], day), sorted."""
    key = METRICS[metric][0]
    day, figures = _nightly()
    figures = dict(figures)   # the kept copy stays as it is
    needed = {k for k in ("eps", "pb") if k == key or k in limits}
    for k in needed:
        # With a limit the 1,000 nearest to it, not the 1,000 at the other end.
        up = order == "asc" if k == key else limits[k][0] is None
        for sym, v in _more_figures("eps" if k == "eps" else "pb_ratio", "asc" if up else "desc").items():
            if sym in figures:
                figures[sym] = {**figures[sym], k: v}
    out = []
    for sym, row in _companies().items():
        f = figures.get(sym)
        # No close on file: the figures may be another company's.
        if row.get("kind") != "EQUITY" or not f or not (f.get("p") or 0) > 0:
            continue
        if not row.get("idx") and (f.get("mc") or 0) < BIG_CRORE:
            continue
        v = f.get(key)
        if not _is_num(v) or (key in ("pe", "pb") and v <= 0) or (key == "eps" and not _eps_fits(f)):
            continue
        if any(not _is_num(f.get(k)) or (lo is not None and f[k] < lo) or (hi is not None and f[k] > hi)
               or (k == "eps" and not _eps_fits(f)) for k, (lo, hi) in limits.items()):
            continue
        if near:
            # Beyond the high or low on file: it is there. Far beyond: that one
            # is from before a split or a demerger.
            v = (1 - f["p"] / v if key == "hi" else f["p"] / v - 1) * 100
            if v < -15:
                continue
            v = max(0.0, v)
        out.append((sym, v, f))
    out.sort(key=lambda x: (x[1] if order == "asc" else -x[1], -(x[2].get("mc") or 0), x[0]))
    return out[:limit], day


def _etfs(metric, order, limit):
    d = _data_file("fundamentals_full.json") or {}
    here = _companies()
    found = {}
    for r in (d.get("stocks") or {}).values():
        sym = _ticker_now(r["symbol"])
        if (r.get("kind") == "ETF" and _is_num(r.get(metric)) and r[metric] > 0
                and here.get(sym, {}).get("kind") == "ETF" and (sym == r["symbol"] or sym not in found)):
            found[sym] = (sym, r[metric], r)
    rows = list(found.values())
    rows.sort(key=lambda x: (x[1] if order == "asc" else -x[1], x[0]))
    ms = d.get("generated_at_ms")
    day = datetime.fromtimestamp(ms / 1000, timezone(timedelta(hours=5, minutes=30))).date().isoformat() if ms else None
    return rows[:limit], day


def _indian(n):
    """163600 -> 1,63,600"""
    s = f"{abs(n):.0f}"
    head, tail = s[:-3], s[-3:]
    while head:
        head, tail = head[:-2], head[-2:] + "," + tail
    return ("-" if n < 0 else "") + tail


def _rupees(n):
    """1234.5 -> ₹1,234.50"""
    whole, part = f"{abs(n):.2f}".split(".")
    return f"{'-' if n < 0 else ''}₹{_indian(int(whole))}.{part}"


def _crore(cr):
    return f"₹{cr / 100000:.1f} lakh crore" if cr >= 100000 else f"₹{_indian(cr)} crore"


def _format_value(key, v):
    """A figure as the student reads it."""
    if key in ("hi", "lo", "eps", "p"):
        return _rupees(v)
    if key == "mc":
        return _crore(v)
    if key == "aum":
        return _crore(v / 1e7)
    if key in ("dy", "expense_ratio"):
        return f"{v:.2f}% a year"
    if key == "tracking_error":
        return f"{v:.3f}%"
    if key == "roe":
        return f"{v:.1f}%"
    return f"{v:.1f}" if key == "pe" else f"{v:.2f}"


def _limit_word(k, lo, hi):
    n = lambda v: f"{v:g}%" if k in ("dy", "roe") else _crore(v) if k == "mc" else f"₹{v:g}" if k in ("p", "eps") else f"{v:g}"  # noqa: E731
    how = f"from {n(lo)} to {n(hi)}" if lo is not None and hi is not None else f"up to {n(hi)}" if hi is not None else f"of {n(lo)} or more"
    return f"{LIMIT_NAMES[k]} {how}"


def _day_word(day):
    try:
        d = datetime.strptime(str(day)[:10], "%Y-%m-%d")
    except ValueError:
        return ""
    return f" Figures of {d.day} {d.strftime('%B %Y')}."


def _name(sym):
    n = str((_companies().get(sym) or {}).get("name") or sym)
    for end in (" Limited", " Ltd.", " Ltd", " LIMITED"):
        n = n.removesuffix(end)
    return n


def _rationale(metric, order, rows, day, near=False, limits=None):
    is_etf = metric in ETF_METRICS
    key, label = (metric, ETF_METRICS[metric]) if is_etf else METRICS[metric]
    what = "ETFs" if is_etf else "companies"
    with_limits = " and ".join(_limit_word(k, *v) for k, v in (limits or {}).items())
    big = "" if is_etf else " Only companies in a Nifty index or worth ₹10,000 crore or more."
    if not rows:
        return f"No {what} found{' with ' + with_limits if with_limits else ''}.{big}{_day_word(day)}"
    if near:
        lead = f"The {len(rows)} {what} closest to their {label}"
        value = lambda v: "at it" if v < 0.05 else f"{v:.1f}% {'below' if key == 'hi' else 'above'}"  # noqa: E731
    else:
        lead = f"The {len(rows)} {what} with the {'highest' if order == 'desc' else 'lowest'} {label}"
        value = lambda v: _format_value(key, v)  # noqa: E731
    names = ", ".join(f"{_name(sym)} ({value(v)})" for sym, v, _ in rows[:3])
    return f"{lead}{', with ' + with_limits if with_limits else ''}: {names}.{big}{_day_word(day)}"


def _limits_of(qs):
    """{key: (min, max)} from min_pe=, max_pe= and the like."""
    out = {}
    for k in LIMIT_NAMES:
        got = []
        for end in ("min", "max"):
            raw = (qs.get(f"{end}_{k}", [""])[0] or "").strip()
            try:
                v = float(raw) if raw else None
            except ValueError:
                v = None
            got.append(v if v is not None and math.isfinite(v) else None)
        if got != [None, None]:
            out[k] = tuple(got)
    return out


from http.server import BaseHTTPRequestHandler


class handler(BaseHTTPRequestHandler):
    def do_OPTIONS(self):
        origin = _allowed_origin(self.headers)
        self.send_response(204)
        for k, v in _cors_headers(origin).items():
            self.send_header(k, v)
        self.end_headers()

    def do_GET(self):
        origin = _allowed_origin(self.headers)
        try:
            qs = parse_qs(urlparse(self.path).query)
            metric = (qs.get("metric", [""])[0] or "").strip().lower()
            order = (qs.get("order", ["desc"])[0] or "desc").strip().lower()
            kind = (qs.get("kind", [""])[0] or "").strip().upper() or None
            try:
                limit = int(qs.get("limit", [str(DEFAULT_LIMIT)])[0])
            except (TypeError, ValueError):
                limit = DEFAULT_LIMIT
            limit = max(1, min(limit, MAX_LIMIT))

            if metric not in ALLOWED_METRICS:
                _send_json(self, 400, {
                    "error": "bad_metric",
                    "allowed": sorted(list(ALLOWED_METRICS)),
                }, origin)
                return
            if order not in ALLOWED_ORDER:
                _send_json(self, 400, {"error": "bad_order"}, origin)
                return
            if kind and kind not in ALLOWED_KINDS:
                _send_json(self, 400, {"error": "bad_kind", "allowed": sorted(list(ALLOWED_KINDS))}, origin)
                return

            is_etf = kind == "ETF" or metric in ETF_METRICS
            if is_etf and metric == "market_cap":
                metric = "aum"
            near, limits = False, {}
            if is_etf and metric not in ETF_METRICS:
                rows, day = [], None
                rationale = f"For ETFs we know the size, the yearly cost and the tracking error, not the {METRICS[metric][1]}."
            else:
                if is_etf:
                    rows, day = _etfs(metric, order, limit)
                else:
                    near = metric.startswith("fifty_two_week") and qs.get("near", [""])[0] == "1"
                    limits = _limits_of(qs)
                    try:
                        rows, day = _shares(metric, order, limit, near, limits)
                    except Exception as e:
                        _send_json(self, 502, {"error": "no_figures", "detail": str(e)[:120]}, origin)
                        return
                rationale = _rationale(metric, order, rows, day, near, limits)
            _send_json(self, 200, {
                "matches": [sym for sym, _, _ in rows],
                "rationale": rationale,
                "metric": metric,
                "order": order,
                "source": "etf_file" if is_etf else "nightly",
                "as_of": day,
            }, origin)
        except Exception as e:
            _send_json(self, 500, {"error": "handler_err", "detail": str(e)[:120]}, origin)
