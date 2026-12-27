-- =============================================================================
-- Waiting orders: one order is never placed twice, a fund order never takes
-- more than the typed amount, Max sells every unit, and the fund minimum.
--
-- WHY
--
-- 1. (question 36) apply_trade knows a repeated order by its key
--    (2026-10-13b). place_limit_order has no key. When the answer gets lost,
--    the browser can only compare symbol, side and quantity with the orders of
--    the last two minutes (js/pages/stock/orderFlow.js).
-- 2. (question 38) A fund buy is sent as units with 4 decimals, so the cash
--    held is units x NAV and not the typed amount: Rs 1,000.00 can hold
--    Rs 1,000.05. An account with exactly Rs 1,000.00 is sent 0.0001 units
--    less since 22 December, and gets less than it typed.
-- 3. (question 38) In the old look "redeem everything" is whole rupees turned
--    into units, so a crumb such as 0.0045 units stays in the list.
-- 4. (settled, 22 December) Rs 500 for a first fund buy and Rs 100 to add more
--    are only checked on the page. The server accepts Rs 1.
--
-- WHAT
--
--   place_limit_order_v2   new, for signed-in accounts: needs a key; takes a
--                          rupee amount for a fund buy; p_sell_all for a fund
--                          redemption.
--   place_limit_order      same name, same five inputs, same rights. An open
--                          website tab, an old app and the watcher's robot
--                          (edge/ops-watch) keep calling it. It now runs the
--                          same body as v2, without a key. The one thing it
--                          does differently: the fund minimum.
--   _place_limit_order_core  the body of 2026-10-19a with the additions.
--   _fund_minimum_paise      the minimum for one account and one fund.
--   _most_waiting_orders     how many orders one account may have waiting.
--                            Its number is set later (question 86).
--
-- NOT CHANGED: apply_trade, the fill core, the matcher, the evening check,
-- cancelling, expiry, the refund. The fill core already turns the cash held
-- into units with trunc(cash / NAV, 4) and gives the rest back, so a fund buy
-- can only cost the amount held or less.
--
-- TWO CALLS AT THE SAME MOMENT. Both lock the account's row in portfolios
-- first, so the second waits until the first is saved, and its next statement
-- then sees the first one's order and gives that back. Behind that stands the
-- unique index limit_orders_user_key_uidx: it lets no second row with the same
-- key in, whatever else happens. The matcher, a cancel and the expiry lock the
-- order first and the account after it. A new order never locks an order that
-- is there already, so the two cannot wait for each other.
--
-- HOW TO RUN IT. The whole file in one go. It is one transaction: all of it or
-- nothing. It stops by itself when the live text is not the one it was written
-- for, and when it is already in place. No DROP. place_limit_order is not given
-- more inputs, because that would need one: two functions of one name make
-- PostgREST refuse the call (PGRST203).
--
-- THE SWITCH OF QUESTION 86. One line, _most_waiting_orders below: null is
-- off, 200 is at most 200 waiting orders for each account. Later, with this
-- file live, the same function alone:
--   create or replace function public._most_waiting_orders() returns integer
--   language sql stable set search_path to 'public' as $$ select 200 $$;
--
-- IF AN ANSWER IS NO, change one line and leave the rest:
--   36 no   place_limit_order_v2: hand null to the core for the key, and
--           leave out the check of the key.
--   38 no   place_limit_order_v2: hand null and false to the core for
--           p_amount_paise and p_sell_all.
--
-- Undo: 2026-12-30a_order_keys_fund_minimum.undo.sql
-- Test: supabase/tests/2026-12-30a_order_keys_fund_minimum.test.sql
-- =============================================================================

begin;
set local lock_timeout = '5s';

do $guard$
declare
  v_n int; v_place text; v_cancel text; v_core text;
begin
  -- Line ends are evened out first, so a copy through Windows does not matter.
  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'place_limit_order';
  select md5(replace(prosrc, chr(13), '')) into v_place
    from pg_proc where oid = to_regprocedure('public.place_limit_order(text, text, numeric, bigint, text)');
  if v_n <> 1 or v_place is null then
    raise exception 'STOP: place_limit_order is not there exactly once with its five inputs. Nothing was changed.';
  end if;
  if v_place = '67cb91a7ef90709fc22a6afae707c4d3' then
    raise exception 'STOP: this change is already in place. Nothing was changed.';
  end if;
  if v_place <> '265b45c9145203bf71afb15dfa081398' then
    raise exception 'STOP: place_limit_order is not the version this file was written for (%). Nothing was changed.', v_place;
  end if;
  select md5(replace(prosrc, chr(13), '')) into v_cancel
    from pg_proc where oid = to_regprocedure('public.cancel_limit_order(uuid)');
  if v_cancel is distinct from '9cf72ed0997af7339ae8eff26c302ed0' then
    raise exception 'STOP: cancel_limit_order is a version nobody has compared (%). Nothing was changed.', v_cancel;
  end if;
  -- It pays out a fund buy from the cash held. This file relies on that.
  select md5(replace(prosrc, chr(13), '')) into v_core
    from pg_proc where oid = to_regprocedure('public._fill_limit_order_core(uuid, bigint, boolean, bigint)');
  if v_core is null or v_core not in ('bb5d50afa57541fa8bedcacfd2ab21c3',    -- live on 27 December 2026
                                      '39c94d35ea3561caa72580c1d22c533a') then -- from the file 2026-10-14a
    raise exception 'STOP: _fill_limit_order_core is a version nobody has compared (%). Nothing was changed.', v_core;
  end if;
  if to_regclass('public.share_event_log') is null then
    raise exception 'STOP: share_event_log is missing, run 2026-12-24b first. Nothing was changed.';
  end if;
end
$guard$;

