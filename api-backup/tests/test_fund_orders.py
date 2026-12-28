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
