-- Undo of 2026-12-28p_trade_point_at_prices.sql: the trade point at cost and the
-- evening total as in 2026-12-28i. The column at_prices stays: it says which
-- points were saved with prices, and nothing trips over it.
begin;
create or replace function public.on_transaction_insert_snapshot()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
DECLARE
  c_cap CONSTANT numeric := 9000000000000000000;
  hv_num numeric;
  hv bigint;
  cv bigint;
BEGIN
  /*
   * Record the post-trade portfolio at market value:
   * - supplied/current mutual-fund NAV in mf_master (NAV is rupees, stored prices are paise)
   * - recent quote_cache price for equity/ETF (ts_ms is source-quote time)
   * - latest NSE/BSE EOD close when no recent quote is available
   * - average cost only as the final explicit fallback
   */
  SELECT COALESCE(SUM(
           h.qty * COALESCE(
             CASE
               WHEN left(h.symbol, 3) = 'MF_' THEN (
                 SELECT round(m.nav * 100)::numeric
                   FROM public.mf_master m
                  WHERE m.symbol = h.symbol AND m.nav > 0
                  LIMIT 1
               )
             END,
             CASE
               WHEN q.price_paise > 0
                AND q.ts_ms >= (extract(epoch FROM (now() - interval '7 days')) * 1000)::bigint
                 THEN q.price_paise::numeric
             END,
             (
               SELECT n.close_paise::numeric
                 FROM public.nse_eod_prices n
                WHERE n.symbol = h.symbol AND n.close_paise > 0
                ORDER BY n.trade_date DESC
                LIMIT 1
             ),
             (
               SELECT b.close_paise::numeric
                 FROM public.bse_eod_prices b
                WHERE b.symbol = h.symbol AND b.close_paise > 0
                ORDER BY b.trade_date DESC
                LIMIT 1
             ),
             h.avg_cost_paise::numeric
           )
         ), 0)
    INTO hv_num
    FROM public.holdings h
    LEFT JOIN public.quote_cache q ON q.symbol = h.symbol
   WHERE h.user_id = NEW.user_id;

  hv_num := LEAST(GREATEST(hv_num, 0), c_cap);
  hv := round(hv_num)::bigint;

  SELECT cash_paise
    INTO cv
    FROM public.portfolios
   WHERE user_id = NEW.user_id;
  cv := COALESCE(cv, 0) + public._reserved_buy_cash(NEW.user_id);

  INSERT INTO public.portfolio_history
    (user_id, ts, total_value_paise, cash_paise, holdings_value_paise, source)
  VALUES
    (NEW.user_id, NEW.created_at,
     LEAST(hv::numeric + cv::numeric, c_cap)::bigint,
     cv, hv, 'trade');

  RETURN NEW;
END;
$function$;
revoke all on function public.on_transaction_insert_snapshot() from public, anon, authenticated;

create or replace function public.admin_portfolio_snapshot_mtm(p_prices jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
set statement_timeout to '25s'
as $function$
declare
  c_cap constant numeric := 9000000000000000000;
  n_users int := 0;
  n_written int := 0;
  n_refreshed int := 0;
  n_clamped int := 0;
begin
  -- Two runs at the same time must not both write the first row of the day.
  perform pg_advisory_xact_lock(hashtext('admin_portfolio_snapshot_mtm'));

  with given as materialized (
    select e.key as symbol, e.value::numeric as price
      from jsonb_each_text(coalesce(p_prices, '{}'::jsonb)) e
     where e.value ~ '^[0-9]+(\.[0-9]+)?$'
  ), held as materialized (
    select distinct h.symbol from public.holdings h
  ), priced as materialized (
    select s.symbol, coalesce(
             case when g.price > 0 then g.price end,
             case when left(s.symbol, 3) = 'MF_' then (
               select round(m.nav * 100)::numeric
                 from public.mf_master m
                where m.symbol = s.symbol and m.nav > 0
                limit 1) end,
             case when q.price_paise > 0
                   and q.ts_ms >= (extract(epoch from (now() - interval '7 days')) * 1000)::bigint
                  then q.price_paise::numeric end,
             (select n.close_paise::numeric
                from public.nse_eod_prices n
               where n.symbol = s.symbol and n.close_paise > 0
               order by n.trade_date desc limit 1),
             (select b.close_paise::numeric
                from public.bse_eod_prices b
               where b.symbol = s.symbol and b.close_paise > 0
               order by b.trade_date desc limit 1)) as price
      from held s
      left join given g on g.symbol = s.symbol
      left join public.quote_cache q on q.symbol = s.symbol
  ), shares as materialized (
    select h.user_id,
           sum(h.qty * coalesce(p.price, h.avg_cost_paise::numeric)) as worth
      from public.holdings h
      left join priced p on p.symbol = h.symbol
     group by h.user_id
  ), waiting as materialized (
    select o.user_id, coalesce(sum(o.reserved_cash), 0)::bigint as cash
      from public.limit_orders o
     where o.status = 'pending' and o.side = 'BUY'
     group by o.user_id
  ), worth as materialized (
    select p.user_id,
           round(least(greatest(coalesce(s.worth, 0), 0), c_cap))::bigint as hv,
           p.cash_paise + coalesce(w.cash, 0) as cv,
           coalesce(s.worth, 0) > c_cap as too_big
      from public.portfolios p
      left join shares s on s.user_id = p.user_id
      left join waiting w on w.user_id = p.user_id
     where exists (select 1 from public.transactions t where t.user_id = p.user_id)
  ), refreshed as (
    update public.portfolio_history ph
       set total_value_paise = least(w.hv::numeric + w.cv::numeric, c_cap)::bigint,
           cash_paise = w.cv,
           holdings_value_paise = w.hv
      from worth w
     where ph.user_id = w.user_id
       and ph.source = 'daily_snapshot'
       and ph.ts >= date_trunc('day', now())
    returning ph.user_id
  ), written as (
    insert into public.portfolio_history
      (user_id, ts, total_value_paise, cash_paise, holdings_value_paise, source)
    select w.user_id, now(), least(w.hv::numeric + w.cv::numeric, c_cap)::bigint,
           w.cv, w.hv, 'daily_snapshot'
      from worth w
     where not exists (select 1 from public.portfolio_history ph
                        where ph.user_id = w.user_id
                          and ph.source = 'daily_snapshot'
                          and ph.ts >= date_trunc('day', now()))
    returning user_id
  )
  select (select count(*) from worth),
         (select count(*) from written),
         (select count(distinct user_id) from refreshed),
         (select count(*) from worth where too_big)
    into n_users, n_written, n_refreshed, n_clamped;

  return jsonb_build_object(
    'ok', n_written + n_refreshed = n_users,
    'traders', n_users,
    'snapshots_written', n_written,
    'snapshots_refreshed', n_refreshed,
    'users_value_clamped', n_clamped,
    'users_failed', n_users - n_written - n_refreshed,
    'price_map_size', (select count(*) from jsonb_object_keys(coalesce(p_prices, '{}'::jsonb))),
    'valuation', 'market_to_market_quote_then_eod_then_cost_basis_fallback_plus_reserved_cash',
    'ts', now()
  );
end;
$function$;

revoke all on function public.admin_portfolio_snapshot_mtm(jsonb) from public, anon, authenticated;
grant execute on function public.admin_portfolio_snapshot_mtm(jsonb) to service_role;

drop function if exists public._saved_price_paise(text);
commit;
