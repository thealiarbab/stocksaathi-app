"""The record of past falls after a split or a bonus (scripts/build_dip_stats.py)."""

import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "scripts"))

import build_dip_stats as b  # noqa: E402


def test_a_bonus_the_source_has_left_out_is_no_fall():
    # As Yahoo sent it on 28 December 2026: divided only back to 1 January.
    rows = [("2024-10-11", 8234.95, 100), ("2025-12-31", 4279.0, 100), ("2026-01-01", 2864.93, 100),
            ("2026-06-03", 2838.4, 100), ("2026-06-04", 2837.6, 100)]
    out = b.in_new_shares("TRENT", rows)
    assert [round(c, 2) for _, c, _ in out] == [5489.97, 2852.67, 2864.93, 2838.4, 2837.6]
    assert out[0][2] == 150 and b.in_new_shares("TRENT", out) == out
    assert b.in_new_shares("TCS", rows) == rows


def test_small_and_large_ones():
    assert b.missing_part(1.0, 1.2) is None and b.missing_part(1.2, 1.2) == 1.2 and b.missing_part(1.09, 1.2) is None
    late = [("2026-07-21", 1000.0, 1), ("2026-07-22", 816.0, 1), ("2026-07-31", 805.0, 1)]
    assert round(b.in_new_shares("SAHANA", late)[0][1], 2) == 833.33
    raw = [("2027-01-07", 3223.1, 1), ("2027-01-08", 650.0, 1)]
    assert round(b.in_new_shares("STYLAMIND", raw)[0][1], 2) == 644.62
    done = [("2027-01-07", 644.62, 1), ("2027-01-08", 650.0, 1)]
    assert b.in_new_shares("STYLAMIND", done) == done
