-- Undo of 2026-12-28q_fund_nav_four_decimals.sql: the NAV in whole paise again.
begin;
do $do$
declare
  d text := pg_get_functiondef('public._fill_limit_order_core(uuid, bigint, boolean, bigint)'::regprocedure);
  n text;
begin
  if d !~ 'round\(nav \* 100, 2\), nav_date' then
    raise notice 'fund nav: not in place, nothing changed';
    return;
  end if;
  n := replace(d, 'round(nav * 100, 2), nav_date', 'round(nav * 100)::bigint, nav_date');
  n := regexp_replace(n, '\mv_market(\s+)numeric;', 'v_market\1bigint;');
  n := regexp_replace(n, '\mv_fill_price(\s+)numeric;', 'v_fill_price\1bigint;');
  n := replace(n, '''fill_price'', round(v_fill_price)::bigint,', '''fill_price'', v_fill_price,');
  execute n;
end
$do$;
commit;