-- ---- 1. The key ---------------------------------------------------------------
-- Rights and row rules: nothing new. limit_orders has row level security with
-- orders_self_read (own rows, read only) and no write rights for clients
-- (2026-09-13e). An account can read its own keys and nobody else's, which is
-- how the app asks "did this order arrive?".
alter table public.limit_orders add column if not exists idempotency_key text;

create unique index if not exists limit_orders_user_key_uidx
  on public.limit_orders (user_id, idempotency_key)
  where idempotency_key is not null;

-- ---- 2. The fund minimum -------------------------------------------------------
-- Rs 500 for a fund the account does not hold, Rs 100 to add to one it holds.
-- A waiting first order is not a holding: units are only held once allotted.
-- An account that starts with less than Rs 5,000 may use what it has: the
-- website's own rule (js/pages/stockDetail.js, fundOrderRules), never under Rs 1.
create or replace function public._fund_minimum_paise(p_user_id uuid, p_symbol text)
returns bigint
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when p.starting_cash_paise > 0 and p.starting_cash_paise < 500000
      then greatest(100, least(m.usual, (p.cash_paise / 100) * 100))
    else m.usual
  end
  from public.portfolios p
  cross join (
    select case when exists (select 1 from public.holdings h
                              where h.user_id = p_user_id and h.symbol = p_symbol and h.qty > 0)
                then 10000::bigint else 50000::bigint end as usual) m
  where p.user_id = p_user_id;
$$;
revoke execute on function public._fund_minimum_paise(uuid, text) from public, anon, authenticated;

-- How many orders one account may have waiting. null: off.
create or replace function public._most_waiting_orders()
returns integer
language sql
stable
set search_path to 'public'
as $$ select null::integer $$;   -- question 86, OFF. To turn it on: select 200
revoke execute on function public._most_waiting_orders() from public, anon, authenticated;

-- ---- 3. The body ---------------------------------------------------------------
-- The body of 2026-10-19a. Every refusal keeps its words, because the website
-- and the app look for some of them ("insufficient cash", "not logged in").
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
              or (v_type = 'LIMIT' and v_old.limit_price_paise <> p_limit_price_paise))
             and not exists (select 1 from public.share_event_log e where e.kind = 'order' and e.row_id = v_old.id)) then
        raise exception 'This key belongs to another order. Nothing was placed.';
      end if;
      return jsonb_build_object('ok', true, 'idempotent', true, 'order_id', v_old.id,
        'order_type', v_old.order_type, 'status', v_old.status, 'qty', v_old.qty,
        'reserved_paise', v_old.reserved_cash, 'nav_from_date', v_old.nav_from_date);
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

  if v_type = 'LIMIT'
     and (v_limit < round(v_ref * 0.8) or v_limit > round(v_ref * 1.2)) then
    raise exception 'Limit must be within 20%% of the last price (₹% – ₹%).',
      to_char(round(v_ref * 0.8) / 100.0, 'FM99999990.00'),
      to_char(round(v_ref * 1.2) / 100.0, 'FM99999990.00');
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
    'nav_from_date', v_nav_from);
end;
$function$;
revoke execute on function public._place_limit_order_core(text, text, numeric, bigint, text, text, bigint, boolean) from public, anon, authenticated;

-- ---- 4. The new call ------------------------------------------------------------
-- p_idempotency_key: made once per slide or tap and kept until the answer is
-- clear. Sending the same key again returns the first order, whatever became
-- of it since (see "status" in the answer), and places nothing.
-- Fund buy: p_amount_paise. Fund "Max": p_sell_all. Everything else: p_qty and
-- p_limit_price_paise as before. Units still work for a fund too.
create or replace function public.place_limit_order_v2(
  p_symbol text, p_side text, p_idempotency_key text,
  p_qty numeric default null, p_limit_price_paise bigint default null,
  p_order_type text default 'LIMIT',
  p_amount_paise bigint default null, p_sell_all boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then raise exception 'not logged in'; end if;
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:&^=|-]{8,120}$' then
    raise exception 'an order needs a key of 8 to 120 letters, digits or . _ : & ^ = | -';
  end if;
  return public._place_limit_order_core(p_symbol, p_side, p_qty, p_limit_price_paise, p_order_type,
                                        p_idempotency_key, p_amount_paise, p_sell_all);
end;
$function$;
revoke execute on function public.place_limit_order_v2(text, text, text, numeric, bigint, text, bigint, boolean) from public, anon;
grant execute on function public.place_limit_order_v2(text, text, text, numeric, bigint, text, bigint, boolean) to authenticated;

-- ---- 5. The old call, last ---------------------------------------------------------
-- Same inputs and same rights (CREATE OR REPLACE keeps the grants; they are
-- repeated so this file does not depend on that).
create or replace function public.place_limit_order(
  p_symbol text, p_side text, p_qty numeric, p_limit_price_paise bigint,
  p_order_type text default 'LIMIT'
)
returns jsonb
language sql
security definer
set search_path to 'public'
as $function$
  select public._place_limit_order_core(p_symbol, p_side, p_qty, p_limit_price_paise, p_order_type, null, null, false);
$function$;
revoke execute on function public.place_limit_order(text, text, numeric, bigint, text) from public, anon;
grant execute on function public.place_limit_order(text, text, numeric, bigint, text) to authenticated;

commit;

-- ---- 6. Check (read only) ------------------------------------------------------------
-- Expect: the three inside parts f f, v2 and the old one f t.
--   select p.proname,
--          has_function_privilege('anon', p.oid, 'execute') as anon,
--          has_function_privilege('authenticated', p.oid, 'execute') as signed_in
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and p.proname in ('_fund_minimum_paise', '_most_waiting_orders', '_place_limit_order_core', 'place_limit_order_v2', 'place_limit_order')
--    order by 1;
