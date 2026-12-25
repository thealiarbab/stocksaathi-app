-- LIVE since 25 December 2026, 14:07 (Supabase migration of the same day).
--
-- App check (Google's Play Integrity): counts only. The check itself is in
-- api/_appCheck.js and stores nothing about a student.
--
-- app_check_days: how many phones got which answer, per day and app version.
-- That is what tells whether the check may be switched from "watch" to
-- "trust": if real students' phones fail, it shows here first. It also keeps
-- us under Google's daily limit. "no_google" are phones that said they have
-- no Google services.
--
-- No account, no phone, no address in here. No policies on purpose. No DROP and
-- no DELETE. Can be run again. Undo: 2026-12-28e_app_check.undo.sql.

begin;
set local lock_timeout = '3s';

do $guard$
begin
  if to_regclass('public.app_check_days') is not null and obj_description(to_regclass('public.app_check_days'), 'pg_class') is distinct from 'app check, version 1' then
    raise exception 'STOP: public.app_check_days is there and is not from this file. Nothing was changed.';
  end if;
  if to_regclass('public.app_check_days') is null and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'app_check_count') then
    raise exception 'STOP: a function app_check_count is there already. Nothing was changed.';
  end if;
end $guard$;

create table if not exists public.app_check_days (
  day         date not null,
  verdict     text not null check (verdict in ('asked', 'good', 'not_play', 'weak_phone', 'wrong', 'no_answer', 'no_google')),
  app_version text not null default '' check (char_length(app_version) <= 40),
  n           integer not null default 0,
  primary key (day, verdict, app_version)
);
comment on table public.app_check_days is 'app check, version 1';
alter table public.app_check_days enable row level security;
revoke all on table public.app_check_days from public, anon, authenticated, service_role;
grant select on table public.app_check_days to service_role;

-- Adds one and gives the day's total for this verdict over all versions. The
-- server asks with 'asked' before it calls Google and stops at its own limit.
-- The version comes from the phone, so odd ones share one line and at most 40
-- versions get a line of their own per day.
create or replace function public.app_check_count(p_verdict text, p_app text default '')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  v_app text := case when p_app ~ '^android/[0-9]{1,3}(\.[0-9]{1,4}){1,3}$' then p_app else 'other' end;
begin
  if (select count(distinct d.app_version) from public.app_check_days d where d.day = today) >= 40
     and not exists (select 1 from public.app_check_days d where d.day = today and d.app_version = v_app) then
    v_app := 'other';
  end if;
  insert into public.app_check_days as d (day, verdict, app_version, n) values (today, p_verdict, v_app, 1)
  on conflict (day, verdict, app_version) do update set n = d.n + 1;
  return (select sum(d.n)::integer from public.app_check_days d where d.day = today and d.verdict = p_verdict);
end $$;
revoke all on function public.app_check_count(text, text) from public, anon, authenticated;
grant execute on function public.app_check_count(text, text) to service_role;

commit;
