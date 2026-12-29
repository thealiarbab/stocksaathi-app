"""Price bands and price steps from NSE (scripts/sync_trade_rules.py)."""

import datetime as dt
import pathlib
import sys

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import sync_trade_rules as s  # noqa: E402

IST = s.IST
HOLIDAYS = {"2027-01-01": "x"}


def test_steps():
    share = lambda rupees, kind="EQUITY", ex="NSE": s.step_of(round(rupees * 100), kind, ex)  # noqa: E731
    assert [share(x) for x in (249.99, 250, 1000, 1000.05, 5000, 5000.1, 10000, 10000.5, 20000, 20001)] == [1, 5, 5, 10, 10, 50, 50, 100, 100, 500]
    assert share(12710, "ETF") == 1 and share(1800, ex="NSE_SME") == 5 and share(0) is None


def test_one_row_for_each_of_our_shares():
    bands = [dict(Symbol="A", Series=x, Band=b) for x, b in (("W1", "20"), ("EQ", "5"), ("N1", "10"))]
    bands += [dict(Symbol="F", Series="EQ", Band="No Band"), dict(Symbol="NOT", Series="EQ", Band="5"), dict(Symbol="NEW", Series="SM", Band="5")]
    closes = [dict(TckrSymb="A", SctySrs="W1", ClsPric="3.00"), dict(TckrSymb="A", SctySrs="BE", ClsPric="12000.00"), dict(TckrSymb="F", SctySrs="EQ", ClsPric="600.10")]
    ours = [dict(symbol=x, kind="EQUITY", exchange=e) for x, e in (("A", "NSE"), ("F", "NSE"), ("NEW", "NSE_SME"), ("GONE", "NSE"), ("B", "BSE"))]
    assert s.rules(bands, closes, ours) == [["A", 5.0, 100], ["F", None, 5], ["NEW", 5.0, None]]


def test_which_day_the_numbers_are_for():
    at = lambda *a: s.session_for(dt.datetime(*a, tzinfo=IST), HOLIDAYS).isoformat()  # noqa: E731
    assert at(2026, 12, 31, 11, 0) == "2026-12-31"
    assert at(2026, 12, 31, 19, 0) == "2027-01-04"      # a holiday and a weekend after it
    assert at(2026, 12, 27, 9, 0) == "2026-12-28"       # a Sunday


def test_the_closes_of_the_month_before():
    d = dt.date
    asked = []

    def fetch(missing):
        def go(day):
            asked.append(day.isoformat())
            if day.isoformat() in missing:
                raise OSError("404")
            return ["rows"]
        return go
    assert s.month_before(d(2026, 12, 29), d(2026, 12, 28), HOLIDAYS, fetch(()))[0] == d(2026, 11, 30)
    assert s.month_before(d(2027, 1, 4), d(2026, 12, 31), HOLIDAYS, fetch(()))[0] == d(2026, 12, 31)
    # The last evening of the month, the file is not out: not the close of the 30th.
    asked.clear()
    assert s.month_before(d(2027, 1, 4), d(2026, 12, 31), HOLIDAYS, fetch({"2026-12-31"}))[0] == d(2026, 11, 30)
    assert asked == ["2026-12-31", "2026-11-30"]
    # A day that was no trading day after all.
    assert s.month_before(d(2026, 12, 29), d(2026, 12, 28), HOLIDAYS, fetch({"2026-11-30"}))[0] == d(2026, 11, 27)
    with pytest.raises(SystemExit):
        s.month_before(d(2026, 12, 29), d(2026, 12, 28), HOLIDAYS, lambda day: 1 / 0)


def test_the_import_and_the_job():
    src = (ROOT / "handlers" / "admin-ingest-eod.py").read_text(encoding="utf-8")
    assert 'rpc/admin_ingest_trade_rules' in src and src.index("trade_rules") < src.index("def _auth_ok")
    assert "python3 scripts/sync_trade_rules.py" in (ROOT / ".github" / "workflows" / "nse-eod.yml").read_text(encoding="utf-8")


def test_the_database_refuses_by_the_band_of_the_share():
    sql = (ROOT / "supabase" / "migrations" / "2026-12-31f_price_band_and_steps.sql").read_text(encoding="utf-8")
    assert "v_ref * 0.8" not in sql and "public._limit_range(p_symbol, v_ref)" in sql
    assert "revoke execute on function public._limit_range(text, bigint, timestamptz) from public, anon, authenticated" in sql


def test_a_repeat_of_an_order_is_known_whatever_step_it_was_rounded_by():
    """249.03 at a last price of 251.00 became 249.00. The repeat counted the
    step from the typed price, found none, and said "Nothing was placed"."""
    sql = (ROOT / "supabase" / "migrations" / "2026-12-31f_price_band_and_steps.sql").read_text(encoding="utf-8")
    repeat = sql[sql.index("if v_old.symbol is distinct from p_symbol"):sql.index("This key belongs to another order")]
    steps = sorted({1, 5, *(step for _, step in s.STEPS), 500})
    assert "array[%s]" % ", ".join(map(str, steps)) in repeat and "_limit_range" not in repeat
