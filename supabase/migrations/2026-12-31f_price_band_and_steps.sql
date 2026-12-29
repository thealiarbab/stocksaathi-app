-- Price band and price steps of each share (28 December 2026, NOT RUN YET).
--
-- 1. A limit order may lie as far from the last close as the exchange allows
--    for that share. Until now it was 20% for every share. A share at 100.00
--    with a band of 5%: we took a limit of 88.00, NSE refuses under 95.00.
--    790 of our shares have a band of 2, 5 or 10%.
-- 2. A limit is rounded to the price step of the share: a buy down, a sale up,
--    so nobody pays more or gets less than he typed. Above 10,000.00 NSE takes
--    whole rupees: 12,710.37 becomes 12,710.00.
--
-- The numbers come each evening from NSE's sec_list.csv (band) and from the
-- close of the last trading day of the month before (step):
-- scripts/sync_trade_rules.py -> admin_ingest_trade_rules(). A share without a
-- row, or with one older than 10 days, keeps 20% of the last price and the
-- small steps. NSE sets no band for shares with futures; they keep 20% too.
--
-- Needs 2026-12-30a. Order: database first, then the website, then the evening
-- job once by hand. Open pages keep working: they send the price as typed, it
-- is rounded here, and a refusal says the range. Waiting orders stay as they are.
-- Running it twice changes nothing.
-- Undo: supabase/undo/2026-12-31f_price_band_and_steps.undo.sql
--
-- _place_limit_order_core: md5 02f41fa6ebff9d71471f06d58138908e before, 32eabd33c3d9576c6d34e0b515befa4e after.
begin;
set local lock_timeout = '5s';

do $guard$
declare v_core text;
begin
  select md5(replace(prosrc, chr(13), '')) into v_core from pg_proc
   where oid = to_regprocedure('public._place_limit_order_core(text, text, numeric, bigint, text, text, bigint, boolean)');
  if v_core is null or v_core not in ('02f41fa6ebff9d71471f06d58138908e', '32eabd33c3d9576c6d34e0b515befa4e') then
    raise exception 'STOP: _place_limit_order_core is a version nobody has compared (%). It comes with 2026-12-30a. Nothing was changed.', v_core;
  end if;
end
$guard$;

create table if not exists public.trade_rules (
  symbol     text primary key,
  band_pct   numeric check (band_pct > 0 and band_pct <= 100),            -- null: the exchange sets none
  step_paise int check (step_paise in (1, 5, 10, 50, 100, 500)),          -- null: not known
  loaded_on  date not null default (now() at time zone 'Asia/Kolkata')::date
);
alter table public.trade_rules enable row level security;
revoke all on table public.trade_rules from public, anon, authenticated;
grant select, insert, update, delete on table public.trade_rules to service_role;

-- The range a limit of this share may have now. p_ref: the last price.
-- low is rounded up and high down, both are prices the exchange takes.
create or replace function public._limit_range(p_symbol text, p_ref bigint, p_now timestamptz default now())
returns table (ref_paise bigint, low_paise bigint, high_paise bigint, step_paise int, band_pct numeric, of_close boolean)
language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  v_day   date := (p_now at time zone 'Asia/Kolkata')::date;
  v_time  time := (p_now at time zone 'Asia/Kolkata')::time;
  v_rule  public.trade_rules;
  v_prev  bigint;
  v_today boolean;
begin
  select * into v_rule from public.trade_rules t where t.symbol = p_symbol and t.loaded_on >= v_day - 10;
  ref_paise := p_ref;
  band_pct := 20;
  of_close := false;
  if v_rule.band_pct is not null then
    -- The band counts from the last close. While a session runs that is the
    -- close of the day before; afterwards the last price is the close.
    select q.prev_close_paise, (to_timestamp(q.ts_ms / 1000.0) at time zone 'Asia/Kolkata')::date = v_day
      into v_prev, v_today from public.quote_cache q where q.symbol = p_symbol;
    if not (coalesce(v_today, false) and v_time < '15:30') then v_prev := p_ref; end if;
    -- A price outside its own band: one of the two is wrong, so the old rule counts.
    if v_prev > 0 and abs(p_ref - v_prev) <= v_prev * v_rule.band_pct / 100.0 + 5 then
      ref_paise := v_prev;
      band_pct := v_rule.band_pct;
      of_close := true;
    end if;
  end if;
  step_paise := coalesce(v_rule.step_paise, case when ref_paise < 25000 then 1 else 5 end);
  low_paise := ceil(ref_paise * (1 - band_pct / 100.0) / step_paise)::bigint * step_paise;
  high_paise := floor(ref_paise * (1 + band_pct / 100.0) / step_paise)::bigint * step_paise;
  low_paise := greatest(low_paise, step_paise);
  if high_paise < low_paise then low_paise := ref_paise; high_paise := ref_paise; end if;
  return next;
