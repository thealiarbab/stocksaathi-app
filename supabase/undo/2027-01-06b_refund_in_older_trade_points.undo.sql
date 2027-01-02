-- Undo of 2027-01-06b: takes out what it added and the marks it set. A refund taken
-- after that file was put into these points by _price_refund_days; that part stays.
-- Running it twice changes nothing.
begin;
set local lock_timeout = '3s';
do $do$
begin
  if to_regclass('public.trade_points_marked') is null then
    raise notice 'trade points at market prices: not in place, nothing changed';
    return;
  end if;
  lock table public.price_refunds in share row exclusive mode;
  update public.portfolio_history ph
     set cash_paise = ph.cash_paise - k.added_paise, total_value_paise = ph.total_value_paise - k.added_paise, at_prices = null
    from public.trade_points_marked k
   where k.point_id = ph.id;
  drop table public.trade_points_marked;
end
$do$;
commit;
