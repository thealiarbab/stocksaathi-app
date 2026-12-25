-- LIVE since 25 December 2026, 14:07 (Supabase migration of the same day).
--
-- Restore sign-in on a new phone (Android's Restore Credentials).
--
-- The phone makes a key pair. The private half goes into the phone's own
-- encrypted backup and never reaches us. Here is the public half. On a new
-- phone the app signs a fresh random text with the private half;
-- api/_restoreKey.js checks the signature and signs the student in.
--
-- A KEY LIVES AS LONG AS THE SIGN-IN IT WAS MADE IN (auth.sessions) AND AS THE
-- PASSWORD OF THAT DAY. It ends with:
--   signing out on that phone, "Sign out everywhere", a new password (also one
--   set on that very phone), a blocked or deleted account, and when that phone
--   has not been used for 180 days.
--
-- ONLY A FRESH SIGN-IN OF THE APP CAN MAKE A KEY: at most 15 minutes old, or
-- one that has made a key before (the phone needs a new one after a new
-- password). The program's name in auth.sessions is asked for as well, but it
-- proves nothing alone: Supabase writes it anew each time a sign-in is renewed.
--
-- NEVER for the owner accounts.
--
-- EVERY USE LEAVES A NOTE in the student's inbox, "Signed in on a new phone".
-- restore_key_done() writes it; without it the server hands out no sign-in.
--
-- LIMITS: 5 keys that work per account (the oldest goes), 20 new ones a day,
-- 5 sign-ins a day per key. One signed text works once.
--
-- Everything goes with the account (on delete cascade). No name, no email, no
-- phone model in here. No policies on purpose: only the functions below touch
-- the table. No DROP and no DELETE. Can be run again.
-- Undo: 2026-12-28d_restore_sign_in.undo.sql.

begin;
set local lock_timeout = '3s';

do $guard$
declare
  miss text;
begin
  -- The columns this file reads and writes that are not its own.
  select string_agg(w.t || '.' || w.c, ', ') into miss
    from (values ('auth.sessions', 'id', 'uuid'), ('auth.sessions', 'user_id', 'uuid'), ('auth.sessions', 'user_agent', 'text'),
                 ('auth.sessions', 'not_after', 'timestamp with time zone'), ('auth.sessions', 'refreshed_at', 'timestamp without time zone'),
                 ('auth.sessions', 'created_at', 'timestamp with time zone'),
                 ('auth.users', 'id', 'uuid'), ('auth.users', 'email', 'character varying'), ('auth.users', 'encrypted_password', 'character varying'),
                 ('auth.users', 'email_confirmed_at', 'timestamp with time zone'), ('auth.users', 'banned_until', 'timestamp with time zone'),
                 ('auth.users', 'deleted_at', 'timestamp with time zone'), ('public.admin_users', 'user_id', 'uuid'),
                 ('public.notifications', 'user_id', 'uuid'), ('public.notifications', 'kind', 'text'), ('public.notifications', 'category', 'text'),
                 ('public.notifications', 'title', 'text'), ('public.notifications', 'body', 'text'), ('public.notifications', 'url', 'text')) as w(t, c, kind)
   where not exists (select 1 from pg_attribute a where a.attrelid = to_regclass(w.t) and a.attname = w.c and not a.attisdropped
                        and format_type(a.atttypid, null) = w.kind);
  if miss is not null then
    raise exception 'STOP: not as this file expects: %. Nothing was changed.', miss;
  end if;
  if not has_table_privilege(current_user, 'auth.sessions', 'select') or not has_table_privilege(current_user, 'auth.users', 'select') then
    raise exception 'STOP: % may not read the list of sign-ins. Nothing was changed.', current_user;
  end if;
  -- restore_key_done() holds these two rows for a moment; that asks for this right.
  if not has_table_privilege(current_user, 'auth.sessions', 'update') or not has_table_privilege(current_user, 'auth.users', 'update') then
    raise exception 'STOP: % may not hold a sign-in or an account. Nothing was changed.', current_user;
  end if;
  -- A table of the same name that is not ours.
  if to_regclass('public.restore_keys') is not null and obj_description(to_regclass('public.restore_keys'), 'pg_class') is distinct from 'restore sign-in, version 1' then
    raise exception 'STOP: public.restore_keys is there and is not from this file. Nothing was changed.';
  end if;
  if to_regclass('public.restore_keys') is null and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
       and proname in ('_restore_account', '_restore_pw_mark', 'restore_key_save', 'restore_key_find', 'restore_key_use', 'restore_key_done', 'forget_restore_key')) then
    raise exception 'STOP: a function with one of these names is there already. Nothing was changed.';
  end if;
end $guard$;

