-- Orders for the open (28 December 2026, NOT RUN YET).
--
-- 1. An order that waited for the open gets the opening price of the day.
--    Until now it got the price of the moment the matcher looked: a share
--    opened at 100.00, two minutes later it stood at 100.80, and 10 shares cost
--    1,008.00 instead of 1,000.00. The matcher sends the opening price to the
--    new admin_fill_order_at_open(). A limit order that waited since before the
--    open gets it too, when it is the limit or better.
--    No opening price from the source: the order waits, and the evening check
--    books it at the exchange's own opening price (admin_eod_sweep now takes
--    orders for the open as well).
-- 2. Orders placed from 09:00 to 09:10 take part in the opening price, as they
--    do at the exchange since 7 September 2026. Until now they waited for 09:16.
-- 3. A buy for the open that costs more than the 20% held for it, with too
--    little free cash for the rest, closes at the first try. The held cash goes
--    back and the student gets a notice. Example: 10 at 100.00 hold 1,200.00, it
--    opens at 125.00 and needs 1,250.00. Until now it waited up to 30 days.
-- 4. Limit orders of shares that only BSE has get the evening check too, with
--    BSE's own opening, high and low of the day (bse_eod_prices). The minutes of
--    the day decide for orders placed after 09:10, as at NSE.
--
-- Order: database first, then the website. The website of today works with it:
-- the matcher then fills as before, only the evening check knows the new rules.
-- Open pages see no change. Running it twice changes nothing.
-- Undo: supabase/undo/2026-12-31e_orders_at_the_open.undo.sql
--
-- _fill_limit_order_core: md5 bb5d50afa57541fa8bedcacfd2ab21c3 before, d3e75254604c75c8e33e07c64a088c28 after.
-- admin_eod_sweep: md5 819414b0ef165a816c6b44e3eb0477e7 before, efd234c806136dad371057e1431387f5 after.
begin;
set local lock_timeout = '5s';

do $guard$
declare v_core text; v_sweep text;
begin
  -- Line ends are evened out first, so a copy through Windows does not matter.
  select md5(replace(prosrc, chr(13), '')) into v_core from pg_proc where oid = to_regprocedure('public._fill_limit_order_core(uuid, bigint, boolean, bigint)');
  select md5(replace(prosrc, chr(13), '')) into v_sweep from pg_proc where oid = to_regprocedure('public.admin_eod_sweep(date)');
  if v_core is null or v_core not in ('bb5d50afa57541fa8bedcacfd2ab21c3', '39c94d35ea3561caa72580c1d22c533a', 'd3e75254604c75c8e33e07c64a088c28') then
    raise exception 'STOP: _fill_limit_order_core is a version nobody has compared (%). Nothing was changed.', v_core;
  end if;
  if v_sweep is null or v_sweep not in ('819414b0ef165a816c6b44e3eb0477e7', 'efd234c806136dad371057e1431387f5') then
    raise exception 'STOP: admin_eod_sweep is a version nobody has compared (%). Nothing was changed.', v_sweep;
  end if;
  if exists (select 1 from pg_proc where oid = any (array[to_regprocedure('public.admin_orders_to_look_back(date)'), to_regprocedure('public._notify_order_filled()')])
              and md5(replace(prosrc, chr(13), '')) not in ('742f34ef2a8d24bf41c7e4cf72935bf0', '9475f9c827de92916a5fac3e657b2f7f', '31b480639ac8cfce4c2d552efc0035ac', 'cd44c5e03fc6eb66d1af34511ecd8c87')) then
    raise exception 'STOP: admin_orders_to_look_back or _notify_order_filled is a version nobody has compared. Nothing was changed.';
  end if;
end
$guard$;

