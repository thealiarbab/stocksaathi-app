-- LIVE since 25 December 2026, 14:35 (Supabase migration 20261225090547 fair_evening_fills).
-- Fair evening fills. A price from before the order never counts.
--
--   Order waiting since before the open: fills at the day's opening price when
--   that is the limit or better, else at the limit, as a real order does.
--   Order placed 09:00 to 15:30: fills only at a price from after the order.
--     The matcher looks at the minute prices after the close and saves the first
--     touch in limit_order_touches (handlers/_order_lookback.py).
--     SME shares have minute prices too, under Yahoo's name "GOLDSTAR-SM.NS".
--     Still none for a share: the order waits for the next session. The closing
--     price is no help, in a rarely traded share it can be hours old.
--     From 09:00 on, because the opening price is fixed before 09:15.
--   Order already turned into the new share size by a split: never filled on a
--     day from before the split.
--
-- Goes on top of 2026-12-25c_evening_fill_inside_the_day.sql. Takes the place of 14-evening-fill/2-same-day-orders.
-- Works without the website change too: then every order placed during the day waits
-- for the next session, unless the minute check of the day filled it.
-- Waits at most 5 seconds for a busy table, then stops. Nothing is changed then, run it again.
--
-- Old version: md5 440a146eef3345385508b2b49cdccd76, new version: md5 819414b0ef165a816c6b44e3eb0477e7

begin;
set local lock_timeout = '5s';

do $guard$
declare
  v_now text; v_core text; v_n int; v_set text;
begin
  -- Line ends are evened out first, so a copy through Windows does not matter.
  select md5(replace(prosrc, chr(13), '')), array_to_string(proconfig, ',') into v_now, v_set
    from pg_proc where oid = to_regprocedure('public.admin_eod_sweep(date)');
  if v_now is null then
    raise exception 'STOP: admin_eod_sweep(date) does not exist here. Nothing was changed.';
  end if;
  if v_now = '819414b0ef165a816c6b44e3eb0477e7' then
    raise exception 'STOP: this change is already in place. Nothing was changed.';
  end if;
  if v_now = 'f545725e657ce8a3705f01649263151e' then
    raise exception 'STOP: run 2026-12-25c_evening_fill_inside_the_day.sql first. Nothing was changed.';
  end if;
  if v_now <> '440a146eef3345385508b2b49cdccd76' then
    raise exception 'STOP: admin_eod_sweep is not the version this file was written for (%). Nothing was changed.', v_now;
  end if;
  if v_set is distinct from 'search_path=public' then
    raise exception 'STOP: admin_eod_sweep has other settings than expected (%). Nothing was changed.', v_set;
  end if;
  if to_regclass('public.share_event_log') is null then
    raise exception 'STOP: share_event_log is missing, run 2026-12-24b first. Nothing was changed.';
  end if;

  -- The part that books the fill. It is not changed, but this file relies on it.
  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = '_fill_limit_order_core';
  select replace(prosrc, chr(13), '') into v_core
    from pg_proc where oid = to_regprocedure('public._fill_limit_order_core(uuid, bigint, boolean, bigint)');
  if v_n <> 1 or v_core is null then
    raise exception 'STOP: _fill_limit_order_core is not there exactly once with its four parameters. Nothing was changed.';
  end if;
  if md5(v_core) not in ('bb5d50afa57541fa8bedcacfd2ab21c3',    -- live on 25 December 2026
                         '39c94d35ea3561caa72580c1d22c533a') then -- from the file 2026-10-14a
    raise exception 'STOP: _fill_limit_order_core is a version nobody has compared (%). Nothing was changed.', md5(v_core);
  end if;
  -- The live text differs from the file, so look for the lines that matter:
  -- the price is taken as given, the rest of the held cash goes back, a sale
  -- pays out price times quantity.
  v_core := regexp_replace(v_core, '\s+', ' ', 'g');
  if position('v_fill_price := p_fill_at;' in v_core) = 0
     or position('v_fill_value := round(v_order_qty * v_fill_price)::bigint;' in v_core) = 0
     or position('v_refund := v_reserve - v_fill_value;' in v_core) = 0
     or position('cash_paise = cash_paise + v_refund' in v_core) = 0
     or position('cash_paise = cash_paise + v_fill_value' in v_core) = 0 then
    raise exception 'STOP: _fill_limit_order_core does not book the way this file expects. Nothing was changed.';
  end if;
end
$guard$;

-- What the minute prices of the day say about one order. Written by the server
-- only, kept as the proof of why an order filled or did not.
create table if not exists public.limit_order_touches (
  order_id    uuid not null references public.limit_orders(id) on delete cascade,
  trade_date  date not null,
  minute_data boolean not null,        -- false: this share has no minute prices
  touch_paise bigint check (touch_paise > 0),  -- limit or better; null: not reached after the order
  touch_at    timestamptz,
  checked_at  timestamptz not null default now(),
  primary key (order_id, trade_date),
  check ((touch_paise is null) = (touch_at is null)),
  check (minute_data or touch_paise is null)
);
alter table public.limit_order_touches enable row level security;
revoke all on public.limit_order_touches from public, anon, authenticated;
grant select, insert, update, delete on public.limit_order_touches to service_role;

