-- A bonus is no crash in "Down the most in 2 weeks", and a split is not the worst
-- share of the week in the weekly email (28 December 2026, NOT RUN YET).
--
-- 1. search_snapshot(): the 2-week change and the little line compared closes from
--    before and after a split or bonus as they are. With 1 for 1 a share stood
--    there with -50%; only steps above 2.5 were left out.
-- 2. weekly_report_due(): 1,000.00 to 100.00 after 1 to 10 was the worst, -90%.
-- The older close is now counted in today's share size (public.share_events).
-- Nothing else in the two functions is changed (2026-10-18d, 2026-11-26).
--
-- Before or after the website: the answers have the same shape. The list of the
-- companies is new with its next daily run. Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-02f_moves_over_a_split.undo.sql
create or replace function public.search_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with nse as (
  select symbol, trade_date, close_paise, prev_close_paise, series
    from nse_eod_prices
   where series in ('EQ', 'BE', 'BZ', 'SM', 'ST') and close_paise > 0
     and trade_date > current_date - 45
),
dates as (
  select trade_date, row_number() over (order by trade_date desc) as rn
    from (select distinct trade_date from nse) d
),
d0 as (select trade_date from dates where rn = 1),
d10 as (select trade_date from dates where rn = 11),
d14 as (select coalesce((select trade_date from dates where rn = 15), (select min(trade_date) from dates)) as trade_date),
eod as (
  select symbol, trade_date, close_paise, prev_close_paise, (series = 'EQ') as pref from nse
  union all
  select b.symbol, b.trade_date, b.close_paise, b.prev_close_paise, false
    from bse_eod_prices b
   where b.close_paise > 0 and b.trade_date > current_date - 45
     and not exists (select 1 from nse n where n.symbol = b.symbol)
),
-- Splits and bonus issues of these three weeks: a close before one is counted in
-- the share size of the last day. 100.00 before a bonus of 1 for 1 is 50.00.
ev as (
  select v.symbol, v.ex_date, v.factor::float8 as factor from share_events v, d0, d14
   where v.ex_date > d14.trade_date and v.ex_date <= d0.trade_date
),
daily as (
  select distinct on (e.symbol, e.trade_date) e.symbol, e.trade_date, e.prev_close_paise, e.pref,
         e.close_paise / coalesce((select round(exp(sum(ln(v.factor)))::numeric, 6) from ev v
                                    where v.symbol = e.symbol and v.ex_date > e.trade_date), 1) as close_paise
    from eod e, d14
   where e.trade_date >= d14.trade_date
   order by e.symbol, e.trade_date, e.pref desc
),
last as (
  select distinct on (symbol) symbol, trade_date, close_paise, prev_close_paise
    from daily
   order by symbol, trade_date desc
),
back as (
  select d.symbol, d.close_paise from daily d, d10 where d.trade_date = d10.trade_date
),
-- Last ~3 weeks of real closes per symbol, squeezed to a 36-level shape
-- (one 0-9a-z character per day) for the little charts on the Markets list.
shape as (
  select symbol,
         string_agg(substr('0123456789abcdefghijklmnopqrstuvwxyz',
                           (case when hi = lo then 18 else round(35.0 * (close_paise - lo) / (hi - lo))::int end) + 1, 1), '' order by trade_date) as sk
    from (select d.*, min(close_paise) over (partition by symbol) lo, max(close_paise) over (partition by symbol) hi from daily d) x
   group by symbol having count(*) >= 2
),
-- fundamentals_cache has rows that carry another company's numbers under a
-- stray ticker (FINANCE holds Bajaj Finance's, ANGEL holds Angel One's).
-- Keep a row only if the stock's own close sits inside (half to 1.5x) the
-- 52-week range on file, or, with no close, if no other ticker has the
-- identical market value or the identical 52-week high and low (STL carried
-- Nestle's, DRA carried Kotak's).
fund as (
  select f.*,
         coalesce(case
           when l.close_paise is not null
             then l.close_paise / 100.0 between f.fifty_two_week_low * 0.5 and f.fifty_two_week_high * 1.5
           else not exists (select 1 from fundamentals_cache g
                             where g.symbol <> f.symbol
                               and (g.market_cap = f.market_cap
                                    or (g.fifty_two_week_high = f.fifty_two_week_high and g.fifty_two_week_low = f.fifty_two_week_low)))
         end, true) as ok
    from fundamentals_cache f
    left join last l on l.symbol = f.symbol
),
syms as (
  select symbol from last
  union
  select symbol from fund where ok and symbol !~ '[.]' and market_cap > 0
)
select jsonb_build_object(
  'asOf', (select trade_date from d0),
  'cols', jsonb_build_array('s', 'p', 'd', 'r2w', 'mc', 'pe', 'dy', 'roe', 'de', 'b', 'hi', 'lo', 'sk'),
  'rows', coalesce(jsonb_agg(jsonb_build_array(
      s.symbol,
      round((l.close_paise / 100.0)::numeric, 2),
      case when l.trade_date = (select trade_date from d0) and l.prev_close_paise > 0
           then round((100.0 * (l.close_paise - l.prev_close_paise) / l.prev_close_paise)::numeric, 2) end,
      -- None across a split nobody has told us of (closes 2.5x apart in the window).
      case when b.close_paise > 0 and l.close_paise > 0 and coalesce(rg.ratio, 1) < 2.5
           then round((100.0 * (l.close_paise - b.close_paise) / b.close_paise)::numeric, 1) end,
      case when f.market_cap > 0 then round(f.market_cap / 1e7) end,
      case when f.pe_ratio > 0 and f.pe_ratio < 2000 then round(f.pe_ratio::numeric, 1) end,
      case when f.dividend_yield >= 0 and f.dividend_yield < 1 then round((f.dividend_yield * 100)::numeric, 2) end,
      case when f.roe is not null and abs(f.roe) < 10 then round((f.roe * 100)::numeric, 1) end,
      case when f.debt_to_equity >= 0 then round((f.debt_to_equity / 100)::numeric, 2) end,
      case when f.beta is not null then round(f.beta::numeric, 2) end,
      round(f.fifty_two_week_high::numeric, 2),
      round(f.fifty_two_week_low::numeric, 2),
      sh.sk
    ) order by s.symbol), '[]'::jsonb)
)
from syms s
left join last l on l.symbol = s.symbol
left join back b on b.symbol = s.symbol
left join fund f on f.symbol = s.symbol and f.ok
left join shape sh on sh.symbol = s.symbol
left join (select symbol, max(close_paise)::numeric / nullif(min(close_paise), 0) as ratio from daily group by symbol) rg on rg.symbol = s.symbol;
$$;

