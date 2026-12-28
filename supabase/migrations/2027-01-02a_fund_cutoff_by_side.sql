-- Until when a fund order counts for the same day (28 December 2026, NOT RUN YET).
--
-- 1. Buying a money market fund closes at 15:00, not at 13:30. 13:30 is for
--    liquid and overnight funds only. 50,000.00 at 14:00 got the NAV of the next day.
-- 2. Redeeming has its own times: 15:00 for every fund, 19:00 for an overnight
--    fund. Until now a redemption of a liquid fund at 14:00 was paid a day late.
--
-- _mf_nav_from_date() gets the side of the order. The version without a side
-- stays and answers for a buy. In _place_limit_order_core one line changes,
-- where it stands, so this file goes AFTER 2026-12-31f and any other new
-- version of that function. Orders that wait already keep their day.
--
-- Order: database first, then the website: its page names the new times. Open
-- pages keep working, they show the day the server answers with.
-- Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-02a_fund_cutoff_by_side.undo.sql
begin;
set local lock_timeout = '3s';

create or replace function public._mf_nav_from_date(p_symbol text, p_ts timestamptz, p_side text)
 returns date
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select (p_ts at time zone 'Asia/Kolkata')::date
         + case when (p_ts at time zone 'Asia/Kolkata')::time >= case
             when p_side = 'SELL' then case when f.overnight then time '19:00' else time '15:00' end
             when f.overnight or f.liquid then time '13:30'
             else time '15:00' end
           then 1 else 0 end
    from (select coalesce(bool_or(m.category ilike '%overnight%'), false) as overnight,
                 coalesce(bool_or(m.category ilike '%liquid%'), false) as liquid
            from public.mf_master m where m.symbol = p_symbol) f;
$$;
revoke execute on function public._mf_nav_from_date(text, timestamptz, text) from public, anon, authenticated;

create or replace function public._mf_nav_from_date(p_symbol text, p_ts timestamptz)
 returns date
 language sql
 stable
 security definer
 set search_path to 'public'
as $$ select public._mf_nav_from_date(p_symbol, p_ts, 'BUY') $$;
revoke execute on function public._mf_nav_from_date(text, timestamptz) from public, anon, authenticated;

do $do$
declare
  f constant regprocedure := to_regprocedure('public._place_limit_order_core(text, text, numeric, bigint, text, text, bigint, boolean)');
  d text;
begin
  if f is null or to_regprocedure('public._limit_range(text, bigint, timestamptz)') is null then
    raise exception 'STOP: 2026-12-31f has to run first. Nothing was changed.';
  end if;
  d := pg_get_functiondef(f);
  if d ~ '_mf_nav_from_date\(p_symbol, now\(\), p_side\)' then
    raise notice 'fund cut-off: already in place, nothing changed';
    return;
  end if;
  if (select count(*) from regexp_matches(d, '_mf_nav_from_date\(p_symbol, now\(\)\)', 'g')) <> 1 then
    raise exception 'STOP: _place_limit_order_core is not the version this was written for. Nothing was changed.';
  end if;
  execute replace(d, '_mf_nav_from_date(p_symbol, now())', '_mf_nav_from_date(p_symbol, now(), p_side)');
end
$do$;

commit;