-- Orders placed from 09:00 to the close of that day and not looked at yet.
-- Shares that are only on BSE's list are left out: the evening check goes by
-- NSE's list, so nobody would use the answer.
create or replace function public.admin_orders_to_look_back(p_date date)
 returns table (order_id uuid, symbol text, side text, limit_paise bigint, created_ms bigint)
 language sql stable security definer set search_path to 'public'
as $function$
  select lo.id, lo.symbol, lo.side, lo.limit_price_paise, floor(extract(epoch from lo.created_at) * 1000)::bigint
    from public.limit_orders lo
   where lo.status = 'pending' and lo.order_type = 'LIMIT'
     and lo.created_at >= (p_date + time '09:00') at time zone 'Asia/Kolkata'
     and lo.created_at <  (p_date + time '15:30') at time zone 'Asia/Kolkata'
     and not exists (select 1 from public.limit_order_touches t where t.order_id = lo.id and t.trade_date = p_date)
     and (exists (select 1 from public.nse_eod_prices e where e.symbol = lo.symbol)
          or not exists (select 1 from public.bse_eod_prices b where b.symbol = lo.symbol))
   order by lo.created_at;
$function$;
revoke all on function public.admin_orders_to_look_back(date) from public, anon, authenticated;
grant execute on function public.admin_orders_to_look_back(date) to service_role;

-- Saves the answers. A touch that does not fit its order (worse than the limit,
-- from before the order or from before 09:16, from another day, without a real
-- price) is left out, so one bad answer never stops the others.
create or replace function public.admin_save_order_touches(p_date date, p_rows jsonb)
 returns int
 language sql security definer set search_path to 'public'
as $function$
  with x as (
    select (j->>'order_id')::uuid as order_id, (j->>'minute_data')::boolean as minute_data,
           (j->>'touch_paise')::bigint as touch_paise, to_timestamp((j->>'touch_ms')::bigint / 1000.0) as touch_at
      from jsonb_array_elements(p_rows) j
  ), put as (
    insert into public.limit_order_touches (order_id, trade_date, minute_data, touch_paise, touch_at)
    select x.order_id, p_date, x.minute_data, x.touch_paise, x.touch_at
      from x join public.limit_orders lo on lo.id = x.order_id
     where (lo.created_at at time zone 'Asia/Kolkata')::date = p_date
       and x.minute_data is not null
       and ((x.touch_paise is null and x.touch_at is null)
            or (x.minute_data and x.touch_paise > 0
                and x.touch_at >= date_trunc('milliseconds', lo.created_at)
                and x.touch_at >= (p_date + time '09:16') at time zone 'Asia/Kolkata'
                and x.touch_at <  (p_date + 1)::timestamp at time zone 'Asia/Kolkata'
                and case lo.side when 'BUY' then x.touch_paise <= lo.limit_price_paise else x.touch_paise >= lo.limit_price_paise end))
    on conflict (order_id, trade_date) do nothing
    returning 1
  )
  select count(*)::int from put;
$function$;
revoke all on function public.admin_save_order_touches(date, jsonb) from public, anon, authenticated;
grant execute on function public.admin_save_order_touches(date, jsonb) to service_role;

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
  -- The opening price is found in the session before the open, which starts at 09:00.
  v_open  timestamptz := (p_trade_date + time '09:00') at time zone 'Asia/Kolkata';
  v_close timestamptz := (p_trade_date + time '15:30') at time zone 'Asia/Kolkata';
begin
  if p_trade_date < (now() at time zone 'Asia/Kolkata')::date - 3 then
    return jsonb_build_object('ok', true, 'skipped', 'old_session', 'trade_date', p_trade_date);
  end if;
  for o in
    -- Placed during the day and no minute prices known: no rule, the order waits for the next session.
    select lo.id, lo.limit_price_paise, k.rule, f.fill_paise, case when k.rule = 'minute' then t.touch_at end as touch_at
      from public.limit_orders lo
      join public.nse_eod_prices e on e.symbol = lo.symbol and e.trade_date = p_trade_date
      left join public.limit_order_touches t on t.order_id = lo.id and t.trade_date = p_trade_date
      cross join lateral (select case
             when lo.created_at < v_open then 'open'     -- waited since before the open: the whole day counts
             when t.minute_data then 'minute'            -- placed during the day, minute prices are known
           end as rule) k
      cross join lateral (select case
             -- The day opened at the limit or better: that price. Else the limit, when the day came to it.
             when k.rule = 'open' and lo.side = 'BUY' then
               least(lo.limit_price_paise, case when e.open_paise between e.low_paise and e.high_paise then e.open_paise else e.high_paise end)
             when k.rule = 'open' then
               greatest(lo.limit_price_paise, case when e.open_paise between e.low_paise and e.high_paise then e.open_paise else e.low_paise end)
             -- No touch after the order: null, the order waits. Never outside NSE's own range.
             when k.rule = 'minute' and t.touch_paise is not null then
               greatest(least(t.touch_paise, e.high_paise), e.low_paise)
           end as fill_paise) f
     where lo.status = 'pending' and lo.order_type = 'LIMIT'
       and lo.created_at < v_close
       and e.low_paise > 0 and e.high_paise > 0
       and ((lo.side = 'BUY'  and e.low_paise  <= lo.limit_price_paise)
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

commit;