end;
$function$;
revoke execute on function public._limit_range(text, bigint, timestamptz) from public, anon, authenticated;

-- A buy never above, a sale never below the price that was typed.
create or replace function public._limit_to_step(p_side text, p_paise bigint, p_step int)
returns bigint language sql immutable set search_path to 'public'
as $$ select greatest(p_step, (case when p_side = 'BUY' then floor(p_paise::numeric / p_step) else ceil(p_paise::numeric / p_step) end)::bigint * p_step) $$;
revoke execute on function public._limit_to_step(text, bigint, int) from public, anon, authenticated;

-- For the stock page: the same range before the order is sent.
create or replace function public.limit_range(p_symbol text)
returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_ref bigint; r record;
begin
  if auth.uid() is null or p_symbol is null or p_symbol like 'MF\_%' then return null; end if;
  select price_paise into v_ref from public.quote_cache where symbol = p_symbol and price_paise > 0;
  if v_ref is null then
    select close_paise into v_ref from public.nse_eod_prices where symbol = p_symbol and close_paise > 0 order by trade_date desc limit 1;
  end if;
  if v_ref is null then
    select close_paise into v_ref from public.bse_eod_prices where symbol = p_symbol and close_paise > 0 order by trade_date desc limit 1;
  end if;
  if v_ref is null then return null; end if;
  select * into r from public._limit_range(p_symbol, v_ref);
  return jsonb_build_object('low', r.low_paise, 'high', r.high_paise, 'step', r.step_paise, 'pct', r.band_pct, 'of_close', r.of_close);
end;
$function$;
revoke execute on function public.limit_range(text) from public, anon;
grant execute on function public.limit_range(text) to authenticated;

-- The evening list: [[symbol, band in percent or null, step in paise or null], ...]
create or replace function public.admin_ingest_trade_rules(p jsonb)
returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare v_rows int; v_narrow int; v_steps int; v_gone int;
begin
  select count(distinct x->>0), count(*) filter (where (x->>1)::numeric < 20), count(*) filter (where x->>2 is not null)
    into v_rows, v_narrow, v_steps from jsonb_array_elements(p) x;
  -- NSE lists about 3,600 shares and funds. A list that was cut off changes nothing.
  if v_rows < 2000 or v_narrow < 100 or v_steps < 1500 then
    raise exception 'the list looks cut off: % shares, % with a narrow band, % with a step', v_rows, v_narrow, v_steps;
  end if;
  insert into public.trade_rules (symbol, band_pct, step_paise)
  select distinct on (x->>0) x->>0, (x->>1)::numeric, (x->>2)::int from jsonb_array_elements(p) x where x->>0 <> ''
  on conflict (symbol) do update set band_pct = excluded.band_pct, step_paise = excluded.step_paise, loaded_on = excluded.loaded_on;
  delete from public.trade_rules where loaded_on < (now() at time zone 'Asia/Kolkata')::date - 30;
  get diagnostics v_gone = row_count;
  return jsonb_build_object('ok', true, 'rules', v_rows, 'narrow', v_narrow, 'removed', v_gone);
end;
$function$;
revoke execute on function public.admin_ingest_trade_rules(jsonb) from public, anon, authenticated;
grant execute on function public.admin_ingest_trade_rules(jsonb) to service_role;

