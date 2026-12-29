-- Undo of 2026-12-30a_order_keys_fund_minimum.sql. Take the smallest one that
-- is enough. No DROP.
--
-- A. Only the fund minimum was a mistake. Run this statement alone; the keys,
--    the exact amounts and Max stay:
--
--      create or replace function public._fund_minimum_paise(p_user_id uuid, p_symbol text)
--      returns bigint language sql stable security definer set search_path to 'public'
--      as $$ select 0::bigint; $$;
--
-- B. Only the limit of waiting orders (question 86) was a mistake, if it was
--    turned on. This statement alone:
--
--      create or replace function public._most_waiting_orders() returns integer
--      language sql stable set search_path to 'public' as $$ select null::integer $$;
--
-- C. Everything back: the rest of this file, in one go. Orders already placed
--    stay as they are and fill as usual: an order placed through v2 is an
--    ordinary row, and nothing here touches the fill core.
--    Afterwards v2 answers "permission denied" (code 42501). The website's
--    new code and the app then use place_limit_order, without a key.

begin;
set local lock_timeout = '5s';

do $guard$
begin
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc
       where oid = to_regprocedure('public.place_limit_order(text, text, numeric, bigint, text)'))
     is distinct from '67cb91a7ef90709fc22a6afae707c4d3' then
    raise exception 'STOP: 2026-12-30a is not in place, or place_limit_order was changed since. Nothing was changed.';
  end if;
end
$guard$;

-- ---- 1. The old call gets its own body back: 2026-10-19a, word for word ----
create or replace function public.place_limit_order(
  p_symbol text, p_side text, p_qty numeric, p_limit_price_paise bigint,
  p_order_type text default 'LIMIT'
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_user_id      uuid := auth.uid();
  v_type         text := upper(coalesce(p_order_type, 'LIMIT'));
  v_reserve      bigint;
  v_holding_qty  numeric(18,6);
  v_committed    numeric(18,6);
  v_order_id     uuid;
  v_ref          bigint;
  v_limit        bigint := p_limit_price_paise;
begin
  if v_user_id is null then raise exception 'not logged in'; end if;
  if p_side not in ('BUY','SELL') then raise exception 'invalid side'; end if;
  if p_qty <= 0 or p_limit_price_paise <= 0 then raise exception 'qty and price must be positive'; end if;
  if p_symbol like 'MF\_%' then v_type := 'MF';
  elsif v_type not in ('LIMIT', 'AMO_MARKET') then raise exception 'invalid order type';
  end if;

  if v_type = 'MF' then
    if not exists (select 1 from public.mf_master where symbol = p_symbol and nav > 0) then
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
  else
    v_reserve := round(p_qty * v_limit)::bigint;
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
    if (v_committed + p_qty) > v_holding_qty then
      raise exception 'You hold % but % are already queued to sell. Cancel that order first.',
        trim_scale(v_holding_qty), trim_scale(v_committed);
    end if;
  end if;

  insert into public.limit_orders (user_id, symbol, side, qty, limit_price_paise, reserved_cash, order_type, nav_from_date)
    values (v_user_id, p_symbol, p_side, p_qty, v_limit,
            case when p_side = 'BUY' then v_reserve else 0 end,
            v_type,
            case when v_type = 'MF' then public._mf_nav_from_date(p_symbol, now()) end)
    returning id into v_order_id;

  return jsonb_build_object('ok', true, 'order_id', v_order_id, 'order_type', v_type,
    'reserved_paise', case when p_side = 'BUY' then v_reserve else 0 end,
    'nav_from_date', case when v_type = 'MF' then public._mf_nav_from_date(p_symbol, now()) end);
end;
$function$;
revoke execute on function public.place_limit_order(text, text, numeric, bigint, text) from public, anon;
grant execute on function public.place_limit_order(text, text, numeric, bigint, text) to authenticated;

-- ---- 2. Nobody can call the new one ----
revoke execute on function public.place_limit_order_v2(text, text, text, numeric, bigint, text, bigint, boolean) from public, anon, authenticated;

commit;

-- ---- 3. Left behind on purpose ----
-- The column limit_orders.idempotency_key, its index and the unused functions.
-- They cost nothing, and with them a later second try is one file again.
-- To remove them too, by hand in the SQL editor, never while the app may ask
-- for an order by its key (it reads that column):
--   drop function public.place_limit_order_v2(text, text, text, numeric, bigint, text, bigint, boolean);
--   drop function public._place_limit_order_core(text, text, numeric, bigint, text, text, bigint, boolean);
--   drop function public._fund_minimum_paise(uuid, text);
--   drop function public._most_waiting_orders();
--   drop index public.limit_orders_user_key_uidx;
--   alter table public.limit_orders drop column idempotency_key;
