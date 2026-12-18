-- Admin panel revamp (18 Dec 2026): two read-only summaries for the new
-- Machines & money and Replay tabs. Both are for the service role only.

-- One row of facts about the machines: database size and connections,
-- scheduled jobs in the last 24 hours, the biggest tables, how fresh the
-- price cache is, and AI models that have calls but no price row.
create or replace function public.admin_machines()
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select jsonb_build_object(
    'at', now(),
    'db_bytes', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'conns', (select count(*) from pg_catalog.pg_stat_activity),
    'max_conns', (select setting::int from pg_catalog.pg_settings where name = 'max_connections'),
    'tables', coalesce((select jsonb_agg(jsonb_build_array(t.relname, t.bytes) order by t.bytes desc) from (
        select c.relname, pg_catalog.pg_total_relation_size(c.oid) as bytes
        from pg_catalog.pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
        order by 2 desc limit 6) t), '[]'::jsonb),
    'cron', jsonb_build_object(
      'active', (select count(*) from cron.job where active),
      'runs_24h', (select count(*) from cron.job_run_details where start_time > now() - interval '24 hours'),
      'failed_24h', (select count(*) from cron.job_run_details where start_time > now() - interval '24 hours' and status = 'failed'),
      'jobs', coalesce((select jsonb_agg(x order by x.avg_s desc) from (
          select j.jobname as name, j.schedule, count(*) as runs,
                 count(*) filter (where d.status = 'failed') as failed,
                 round(avg(extract(epoch from (d.end_time - d.start_time)))::numeric, 2) as avg_s,
                 round(max(extract(epoch from (d.end_time - d.start_time)))::numeric, 2) as max_s,
                 max(d.start_time) as last_at
          from cron.job_run_details d join cron.job j on j.jobid = d.jobid
          where d.start_time > now() - interval '24 hours'
          group by j.jobname, j.schedule) x), '[]'::jsonb)),
    'quotes', (select jsonb_build_object(
        'total', count(*),
        'stale', count(*) filter (where updated_at < now() - interval '2 days'),
        'newest', max(updated_at)) from public.quote_cache),
    'orders_pending', (select count(*) from public.limit_orders where status = 'PENDING'),
    'unpriced', coalesce((select jsonb_agg(jsonb_build_array(u.model, u.calls)) from (
        select l.model, count(*) as calls
        from public.llm_usage l left join public.llm_prices p on p.model = l.model
        where l.ts > now() - interval '30 days' and l.upstream <> 'cache' and p.model is null and l.model is not null
        group by l.model) u), '[]'::jsonb)
  );
$$;
revoke all on function public.admin_machines() from public, anon, authenticated;
grant execute on function public.admin_machines() to service_role;

