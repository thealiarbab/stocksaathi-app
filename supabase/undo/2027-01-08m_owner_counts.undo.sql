-- Undo of 2027-01-08m: the eight functions count as before. Before or after the website
-- (without saved_prices() the report card takes the saved quotes alone, as before).
begin;
set local lock_timeout = '3s';
do $mig$
declare
  -- function, how often the piece stands there, the piece, what comes in its place
  v_jobs constant text[][] := array[
    [$t$public.admin_signup_stats_light()$t$, $t$1$t$, $t$    left join auth.users u on u.id = p.id
   where p.id not in (select uid from public.ops_test_accounts)
)$t$, $t$    left join auth.users u on u.id = p.id
)$t$],
    [$t$public.admin_signup_stats()$t$, $t$1$t$, $t$ as lt from profiles p where p.id not in (select uid from public.ops_test_accounts)
)$t$, $t$ as lt from profiles p
)$t$],
    [$t$public.admin_signup_stats()$t$, $t$1$t$, $t$- 90 and user_id not in (select uid from public.ops_test_accounts) group by day$t$, $t$- 90 group by day$t$],
    [$t$public.admin_signup_stats()$t$, $t$1$t$, $t$from user_events where (user_id is null or user_id not in (select uid from public.ops_test_accounts)) and kind = 'page_view' and$t$, $t$from user_events where kind = 'page_view' and$t$],
    [$t$public.admin_signup_stats()$t$, $t$1$t$, $t$from transactions where user_id not in (select uid from public.ops_test_accounts) and created_at >$t$, $t$from transactions where created_at >$t$],
    [$t$public.admin_signup_stats()$t$, $t$1$t$, $t$from coach_messages where user_id not in (select uid from public.ops_test_accounts) and created_at >$t$, $t$from coach_messages where created_at >$t$],
    [$t$public.admin_growth(integer)$t$, $t$1$t$, $t$(select count(*) from (select distinct t.user_id from public.transactions t where t.created_at >= w.since and t.user_id not in (select uid from public.ops_test_accounts)) y
        where exists (select 1 from public.user_events e where e.user_id = y.user_id and e.occurred_at >= w.since)) as traded,$t$, $t$(select count(distinct t.user_id) from public.transactions t where t.created_at >= w.since) as traded,$t$],
    [$t$public.admin_growth(integer)$t$, $t$1$t$, $t$select w.days, count(distinct e.user_id) as n from win w join public.user_events e on e.occurred_at >= w.since and e.user_id not in (select uid from public.ops_test_accounts) group by$t$, $t$select w.days, count(distinct e.user_id) as n from win w join public.user_events e on e.occurred_at >= w.since group by$t$],
    [$t$public.admin_growth(integer)$t$, $t$1$t$, $t$from public.limit_orders o where o.user_id not in (select uid from public.ops_test_accounts) and coalesce(o.order_type, 'LIMIT') = 'LIMIT' and$t$, $t$from public.limit_orders o where coalesce(o.order_type, 'LIMIT') = 'LIMIT' and$t$],
    [$t$public.admin_growth(integer)$t$, $t$1$t$, $t$from public.limit_orders o where o.user_id not in (select uid from public.ops_test_accounts) and o.order_type = 'AMO_MARKET' and$t$, $t$from public.limit_orders o where o.order_type = 'AMO_MARKET' and$t$],
    [$t$public.admin_growth(integer)$t$, $t$1$t$, $t$from public.limit_orders o where o.user_id not in (select uid from public.ops_test_accounts) and o.order_type = 'MF' and$t$, $t$from public.limit_orders o where o.order_type = 'MF' and$t$],
    [$t$public.admin_growth(integer)$t$, $t$1$t$, $t$(select count(distinct e.user_id) from public.user_events e where e.user_id not in (select uid from public.ops_test_accounts) and e.kind = 'replay_start' and$t$, $t$(select count(distinct e.user_id) from public.user_events e where e.kind = 'replay_start' and$t$],
    [$t$public.admin_growth(integer)$t$, $t$1$t$, $t$(select count(distinct e.user_id) from public.user_events e where e.user_id not in (select uid from public.ops_test_accounts) and e.kind = 'replay_finish' and$t$, $t$(select count(distinct e.user_id) from public.user_events e where e.kind = 'replay_finish' and$t$],
    [$t$public.admin_growth(integer)$t$, $t$1$t$, $t$(select count(distinct e.user_id) from public.user_events e where e.user_id not in (select uid from public.ops_test_accounts) and e.kind = 'watchlist_add' and$t$, $t$(select count(distinct e.user_id) from public.user_events e where e.kind = 'watchlist_add' and$t$],
    [$t$public.admin_growth(integer)$t$, $t$2$t$, $t$(select count(distinct e.user_id) from public.user_events e where e.user_id not in (select uid from public.ops_test_accounts) and e.kind = 'page_view' and$t$, $t$(select count(distinct e.user_id) from public.user_events e where e.kind = 'page_view' and$t$],
    [$t$public.admin_growth(integer)$t$, $t$3$t$, $t$(select count(distinct c.user_id) from public.coach_messages c where c.user_id not in (select uid from public.ops_test_accounts) and$t$, $t$(select count(distinct c.user_id) from public.coach_messages c where$t$],
    [$t$public.admin_day_replay(date)$t$, $t$2$t$, $t$from public.transactions where user_id not in (select uid from public.ops_test_accounts) and created_at >=$t$, $t$from public.transactions where created_at >=$t$],
    [$t$public.admin_day_replay(date)$t$, $t$2$t$, $t$from public.coach_messages where user_id not in (select uid from public.ops_test_accounts) and created_at >=$t$, $t$from public.coach_messages where created_at >=$t$],
    [$t$public.admin_day_replay(date)$t$, $t$3$t$, $t$from public.profiles where id not in (select uid from public.ops_test_accounts) and created_at >=$t$, $t$from public.profiles where created_at >=$t$],
    [$t$public.admin_day_replay(date)$t$, $t$1$t$, $t$from public.limit_orders o where o.user_id not in (select uid from public.ops_test_accounts) and o.filled_at >=$t$, $t$from public.limit_orders o where o.filled_at >=$t$],
    [$t$public.admin_machines()$t$, $t$1$t$, $t$from public.limit_orders where status = 'pending'$t$, $t$from public.limit_orders where status = 'PENDING'$t$],
    [$t$public.admin_overview()$t$, $t$1$t$, $t$from public.transactions where user_id not in (select uid from public.ops_test_accounts) group by user_id$t$, $t$from public.transactions group by user_id$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$'transactions', (select count(*) from public.transactions where user_id not in (select uid from public.ops_test_accounts))$t$, $t$'transactions', (select count(*) from public.transactions)$t$],
    [$t$public.admin_overview()$t$, $t$1$t$, $t$from public.coach_messages where user_id not in (select uid from public.ops_test_accounts) group by user_id$t$, $t$from public.coach_messages group by user_id$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$'coach_messages', (select count(*) from public.coach_messages where user_id not in (select uid from public.ops_test_accounts))$t$, $t$'coach_messages', (select count(*) from public.coach_messages)$t$],
    [$t$public.admin_overview()$t$, $t$1$t$, $t$from public.holdings where user_id not in (select uid from public.ops_test_accounts) group by user_id$t$, $t$from public.holdings group by user_id$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$'holdings', (select count(*) from public.holdings where user_id not in (select uid from public.ops_test_accounts))$t$, $t$'holdings', (select count(*) from public.holdings)$t$],
    [$t$public.admin_overview()$t$, $t$1$t$, $t$from public.watchlist where user_id not in (select uid from public.ops_test_accounts) group by user_id$t$, $t$from public.watchlist group by user_id$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$'watchlist', (select count(*) from public.watchlist where user_id not in (select uid from public.ops_test_accounts))$t$, $t$'watchlist', (select count(*) from public.watchlist)$t$],
    [$t$public.admin_overview()$t$, $t$1$t$, $t$from public.limit_orders where user_id not in (select uid from public.ops_test_accounts) group by user_id$t$, $t$from public.limit_orders group by user_id$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$'limit_orders', (select count(*) from public.limit_orders where user_id not in (select uid from public.ops_test_accounts))$t$, $t$'limit_orders', (select count(*) from public.limit_orders)$t$],
    [$t$public.admin_overview()$t$, $t$1$t$, $t$left join public.user_last_seen ls on ls.user_id = p.id
        where p.id not in (select uid from public.ops_test_accounts)
$t$, $t$left join public.user_last_seen ls on ls.user_id = p.id
$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$'users', (select count(*) from public.profiles where id not in (select uid from public.ops_test_accounts)),$t$, $t$'users', (select count(*) from public.profiles),$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$from public.profiles where id not in (select uid from public.ops_test_accounts) and onboarded)$t$, $t$from public.profiles where onboarded)$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$(select distinct user_id from public.transactions where user_id not in (select uid from public.ops_test_accounts)) t$t$, $t$(select distinct user_id from public.transactions) t$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$from public.portfolios pf
       where pf.user_id not in (select uid from public.ops_test_accounts) and not$t$, $t$from public.portfolios pf
       where not$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$and o.side = 'BUY'
         and o.user_id not in (select uid from public.ops_test_accounts) and not$t$, $t$and o.side = 'BUY'
         and not$t$],
    [$t$public.admin_totals()$t$, $t$1$t$, $t$      with px as materialized (select s.symbol, public._saved_price_paise(s.symbol) as price from (select distinct symbol from public.holdings) s)
      select coalesce(sum(round(h.qty * coalesce(px.price, h.avg_cost_paise))), 0)
        from public.holdings h
        left join px on px.symbol = h.symbol
       where h.user_id not in (select uid from public.ops_test_accounts) and not$t$, $t$      select coalesce(sum(round(h.qty * coalesce(nullif(q.price_paise, 0), round(nullif(m.nav, 0) * 100), h.avg_cost_paise))), 0)
        from public.holdings h
        left join public.quote_cache q on q.symbol = h.symbol and h.symbol not like 'MF\_%'
        left join public.mf_master m on m.symbol = h.symbol and h.symbol like 'MF\_%'
       where not$t$],
    [$t$public.admin_returns()$t$, $t$1$t$, $t$  with px as materialized (
    select s.symbol, public._saved_price_paise(s.symbol) as price from (select distinct symbol from public.holdings) s
  ), held as ($t$, $t$  with held as ($t$],
    [$t$public.admin_returns()$t$, $t$1$t$, $t$sum(round(h.qty * coalesce(px.price, h.avg_cost_paise))) worth
      from public.holdings h
      left join px on px.symbol = h.symbol
$t$, $t$sum(round(h.qty * coalesce(nullif(q.price_paise, 0), round(nullif(m.nav, 0) * 100), h.avg_cost_paise))) worth
      from public.holdings h
      left join public.quote_cache q on q.symbol = h.symbol and h.symbol not like 'MF\_%'
      left join public.mf_master m on m.symbol = h.symbol and h.symbol like 'MF\_%'
$t$]];
  v_fn text; v_def text; v_new text; v_from text; v_to text; i int;
begin
  foreach v_fn in array array['public.admin_signup_stats_light()', 'public.admin_signup_stats()', 'public.admin_growth(integer)', 'public.admin_day_replay(date)', 'public.admin_machines()', 'public.admin_overview()', 'public.admin_totals()', 'public.admin_returns()'] loop
    v_def := replace(pg_get_functiondef(v_fn::regprocedure), E'\r', ''); v_new := v_def;
    for i in 1..array_length(v_jobs, 1) loop
      if v_jobs[i][1] <> v_fn then continue; end if;
      v_from := replace(v_jobs[i][3], E'\r', ''); v_to := replace(v_jobs[i][4], E'\r', '');
      if position(v_from in v_new) = 0 then continue; end if;   -- undone already
      if (length(v_new) - length(replace(v_new, v_from, ''))) <> length(v_from) * v_jobs[i][2]::int then
        raise exception 'STOP: the text of % is not the one expected (%). Nothing was changed.', v_fn, left(v_from, 60);
      end if;
      v_new := replace(v_new, v_from, v_to);
    end loop;
    if v_new <> v_def then execute v_new; end if;   -- put together whole, put in once
  end loop;
end $mig$;
drop function if exists public.saved_prices(text[]);
commit;
