-- /a > Students > Totals and leaderboards showed trades, coach messages and
-- row counts from 9 Nov 2026: admin_overview() read two cache tables whose
-- hourly refresh job is switched off. It now counts when the page is opened
-- (about a second for 12,500 students). The switched-off job stays off: the
-- work is done only while an owner looks.
--
-- admin_totals() is the small version the open page asks for again and again:
-- one row of sums, no student list. Admin accounts are left out of the money
-- sums (one holds 999,999,999,999 shares of 12 stocks for testing).
create or replace function public.admin_overview()
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  with tx as materialized (
    select user_id, count(*) as n, sum(value_paise) as traded,
           sum(case when pg_catalog.jsonb_typeof(bias_flags) = 'array'
                    then pg_catalog.jsonb_array_length(bias_flags) else 0 end) as flags,
           max(created_at) as last_at
      from public.transactions group by user_id
  ), co as materialized (
    select user_id, count(*) as n from public.coach_messages group by user_id
  ), ho as materialized (
    select user_id, count(*) as n, sum(qty * avg_cost_paise) as cost from public.holdings group by user_id
  ), wl as materialized (
    select user_id, count(*) as n from public.watchlist group by user_id
  ), lo as materialized (
    select user_id, count(*) as n from public.limit_orders group by user_id
  )
  select pg_catalog.jsonb_build_object(
    'users',
    coalesce(
      (
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_array(
            p.id, p.username, p.display_name, p.email, p.age, p.school, p.class_code, p.city,
            p.risk_profile, p.avatar_color, p.onboarded, p.created_at, p.updated_at,
            pf.cash_paise, pf.starting_cash_paise, pf.updated_at,
            coalesce(round(ho.cost), 0), coalesce(ho.n, 0),
            coalesce(tx.n, 0), coalesce(tx.traded, 0),
            coalesce(tx.flags, 0), tx.last_at,
            coalesce(co.n, 0), coalesce(wl.n, 0),
            coalesce(lo.n, 0),
            p.heard_from, p.heard_from_detail,
            ls.last_seen_at
          )
          order by p.created_at desc, p.id desc
        )
        from public.profiles p
        left join public.portfolios pf on pf.user_id = p.id
        left join tx on tx.user_id = p.id
        left join co on co.user_id = p.id
        left join ho on ho.user_id = p.id
        left join wl on wl.user_id = p.id
        left join lo on lo.user_id = p.id
        left join public.user_last_seen ls on ls.user_id = p.id
      ),
      '[]'::jsonb
    ),
    'admins', (select coalesce(pg_catalog.jsonb_agg(a.user_id), '[]'::jsonb) from public.admin_users a),
    'counts',
    pg_catalog.jsonb_build_object(
      'profiles', (select count(*) from public.profiles),
      'portfolios', (select count(*) from public.portfolios),
      'transactions', (select coalesce(sum(n), 0) from tx),
      'coach_messages', (select coalesce(sum(n), 0) from co),
      'holdings', (select coalesce(sum(n), 0) from ho),
      'watchlist', (select coalesce(sum(n), 0) from wl),
      'limit_orders', (select coalesce(sum(n), 0) from lo),
      'ai_response_cache', (select count(*) from public.ai_response_cache),
      'quote_cache', (select count(*) from public.quote_cache),
      'dhan_instruments', (select count(*) from public.dhan_instruments),
      'admin_audit_log', (select count(*) from public.admin_audit_log),
      'portfolio_history', (select count(*) from public.portfolio_history)
    )
  );
$function$;

create or replace function public.admin_totals()
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select pg_catalog.jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'onboarded', (select count(*) from public.profiles where onboarded),
    'traded', (select count(*) from (select distinct user_id from public.transactions) t),
    'cash_paise', (
      select coalesce(sum(pf.cash_paise), 0) from public.portfolios pf
       where not exists (select 1 from public.admin_users a where a.user_id = pf.user_id)),
    'held_paise', (
      select coalesce(sum(o.reserved_cash), 0) from public.limit_orders o
       where o.status = 'pending' and o.side = 'BUY'
         and not exists (select 1 from public.admin_users a where a.user_id = o.user_id)),
    'worth_paise', (
      select coalesce(sum(round(h.qty * coalesce(nullif(q.price_paise, 0), round(nullif(m.nav, 0) * 100), h.avg_cost_paise))), 0)
        from public.holdings h
        left join public.quote_cache q on q.symbol = h.symbol and h.symbol not like 'MF\_%'
        left join public.mf_master m on m.symbol = h.symbol and h.symbol like 'MF\_%'
       where not exists (select 1 from public.admin_users a where a.user_id = h.user_id)),
    'counts', pg_catalog.jsonb_build_object(
      'profiles', (select count(*) from public.profiles),
      'portfolios', (select count(*) from public.portfolios),
      'transactions', (select count(*) from public.transactions),
      'coach_messages', (select count(*) from public.coach_messages),
      'holdings', (select count(*) from public.holdings),
      'watchlist', (select count(*) from public.watchlist),
      'limit_orders', (select count(*) from public.limit_orders)
    )
  );
$function$;

revoke all on function public.admin_overview() from public, anon, authenticated;
grant execute on function public.admin_overview() to service_role;
revoke all on function public.admin_totals() from public, anon, authenticated;
grant execute on function public.admin_totals() to service_role;