-- One Indian day in 96 quarter-hour slots, with the same weekday one week
-- earlier for comparison, and the day's notable events for the list under
-- the timeline. p_day is an Indian calendar date; null means today.
create or replace function public.admin_day_replay(p_day date default null)
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  with d as (select coalesce(p_day, (now() at time zone 'Asia/Kolkata')::date) as day),
  r as (select day, (day::timestamp at time zone 'Asia/Kolkata') as t0,
               ((day - 7)::timestamp at time zone 'Asia/Kolkata') as p0 from d),
  rate as (select coalesce((select value from public.llm_settings where key = 'usd_inr'), 88) as inr),
  slot as (select generate_series(0, 95) as s),
  su as (select floor(extract(epoch from (created_at - (select t0 from r))) / 900)::int as s, count(*) as n
         from public.profiles where created_at >= (select t0 from r) and created_at < (select t0 from r) + interval '1 day' group by 1),
  tr as (select floor(extract(epoch from (created_at - (select t0 from r))) / 900)::int as s, count(*) as n
         from public.transactions where created_at >= (select t0 from r) and created_at < (select t0 from r) + interval '1 day' group by 1),
  co as (select floor(extract(epoch from (created_at - (select t0 from r))) / 900)::int as s, count(*) as n
         from public.coach_messages where created_at >= (select t0 from r) and created_at < (select t0 from r) + interval '1 day' group by 1),
  ai as (select floor(extract(epoch from (l.ts - (select t0 from r))) / 900)::int as s,
                count(*) filter (where l.upstream <> 'cache' and not l.ok) as failed,
                sum((coalesce(l.input_tokens, 0) * p.in_usd + coalesce(l.output_tokens, 0) * p.out_usd
                     + coalesce(l.cache_read_tokens, 0) * coalesce(p.cache_read_usd, p.in_usd)
                     + coalesce(l.cache_write_tokens, 0) * coalesce(p.cache_write_usd, p.in_usd)) / 1e6) as usd
         from public.llm_usage l left join public.llm_prices p on p.model = l.model
         where l.ts >= (select t0 from r) and l.ts < (select t0 from r) + interval '1 day' group by 1),
  psu as (select floor(extract(epoch from (created_at - (select p0 from r))) / 900)::int as s, count(*) as n
         from public.profiles where created_at >= (select p0 from r) and created_at < (select p0 from r) + interval '1 day' group by 1),
  ptr as (select floor(extract(epoch from (created_at - (select p0 from r))) / 900)::int as s, count(*) as n
         from public.transactions where created_at >= (select p0 from r) and created_at < (select p0 from r) + interval '1 day' group by 1),
  pco as (select floor(extract(epoch from (created_at - (select p0 from r))) / 900)::int as s, count(*) as n
         from public.coach_messages where created_at >= (select p0 from r) and created_at < (select p0 from r) + interval '1 day' group by 1),
  pai as (select floor(extract(epoch from (l.ts - (select p0 from r))) / 900)::int as s,
                count(*) filter (where l.upstream <> 'cache' and not l.ok) as failed,
                sum((coalesce(l.input_tokens, 0) * p.in_usd + coalesce(l.output_tokens, 0) * p.out_usd
                     + coalesce(l.cache_read_tokens, 0) * coalesce(p.cache_read_usd, p.in_usd)
                     + coalesce(l.cache_write_tokens, 0) * coalesce(p.cache_write_usd, p.in_usd)) / 1e6) as usd
         from public.llm_usage l left join public.llm_prices p on p.model = l.model
         where l.ts >= (select p0 from r) and l.ts < (select p0 from r) + interval '1 day' group by 1),
  ev as (
    select created_at as ts, 'signup' as kind, coalesce(username, 'someone') as who, coalesce(school, '') as what
      from public.profiles where created_at >= (select t0 from r) and created_at < (select t0 from r) + interval '1 day'
    union all
    select l.ts, 'ai_failed', coalesce(l.op, ''), coalesce(l.status, '') || case when l.total_ms is not null then ' after ' || round(l.total_ms / 1000.0, 1) || ' s' else '' end
      from public.llm_usage l where l.ts >= (select t0 from r) and l.ts < (select t0 from r) + interval '1 day' and l.upstream <> 'cache' and not l.ok
    union all
    select o.filled_at, 'fill', o.symbol, o.side || ' ' || trim(trailing '.' from trim(trailing '0' from o.qty::text))
      from public.limit_orders o where o.filled_at >= (select t0 from r) and o.filled_at < (select t0 from r) + interval '1 day'
  )
  select jsonb_build_object(
    'day', (select day from r), 'prev_day', (select day - 7 from r), 'now', now(), 't0', (select t0 from r),
    'signups', (select jsonb_agg(coalesce(su.n, 0) order by slot.s) from slot left join su on su.s = slot.s),
    'trades', (select jsonb_agg(coalesce(tr.n, 0) order by slot.s) from slot left join tr on tr.s = slot.s),
    'coach', (select jsonb_agg(coalesce(co.n, 0) order by slot.s) from slot left join co on co.s = slot.s),
    'failed', (select jsonb_agg(coalesce(ai.failed, 0) order by slot.s) from slot left join ai on ai.s = slot.s),
    'inr', (select jsonb_agg(round((coalesce(ai.usd, 0) * (select inr from rate))::numeric, 2) order by slot.s) from slot left join ai on ai.s = slot.s),
    'prev', jsonb_build_object(
      'signups', (select jsonb_agg(coalesce(psu.n, 0) order by slot.s) from slot left join psu on psu.s = slot.s),
      'trades', (select jsonb_agg(coalesce(ptr.n, 0) order by slot.s) from slot left join ptr on ptr.s = slot.s),
      'coach', (select jsonb_agg(coalesce(pco.n, 0) order by slot.s) from slot left join pco on pco.s = slot.s),
      'failed', (select jsonb_agg(coalesce(pai.failed, 0) order by slot.s) from slot left join pai on pai.s = slot.s),
      'inr', (select jsonb_agg(round((coalesce(pai.usd, 0) * (select inr from rate))::numeric, 2) order by slot.s) from slot left join pai on pai.s = slot.s)),
    'events', coalesce((select jsonb_agg(jsonb_build_array(e.ts, e.kind, e.who, e.what) order by e.ts) from (select * from ev order by ts desc limit 600) e), '[]'::jsonb)
  );
$$;
revoke all on function public.admin_day_replay(date) from public, anon, authenticated;
grant execute on function public.admin_day_replay(date) to service_role;

-- Emails the site sent through Resend, from our own log: today (Indian day),
-- the last 30 days, how many bounced, and the split by kind.
create or replace function public.admin_email_stats()
returns jsonb
language sql
stable security definer
set search_path to ''
as $$
  select jsonb_build_object(
    'today', count(*) filter (where sent_at >= ((now() at time zone 'Asia/Kolkata')::date::timestamp at time zone 'Asia/Kolkata')),
    'd30', count(*),
    'failed_30d', count(*) filter (where last_event in ('bounced', 'complained', 'failed')),
    'clicked_30d', count(*) filter (where click_count > 0),
    'kinds', coalesce((select jsonb_agg(jsonb_build_array(k.kind, k.n) order by k.n desc) from (
        select kind, count(*) as n from public.email_log where sent_at > now() - interval '30 days' group by kind) k), '[]'::jsonb)
  )
  from public.email_log where sent_at > now() - interval '30 days';
$$;
revoke all on function public.admin_email_stats() from public, anon, authenticated;
grant execute on function public.admin_email_stats() to service_role;

-- Gemini (the fallback model) had calls but no price row, so its spend
-- counted as zero. Google list prices, standard paid tier, text, per 1M
-- tokens, read from ai.google.dev/gemini-api/docs/pricing on 19 Dec 2026.
insert into public.llm_prices (model, in_usd, out_usd, cache_read_usd, cache_write_usd, note, updated_at) values
 ('gemini-3.1-flash-lite', 0.25, 1.50, null, null, 'Google list price, standard paid tier, text; ai.google.dev/gemini-api/docs/pricing read 19 Dec 2026', now()),
 ('gemini-3-flash-preview', 0.50, 3.00, 0.05, null, 'Google list price, standard paid tier, text; ai.google.dev/gemini-api/docs/pricing read 19 Dec 2026', now())
on conflict (model) do nothing;
