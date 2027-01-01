"""Orders for funds: until when they count for the day, funds that take no new
money, and the NAV an order gets. The files were tried on a local Postgres,
these checks hold their text.
"""

import importlib.util
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def sql(name, kind="migrations", end=".sql"):
    return (ROOT / "supabase" / kind / (name + end)).read_text(encoding="utf-8")


def newest(function):
    """The body of the newest version of a function in the migrations."""
    last = ""
    for f in sorted((ROOT / "supabase/migrations").glob("*.sql")):
        for m in re.finditer(r"create or replace function public\." + re.escape(function) + r"[\s\S]*?as (\$\w*\$)([\s\S]*?)\1", f.read_text(encoding="utf-8")):
            last = m.group(2)
    return last


def helpers_are_closed(text):
    for f in re.findall(r"create or replace function public\.(\w+)\(", text):
        assert re.search(r"revoke execute on function public\." + f + r"\([^)]*\) from public, anon, authenticated;", text), f


def test_money_market_closes_at_three_and_redeeming_has_its_own_time():
    text = newest("_mf_nav_from_date(p_symbol text, p_ts timestamptz, p_side text)")
    assert "money market" not in text
    assert "'SELL' then case when f.overnight then time '19:00' else time '15:00' end" in text
    assert "when f.overnight or f.liquid then time '13:30'" in text


def test_the_order_asks_with_its_side():
    a = sql("2027-01-02a_fund_cutoff_by_side")
    assert "'_mf_nav_from_date(p_symbol, now(), p_side)'" in a
    assert newest("_mf_nav_from_date(p_symbol text, p_ts timestamptz)").strip().endswith("'BUY')")
    helpers_are_closed(a)


def test_a_fund_without_a_new_nav_takes_no_new_money():
    b = sql("2027-01-02b_no_money_into_quiet_funds")
    helpers_are_closed(b)
    # Counted from the newest NAV of the list, never from today, and only for a buy.
    assert "(select max(a.nav_date) from public.mf_master a" in b and ") - 10;" in b
    assert "if v_type = ''MF'' and p_side = ''BUY'' then" in b
    js = (ROOT / "js/data/funds.js").read_text(encoding="utf-8")
    assert "export const QUIET_DAYS = 10;" in js


def test_a_fund_order_gets_the_first_nav_on_or_after_its_day():
    c = sql("2027-01-02c_first_nav_of_the_order")
    helpers_are_closed(c)
    assert "alter table public.mf_order_navs enable row level security;" in c
    assert "revoke all on table public.mf_order_navs from public, anon, authenticated;" in c
    assert "'from public._mf_nav_for_order(v_order_symbol, v_nav_from);'" in c
    assert "k.nav_date >= p_from" in c and "x.nav_date nulls last" in c
    # The two files that change the same select find their place in either order.
    assert "nav_date into" not in c
    assert "round\\(nav \\* 100\\)::bigint, nav_date" in sql("2026-12-28q_fund_nav_four_decimals")


def test_the_server_reads_the_fund_list_like_the_page():
    spec = importlib.util.spec_from_file_location("admin_sync_mf", ROOT / "handlers/admin-sync-mf.py")
    sync = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sync)
    rows = sync.parse_amfi((ROOT / "scripts/fixtures/amfi-list.txt").read_text(encoding="utf-8"))
    got = [[r["symbol"], r["scheme_kind"], r["category"], r["category_bucket"], r["bench"]] for r in rows]
    assert got == json.loads((ROOT / "scripts/fixtures/amfi-list.json").read_text(encoding="utf-8"))
    # The two tables of benchmarks are one table.
    js = (ROOT / "js/data/funds.js").read_text(encoding="utf-8")
    table = re.findall(r'^  \[/(.+)/, "(.+)", "(.+)"\],$', js, re.M)
    assert len(table) > 20 and table == sync._BENCHMARKS


def matcher():
    spec = importlib.util.spec_from_file_location("mo_funds", ROOT / "handlers/match-orders.py")
    mo = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mo)
    return mo


