-- How waiting orders are booked (1 January 2027, live since 1 January 2027, 20:15).
--
-- 1. A share that moved 1.7 times or more since its last close, with no split on
--    file: its orders wait and the owner is told. 100 shares at 10.00 became 10 at
--    100.00, and a waiting sale of 100 got 10,000.00 instead of 1,000.00.
-- 2. After a bonus the last of several sales sells what is there. It was cancelled
--    for 0.000001 share, or that much stayed in the portfolio for ever.
-- 3. After a split a limit buy that is short by less than a rupee costs what it holds.
-- 4. A NAV of a day that has not come yet does not fill an order (with 2027-01-07a).
-- 5. An order for the open placed from 09:10 to 09:15 is looked up in the evening
--    too: the first trade after it. Until now it waited for the next day's opening.
-- 6. The evening check takes a day up to three TRADING days back. A file of Thursday
--    that came after a long weekend was refused.
--
-- _fill_limit_order_core, admin_eod_sweep and admin_orders_to_look_back are each put
-- together whole from their live text and put in once. After 2027-01-07a, and after
-- 2026-12-31e and 2027-01-02c. 2027-01-04f may run before or after this file.
-- Before the website. The website of today works with it: nothing it sends or reads
-- changes. Running it twice changes nothing. No row is changed.
-- Undo: supabase/undo/2027-01-07b_fills_after_splits_and_missed_days.undo.sql
begin;
set local lock_timeout = '3s';

-- Did the price of this share jump like a split since the order was placed, with
-- none on file? p_price: what the order would be booked at today. The closes of the
-- last week count too, so the order does not go through a day later. Half or double
-- is a split; 1.7 leaves room for the move of the day itself. A rights entitlement
-- (ABC-RE) is never split and has wide days of its own, so it never waits.
create or replace function public._split_not_on_file(p_symbol text, p_price numeric, p_since timestamptz)
 returns boolean
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date as d),
  n as (select e.trade_date, e.close_paise from public.nse_eod_prices e where e.symbol = p_symbol and e.close_paise > 0 order by e.trade_date desc limit 12),
  b as (select e.trade_date, e.close_paise from public.bse_eod_prices e
         where e.symbol = p_symbol and e.close_paise > 0 and not exists (select 1 from n) order by e.trade_date desc limit 12),
  c as (select * from n union all select * from b
        union all select t.d, round(p_price)::bigint from today t
         where p_price > 0 and not exists (select 1 from n where n.trade_date >= t.d) and not exists (select 1 from b where b.trade_date >= t.d)),
  s as (select c.trade_date, c.close_paise::numeric as p, lag(c.close_paise) over w as was, lag(c.trade_date) over w as was_on
          from c window w as (order by c.trade_date))
  select p_symbol !~ '-RE[0-9]*$' and exists (select 1 from s, today t
    where s.was > 0 and s.trade_date >= t.d - 7 and s.trade_date - s.was_on <= 10
      and p_since < public._share_event_open(s.trade_date)
      and (s.p / s.was > 1.7 or s.was / s.p > 1.7)
      and not exists (select 1 from public.share_events e where e.symbol = p_symbol and abs(e.ex_date - s.trade_date) <= 5));
