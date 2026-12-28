-- Two checks of the saved prices against the exchange's own (28 December 2026).
--
-- 1. price_watch(), every 15 minutes while the market is open. A price saved
--    today that is far from the exchange's last close is reported to the owner.
--    NV20 stood at index points (12,350 for a fund of Rs 14.52) from 4 November
--    to 28 December. The evening import saw it each day and wrote it into the
--    log of its own run, where nobody looks.
-- 2. official_closes(), in the evening after both imports. Yahoo often keeps
--    the last trade; the official close is an average of the last half hour.
--    90 of 172 saved prices of 24 December were not the official one, up to
--    2.4% off. A difference of more than 5% is reported too.
--
-- The limits are those of handlers/_prev_close.py. Splits and bonuses come from
-- share_events. Neither function touches an order, a holding or cash.
begin;

create or replace function public.price_watch()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_open_ms bigint := (extract(epoch from (((now() at time zone 'Asia/Kolkata')::date + time '09:15') at time zone 'Asia/Kolkata')) * 1000)::bigint;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_n int; v_list text;
begin
  with q as (
    select symbol, regexp_replace(symbol, '\.BO$', '') as name, symbol like '%.BO' as at_bse, price_paise
      from public.quote_cache
     where ts_ms >= v_open_ms and source <> 'nse_eod' and price_paise > 0 and symbol not like 'MF\_%'
  ), c as (
    select q.symbol, q.price_paise, e.close_paise, e.trade_date,
           coalesce((select exp(sum(ln(s.factor::float8))) from public.share_events s
                      where s.symbol = q.name and s.ex_date > e.trade_date and s.ex_date <= v_today and s.factor > 0), 1) as split
      from q cross join lateral (
        select * from (
          select n.close_paise, n.trade_date, 1 as rank from public.nse_eod_prices n
           where not q.at_bse and n.symbol = q.name and n.trade_date between v_today - 7 and v_today - 1 and n.close_paise > 0
          union all
          select b.close_paise, b.trade_date, 2 from public.bse_eod_prices b
           where b.symbol = q.name and b.trade_date between v_today - 7 and v_today - 1 and b.close_paise > 0) x
         order by rank, trade_date desc limit 1) e
  ), bad as (
    select symbol, price_paise, close_paise, price_paise / (close_paise / split) as ratio from c
     where not (price_paise / (close_paise / split) between 0.6 and 1.67)
       and abs(price_paise - close_paise / split) > 10
  )
  select count(*), string_agg(format('%s Rs %s, last close Rs %s', symbol, to_char(price_paise / 100.0, 'FM999999990.00'),
                                     to_char(close_paise / 100.0, 'FM999999990.00')), '; ' order by greatest(ratio, 1 / ratio) desc)
    into v_n, v_list from (select * from bad order by greatest(ratio, 1 / ratio) desc limit 10) b;
  if v_n > 0 then
    perform public._ops_notify('price_far_from_close', interval '3 hours', 'StockSaathi alert: wrong price?',
      'Far from the exchange''s last close: ' || v_list);
  end if;
  return jsonb_build_object('ok', true, 'far', v_n, 'list', v_list);
end $$;

create or replace function public.official_closes(p_day date default (now() at time zone 'Asia/Kolkata')::date)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_open_ms bigint := (extract(epoch from ((p_day + time '09:15') at time zone 'Asia/Kolkata')) * 1000)::bigint;
  v_next_ms bigint := v_open_ms + 86400000;
  v_n int; v_far int; v_list text;
begin
  with q as (
    select symbol, regexp_replace(symbol, '\.BO$', '') as name, symbol like '%.BO' as at_bse, price_paise
      from public.quote_cache
     where ts_ms >= v_open_ms and ts_ms < v_next_ms and symbol not like 'MF\_%'
  ), e as (
    select q.symbol, q.price_paise as was, x.*
      from q cross join lateral (
        select * from (
          select n.close_paise, n.prev_close_paise, n.high_paise, n.low_paise, n.volume, 1 as rank from public.nse_eod_prices n
           where not q.at_bse and n.symbol = q.name and n.trade_date = p_day and n.close_paise > 0
          union all
          select b.close_paise, b.prev_close_paise, b.high_paise, b.low_paise, b.volume, 2 from public.bse_eod_prices b
           where b.symbol = q.name and b.trade_date = p_day and b.close_paise > 0) y
         order by rank limit 1) x
  ), done as (
    -- In the order of the symbols, as every other writer of this table.
    update public.quote_cache c
       set price_paise = e.close_paise, day_high_paise = e.high_paise, day_low_paise = e.low_paise,
           volume = coalesce(e.volume, c.volume),
           prev_close_paise = case when e.prev_close_paise > 0 then e.prev_close_paise else c.prev_close_paise end,
           change_pct = case when e.prev_close_paise > 0 then (e.close_paise - e.prev_close_paise)::float8 / e.prev_close_paise else c.change_pct end
      from (select * from e order by symbol) e
     where c.symbol = e.symbol and c.price_paise <> e.close_paise
    returning c.symbol, e.was, e.close_paise
  )
  select count(*), count(*) filter (where abs(was::numeric / close_paise - 1) > 0.05 and abs(was - close_paise) > 10),
         left(string_agg(format('%s Rs %s, official Rs %s', symbol, to_char(was / 100.0, 'FM999999990.00'), to_char(close_paise / 100.0, 'FM999999990.00')), '; ')
              filter (where abs(was::numeric / close_paise - 1) > 0.05 and abs(was - close_paise) > 10), 800)
    into v_n, v_far, v_list from done;
  if v_far > 0 then
    perform public._ops_notify('price_not_official', interval '3 hours', 'StockSaathi alert: closing price was wrong',
      v_far || ' saved prices were more than 5% off the official close and are corrected: ' || v_list);
  end if;
  return jsonb_build_object('ok', true, 'day', p_day, 'corrected', v_n, 'far', v_far, 'list', v_list);
end $$;

revoke all on function public.price_watch() from public, anon, authenticated;
revoke all on function public.official_closes(date) from public, anon, authenticated;
grant execute on function public.price_watch() to service_role;
grant execute on function public.official_closes(date) to service_role;

-- UTC. 09:30 to 15:30 IST; then 19:35, 21:35 and 23:35 IST (the imports run from 17:30 to about 23:00).
select cron.schedule('price-watch', '0,15,30,45 4-9 * * 1-5', $c$set statement_timeout = '20s'; select public.price_watch()$c$);
select cron.schedule('official-closes', '5 14,16,18 * * 1-5', $c$set statement_timeout = '60s'; select public.official_closes()$c$);
commit;
