-- Live since 25 December 2026, 12:49.
--
-- The evening check filled a waiting LIMIT order at the limit price, even when
-- the whole day had traded beyond it. Buy at 110, highest price of the day 105:
-- the student paid 110, a price nobody paid that day. (15 of 440 evening fills
-- between 13 October and 22 December 2026, 11,243.05 rupees of virtual money.)
--
-- Now: a buy fills at the lower of the limit and the day's high, a sale at the
-- higher of the limit and the day's low. Which orders fill, and when, does not
-- change. Nothing else in the function changes. "create or replace" keeps the
-- owner and the permissions as they are. Settings of the function (search_path)
-- it does not keep, so the guard stops if there is one this file does not know.
--
-- The cash held for a buy is limit times quantity. What the fill does not need
-- goes back through the same lines as in every other fill below the limit
-- (_fill_limit_order_core: v_refund := v_reserve - v_fill_value).
--
-- Old version: md5 f545725e657ce8a3705f01649263151e, new version: md5 440a146eef3345385508b2b49cdccd76
-- Undo: run admin_eod_sweep from 2026-10-14a_minute_matcher_and_eod_sweep.sql again.

begin;

do $guard$
declare
  v_now text; v_core text; v_n int;
begin
  -- Line ends are evened out first, so a copy through Windows does not matter.
  select md5(replace(prosrc, chr(13), '')) into v_now
    from pg_proc where oid = to_regprocedure('public.admin_eod_sweep(date)');
  if v_now is null then
    raise exception 'STOP: admin_eod_sweep(date) does not exist here. Nothing was changed.';
  end if;
  if v_now = '440a146eef3345385508b2b49cdccd76' then
    raise exception 'STOP: this change is already in place. Nothing was changed.';
  end if;
  if v_now = '197f3d44a8458a721103ba330cc66df2' then
    raise exception 'STOP: this change and the one for same-day orders are already in place. Nothing was changed.';
  end if;
  if v_now <> 'f545725e657ce8a3705f01649263151e' then
    raise exception 'STOP: admin_eod_sweep is not the version this file was written for (%). Nothing was changed.', v_now;
  end if;
  -- The fingerprint covers only the text between the dollar signs.
  if not exists (select 1 from pg_proc where oid = to_regprocedure('public.admin_eod_sweep(date)')
                  and prosecdef and proconfig = array['search_path=public']) then
    raise exception 'STOP: admin_eod_sweep has other settings than this file writes. Nothing was changed.';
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
  v_close timestamptz := (p_trade_date + time '15:30') at time zone 'Asia/Kolkata';
begin
  if p_trade_date < (now() at time zone 'Asia/Kolkata')::date - 3 then
    return jsonb_build_object('ok', true, 'skipped', 'old_session', 'trade_date', p_trade_date);
  end if;
  for o in
    select lo.id, lo.limit_price_paise,
           -- The day's range may lie wholly beyond the limit. Then nobody could
           -- have paid the limit: take the end of the range nearest to it.
           case when lo.side = 'BUY' then least(lo.limit_price_paise, e.high_paise)
                else greatest(lo.limit_price_paise, e.low_paise) end as fill_paise
      from public.limit_orders lo
      join public.nse_eod_prices e on e.symbol = lo.symbol and e.trade_date = p_trade_date
     where lo.status = 'pending' and lo.order_type = 'LIMIT'
       and lo.created_at < v_close
       and e.low_paise > 0 and e.high_paise > 0
       and ((lo.side = 'BUY'  and e.low_paise  <= lo.limit_price_paise)
         or (lo.side = 'SELL' and e.high_paise >= lo.limit_price_paise))
     order by lo.created_at
  loop
    begin
      r := public._fill_limit_order_core(o.id, o.limit_price_paise, false, o.fill_paise);
      if (r->>'ok')::boolean then
        n_filled := n_filled + 1;
        update public.transactions
           set bias_flags = bias_flags || jsonb_build_array(jsonb_build_object('via', 'eod_sweep', 'session', p_trade_date))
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