$$;
revoke execute on function public._split_not_on_file(text, numeric, timestamptz) from public, anon, authenticated;

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public._fill_limit_order_core(uuid, bigint, boolean, bigint)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$v_nav_date < coalesce(v_nav_from, v_nav_date) then$a$,
     $a$v_nav_date < coalesce(v_nav_from, v_nav_date)
         or v_nav_date > (now() at time zone 'Asia/Kolkata')::date then   -- a day that has not come yet$a$],
    [$a$  if v_type = 'MF' and v_order_side = 'BUY' then
    v_order_qty := trunc($a$,
     $a$  -- The price jumped like a split and none is on file: the order may still be in
  -- the old number of shares. It waits, and the owner is told.
  if v_type <> 'MF' and public._split_not_on_file(v_order_symbol, coalesce(p_fill_at, v_market),
       (select o.created_at from public.limit_orders o where o.id = p_order_id)) then
    perform public._ops_notify('order-split-not-on-file:' || v_order_symbol, interval '20 hours', 'Orders wait: a share moved like a split, with none on file',
      v_order_symbol || ' at Rs ' || to_char(coalesce(p_fill_at, v_market) / 100.0, 'FM999999990.00') || '. Enter the split, or the orders go on by themselves after a week.');
    return jsonb_build_object('ok', false, 'waiting', true, 'reason', 'split_not_on_file', 'user_id', v_user_id);
  end if;
  if v_type = 'MF' and v_order_side = 'BUY' then
    v_order_qty := trunc($a$],
    [$a$    v_refund := v_reserve - v_fill_value;
$a$,
     $a$    -- A split can leave a limit buy a few paise short of what it holds
    -- (1.666667 shares at 60,000.00 are 1,00,000.02). Then it costs what it holds.
    if v_type = 'LIMIT' and v_fill_value > v_reserve and v_fill_value - v_reserve < 100
       and (select p.cash_paise from public.portfolios p where p.user_id = v_user_id) < v_fill_value - v_reserve then
      v_fill_value := v_reserve;
    end if;
    v_refund := v_reserve - v_fill_value;
$a$],
    [$a$    if v_holding_id is null or v_holding_qty < v_order_qty then
$a$,
     $a$    -- After a bonus each order is rounded for itself: two sales of 1.666667 out of
    -- 3.333333 shares. The last one sells what is there, and no dust stays.
    if v_type <> 'MF' and v_holding_qty > 0 and v_holding_qty <> v_order_qty and abs(v_holding_qty - v_order_qty) <= 0.0001 then
      v_order_qty := v_holding_qty;
      v_fill_value := round(v_order_qty * v_fill_price)::bigint;
    end if;
    if v_holding_id is null or v_holding_qty < v_order_qty then
$a$]];
begin
  if position('_split_not_on_file' in v_def) > 0 then return; end if;   -- done already
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: _fill_limit_order_core(uuid, bigint, boolean, bigint), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public.admin_eod_sweep(date)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$    return jsonb_build_object('ok', true, 'skipped', 'old_session', 'trade_date', p_trade_date);
$a$,
     $a$    -- Three trading days, not three days of the calendar: a file of Thursday that
    -- comes on the Monday after a holiday still counts.
    if p_trade_date < (now() at time zone 'Asia/Kolkata')::date - 20
       or (select count(*) from generate_series(p_trade_date + 1, (now() at time zone 'Asia/Kolkata')::date, interval '1 day') d
            where extract(isodow from d) < 6 and not exists (select 1 from public.nse_holidays h where h.day = d::date)) > 3 then
      return jsonb_build_object('ok', true, 'skipped', 'old_session', 'trade_date', p_trade_date);
    end if;
$a$],
    [$a$               case when k.rule = 'open' and e.open_paise between e.low_paise and e.high_paise then e.open_paise end
$a$,
     $a$               case when k.rule = 'open' and e.open_paise between e.low_paise and e.high_paise then e.open_paise
                    -- Placed from 09:10 to 09:15: the first trade after the opening price.
                    when k.rule = 'minute' and t.touch_paise is not null and lo.created_at < (p_trade_date + time '09:15') at time zone 'Asia/Kolkata' then
                      greatest(least(t.touch_paise, e.high_paise), e.low_paise) end
$a$]];
begin
  if position('generate_series' in v_def) > 0 then return; end if;   -- done already
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: admin_eod_sweep(date), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public.admin_orders_to_look_back(date)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$  select lo.id, lo.symbol, lo.side, lo.limit_price_paise, $a$,
     $a$  -- An order for the open has no limit. It is asked for with one that every price
  -- reaches, so the answer is the first trade after it.
  select lo.id, lo.symbol, lo.side, case when lo.order_type = 'LIMIT' then lo.limit_price_paise when lo.side = 'BUY' then 900000000000000 else 1 end, $a$],
    [$a$lo.order_type = 'LIMIT'
$a$,
     $a$(lo.order_type = 'LIMIT' or (lo.order_type = 'AMO_MARKET' and lo.created_at < (p_date + time '09:15') at time zone 'Asia/Kolkata'))
$a$]];
begin
  if position('900000000000000' in v_def) > 0 then return; end if;   -- done already
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: admin_orders_to_look_back(date), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

commit;
