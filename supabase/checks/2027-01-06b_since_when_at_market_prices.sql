-- READ ONLY. Since when does the point saved with a trade count the shares at their
-- market price? Until then it counted them at what was paid. Run it before
-- 2027-01-06b_refund_in_older_trade_points.sql, which finds the moment by the same rule.
--
-- How: a student who has only bought, and bought on an earlier day too. At cost the
-- saved value of his shares is exactly what he paid for all of them; at market prices
-- it is something else, because the older shares have moved since. Students whose
-- shares were changed by a split are left out.
--
-- First line: the moment that fits best, and how many points before and after it do
-- not fit. Then one line for each day. It is clear when the days go from nearly all
-- "at cost" to nearly none. Otherwise the file stops by itself and changes nothing.
with buys as materialized (
  -- What was paid for all shares, as long as nothing was sold. A refund put the right
  -- price into the trade, the points from before it still have the one that was paid.
  select t.user_id, t.created_at, sum(t.value_paise + coalesce(r.refund_paise, 0)) over w as cost, sum(t.qty) over w as qty, count(*) over w as n,
         bool_or(t.side <> 'BUY') over w as sold, min(t.created_at) over w as first_at
    from public.transactions t
    left join public.price_refunds r on r.txn_id = t.id and r.side = 'BUY' and r.status = 'taken'
   where not exists (select 1 from public.holding_adjustments a where a.user_id = t.user_id)
  window w as (partition by t.user_id order by t.created_at, t.id rows unbounded preceding)
), point as materialized (
  -- avg_cost_paise is in whole paise, so "at cost" has that much room.
  select ph.ts, abs(ph.holdings_value_paise - b.cost) <= 0.5 * b.qty * b.n + b.n as at_cost
    from buys b
    join public.portfolio_history ph on ph.user_id = b.user_id and ph.ts = b.created_at and ph.source = 'trade' and ph.at_prices is null
   where not b.sold and b.created_at >= timestamptz '2026-10-01 00:00+05:30'
     and (b.first_at at time zone 'Asia/Kolkata')::date < (b.created_at at time zone 'Asia/Kolkata')::date
     and 0.5 * b.qty * b.n + b.n < 0.001 * b.cost
), wrong as (
  -- What does not fit with the moment at this point: market prices before it, cost from it on.
  select ts, count(*) filter (where not at_cost) over before + count(*) filter (where at_cost) over () - count(*) filter (where at_cost) over before as n
    from point
  window before as (order by ts rows between unbounded preceding and 1 preceding)
), cut as (
  select ts from wrong order by n, ts desc limit 1
), line as (
  select 0 as part, null::date as day, 'market prices since ' || to_char(c.ts at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS.US') as what,
         count(*) filter (where p.ts < c.ts and p.at_cost) as at_cost_before, count(*) filter (where p.ts < c.ts and not p.at_cost) as at_prices_before,
         count(*) filter (where p.ts >= c.ts and p.at_cost) as at_cost_after, count(*) filter (where p.ts >= c.ts and not p.at_cost) as at_prices_after
    from point p cross join cut c group by c.ts
  union all
  select 1, (p.ts at time zone 'Asia/Kolkata')::date, 'day',
         count(*) filter (where p.ts < c.ts and p.at_cost), count(*) filter (where p.ts < c.ts and not p.at_cost),
         count(*) filter (where p.ts >= c.ts and p.at_cost), count(*) filter (where p.ts >= c.ts and not p.at_cost)
    from point p cross join cut c group by 2
)
select what, day, at_cost_before, at_prices_before, at_cost_after, at_prices_after from line order by part, day;

-- How many points the file will mark, and the refunds it puts into them:
-- (put the moment of the first line in place of MOMENT)
-- select count(distinct ph.id) as points, count(distinct f.id) as refunds, count(distinct f.user_id) as students
--   from public.price_refunds f
--   join public.portfolio_history ph on ph.user_id = f.user_id and ph.ts >= f.bought_at and ph.ts < f.taken_at
--  where f.status = 'taken' and f.days_done_at is not null and f.side = 'BUY'
--    and ph.source = 'trade' and ph.at_prices is null and ph.ts >= timestamptz 'MOMENT+05:30';
