"""Orders for funds: until when they count for the day, funds that take no new
money, and the NAV an order gets. The files were tried on a local Postgres,
these checks hold their text.
"""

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