def test_the_nav_of_a_day_the_list_had_gone_past(monkeypatch):
    """UTI Liquid, Friday 18 December: the list had Saturday's NAV already."""
    mo = matcher()
    from datetime import datetime
    monday = datetime(2026, 12, 21, 9, 16)
    friday = json.dumps({"data": [{"date": "20-12-2026", "nav": "473.86"}, {"date": "19-12-2026", "nav": "473.7669"},
                                  {"date": "18-12-2026", "nav": "473.6719"}, {"date": "17-12-2026", "nav": "473.5"}]}).encode()
    assert mo._navs_between(friday, "2026-12-18", "2026-12-19") == [("2026-12-18", "473.6719")]
    assert mo._navs_between(friday, "2026-12-26", "2026-12-28") is None and mo._navs_between(b"no", "2026-12-18", "2026-12-19") is None
    # No NAV on that day, and the source is as far as we are: nothing to bring.
    assert mo._navs_between(json.dumps({"data": [{"date": "28-12-2026", "nav": "5"}]}), "2026-12-26", "2026-12-28") == []

    class Kept:
        rows = []
        def __enter__(self): return self                 # noqa: E704
        def __exit__(self, *a): return False             # noqa: E704
        def read(self): return json.dumps(self.rows).encode()   # noqa: E704
    saved, asked = [], []
    monkeypatch.setattr(mo, "SUPA_URL", "http://db")
    monkeypatch.setattr(mo, "SUPA_SRV", "k")
    monkeypatch.setattr(mo.urllib.request, "urlopen", lambda *a, **k: Kept())
    monkeypatch.setattr(mo, "_rpc", lambda name, p, timeout=10: (saved.append((name, p)), (True, 1))[1])
    answer = [friday]
    monkeypatch.setattr(mo, "_ask_navs", lambda code, s: asked.append(code) or (lambda left: answer[0]))
    orders = [{"id": "a", "symbol": "MF_120304", "nav_from_date": "2026-12-18"}, {"id": "b", "symbol": "MF_1", "nav_from_date": "2026-12-19"},
              {"id": "c", "symbol": "TCS", "nav_from_date": None}]
    navs = {"MF_120304": "2026-12-19", "MF_1": "2026-12-19"}
    assert mo.bring_missing_navs(orders, navs, monday) == set() and asked == ["120304"]
    assert saved == [("admin_keep_order_navs", {"p_rows": [["MF_120304", "2026-12-18", "473.6719"]]})]
    # No answer: it waits until 11, then it takes the NAV we have. Kept already: nobody is asked.
    answer[0] = None
    assert mo.bring_missing_navs(orders, navs, monday) == {"a"} and mo.bring_missing_navs(orders, navs, monday.replace(hour=11)) == set()
    asked.clear()
    Kept.rows = [{"symbol": "MF_120304", "nav_date": "2026-12-18"}]
    assert mo.bring_missing_navs(orders, navs, monday) == set() and asked == []


def test_no_cancelling_once_the_nav_is_out():
    a = sql("2027-01-07a_fund_orders_and_their_nav")
    words = "The NAV for this order is out, so it can no longer be cancelled. It is booked while the market is open, from 9:15 AM."
    assert words in a and words in (ROOT / "js/pages/portfolio.js").read_text(encoding="utf-8")
    assert "::date + 7)" in a and "between o.nav_from_date" in a
    helpers_are_closed(a)
    b = sql("2027-01-07b_fills_after_splits_and_missed_days")
    helpers_are_closed(b)
    assert "or v_nav_date > (now() at time zone 'Asia/Kolkata')::date then" in b
    # A rights entitlement moves that much on an ordinary day.
    assert "p_symbol !~ '-RE[0-9]*$' and exists" in b
    # Every file has its way back.
    for f in (ROOT / "supabase/migrations").glob("2027-01-07*.sql"):
        assert (ROOT / "supabase/undo" / (f.stem + ".undo.sql")).exists(), f.name