-- Placing an order: the text of 2026-12-30a, with the range and the step.
create or replace function public._place_limit_order_core(
  p_symbol text, p_side text, p_qty numeric, p_limit_price_paise bigint, p_order_type text,
  p_idempotency_key text, p_amount_paise bigint, p_sell_all boolean
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_user_id      uuid := auth.uid();
  v_type         text := upper(coalesce(p_order_type, 'LIMIT'));
  v_by_amount    boolean := p_amount_paise is not null;
  v_sell_all     boolean := coalesce(p_sell_all, false);
  v_old          public.limit_orders;
  v_qty          numeric := p_qty;
  v_reserve      bigint;
  v_least        bigint;
  v_slack        bigint;
  v_nav_from     date;
  v_holding_qty  numeric(18,6);
  v_committed    numeric(18,6);
  v_order_id     uuid;
  v_ref          bigint;
  v_limit        bigint := p_limit_price_paise;
  v_most         integer;
  v_range        record;
begin
  if v_user_id is null then raise exception 'not logged in'; end if;
  if coalesce(p_side, '') not in ('BUY','SELL') then raise exception 'invalid side'; end if;
  if v_by_amount then
    if p_amount_paise <= 0 then raise exception 'qty and price must be positive'; end if;
  elsif not v_sell_all then
    if coalesce(p_qty, 0) <= 0 or coalesce(p_limit_price_paise, 0) <= 0 then raise exception 'qty and price must be positive'; end if;
  end if;
  if p_symbol like 'MF\_%' then v_type := 'MF';
  elsif v_type not in ('LIMIT', 'AMO_MARKET') then raise exception 'invalid order type';
  end if;
  if v_by_amount and not (v_type = 'MF' and p_side = 'BUY') then
    raise exception 'an amount is only for buying a fund';
  end if;
  if v_sell_all and not (v_type = 'MF' and p_side = 'SELL') then
    raise exception 'sell all is only for redeeming a fund';
  end if;

  -- One order at a time for each account. Two copies of one request that
  -- arrive together queue here; the second then finds the first below.
  perform 1 from public.portfolios where user_id = v_user_id for update;

  if p_idempotency_key is not null then
    select * into v_old from public.limit_orders
     where user_id = v_user_id and idempotency_key = p_idempotency_key;
    if found then
      -- qty of a fund buy is rewritten when it fills, so it is not compared. A
      -- share split rewrites qty and limit of a waiting order (2026-12-24b).
      if v_old.symbol is distinct from p_symbol or v_old.side <> p_side or v_old.order_type <> v_type
         or (v_by_amount and v_old.reserved_cash <> p_amount_paise)
         or (((not v_by_amount and not v_sell_all and not (v_type = 'MF' and p_side = 'BUY') and v_old.qty <> round(p_qty, 6))
              -- The price may have been rounded, by a step that is another one by now.
              or (v_type = 'LIMIT' and v_old.limit_price_paise is distinct from p_limit_price_paise
                  and not exists (select 1 from unnest(array[1, 5, 10, 50, 100, 500]) s where v_old.limit_price_paise = public._limit_to_step(p_side, p_limit_price_paise, s))))
             and not exists (select 1 from public.share_event_log e where e.kind = 'order' and e.row_id = v_old.id)) then
        raise exception 'This key belongs to another order. Nothing was placed.';
      end if;
      return jsonb_build_object('ok', true, 'idempotent', true, 'order_id', v_old.id,
        'order_type', v_old.order_type, 'status', v_old.status, 'qty', v_old.qty,
        'reserved_paise', v_old.reserved_cash, 'nav_from_date', v_old.nav_from_date,
        'limit_price_paise', v_old.limit_price_paise);
    end if;
  end if;

  -- After the key: a repeat of the 200th order still gets its answer.
  v_most := public._most_waiting_orders();
  if v_most is not null
     and (select count(*) from public.limit_orders where user_id = v_user_id and status = 'pending') >= v_most then
    raise exception 'You already have % orders waiting. Cancel one first.', v_most;
  end if;

  if v_type = 'MF' then
    select round(nav * 100)::bigint into v_ref from public.mf_master where symbol = p_symbol and nav > 0;
    if v_ref is null or (v_ref <= 0 and (v_by_amount or v_sell_all)) then
      raise exception 'no live price for % yet, so it cannot be traded right now', p_symbol;
    end if;
  else
    select price_paise into v_ref from public.quote_cache where symbol = p_symbol and price_paise > 0;
    if v_ref is null then
      select close_paise into v_ref from public.nse_eod_prices
       where symbol = p_symbol and close_paise > 0 order by trade_date desc limit 1;
    end if;
    if v_ref is null then
      select close_paise into v_ref from public.bse_eod_prices
       where symbol = p_symbol and close_paise > 0 order by trade_date desc limit 1;
    end if;
    if v_ref is null then
      raise exception 'no live price for % yet, so it cannot be traded right now', p_symbol;
    end if;
  end if;

  if v_type = 'LIMIT' then
    -- The exchange's own price steps and price band of this share.
    select * into v_range from public._limit_range(p_symbol, v_ref);
    v_limit := public._limit_to_step(p_side, v_limit, v_range.step_paise);
    if v_limit < v_range.low_paise or v_limit > v_range.high_paise then
      raise exception 'Limit must be within % of the % (₹% to ₹%).',
        trim_scale(v_range.band_pct) || '%', case when v_range.of_close then 'last close' else 'last price' end,
        to_char(v_range.low_paise / 100.0, 'FM99,99,99,99,990.00'), to_char(v_range.high_paise / 100.0, 'FM99,99,99,99,990.00');
    end if;
  end if;

  if v_type = 'AMO_MARKET' then
    v_limit := v_ref;
    v_reserve := round(p_qty * v_limit * 1.2)::bigint;
  elsif v_by_amount then
    -- The typed amount is held to the paisa. The units are an estimate at the
    -- last NAV; the fill works them out again from the amount.
    v_limit := v_ref;
    v_reserve := p_amount_paise;
    v_qty := trunc(p_amount_paise::numeric / v_ref, 4);
  elsif v_sell_all then
    v_limit := v_ref;
  else
    v_reserve := round(p_qty * v_limit)::bigint;
  end if;

  if v_type = 'MF' and p_side = 'BUY' then
    v_least := coalesce(public._fund_minimum_paise(v_user_id, p_symbol), 0);
    if v_by_amount then
      -- Units have 4 decimals. A few funds cost over Rs 10 lakh a unit, so
      -- there even 0.0001 unit is more than the Rs 100 for adding.
      v_least := greatest(v_least, ceil(v_ref * 0.0001)::bigint);
      v_slack := 0;
    else
      -- An old tab sends units with 4 decimals, so Rs 500 can arrive as
      -- Rs 499.96. When all the cash goes in, it cuts the last digit instead of
      -- rounding it (js/pages/stock/orderFlow.js, fundUnits): up to 0.0001 unit
      -- less. Allow that. The price comes from the caller, so it counts for
      -- twice the real NAV at most.
      v_slack := ceil(least(v_limit, v_ref * 2) * 0.0001)::bigint + 1;
    end if;
    if v_reserve + v_slack < v_least then
      raise exception 'The smallest amount for this fund is ₹%.', to_char(v_least / 100.0, 'FM99999990.00');
    end if;
  end if;

  if p_side = 'BUY' then
    update public.portfolios set cash_paise = cash_paise - v_reserve, updated_at = now()
      where user_id = v_user_id and cash_paise >= v_reserve;
    if not found then
      if v_type = 'AMO_MARKET' then
        raise exception 'Not enough cash: an order at the open holds 20%% extra (₹%) in case the price opens higher. Lower the quantity or use a limit order.',
          to_char(v_reserve / 100.0, 'FM99999990.00');
      end if;
      raise exception 'insufficient cash';
    end if;
  else
    select qty into v_holding_qty from public.holdings
      where user_id = v_user_id and symbol = p_symbol
      for update;
    if v_holding_qty is null then
      raise exception 'insufficient holding';
    end if;
    select coalesce(sum(qty), 0) into v_committed
      from public.limit_orders
     where user_id = v_user_id and symbol = p_symbol
       and side = 'SELL' and status = 'pending';
    -- Every unit that is not waiting to be sold already, all 6 decimals.
    -- Units bought later are not part of this order.
    if v_sell_all then v_qty := v_holding_qty - v_committed; end if;
    if v_qty <= 0 or (v_committed + v_qty) > v_holding_qty then
      raise exception 'You hold % but % are already queued to sell. Cancel that order first.',
        trim_scale(v_holding_qty), trim_scale(v_committed);
    end if;
  end if;

  if v_type = 'MF' then v_nav_from := public._mf_nav_from_date(p_symbol, now()); end if;

  insert into public.limit_orders (user_id, symbol, side, qty, limit_price_paise, reserved_cash, order_type, nav_from_date, idempotency_key)
    values (v_user_id, p_symbol, p_side, v_qty, v_limit,
            case when p_side = 'BUY' then v_reserve else 0 end,
            v_type, v_nav_from, p_idempotency_key)
    returning id, qty into v_order_id, v_qty;

  return jsonb_build_object('ok', true, 'order_id', v_order_id, 'order_type', v_type,
    'status', 'pending', 'qty', v_qty,
    'reserved_paise', case when p_side = 'BUY' then v_reserve else 0 end,
    'nav_from_date', v_nav_from, 'limit_price_paise', v_limit);
end;
$function$;
revoke execute on function public._place_limit_order_core(text, text, numeric, bigint, text, text, bigint, boolean) from public, anon, authenticated;

commit;
