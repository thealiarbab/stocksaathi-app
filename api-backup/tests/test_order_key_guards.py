"""Guards for 2026-12-30a: order keys, exact fund amounts, Max, fund minimum.

No database. Two kinds of checks:

1. Text guards on the migration, like test_order_execution_guards.py: rights,
   the old call's shape, nothing dropped.
2. The sums. The expressions are read OUT OF the migration and worked out here
   with exact decimals, for the real NAV of every fund in js/data/mfFull.json.
   So a changed sum in the SQL is a changed sum in this test.

What it cannot prove: what happens when two calls arrive at once. The orders
themselves: supabase/tests/2026-12-30a_order_keys_fund_minimum.test.sql.

Run: python -m pytest api-backup/tests/test_order_key_guards.py -q
"""

import json
import math
import pathlib
import re
from decimal import ROUND_CEILING, ROUND_DOWN, ROUND_HALF_UP, Decimal, getcontext

import pytest

getcontext().prec = 50
ROOT = pathlib.Path(__file__).resolve().parents[2]
NAME = "2026-12-30a_order_keys_fund_minimum"
SQL = (ROOT / "supabase" / "migrations" / f"{NAME}.sql").read_text(encoding="utf-8")
CODE = "\n".join(line.split("--", 1)[0] for line in SQL.splitlines())
FLAT = re.sub(r"\s+", " ", CODE)


def _body(name):
    m = re.search(rf"create or replace function public\.{name}\(.*?\bas (\$\w*\$)(.*?)\1;", CODE, re.S)
    assert m, f"{name} is not in the migration"
    return m.group(0)


CORE = _body("_place_limit_order_core")


# ---- the sums, taken from the SQL --------------------------------------------

def _q(x, exp, how):
    return Decimal(x).quantize(Decimal(1).scaleb(-exp), rounding=how)


FUNCS = {
    "D": Decimal, "least": min, "greatest": max,
    "trunc": lambda x, n=0: _q(x, n, ROUND_DOWN),
    "ceil": lambda x: _q(x, 0, ROUND_CEILING),
    "round": lambda x, n=0: _q(x, n, ROUND_HALF_UP),     # numeric: half away from zero, all values here are positive
}


def _sql_sum(pattern, **values):
    """The right-hand side found by `pattern` in the core, worked out with `values`."""
    m = re.search(pattern, CORE)
    assert m, f"the core has no line like {pattern}"
    text = re.sub(r"::\w+", "", m.group(1))
    text = re.sub(r"(?<![\w.])(\d+(?:\.\d+)?)(?![\w.])", r"D('\1')", text)
    text = re.sub(r"D\('4'\)", "4", text)                # the digits argument of trunc
    return eval(text, {"__builtins__": {}}, {**FUNCS, **{k: Decimal(v) for k, v in values.items()}})


def estimated_units(amount, nav):
    return _sql_sum(r"v_qty := (trunc\(p_amount_paise.*?\));", p_amount_paise=amount, v_ref=nav)


def slack(limit, nav):
    return _sql_sum(r"v_slack := (ceil\(least.*?\+ 1);", v_limit=limit, v_ref=nav)


def smallest_by_units(nav):
    return _sql_sum(r"v_least := greatest\(v_least, (ceil\(.*?\))(?:::bigint)?\);", v_ref=nav)


def old_reserve(units, limit):
    return _sql_sum(r"else\s+v_reserve := (round\(p_qty \* v_limit\))", p_qty=units, v_limit=limit)


def filled(reserve, nav):
    """The fill core, which this change does not touch."""
    units = _q(Decimal(reserve) / nav, 4, ROUND_DOWN)
    return units, _q(units * nav, 0, ROUND_HALF_UP)


def website_units(amount_paise, nav_paise, cash_paise=10**12):
    """orderFlow.js fundUnits, on JavaScript's own doubles: rounded, and the last
    digit cut when that would cost more than all the cash there is."""
    units = _q(Decimal(amount_paise / nav_paise), 4, ROUND_HALF_UP)
    if amount_paise <= cash_paise and _q(units * nav_paise, 0, ROUND_HALF_UP) > cash_paise:
        return Decimal(math.floor(float(units) * 1e4 - 1 + 1e-6)) / 10000
    return units


def _navs():
    rows = json.loads((ROOT / "js/data/mfFull.json").read_text(encoding="utf-8"))
    assert len(rows) > 10000, "the fund list looks cut short"
    return [n for n in (int(_q(Decimal(str(r.get("nav") or 0)) * 100, 0, ROUND_HALF_UP)) for r in rows) if n > 0]


@pytest.fixture(scope="module")
def navs():
    return sorted(set(_navs()))


AMOUNTS = (10000, 50000, 100000, 123456, 999999)