-- The part that books a fill. Two changes: an order for the open may be booked
-- at a given price, and one that costs too much closes (look for opened_too_high).
create or replace function public._fill_limit_order_core(
  p_order_id      uuid,
  p_market_paise  bigint,   -- not read, the price comes from quote_cache
  p_enforce_limit boolean default true,
  p_fill_at       bigint default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_user_id       uuid;
  v_order_symbol  text;
  v_order_side    text;
  v_order_qty     numeric(18,6);
  v_limit_price   bigint;
  v_reserve       bigint;
  v_status        text;
  v_type          text;
  v_nav_from      date;
  v_nav_date      date;
  v_market        bigint;
  v_fill_price    bigint;
  v_fill_value    bigint;
  v_refund        bigint := 0;
  v_holding_id    uuid;
  v_holding_qty   numeric(18,6);
  v_holding_avg   bigint;
  v_new_qty       numeric(18,6);
  v_new_avg       bigint;
  v_txn_id        uuid;
  v_not_live      text;
begin
  select user_id, symbol, side, qty, limit_price_paise, reserved_cash, status, order_type, nav_from_date
    into v_user_id, v_order_symbol, v_order_side, v_order_qty,
         v_limit_price, v_reserve, v_status, v_type, v_nav_from
    from public.limit_orders
    where id = p_order_id
    for update;
  if not found then raise exception 'order not found'; end if;
  if v_status <> 'pending' then raise exception 'already %', v_status; end if;

  if v_type = 'MF' or v_order_symbol like 'MF\_%' then
    v_type := 'MF';
    select round(nav * 100)::bigint, nav_date into v_market, v_nav_date
      from public.mf_master
     where symbol = v_order_symbol and nav is not null and nav > 0;
  else
    select price_paise into v_market from public.quote_cache where symbol = v_order_symbol;
  end if;

  if v_market is null or v_market <= 0 then
    raise exception 'no price available for %, cannot fill', v_order_symbol;
  end if;

  if p_enforce_limit then
    if v_type = 'MF' then
      if v_nav_date is null or v_nav_date < coalesce(v_nav_from, v_nav_date) then
        raise exception 'nav not yet published for % (need % or later, have %)',
          v_order_symbol, v_nav_from, v_nav_date;
      end if;
    else
      v_not_live := public._quote_not_live_reason(v_order_symbol);
      if v_not_live is not null then
        raise exception 'no fresh price for % (%)', v_order_symbol, v_not_live;
      end if;
      if v_type = 'LIMIT' then
        if v_order_side = 'BUY' and v_market > v_limit_price then
          raise exception 'market has not crossed limit (buy)';
        end if;
        if v_order_side = 'SELL' and v_market < v_limit_price then
          raise exception 'market has not crossed limit (sell)';
        end if;
      end if;
    end if;
  end if;

  if v_type in ('MF', 'AMO_MARKET') then
    v_fill_price := v_market;
  elsif v_order_side = 'BUY' then
    v_fill_price := least(v_limit_price, v_market);
  else
    v_fill_price := greatest(v_limit_price, v_market);
  end if;
  if p_fill_at is not null and not p_enforce_limit and v_type in ('LIMIT', 'AMO_MARKET') then
    v_fill_price := p_fill_at;
  end if;
  if v_type = 'MF' and v_order_side = 'BUY' then
    v_order_qty := trunc(v_reserve::numeric / v_fill_price, 4);
    if v_order_qty <= 0 then raise exception 'amount too small for one unit fraction'; end if;
  end if;
  v_fill_value := round(v_order_qty * v_fill_price)::bigint;

  perform 1 from public.portfolios where user_id = v_user_id for update;

  if v_order_side = 'BUY' then
    v_refund := v_reserve - v_fill_value;
    if v_refund > 0 then
      update public.portfolios set cash_paise = cash_paise + v_refund, updated_at = now()
        where user_id = v_user_id;
    elsif v_refund < 0 then
      update public.portfolios set cash_paise = cash_paise + v_refund, updated_at = now()
        where user_id = v_user_id and cash_paise >= -v_refund;
      if not found then
        if v_type <> 'AMO_MARKET' then raise exception 'reservation underflow'; end if;
        -- An order for the open whose price jumped past the 20% held for it.
        -- The next look would find the same, so it closes at the first try,
        -- the held cash goes back and the student is told why.
        update public.limit_orders
           set status = 'cancelled', cancelled_at = now(), cancel_reason = 'opened_too_high'
         where id = p_order_id;
        update public.portfolios set cash_paise = cash_paise + v_reserve, updated_at = now()
          where user_id = v_user_id;
        insert into public.user_notices (user_id, kind, title, body, payload)
          values (v_user_id, 'order_cancelled', 'Your buy at the open was cancelled',
                  format('%s cost ₹%s a share when the market opened. %s of them need ₹%s. ₹%s was set aside and your cash did not cover the rest, so nothing was bought. The ₹%s is back in your cash.',
                         v_order_symbol, to_char(v_fill_price / 100.0, 'FM99,99,99,99,990.00'), trim_scale(v_order_qty),
                         to_char(v_fill_value / 100.0, 'FM99,99,99,99,990.00'), to_char(v_reserve / 100.0, 'FM99,99,99,99,990.00'),
                         to_char(v_reserve / 100.0, 'FM99,99,99,99,990.00')),
                  jsonb_build_object('order_id', p_order_id, 'symbol', v_order_symbol, 'qty', v_order_qty,
                                     'price_paise', v_fill_price, 'needed_paise', v_fill_value, 'held_paise', v_reserve));
        return jsonb_build_object('ok', false, 'cancelled', true, 'reason', 'opened_too_high', 'user_id', v_user_id);
      end if;
    end if;

    select id, qty, avg_cost_paise
      into v_holding_id, v_holding_qty, v_holding_avg
      from public.holdings
      where user_id = v_user_id and symbol = v_order_symbol
      for update;
    if v_holding_id is not null then
      v_new_qty := v_holding_qty + v_order_qty;
      v_new_avg := round(((v_holding_avg::numeric * v_holding_qty) + v_fill_value) / v_new_qty)::bigint;
      update public.holdings set qty = v_new_qty, avg_cost_paise = v_new_avg, updated_at = now()
        where id = v_holding_id;
    else
      insert into public.holdings (user_id, symbol, qty, avg_cost_paise)
        values (v_user_id, v_order_symbol, v_order_qty, v_fill_price);
    end if;
  else
    select id, qty into v_holding_id, v_holding_qty
      from public.holdings
      where user_id = v_user_id and symbol = v_order_symbol
      for update;
    if v_holding_id is null or v_holding_qty < v_order_qty then
      update public.limit_orders
         set status = 'cancelled', cancelled_at = now(), cancel_reason = 'no_longer_held'
       where id = p_order_id;
      insert into public.user_notices (user_id, kind, title, body, payload)
        values (v_user_id, 'order_cancelled', 'Queued sell cancelled',
                format('Your queued sell of %s %s was cancelled because you now hold %s.',
                       trim_scale(v_order_qty), v_order_symbol, trim_scale(coalesce(v_holding_qty, 0))),
                jsonb_build_object('order_id', p_order_id, 'symbol', v_order_symbol,
                                   'qty', v_order_qty, 'held', coalesce(v_holding_qty, 0)));
      return jsonb_build_object('ok', false, 'cancelled', true, 'reason', 'no_longer_held',
                                'user_id', v_user_id);
    end if;
    v_new_qty := v_holding_qty - v_order_qty;
    if v_new_qty <= 1e-9 then
      delete from public.holdings where id = v_holding_id;
    else
      update public.holdings set qty = v_new_qty, updated_at = now() where id = v_holding_id;
    end if;
    update public.portfolios set cash_paise = cash_paise + v_fill_value, updated_at = now()
      where user_id = v_user_id;
  end if;

  -- Mark filled before inserting the transaction so its AFTER INSERT snapshot
  -- excludes this order's already-consumed reservation. This is atomic: if any
  -- later statement fails, the status change, notification, cash, and holdings roll back.
  update public.limit_orders
     set status = 'filled',
         filled_at = now(),
         filled_price_paise = v_fill_price,
         qty = v_order_qty
   where id = p_order_id;

  insert into public.transactions (user_id, symbol, side, qty, price_paise, value_paise, bias_flags, idempotency_key)
    values (v_user_id, v_order_symbol, v_order_side, v_order_qty, v_fill_price, v_fill_value,
            jsonb_build_array(jsonb_build_object('bias','limit_order_filled','order_id',p_order_id,'order_type',v_type)),
            'limit_' || p_order_id::text)
    returning id into v_txn_id;

  update public.limit_orders
     set filled_txn_id = v_txn_id
   where id = p_order_id;

  return jsonb_build_object('ok', true, 'fill_price', v_fill_price, 'qty', v_order_qty,
                            'order_type', v_type, 'txn_id', v_txn_id, 'user_id', v_user_id);
end;
$function$;
revoke execute on function public._fill_limit_order_core(uuid, bigint, boolean, bigint) from public, anon, authenticated;
grant execute on function public._fill_limit_order_core(uuid, bigint, boolean, bigint) to service_role;

-- One order that waited since before 09:10, at the opening price of today.
create or replace function public.admin_fill_order_at_open(p_order_id uuid, p_open_paise bigint)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_symbol  text;
  v_side    text;
  v_type    text;
  v_status  text;
  v_limit   bigint;
  v_created timestamptz;
  v_now     bigint;
  v_why     text;
  v_day     date := (now() at time zone 'Asia/Kolkata')::date;
  r         jsonb;
begin
  select symbol, side, order_type, status, limit_price_paise, created_at
    into v_symbol, v_side, v_type, v_status, v_limit, v_created
    from public.limit_orders where id = p_order_id for update;
  if not found then raise exception 'order not found'; end if;
  if v_status <> 'pending' then raise exception 'already %', v_status; end if;
  if v_type not in ('AMO_MARKET', 'LIMIT') or v_symbol like 'MF\_%'
     or v_created >= (v_day + time '09:10') at time zone 'Asia/Kolkata' then
    raise exception 'this order did not wait for the open';
  end if;
  v_why := public._quote_not_live_reason(v_symbol);
  if v_why is not null then raise exception 'no fresh price for % (%)', v_symbol, v_why; end if;
  select price_paise into v_now from public.quote_cache where symbol = v_symbol;
  -- A share does not halve or double within a day. Then one of the two numbers
  -- is wrong, and the evening check takes the exchange's own opening price.
  if p_open_paise is null or p_open_paise <= 0 or p_open_paise * 2 < v_now or p_open_paise > v_now * 2 then
    raise exception 'no fresh price for % (no opening price yet)', v_symbol;
  end if;
  if v_type = 'LIMIT' and ((v_side = 'BUY' and p_open_paise > v_limit) or (v_side = 'SELL' and p_open_paise < v_limit)) then
    raise exception 'market has not crossed limit (open)';
  end if;
  r := public._fill_limit_order_core(p_order_id, p_open_paise, false, p_open_paise);
  if (r->>'ok')::boolean then
    update public.transactions
       set bias_flags = bias_flags || jsonb_build_array(jsonb_build_object('via', 'opening_price', 'session', v_day))
     where id = (r->>'txn_id')::uuid;
  end if;
  return r;
end;
$function$;
revoke execute on function public.admin_fill_order_at_open(uuid, bigint) from public, anon, authenticated;
grant execute on function public.admin_fill_order_at_open(uuid, bigint) to service_role;

create or replace function public.admin_eod_sweep(p_trade_date date)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  o record;
  r jsonb;
  n_filled int := 0;
  n_failed int := 0;
  -- Until 09:10 an order still takes part in finding the opening price.
  v_open  timestamptz := (p_trade_date + time '09:10') at time zone 'Asia/Kolkata';
  v_close timestamptz := (p_trade_date + time '15:30') at time zone 'Asia/Kolkata';
begin
  if p_trade_date < (now() at time zone 'Asia/Kolkata')::date - 3 then
    return jsonb_build_object('ok', true, 'skipped', 'old_session', 'trade_date', p_trade_date);
  end if;
  for o in
    -- Placed during the day and no minute prices known: no rule, the order waits for the next session.
    select lo.id, lo.limit_price_paise, k.rule, f.fill_paise, case when k.rule = 'minute' then t.touch_at end as touch_at
      from public.limit_orders lo
      -- NSE's own list of the day. A share NSE does not have: BSE's.
      join lateral (
        select n.open_paise, n.high_paise, n.low_paise from public.nse_eod_prices n
         where n.symbol = lo.symbol and n.trade_date = p_trade_date
        union all
        select b.open_paise, b.high_paise, b.low_paise from public.bse_eod_prices b
         where b.symbol = lo.symbol and b.trade_date = p_trade_date
           and not exists (select 1 from public.nse_eod_prices n where n.symbol = lo.symbol)) e on true
      left join public.limit_order_touches t on t.order_id = lo.id and t.trade_date = p_trade_date
      cross join lateral (select case
             when lo.created_at < v_open then 'open'     -- waited since before the open: the whole day counts
             when t.minute_data then 'minute'            -- placed during the day, minute prices are known
           end as rule) k
      cross join lateral (select case
             -- An order for the open: the opening price, and nothing else.
             when lo.order_type = 'AMO_MARKET' then
               case when k.rule = 'open' and e.open_paise between e.low_paise and e.high_paise then e.open_paise end
             -- The day opened at the limit or better: that price. Else the limit, when the day came to it.
             when k.rule = 'open' and lo.side = 'BUY' then
               least(lo.limit_price_paise, case when e.open_paise between e.low_paise and e.high_paise then e.open_paise else e.high_paise end)
             when k.rule = 'open' then
               greatest(lo.limit_price_paise, case when e.open_paise between e.low_paise and e.high_paise then e.open_paise else e.low_paise end)
             -- No touch after the order: null, the order waits. Never outside the exchange's own range.
             when k.rule = 'minute' and t.touch_paise is not null then
               greatest(least(t.touch_paise, e.high_paise), e.low_paise)
           end as fill_paise) f
     where lo.status = 'pending' and lo.order_type in ('LIMIT', 'AMO_MARKET')
       and lo.created_at < v_close
       and e.low_paise > 0 and e.high_paise > 0
       and (lo.order_type = 'AMO_MARKET'
         or (lo.side = 'BUY'  and e.low_paise  <= lo.limit_price_paise)
         or (lo.side = 'SELL' and e.high_paise >= lo.limit_price_paise))
       and f.fill_paise is not null
       -- Turned into the new share size by a later split or bonus: this day's prices are in the old one.
       and not exists (select 1 from public.share_event_log l
                        where l.kind = 'order' and l.row_id = lo.id and l.ex_date > p_trade_date)
     order by lo.created_at
  loop
    begin
      r := public._fill_limit_order_core(o.id, o.limit_price_paise, false, o.fill_paise);
      if (r->>'ok')::boolean then
        n_filled := n_filled + 1;
        update public.transactions
           set bias_flags = bias_flags || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
                 'via', 'eod_sweep', 'session', p_trade_date, 'rule', o.rule, 'touch_at', o.touch_at)))
         where id = (r->>'txn_id')::uuid;
      end if;
    exception when others then
      n_failed := n_failed + 1;
      raise warning 'eod sweep: order % failed: %', o.id, SQLERRM;
    end;
  end loop;
  return jsonb_build_object('ok', true, 'trade_date', p_trade_date, 'filled', n_filled, 'failed', n_failed);
