-- Every saved total goes by one price rule (28 December 2026, NOT RUN YET).
--
-- 1. The point saved with each trade counted the shares at what was paid for
--    them. Shares worth 1,30,000.00 that cost 1,00,000.00: one more buy wrote a
--    total 30,000.00 too low into "Value over time", the report card and
--    Saathi's 7 and 30 days. Now it takes the prices the evening total takes.
-- 2. A fund's NAV keeps its four decimals (11.2349, not 11.23), here and in the
--    evening total.
--
-- _saved_price_paise() is that one rule: a fund's NAV, a quote of the last 7
-- days, NSE's last close, BSE's last close. null: no price, and then what was
-- paid counts.
--
-- portfolio_history.at_prices is true for a trade's point that was saved with
-- prices. The points from before stay as they are, with null.
--
-- Order: before or after the website, both work. Old open pages see no change.
-- Undo: supabase/undo/2026-12-28p_trade_point_at_prices.undo.sql

begin;
set local lock_timeout = '3s';

alter table public.portfolio_history add column if not exists at_prices boolean;

create or replace function public._saved_price_paise(p_symbol text)
returns numeric
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    case when left(p_symbol, 3) = 'MF_' then (
      select round(m.nav * 100, 2) from public.mf_master m
       where m.symbol = p_symbol and m.nav > 0 limit 1) end,
    (select q.price_paise::numeric from public.quote_cache q
      where q.symbol = p_symbol and q.price_paise > 0
        and q.ts_ms >= (extract(epoch from (now() - interval '7 days')) * 1000)::bigint),
    (select n.close_paise::numeric from public.nse_eod_prices n
      where n.symbol = p_symbol and n.close_paise > 0
      order by n.trade_date desc limit 1),
    (select b.close_paise::numeric from public.bse_eod_prices b
      where b.symbol = p_symbol and b.close_paise > 0
      order by b.trade_date desc limit 1));
$$;
revoke all on function public._saved_price_paise(text) from public, anon, authenticated;

create or replace function public.on_transaction_insert_snapshot()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c_cap constant numeric := 9000000000000000000;
  hv numeric;
  cv numeric;
begin
  select least(greatest(coalesce(sum(h.qty * coalesce(public._saved_price_paise(h.symbol), h.avg_cost_paise::numeric)), 0), 0), c_cap)
    into hv from public.holdings h where h.user_id = new.user_id;
  select coalesce((select p.cash_paise from public.portfolios p where p.user_id = new.user_id), 0)
       + coalesce((select sum(o.reserved_cash) from public.limit_orders o
                    where o.user_id = new.user_id and o.status = 'pending' and o.side = 'BUY'
                      -- Never the order behind this trade: its cash is spent, whether
                      -- the fill marks it before or after it writes the trade.
                      and 'limit_' || o.id::text is distinct from new.idempotency_key), 0)
    into cv;
  insert into public.portfolio_history
    (user_id, ts, total_value_paise, cash_paise, holdings_value_paise, source, at_prices)
    values (new.user_id, new.created_at, least(round(hv) + cv, c_cap)::bigint, cv::bigint, round(hv)::bigint, 'trade', true);
  return new;
end $$;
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
    select s.symbol, case when g.price > 0 then g.price
                          else public._saved_price_paise(s.symbol) end as price
      from held s
      left join given g on g.symbol = s.symbol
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

commit;