revoke all on function public.search_snapshot() from public, anon, authenticated;
grant execute on function public.search_snapshot() to service_role;

CREATE OR REPLACE FUNCTION public.weekly_report_due(p_limit integer DEFAULT 3000)
 RETURNS TABLE(user_id uuid, email text, display_name text, value_now bigint, value_then bigint, trades integer, best_symbol text, best_pct numeric, worst_symbol text, worst_pct numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with wk as (select (now() at time zone 'Asia/Kolkata')::date as today),
  users as materialized (
    select p.id, p.email, p.display_name
    from public.profiles p, wk
    where p.recap_emails and p.email like '%@%'
      and not public.in_holdout('recap', p.id)
      and not exists (select 1 from public.weekly_report_log l where l.user_id = p.id and l.week_of = wk.today)
      and (exists (select 1 from public.transactions t where t.user_id = p.id and t.created_at > now() - interval '30 days')
        or exists (select 1 from public.user_events e where e.user_id = p.id and e.occurred_at > now() - interval '30 days'))),
  snap as materialized (
    select u.id,
      (select h.total_value_paise from public.portfolio_history h where h.user_id = u.id and h.source = 'daily_snapshot'
         and h.ts > now() - interval '7 days' order by h.ts desc limit 1) v_now,
      coalesce(
        (select h.total_value_paise from public.portfolio_history h where h.user_id = u.id and h.source = 'daily_snapshot'
           and h.ts <= now() - interval '7 days' order by h.ts desc limit 1),
        (select pf.starting_cash_paise from public.portfolios pf where pf.user_id = u.id)) v_then
    from users u),
  eod as (
    select (select max(trade_date) from public.nse_eod_prices where trade_date <= (select today from wk)) d1,
           (select max(trade_date) from public.nse_eod_prices where trade_date <= (select today from wk) - 7) d0),
  moves as materialized (
    -- A split or a bonus in the week: the older close in the new share size.
    select h.user_id, h.symbol, 100.0 * (e1.close_paise * f.shares - e0.close_paise) / e0.close_paise pct
    from public.holdings h cross join eod
    join public.nse_eod_prices e1 on e1.symbol = h.symbol and e1.trade_date = eod.d1
    join public.nse_eod_prices e0 on e0.symbol = h.symbol and e0.trade_date = eod.d0
    cross join lateral (select coalesce(round(exp(sum(ln(v.factor::float8)))::numeric, 6), 1) as shares
      from public.share_events v where v.symbol = h.symbol and v.ex_date > eod.d0 and v.ex_date <= eod.d1) f
    where h.qty > 0 and e0.close_paise > 0 and h.first_bought_at <= (eod.d0::timestamp + time '15:30') at time zone 'Asia/Kolkata'
      and h.user_id in (select id from users)),
  best as (select distinct on (m.user_id) m.user_id, m.symbol, m.pct from moves m order by m.user_id, m.pct desc, m.symbol),
  worst as (select distinct on (m.user_id) m.user_id, m.symbol, m.pct from moves m order by m.user_id, m.pct asc, m.symbol),
  tr as (
    select t.user_id, count(*)::int n from public.transactions t
    where t.created_at > now() - interval '7 days' and t.user_id in (select id from users) group by t.user_id)
  select u.id, u.email, u.display_name, s.v_now, s.v_then,
         coalesce(tr.n, 0),
         b.symbol, round(b.pct, 2), w.symbol, round(w.pct, 2)
  from users u join snap s on s.id = u.id
  left join best b on b.user_id = u.id
  left join worst w on w.user_id = u.id
  left join tr on tr.user_id = u.id
  where s.v_now is not null and s.v_then > 0
  limit greatest(1, least(p_limit, 5000));
$function$;
revoke execute on function public.weekly_report_due(integer) from public, anon, authenticated;
grant execute on function public.weekly_report_due(integer) to service_role;
