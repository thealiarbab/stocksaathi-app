-- The weekly email: what a reset, an old refund and a coming dividend do to it
-- (1 January 2027, live since 1 January 2027, 20:15).
--
-- 1. After a reset the email compared with the money from before it: "+₹1,80,000.00"
--    for somebody who had just started again. A nightly value from before the first
--    trade that is there now does not count any more. Repaired here and not in the
--    reset: this also covers the resets already done, nothing is deleted, and the
--    graph on the portfolio page stays as it is.
-- 2. A price refund that was taken before 2026-12-28r is not in the saved days and
--    read like a gain of the week. It is added to the older value. No row is changed.
-- 3. The list has an order (user id), so a second run makes the same batches.
-- 4. New: weekly_report_dividends() says what is on its way.
--
-- After 2027-01-02f, 2027-01-02i, 2026-12-28r and 2027-01-03c (that one would put the
-- older weekly_report_days back). Before or after the website, both work.
-- Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-06k_weekly_email_after_a_reset.undo.sql
begin;
set local lock_timeout = '3s';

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
    -- A reset takes the trades away but not the nightly values. Before the first
    -- trade that is there now, the account held its starting money and nothing else.
    select u.id, n.total_value_paise v_now,
      coalesce(
        -- A refund for a wrong price that came in between and is not in the saved
        -- days (days_done_at is empty) is no gain of this week.
        o.total_value_paise + coalesce((select sum(r.refund_paise) from public.price_refunds r
           where r.user_id = u.id and r.status = 'taken' and r.days_done_at is null
             and r.bought_at <= o.ts and r.taken_at > o.ts and r.taken_at <= n.ts), 0)::bigint,
        (select pf.starting_cash_paise from public.portfolios pf where pf.user_id = u.id)) v_then
    from users u
    cross join lateral (select min(t.created_at) as at from public.transactions t where t.user_id = u.id) f
    left join lateral (select h.ts, h.total_value_paise from public.portfolio_history h
       where h.user_id = u.id and h.source = 'daily_snapshot' and h.ts >= f.at
         and h.ts > now() - interval '7 days' order by h.ts desc limit 1) n on true
    left join lateral (select h.ts, h.total_value_paise from public.portfolio_history h
       where h.user_id = u.id and h.source = 'daily_snapshot' and h.ts >= f.at
         and h.ts <= now() - interval '7 days' order by h.ts desc limit 1) o on true),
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
  order by u.id
  limit greatest(1, least(p_limit, 5000));
$function$;
revoke all on function public.weekly_report_due(integer) from public, anon, authenticated;
grant execute on function public.weekly_report_due(integer) to service_role;

create or replace function public.weekly_report_days(p_users uuid[])
returns table (user_id uuid, since date, from_start boolean, held int)
language sql stable security definer set search_path = public, pg_temp as $$
  -- An older account without a value from then (it was set back since): the start,
  -- without a day.
  select p.id,
         (case when s.ts is not null then s.ts when p.created_at > now() - interval '7 days' then p.created_at end
          at time zone 'Asia/Kolkata')::date,
         s.ts is null,
         (select count(*)::int from public.holdings h where h.user_id = p.id and h.qty > 0 and left(h.symbol, 3) <> 'MF_')
  from public.profiles p
  left join lateral (select h.ts from public.portfolio_history h
                      where h.user_id = p.id and h.source = 'daily_snapshot' and h.ts <= now() - interval '7 days'
                        and h.ts >= (select min(t.created_at) from public.transactions t where t.user_id = p.id)
                      order by h.ts desc limit 1) s on true
  where p.id = any(p_users);
$$;
revoke all on function public.weekly_report_days(uuid[]) from public, anon, authenticated;
grant execute on function public.weekly_report_days(uuid[]) to service_role;

-- One row for each student with dividends on their way: the sum, how many, and the next one.
create or replace function public.weekly_report_dividends(p_users uuid[])
returns table (user_id uuid, coming_paise bigint, coming_n int, coming_symbol text, coming_on date)
language sql stable security definer set search_path = public, pg_temp as $$
  select d.user_id, sum(d.value_paise)::bigint, count(*)::int,
         (array_agg(d.symbol order by d.pay_on, d.symbol))[1], min(d.pay_on)
  from public.dividend_payouts d
  where d.user_id = any(p_users) and d.status = 'coming'
  group by d.user_id;
$$;
revoke all on function public.weekly_report_dividends(uuid[]) from public, anon, authenticated;
grant execute on function public.weekly_report_dividends(uuid[]) to service_role;

commit;