end;
$function$;
revoke execute on function public.admin_eod_sweep(date) from public, anon, authenticated;
grant execute on function public.admin_eod_sweep(date) to service_role;

-- Orders placed from 09:10 to the close of that day and not looked at yet.
create or replace function public.admin_orders_to_look_back(p_date date)
 returns table (order_id uuid, symbol text, side text, limit_paise bigint, created_ms bigint)
 language sql stable security definer set search_path to 'public'
as $function$
  select lo.id, lo.symbol, lo.side, lo.limit_price_paise, floor(extract(epoch from lo.created_at) * 1000)::bigint
    from public.limit_orders lo
   where lo.status = 'pending' and lo.order_type = 'LIMIT'
     and lo.created_at >= (p_date + time '09:10') at time zone 'Asia/Kolkata'
     and lo.created_at <  (p_date + time '15:30') at time zone 'Asia/Kolkata'
     and not exists (select 1 from public.limit_order_touches t where t.order_id = lo.id and t.trade_date = p_date)
   order by lo.created_at;
$function$;
revoke execute on function public.admin_orders_to_look_back(date) from public, anon, authenticated;
grant execute on function public.admin_orders_to_look_back(date) to service_role;

create or replace function public._notify_order_filled() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.status = 'filled' and old.status is distinct from 'filled' and new.order_type <> 'MF' then
    insert into public.notifications (user_id, kind, category, title, body, url, payload)
    values (new.user_id, 'order_filled', 'orders',
      _order_label(new.side, new.qty, new.symbol, new.order_type) || ' filled',
      'At ₹' || to_char(coalesce(new.filled_price_paise, new.limit_price_paise) / 100.0, 'FM99,99,99,99,990.00')
        || case when new.order_type = 'AMO_MARKET' then ', for your order at the open.' else '.' end,
      '/stocks/' || new.symbol,
      jsonb_build_object('order_id', new.id, 'symbol', new.symbol, 'side', new.side));
  end if;
  return new;
end;
$$;
revoke execute on function public._notify_order_filled() from public, anon, authenticated;

commit;
