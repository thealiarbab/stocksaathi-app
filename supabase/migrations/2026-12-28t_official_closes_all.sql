-- official_closes(): a saved price from an earlier day takes the day's close too.
-- apply_nse_eod() leaves out partly paid shares and trusts (series E1, RR and
-- others), so on 28 December 2026 four prices were 5 to 12 days old. Those rows
-- also get the time of the close. The alarm starts at 15% instead of 5%: shares
-- that hardly trade are 5% off on any evening (45 of them on the 28th).
begin;

create or replace function public.official_closes(p_day date default (now() at time zone 'Asia/Kolkata')::date)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_open_ms bigint := (extract(epoch from ((p_day + time '09:15') at time zone 'Asia/Kolkata')) * 1000)::bigint;
  v_next_ms bigint := v_open_ms + 86400000;
  v_n int; v_far int; v_list text;
begin
  with q as (
    select symbol, regexp_replace(symbol, '\.BO$', '') as name, symbol like '%.BO' as at_bse, price_paise, ts_ms < v_open_ms as old
      from public.quote_cache
     where ts_ms < v_next_ms and symbol not like 'MF\_%'
  ), e as (
    select q.symbol, q.price_paise as was, q.old, x.*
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
           change_pct = case when e.prev_close_paise > 0 then (e.close_paise - e.prev_close_paise)::float8 / e.prev_close_paise else c.change_pct end,
           ts_ms = case when e.old then v_open_ms + 22500000 else c.ts_ms end,
           source = case when e.old then 'nse_eod' else c.source end, updated_at = now()
      from (select * from e order by symbol) e
     where c.symbol = e.symbol and (e.old or c.price_paise <> e.close_paise)
    returning c.symbol, e.was, e.old, e.close_paise
  )
  select count(*), count(*) filter (where not old and abs(was::numeric / close_paise - 1) > 0.15 and abs(was - close_paise) > 10),
         left(string_agg(format('%s Rs %s, official Rs %s', symbol, to_char(was / 100.0, 'FM999999990.00'), to_char(close_paise / 100.0, 'FM999999990.00')), '; ')
              filter (where not old and abs(was::numeric / close_paise - 1) > 0.15 and abs(was - close_paise) > 10), 800)
    into v_n, v_far, v_list from done;
  if v_far > 0 then
    perform public._ops_notify('price_not_official', interval '3 hours', 'StockSaathi alert: closing price was wrong',
      v_far || ' saved prices were more than 15% off the official close and are corrected: ' || v_list);
  end if;
  return jsonb_build_object('ok', true, 'day', p_day, 'corrected', v_n, 'far', v_far, 'list', v_list);
end $$;

revoke all on function public.official_closes(date) from public, anon, authenticated;
grant execute on function public.official_closes(date) to service_role;
commit;
