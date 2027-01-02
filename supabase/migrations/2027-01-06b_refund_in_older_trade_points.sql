-- The refund also in the trade points of November and December (1 January 2027, NOT RUN YET).
--
-- 2026-12-28r put a taken refund into the saved days between the order and the tap.
-- It left out the points saved with a trade before 2026-12-28p, because those were
-- thought to count the shares at what was paid. That was so until about the end of
-- October; from then on they were saved at market prices. So for a refund of a buy
-- these points are still short of it: a small dip in "Value over time".
--
-- 1. Finds the moment since when the trade points are at market prices, by the rule of
--    supabase/checks/2027-01-06b_since_when_at_market_prices.sql (run that first and
--    look at it). Not clear, or not where it is expected: it stops, nothing changes.
-- 2. Sets at_prices on the trade points since then. Refunds taken from now on find them.
-- 3. Puts the refunds of buys that were already done without these points into them.
--    A refund of a sale was in them already. A refund whose days were never done
--    (days_done_at is null) is left to _price_refund_days, which finds them now.
--
-- trade_points_marked keeps each changed point with the amount that was added, for the
-- undo. Running the file twice changes nothing.
--
-- Needs 2026-12-28p and 2026-12-28r. Order: before or after the website, both work.
-- Undo: supabase/undo/2027-01-06b_refund_in_older_trade_points.undo.sql

begin;
set local lock_timeout = '3s';
set local statement_timeout = '90s';

create table if not exists public.trade_points_marked (
  point_id    uuid primary key,
  added_paise bigint not null default 0,
  marked_at   timestamptz not null default now()
);
alter table public.trade_points_marked enable row level security;
revoke all on table public.trade_points_marked from public, anon, authenticated;

do $do$
declare
  v_cut timestamptz;
  v_cost_before int; v_all_before int; v_cost_after int; v_all_after int;
  v_marked int; v_filled int;
begin
  if to_regprocedure('public._price_refund_days(uuid, timestamptz)') is null then
    raise exception 'STOP: 2026-12-28r is not in place. Nothing was changed.';
  end if;
  if exists (select 1 from public.trade_points_marked) then
    raise notice 'trade points at market prices: already marked, nothing changed';
    return;
  end if;
  -- A tap on "Put it in my cash" waits until this is done: it must see the marks.
  lock table public.price_refunds in share row exclusive mode;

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
  )
  select c.ts, count(*) filter (where p.ts < c.ts and p.at_cost), count(*) filter (where p.ts < c.ts),
         count(*) filter (where p.ts >= c.ts and p.at_cost), count(*) filter (where p.ts >= c.ts)
    into v_cut, v_cost_before, v_all_before, v_cost_after, v_all_after
    from point p cross join cut c group by c.ts;

  if v_cut is null or v_all_before < 20 or v_all_after < 20
     or v_cost_before < 0.9 * v_all_before or v_cost_after > 0.1 * v_all_after
     or v_cut < timestamptz '2026-10-14 00:00+05:30' or v_cut >= timestamptz '2026-12-01 00:00+05:30' then
    raise exception 'STOP: the moment is not clear (%: % of % at cost before, % of % after). Nothing was changed.',
      v_cut, v_cost_before, v_all_before, v_cost_after, v_all_after;
  end if;

  with marked as (
    update public.portfolio_history ph set at_prices = true
     where ph.source = 'trade' and ph.at_prices is null and ph.ts >= v_cut
    returning ph.id, ph.user_id, ph.ts
  )
  insert into public.trade_points_marked (point_id, added_paise)
  select m.id, coalesce(sum(f.refund_paise), 0)::bigint
    from marked m
    left join public.price_refunds f
      on f.user_id = m.user_id and f.status = 'taken' and f.side = 'BUY' and f.days_done_at is not null
     and m.ts >= f.bought_at and m.ts < f.taken_at
   group by m.id;
  get diagnostics v_marked = row_count;

  update public.portfolio_history ph
     set cash_paise = ph.cash_paise + k.added_paise, total_value_paise = ph.total_value_paise + k.added_paise
    from public.trade_points_marked k
   where k.point_id = ph.id and k.added_paise > 0;
  get diagnostics v_filled = row_count;

  -- A point that goes (a reset, a deleted account) takes its mark along. Not before the
  -- end: from here to the commit no trade can write its point.
  alter table public.trade_points_marked add constraint trade_points_marked_point_id_fkey
    foreign key (point_id) references public.portfolio_history(id) on delete cascade;

  raise notice 'market prices since %: % points marked, a refund put into % of them', v_cut, v_marked, v_filled;
end
$do$;

commit;
