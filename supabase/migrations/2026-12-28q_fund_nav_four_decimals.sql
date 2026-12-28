-- Fund orders are worked out with the NAV's four decimals (28 December 2026, NOT RUN YET).
--
-- The NAV was cut to whole paise before the units were counted. 10,000.00 at a
-- NAV of 11.2349 gave 890.4719 units (at 11.23); right is 890.0835. A sale of
-- 1,000 units paid 11,230.00 instead of 11,234.90.
--
-- Only three places in _fill_limit_order_core change: the two prices in it may
-- have decimals now, and the NAV is read with four. Shares are quoted in whole
-- paise, so nothing changes for them. price_paise of the trade and the average
-- of the holding stay whole paise; value_paise of the trade is exact.
--
-- The text is changed where it stands, whatever else has changed in the
-- function since, so this file goes AFTER any other new version of it. It stops
-- when it does not find the three places. Run twice it changes nothing.
--
-- Order: the website first (its pages show the value with four decimals), then
-- this. Old open pages keep working.
-- Undo: supabase/undo/2026-12-28q_fund_nav_four_decimals.undo.sql

begin;
set local lock_timeout = '3s';

do $do$
declare
  f constant regprocedure := 'public._fill_limit_order_core(uuid, bigint, boolean, bigint)'::regprocedure;
  d text := pg_get_functiondef(f);
  n text;
begin
  if d ~ 'round\(nav \* 100, 2\), nav_date' then
    raise notice 'fund nav: already in place, nothing changed';
    return;
  end if;
  if (select count(*) from regexp_matches(d, 'round\(nav \* 100\)::bigint, nav_date', 'gi')) <> 1
     or (select count(*) from regexp_matches(d, '\mv_market\s+bigint;', 'gi')) <> 1
     or (select count(*) from regexp_matches(d, '\mv_fill_price\s+bigint;', 'gi')) <> 1
     or (select count(*) from regexp_matches(d, '''fill_price'', v_fill_price,', 'gi')) <> 1 then
    raise exception 'STOP: _fill_limit_order_core is not the version this was written for. Nothing was changed.';
  end if;
  n := regexp_replace(d, 'round\(nav \* 100\)::bigint, nav_date', 'round(nav * 100, 2), nav_date', 'i');
  n := regexp_replace(n, '\mv_market(\s+)bigint;', 'v_market\1numeric;', 'i');
  n := regexp_replace(n, '\mv_fill_price(\s+)bigint;', 'v_fill_price\1numeric;', 'i');
  n := regexp_replace(n, '''fill_price'', v_fill_price,', '''fill_price'', round(v_fill_price)::bigint,', 'i');
  execute n;
end
$do$;

commit;
