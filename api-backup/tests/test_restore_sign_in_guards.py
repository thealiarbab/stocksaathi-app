"""Guards for restore sign-in: the migration is read as text, no database.

A key that outlives its sign-in or an old password would show on no page, so
these fail when somebody later opens a right or drops one of the rules.
"""

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
TEXT = (ROOT / "supabase/migrations/2026-12-28d_restore_sign_in.sql").read_text(encoding="utf-8")
SQL = "\n".join(line.split("--")[0] for line in TEXT.splitlines())
CALLERS = {
    "restore_key_save": "service_role", "restore_key_find": "service_role", "restore_key_use": "service_role",
    "restore_key_done": "service_role", "forget_restore_key": "authenticated",
}
FUNCS = {n: (head, body) for n, _, head, body in
         re.findall(r"create or replace function public\.(\w+)\((.*?)\)\nreturns(.*?)as \$\$(.*?)\$\$;", SQL, re.S)}


def test_who_may_call_what():
    assert len(FUNCS) == SQL.count("create or replace function") == 7
    for name, (head, _) in FUNCS.items():
        assert "set search_path = ''" in head and "security definer" in head, name
        grants = re.findall(rf"grant execute on function public\.{name}\([^)]*\) to ([\w, ]+);", SQL)
        assert grants == ([CALLERS[name]] if name in CALLERS else []), name
        taken = re.findall(rf"revoke all on function public\.{name}\([^)]*\) from ([\w, ]+);", SQL)
        assert len(taken) == 1 and {"public", "anon"} <= set(taken[0].split(", ")), name
        assert "authenticated" in taken[0] or CALLERS.get(name) == "authenticated", name


def test_the_table_is_closed_and_goes_with_the_account():
    assert "alter table public.restore_keys enable row level security;" in SQL
    assert "revoke all on table public.restore_keys from public, anon, authenticated, service_role;" in SQL
    assert "grant select" not in SQL and "create policy" not in SQL
    assert re.search(r"user_id\s+uuid not null references auth\.users\(id\) on delete cascade", SQL)
    assert not re.search(r"^\s*(drop|delete|truncate)\b", SQL, re.I | re.M)


def test_when_a_key_ends():
    find = FUNCS["restore_key_find"][1]
    for rule in ("k.ended_at is null", "from auth.sessions s where s.id = k.session_id", "k.pw_mark = public._restore_pw_mark(k.user_id)",
                 "interval '180 days'", "_restore_account(k.user_id) = 'ok'"):
        assert rule in find, rule
    for name in ("restore_key_use", "restore_key_done"):
        assert "public.restore_key_find(p_cred) is null" in FUNCS[name][1], name
    assert "p_ms <= k.last_ms" in FUNCS["restore_key_use"][1]
    # The last look waits for a sign-out or a new password that is being written.
    done = FUNCS["restore_key_done"][1]
    assert done.index("from auth.users u where u.id = v_user for share") < done.index("from auth.sessions s where s.id = v_old for share") \
        < done.index("for update") < done.index("restore_key_find(p_cred) is null")


def test_only_a_fresh_sign_in_of_the_app_makes_keys_never_an_owner_and_every_use_is_told():
    save = FUNCS["restore_key_save"][1]
    assert "!~ '^StockSaathi-Android/'" in save
    assert "(v_made > now() - interval '15 minutes') is not true" in save
    assert save.index("'too_old'") < save.index("insert into public.restore_keys")
    assert "admin_users" in FUNCS["_restore_account"][1]
    assert "insert into public.notifications" in FUNCS["restore_key_done"][1]
    js = (ROOT / "api/_restoreKey.js").read_text(encoding="utf-8")
    assert js.index('"restore_key_done"') < js.index("refresh_token: t.refresh_token }, origin)")
