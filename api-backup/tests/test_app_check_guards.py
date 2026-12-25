"""Guards for the app check: the migration and the code are read as text."""

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
SQL = "\n".join(line.split("--")[0] for line in
                (ROOT / "supabase/migrations/2026-12-28e_app_check.sql").read_text(encoding="utf-8").splitlines())


def test_only_the_server_counts():
    assert SQL.count("create or replace function") == 1 and "set search_path = ''" in SQL
    assert "revoke all on function public.app_check_count(text, text) from public, anon, authenticated;" in SQL
    assert re.findall(r"^grant .*$", SQL, re.M) == [
        "grant select on table public.app_check_days to service_role;",
        "grant execute on function public.app_check_count(text, text) to service_role;"]
    assert "alter table public.app_check_days enable row level security;" in SQL
    assert "revoke all on table public.app_check_days from public, anon, authenticated, service_role;" in SQL
    assert "create policy" not in SQL and not re.search(r"^\s*(drop|delete|truncate)\b", SQL, re.I | re.M)


def test_nothing_about_a_student():
    assert not re.search(r"user_id|install|email|\bip\b", SQL)


def test_a_pass_gives_and_never_takes():
    # The rest of the server may ask "has this phone a pass?", never "is one missing?".
    js = (ROOT / "api/_appCheck.js").read_text(encoding="utf-8")
    assert set(re.findall(r"^export (?:async )?function (\w+)", js, re.M)) == {
        "appCheckMode", "makePass", "readPass", "newChallenge", "passInstall", "hasAppPass", "verdictOf", "opAppCheck", "requestHash"}
    for f in ("api/ai.js", "api/chat.js"):
        for line in (ROOT / f).read_text(encoding="utf-8").splitlines():
            if "hasAppPass(" in line:
                assert "lockedOutBy(caller)" in line and "!(await hasAppPass(req))" in line, (f, line)
