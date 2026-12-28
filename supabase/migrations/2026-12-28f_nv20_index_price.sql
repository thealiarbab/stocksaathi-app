-- NV20: three students bought the fund at the points of the index.
--
-- Yahoo answers "NV20.NS" with the index NIFTY50 VALUE 20 (about 12,350) and not
-- with the fund of that name (about Rs 14.50). Since the price code refuses an
-- index (handlers/_yahoo_price.py, is_index) the fund shows its real price, so
-- these three would lose nearly all they paid. Ali, 28 December: they get as
-- many units as the amount they put in could buy. The price is the fund's own
-- opening price of that day in NSE's file. Whole units; the few rupees that are
-- left over go back to the cash.
-- Buys that were sold again at the index price are left alone, nobody is asked
-- for anything back.
--
-- Run it AFTER the website change is live and outside market hours, else the
-- wrong price is written again. Undo: supabase/undo/2026-12-28f_nv20_index_price.undo.sql
begin;
set local lock_timeout = '3s';

do $$
declare
  r record; t record; h record; v_units numeric; v_new bigint; v_back bigint; v_done int := 0;
begin
  for r in select * from (values
      ('03d72198-4aa8-48e3-a08d-5c8ef892edf7'::uuid, date '2026-11-04', 1383::bigint),
      ('e6ff1235-2e69-49ed-933c-725a02f5070e'::uuid, date '2026-12-11', 1460::bigint),
      ('5b143668-1aee-4fbd-be9e-81b1e2763b8f'::uuid, date '2026-12-07', 1498::bigint)) v(txn, day, fair)
  loop
    if not exists (select 1 from public.nse_eod_prices e where e.symbol = 'NV20' and e.trade_date = r.day and e.open_paise = r.fair) then
      raise exception 'NV20: % is not the opening price of %, nothing changed', r.fair, r.day;
    end if;
    select * into t from public.transactions where id = r.txn;
    if not found or t.symbol <> 'NV20' or t.side <> 'BUY' or t.price_paise < 1000000 then
      raise exception 'NV20: trade % is not as expected, nothing changed', r.txn;
    end if;
    -- The cash row first, as every trade does it.
    perform 1 from public.portfolios where user_id = t.user_id for update;
    select * into h from public.holdings where user_id = t.user_id and symbol = 'NV20' for update;
    if not found then raise notice 'trade %: sold in the meantime, left alone', r.txn; continue; end if;
    if h.qty <> t.qty or h.avg_cost_paise <> t.price_paise then
      raise exception 'NV20: the holding of trade % is not as expected, nothing changed', r.txn;
    end if;
    v_units := floor(t.value_paise::numeric / r.fair);
    v_new := (v_units * r.fair)::bigint;
    v_back := t.value_paise - v_new;
    update public.portfolios set cash_paise = cash_paise + v_back, updated_at = now() where user_id = t.user_id;
    update public.holdings set qty = v_units, avg_cost_paise = r.fair, updated_at = now() where id = h.id;
    update public.transactions set qty = v_units, price_paise = r.fair, value_paise = v_new,
           bias_flags = coalesce(bias_flags, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
             'bias', 'price_corrected', 'was_paise', t.price_paise, 'was_qty', t.qty, 'evidence', 'NSE opening price', 'on', '2026-12-28'))
     where id = r.txn;
    update public.limit_orders set qty = v_units, filled_price_paise = r.fair where filled_txn_id = r.txn;
    insert into public.remediation_audit_2026_09
      (kind, user_id, txn_id, symbol, side, qty, before_paise, fair_paise, cash_delta_paise, evidence)
      values ('nv20_index_price', t.user_id, r.txn, 'NV20', 'BUY', v_units, t.price_paise, r.fair, v_back,
              'Yahoo gave the index NIFTY50 VALUE 20 for the fund; NSE opening price of ' || r.day || '; was ' || t.qty || ' at the index');
    v_done := v_done + 1;
  end loop;

  -- It could be bought at the index until the price code went live.
  if exists (select 1 from public.holdings where symbol = 'NV20' and avg_cost_paise > 100000)
     or exists (select 1 from public.limit_orders where symbol = 'NV20' and status = 'pending') then
    raise exception 'NV20: somebody else holds or orders it at the index price, nothing changed: look first';
  end if;

  -- The saved price: the fund's last close at NSE, with the time of that close.
  update public.quote_cache q
     set price_paise = e.close_paise, prev_close_paise = e.prev_close_paise, day_high_paise = e.high_paise, day_low_paise = e.low_paise,
         volume = e.volume, change_pct = (e.close_paise - e.prev_close_paise)::numeric / nullif(e.prev_close_paise, 0), source = 'nse_eod',
         ts_ms = extract(epoch from (e.trade_date + time '15:30') at time zone 'Asia/Kolkata') * 1000,
         cached_at_ms = extract(epoch from now()) * 1000, updated_at = now()
    from (select * from public.nse_eod_prices where symbol = 'NV20' order by trade_date desc limit 1) e
   where q.symbol = 'NV20' and q.price_paise > 100000;
  raise notice 'NV20: % buys put right', v_done;
end $$;
commit;
