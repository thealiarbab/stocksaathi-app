-- A fund without a new NAV takes no new money (28 December 2026, NOT RUN YET).
--
-- A fund that has ended or was merged into another gets no NAV any more. A buy
-- for it never filled: the 5,000.00 was held for 30 days and came back. Now the
-- server refuses it and says since when there is no NAV.
--
-- The rule: the last NAV is more than 10 days older than the newest one of the
-- whole list. It is counted from the list and not from today, so a list that
-- stops coming in closes no fund. Redeeming is not touched, waiting orders are
-- not touched, and nobody is paid anything by this file.
--
-- Two lines go into _place_limit_order_core where it stands, so this file goes
-- AFTER 2026-12-31f and any other new version of that function.
-- Order: database first, then the website. Open pages show the refusal.
-- Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-02b_no_money_into_quiet_funds.undo.sql
begin;
set local lock_timeout = '3s';

-- The day of the last NAV of a fund that takes no new money, else null.
create or replace function public._fund_quiet_since(p_symbol text)
 returns date
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select m.nav_date from public.mf_master m
   where m.symbol = p_symbol
     -- A day that has not come yet is a typing mistake in the list.
     and m.nav_date < (select max(a.nav_date) from public.mf_master a
                        where a.nav_date <= (now() at time zone 'Asia/Kolkata')::date) - 10;
$$;
revoke execute on function public._fund_quiet_since(text) from public, anon, authenticated;

do $do$
declare
  f constant regprocedure := to_regprocedure('public._place_limit_order_core(text, text, numeric, bigint, text, text, bigint, boolean)');
  d text;
begin
  if f is null or to_regprocedure('public._limit_range(text, bigint, timestamptz)') is null then
    raise exception 'STOP: 2026-12-31f has to run first. Nothing was changed.';
  end if;
  d := pg_get_functiondef(f);
  if d ~ '_fund_quiet_since' then
    raise notice 'quiet funds: already in place, nothing changed';
    return;
  end if;
  if (select count(*) from regexp_matches(d, 'if v_type = ''MF'' and p_side = ''BUY'' then\s+v_least :=', 'g')) <> 1 then
    raise exception 'STOP: _place_limit_order_core is not the version this was written for. Nothing was changed.';
  end if;
  execute regexp_replace(d, '(if v_type = ''MF'' and p_side = ''BUY'' then)(\s+)(v_least :=)',
    $new$\1\2if public._fund_quiet_since(p_symbol) is not null then raise exception 'This fund has had no new NAV since %, so it takes no new money. Nothing was placed.', to_char(public._fund_quiet_since(p_symbol), 'FMDD Mon YYYY'); end if;\2\3$new$);
end
$do$;

commit;