def test_the_example_of_question_38():
    """Rs 1,000.00 at a NAV of Rs 1,270.30 by units and by amount."""
    nav, amount = 127030, 100000
    assert old_reserve(website_units(amount, nav), nav) != amount
    units, value = filled(amount, nav)
    assert units == estimated_units(amount, nav)
    assert value <= amount


def test_a_fund_buy_never_takes_more_than_the_amount(navs):
    over_before = 0
    for nav in navs:
        for amount in AMOUNTS:
            _, value = filled(amount, nav)
            assert 0 <= value <= amount, (nav, amount, value)
            assert amount - value <= nav * Decimal("0.0001") + 1, (nav, amount, value)
            over_before += old_reserve(website_units(amount, nav), nav) > amount
    assert over_before > 0, "the fault this repairs can no longer be shown: is the test still right?"


def test_an_old_tab_that_types_the_minimum_is_never_refused(navs):
    """Units rounded to 4 decimals may arrive a little under Rs 500 or Rs 100."""
    for nav in navs:
        for least in (10000, 50000):
            for cash in (10**12, least):                 # and with exactly that much cash
                units = website_units(least, nav, cash)
                if units <= 0:
                    continue                             # refused before and after: qty must be positive
                assert old_reserve(units, nav) + slack(nav, nav) >= least, (nav, least, cash)


def test_the_rounding_allowance_cannot_be_stretched():
    """The caller names the price. A huge one must not buy a way round the minimum."""
    nav = 127030
    assert slack(10**15, nav) == slack(nav * 2, nav) <= 27


def test_an_amount_that_passes_buys_at_least_one_ten_thousandth_of_a_unit(navs):
    for nav in navs:
        assert estimated_units(max(10000, smallest_by_units(nav)), nav) > 0, nav


# ---- rights and shape ----------------------------------------------------------

@pytest.mark.parametrize("name", ["_fund_minimum_paise", "_most_waiting_orders", "_place_limit_order_core", "place_limit_order_v2", "place_limit_order"])
def test_every_function_is_locked_down(name):
    body = _body(name)
    assert "set search_path to 'public'" in body
    assert "security definer" in body or name == "_most_waiting_orders", "it reads nothing"
    inner = name.startswith("_")
    who = "public, anon, authenticated" if inner else "public, anon"
    assert re.search(rf"revoke execute on function public\.{name}\([^)]*\) from {who};", FLAT), f"{name}: EXECUTE is not taken away"
    granted = re.search(rf"grant execute on function public\.{name}\([^)]*\) to authenticated;", FLAT)
    assert bool(granted) != inner, f"{name}: wrong grant"


def test_the_old_call_keeps_its_shape():
    """Open tabs and old apps send these five names. PostgREST matches by name."""
    head = _body("place_limit_order").split("returns jsonb")[0]
    assert re.findall(r"\b(p_\w+)", head) == ["p_symbol", "p_side", "p_qty", "p_limit_price_paise", "p_order_type"]
    assert "default 'LIMIT'" in head
    assert FLAT.count("function public.place_limit_order(") == 3, "one create, one revoke, one grant"


def test_nothing_is_dropped_or_deleted():
    """A DROP or DELETE never finishes through the connector (AGENTS.md)."""
    assert not re.search(r"\b(drop|delete|truncate)\b", CODE, re.I)


def test_it_is_all_or_nothing():
    """A new function is open to everybody until its revoke line has run."""
    assert CODE.count("begin;") == 1 and CODE.strip().endswith("commit;")
    assert CODE.index("begin;") < CODE.index("STOP:") < CODE.index("alter table")


def test_the_limit_of_waiting_orders_is_off():
    """Question 86 is the owner's. Turning it on is this one line."""
    assert re.search(r"as \$\$ select null::integer \$\$;", CODE)


def test_the_key_is_looked_up_inside_the_lock_and_before_any_money_moves():
    lock = CORE.index("from public.portfolios where user_id = v_user_id for update")
    look = CORE.index("idempotency_key = p_idempotency_key")
    least = CORE.index("_fund_minimum_paise")
    pay = CORE.index("set cash_paise = cash_paise - v_reserve")
    assert lock < look < least < pay < CORE.index("insert into public.limit_orders")
    assert "where user_id = v_user_id and idempotency_key" in CORE, "one account's key must never find another's order"
    assert re.search(r"unique index if not exists limit_orders_user_key_uidx on public\.limit_orders \(user_id, idempotency_key\)", FLAT)


def test_old_refusals_keep_their_words():
    """The website and the app look for these words."""
    old = ROOT / "supabase/migrations/2026-10-19a_place_limit_order_exchange_close.sql"
    said = lambda t: set(re.findall(r"raise exception '((?:[^']|'')*)'", t))
    gone = said(old.read_text(encoding="utf-8")) - said(CORE)
    assert not gone, f"refusals that disappeared: {gone}"


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-v"]))