create table if not exists public.restore_keys (
  cred_id       text primary key check (char_length(cred_id) between 16 and 400),
  user_id       uuid not null references auth.users(id) on delete cascade,
  session_id    uuid not null,          -- auth.sessions.id; no foreign key: restore_key_find() looks it up
  key_x         text not null check (char_length(key_x) = 43),   -- P-256 public key, base64url
  key_y         text not null check (char_length(key_y) = 43),
  pw_mark       text not null,          -- changes with every new password; see _restore_pw_mark()
  app_version   text check (char_length(app_version) <= 40),
  created_at    timestamptz not null default clock_timestamp(),   -- not now(): the newest must win
  last_ms       bigint not null default 0,   -- when the last text it signed was handed out
  used_at       timestamptz,
  used_day      date,
  used_today    integer not null default 0,
  ended_at      timestamptz
);
comment on table public.restore_keys is 'restore sign-in, version 1';
create index if not exists restore_keys_user on public.restore_keys (user_id, created_at desc);
alter table public.restore_keys enable row level security;
revoke all on table public.restore_keys from public, anon, authenticated, service_role;

-- 'ok' or why this account may not use restore keys at all.
create or replace function public._restore_account(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when u.id is null or u.deleted_at is not null then 'gone'
    when u.banned_until is not null and u.banned_until > now() then 'blocked'
    when u.email is null or u.email = '' or u.email_confirmed_at is null then 'no_email'
    when u.id in ('63aee5be-4eaa-409d-9c1e-f60c4daa5823'::uuid, '73c89104-24ab-47c0-9c71-5fe7c82323dc'::uuid)
      or exists (select 1 from public.admin_users a where a.user_id = u.id) then 'owner'
    else 'ok' end
    from (select p_user as want) w left join auth.users u on u.id = w.want;
$$;
revoke all on function public._restore_account(uuid) from public, anon, authenticated, service_role;

-- A short mark of the saved password hash. A new password gives another mark,
-- the same password set again too. An account with Google only has none yet.
create or replace function public._restore_pw_mark(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select left(encode(sha256(convert_to(u.id::text || '|' || coalesce(u.encrypted_password, ''), 'UTF8')), 'hex'), 24)
    from auth.users u where u.id = p_user;
$$;
revoke all on function public._restore_pw_mark(uuid) from public, anon, authenticated, service_role;

-- ---- Save a key ------------------------------------------------------------------

-- Called by the server after it has checked the sign-in token. p_user and
-- p_session both come out of that token.
create or replace function public.restore_key_save(p_user uuid, p_session uuid, p_cred text, p_x text, p_y text, p_app text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  why     text := public._restore_account(p_user);
  v_own   uuid;
  v_agent text;
  v_made  timestamptz;
begin
  if why <> 'ok' then return jsonb_build_object('ok', false, 'error', why); end if;
  select coalesce(s.user_agent, ''), s.created_at into v_agent, v_made from auth.sessions s where s.id = p_session and s.user_id = p_user;
  if not found then return jsonb_build_object('ok', false, 'error', 'signed_out'); end if;
  if v_agent !~ '^StockSaathi-Android/' then return jsonb_build_object('ok', false, 'error', 'not_the_app'); end if;
  -- created_at stays the same for the whole life of a sign-in.
  if (v_made > now() - interval '15 minutes') is not true
     and not exists (select 1 from public.restore_keys k where k.session_id = p_session and k.user_id = p_user) then
    return jsonb_build_object('ok', false, 'error', 'too_old');
  end if;
  perform pg_advisory_xact_lock(hashtext('restore_keys|' || p_user::text));

  select k.user_id into v_own from public.restore_keys k where k.cred_id = p_cred;
  if v_own is not null then
    -- The same save again after a lost answer. Never moved to another account.
    if v_own = p_user and exists (select 1 from public.restore_keys k
         where k.cred_id = p_cred and k.key_x = p_x and k.key_y = p_y and k.session_id = p_session and k.ended_at is null
           and k.pw_mark = public._restore_pw_mark(p_user)) then
      return jsonb_build_object('ok', true, 'again', true);
    end if;
    return jsonb_build_object('ok', false, 'error', 'taken');
  end if;
  if (select count(*) from public.restore_keys k where k.user_id = p_user and k.created_at > now() - interval '24 hours') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;

  -- The phone keeps one restore key per app, so the one before is gone there.
  update public.restore_keys set ended_at = now() where user_id = p_user and session_id = p_session and ended_at is null;
  insert into public.restore_keys (cred_id, user_id, session_id, key_x, key_y, pw_mark, app_version)
  values (p_cred, p_user, p_session, p_x, p_y, public._restore_pw_mark(p_user), left(p_app, 40));
  update public.restore_keys set ended_at = now()
   where user_id = p_user and ended_at is null
     and cred_id not in (select k.cred_id from public.restore_keys k
                          where k.user_id = p_user and k.ended_at is null order by k.created_at desc, k.cred_id limit 5);
  return jsonb_build_object('ok', true, 'again', false);
end $$;
revoke all on function public.restore_key_save(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.restore_key_save(uuid, uuid, text, text, text, text) to service_role;

-- ---- Look a key up, use it, finish ---------------------------------------------------

-- The public half, to check a signature with. Null when there is no such key
-- or it no longer works. No hint which of the two.
create or replace function public.restore_key_find(p_cred text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('x', k.key_x, 'y', k.key_y, 'user_id', k.user_id)
    from public.restore_keys k
   where k.cred_id = p_cred and k.ended_at is null
     and k.pw_mark = public._restore_pw_mark(k.user_id)
     and exists (select 1 from auth.sessions s where s.id = k.session_id and s.user_id = k.user_id
                    and (s.not_after is null or s.not_after > now())
                    -- refreshed_at is written in UTC, without its zone
                    and coalesce(s.refreshed_at at time zone 'UTC', s.created_at) > now() - interval '180 days')
     and public._restore_account(k.user_id) = 'ok';
$$;
revoke all on function public.restore_key_find(text) from public, anon, authenticated;
grant execute on function public.restore_key_find(text) to service_role;

-- After a good signature: counts the use and gives the address Supabase needs
-- for the one-time token. p_ms is the time inside the signed text. It must be
-- later than the last one, so a recorded answer never works a second time.
create or replace function public.restore_key_use(p_cred text, p_ms bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  today  date := (now() at time zone 'Asia/Kolkata')::date;
  k      public.restore_keys;
  v_mail text;
begin
  select * into k from public.restore_keys where cred_id = p_cred for update;
  if not found or public.restore_key_find(p_cred) is null then return jsonb_build_object('ok', false, 'error', 'ended'); end if;
  if p_ms is null or p_ms <= k.last_ms then return jsonb_build_object('ok', false, 'error', 'used'); end if;
  if k.used_day = today and k.used_today >= 5 then return jsonb_build_object('ok', false, 'error', 'too_many'); end if;
  update public.restore_keys
     set last_ms = p_ms, used_at = now(), used_day = today,
         used_today = case when used_day = today then used_today + 1 else 1 end
   where cred_id = p_cred;
  select u.email into v_mail from auth.users u where u.id = k.user_id;
  return jsonb_build_object('ok', true, 'user_id', k.user_id, 'email', v_mail);
end $$;
revoke all on function public.restore_key_use(text, bigint) from public, anon, authenticated;
grant execute on function public.restore_key_use(text, bigint) to service_role;

-- The last step, when the new sign-in is made and before the phone gets it:
-- is the key still good (the student may have signed out everywhere in this
-- very second), and the note for the inbox. Anything but ok, and the server
-- ends the new sign-in again.
-- It first holds the account and the old sign-in. A "Sign out everywhere", a
-- new password or a deleted account that is just being written is waited for,
-- and the check after it sees the result. Account first, as a delete does.
create or replace function public.restore_key_done(p_cred text, p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k      public.restore_keys;
  v_user uuid;
  v_old  uuid;
  v_ist  timestamp := now() at time zone 'Asia/Kolkata';
begin
  select r.user_id, r.session_id into v_user, v_old from public.restore_keys r where r.cred_id = p_cred;
  perform 1 from auth.users u where u.id = v_user for share;
  perform 1 from auth.sessions s where s.id = v_old for share;
  select * into k from public.restore_keys where cred_id = p_cred for update;
  if not found or public.restore_key_find(p_cred) is null then return jsonb_build_object('ok', false, 'error', 'ended'); end if;
  if p_session = k.session_id or not exists (select 1 from auth.sessions s where s.id = p_session and s.user_id = k.user_id) then
    return jsonb_build_object('ok', false, 'error', 'no_sign_in');
  end if;
  insert into public.notifications (user_id, kind, category, title, body, url)
  values (k.user_id, 'new_phone', 'account', 'Signed in on a new phone',
    'On ' || to_char(v_ist, 'FMDD FMMonth, FMHH12:MI am') || ', restored from your old phone. If this wasn''t you, tap Sign out everywhere in Settings, then set a new password.',
    '/settings');
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.restore_key_done(text, uuid) from public, anon, authenticated;
grant execute on function public.restore_key_done(text, uuid) to service_role;

-- ---- The student's own -----------------------------------------------------------------

-- Called by the app just before it signs out, with that sign-in. Signing out
-- ends the key anyway; this also covers a sign-out the server never hears of.
create or replace function public.forget_restore_key()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  update public.restore_keys set ended_at = now()
   where user_id = auth.uid() and ended_at is null and session_id::text = auth.jwt() ->> 'session_id';
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'ended', n);
end $$;
revoke all on function public.forget_restore_key() from public, anon, service_role;
grant execute on function public.forget_restore_key() to authenticated;

commit;
