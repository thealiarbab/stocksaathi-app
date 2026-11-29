-- Ops watcher repair, second part (29 Nov 2026): three things found while
-- building the first.
--
--   * The collector's heartbeat table was unlogged, so its one row was lost
--     when Postgres restarted (11 or 25 Nov) and ops_db_pulse's UPDATE has
--     matched nothing since: "collector_seen" read "never", and the check
--     that the collector is alive could not fail. The table is made a normal
--     one and the row put back.
--   * ops_mute on a parked issue would have turned the park back into a mute
--     with an end date (the agent's prompt still says "mute" until the owner
--     changes it). A park now stays a park; the reason is noted.
--   * The collector needs the commit of a fix to know which build holds it
--     (reports from older builds say nothing about the fix): ops_db_pulse
--     sends fix_commit with a status change.
--
-- A table setting, one row put back, two functions replaced. Nothing is taken away.

alter table public.ops_collector_seen set logged;
insert into public.ops_collector_seen (id) values (true) on conflict do nothing;

create or replace function public.ops_mute(p_actor text, p_issue bigint, p_reason text, p_days integer default 30)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz := now() + make_interval(days => least(greatest(coalesce(p_days, 30), 1), 180));
  v_parked boolean;
begin
  perform public._ops_actor(p_actor);
  if length(trim(coalesce(p_reason, ''))) < 8 then
    return jsonb_build_object('ok', false, 'why', 'ignoring needs a reason');
  end if;
  select status = 'ignored' and parked_at is not null into v_parked from public.ops_issues where id = p_issue for update;
  if coalesce(v_parked, false) then
    -- Parked for good already. A mute with an end date would bring it back
    -- as open when it ends, which is what parking is there to stop.
    update public.ops_issues set claimed_by = null, lease_until = null where id = p_issue;
    perform public._ops_log(p_issue, p_actor, 'park_kept', jsonb_build_object('reason', p_reason));
    return jsonb_build_object('ok', true, 'parked', true,
      'note', 'This issue is parked for good and stays parked; your reason is noted. It reopens by itself only when a day goes well above the rate it was parked at. The owner reopens it by hand with ops_release.');
  end if;
  update public.ops_mutes set lifted_at = now(), lifted_why = 'replaced by a newer mute' where issue_id = p_issue and lifted_at is null;
  update public.ops_issues
     set status = 'ignored', muted_until = v_until, mute_reason = p_reason,
         cause = coalesce(nullif(btrim(cause), ''), p_reason),
         status_changed_at = now(), status_changed_by = p_actor,
         claimed_by = null, lease_until = null
   where id = p_issue;
  insert into public.ops_mutes (issue_id, reason, who, expires_at) values (p_issue, p_reason, p_actor, v_until);
  perform public._ops_log(p_issue, p_actor, 'ignored', jsonb_build_object('reason', p_reason, 'until', v_until));
  return jsonb_build_object('ok', true, 'until', v_until,
    'note', 'A mute ends and the issue then comes back as open. For "not a fault of ours, nothing to change" use ops_park: it stays parked and reopens only if it grows.');
end $$;
revoke execute on function public.ops_mute(text, bigint, text, integer) from public, anon, authenticated;
grant execute on function public.ops_mute(text, bigint, text, integer) to service_role;

-- As in 2026-11-29a, plus fix_commit with every status change.
create or replace function public.ops_db_pulse(p_secret text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_cron_cursor bigint := nullif(p ->> 'cron_cursor', '')::bigint;
  v_net_cursor bigint := nullif(p ->> 'net_cursor', '')::bigint;
  v_since timestamptz := nullif(p ->> 'since', '')::timestamptz;
  v_jobs jsonb; v_hash text; v_old jsonb; v_changed jsonb := '[]'::jsonb;
  v_runs jsonb; v_running jsonb; v_block bigint; v_max_run bigint;
  v_fails jsonb; v_max_net bigint;
  v_conns integer; v_active integer; v_longest numeric; v_longest_q text;
  v_db record; v_issues jsonb; v_watches jsonb;
  -- 2 = a collector that judges fixes by rate and knows the parked state.
  v_v integer := coalesce(nullif(p ->> 'v', '')::integer, 1);
  v_parks jsonb;
  r record;
begin
  if not public._ops_collector(p_secret) then
    return jsonb_build_object('ok', false);
  end if;
  update public.ops_collector_seen set at = now(), pulse_ms = nullif(p ->> 'ms', '')::integer where id;

  -- Scheduled jobs: the list, and whether it changed since last minute.
  select coalesce(jsonb_agg(jsonb_build_object('id', jobid, 'name', coalesce(jobname, 'job ' || jobid),
           'schedule', schedule, 'active', active, 'cmd', md5(command)) order by jobid), '[]'::jsonb)
    into v_jobs from cron.job;
  v_hash := md5(v_jobs::text);
  select value into v_old from public.ops_config where key = 'cron_snapshot';
  if v_old is null then
    insert into public.ops_config (key, value, updated_by) values ('cron_snapshot', jsonb_build_object('hash', v_hash, 'jobs', v_jobs), 'db')
    on conflict (key) do nothing;
  elsif v_old ->> 'hash' is distinct from v_hash then
    for r in
      select coalesce(n.j ->> 'name', o.j ->> 'name') as job,
             case when n.j is null then 'removed'
                  when o.j is null then 'added'
                  when (o.j ->> 'active')::boolean and not (n.j ->> 'active')::boolean then 'deactivated'
                  when not (o.j ->> 'active')::boolean and (n.j ->> 'active')::boolean then 'activated'
                  when o.j ->> 'schedule' is distinct from n.j ->> 'schedule' then 'schedule'
                  when o.j ->> 'cmd' is distinct from n.j ->> 'cmd' then 'command'
                  else 'same' end as what,
             o.j ->> 'schedule' as old_schedule, n.j ->> 'schedule' as new_schedule
      from jsonb_array_elements(v_old -> 'jobs') o(j)
      full join jsonb_array_elements(v_jobs) n(j) on (o.j ->> 'id') = (n.j ->> 'id')
    loop
      if r.what <> 'same' then
        v_changed := v_changed || jsonb_build_object('job', r.job, 'what', r.what, 'from', r.old_schedule, 'to', r.new_schedule);
        insert into public.ops_changes (kind, component, ref, summary, actor, detail)
        values ('cron', r.job, r.job,
                format('Scheduled job %s: %s%s', r.job, r.what,
                       case when r.what = 'schedule' then format(' (%s -> %s)', r.old_schedule, r.new_schedule) else '' end),
                'db', jsonb_build_object('what', r.what, 'from', r.old_schedule, 'to', r.new_schedule));
      end if;
    end loop;
    update public.ops_config set value = jsonb_build_object('hash', v_hash, 'jobs', v_jobs), updated_at = now(), updated_by = 'db'
     where key = 'cron_snapshot';
  end if;

  -- Job runs since the cursor (primary-key range, a handful of rows a minute).
  -- Stops short of a run that is still going, so its result is not missed.
  if v_cron_cursor is null then
    select coalesce(max(runid), 0) - 300 into v_cron_cursor from cron.job_run_details;
  end if;
  select min(runid) into v_block from cron.job_run_details
   where runid > v_cron_cursor and status not in ('succeeded', 'failed')
     and coalesce(start_time, now()) > now() - interval '15 minutes';
  select coalesce(jsonb_agg(x order by (x ->> 'id')::bigint), '[]'::jsonb), max((x ->> 'id')::bigint)
    into v_runs, v_max_run
  from (select jsonb_build_object('id', runid, 'job', jobid, 'status', status, 'start', start_time,
                 'msg', case when status = 'failed' then left(return_message, 300) end) as x
          from cron.job_run_details
         where runid > v_cron_cursor and status in ('succeeded', 'failed')
           and (v_block is null or runid < v_block)
         order by runid limit 400) s;
  select coalesce(jsonb_agg(jsonb_build_object('job', jobid, 'start', start_time)), '[]'::jsonb) into v_running
    from cron.job_run_details
   where runid > v_cron_cursor and status not in ('succeeded', 'failed') and start_time > now() - interval '15 minutes';

  -- Calls the database itself made (order matcher, push, alert mail) that failed.
  if v_net_cursor is null then
    select coalesce(max(id), 0) into v_net_cursor from net._http_response;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'status', status_code, 'timed_out', timed_out, 'err', left(error_msg, 200)) order by id)
                    filter (where timed_out or error_msg is not null or status_code is null or status_code >= 400), '[]'::jsonb),
         max(id)
    into v_fails, v_max_net
    from net._http_response where id > v_net_cursor;

  -- Numbers Postgres already keeps in memory.
  select count(*), count(*) filter (where state = 'active' and pid <> pg_backend_pid())
    into v_conns, v_active from pg_stat_activity where datname = current_database();
  select extract(epoch from now() - query_start), left(query, 160) into v_longest, v_longest_q
    from pg_stat_activity
   where datname = current_database() and state = 'active' and backend_type = 'client backend' and pid <> pg_backend_pid()
   order by query_start limit 1;
  select deadlocks, blks_hit, blks_read, xact_commit, temp_files into v_db
    from pg_stat_database where datname = current_database();

  -- Mutes that ran out go back to open.
  for r in select id from public.ops_issues where status = 'ignored' and muted_until is not null and muted_until < now() loop
    perform set_config('ops.actor', 'db', true);
    update public.ops_issues set status = 'open', muted_until = null where id = r.id;
    update public.ops_mutes set lifted_at = now(), lifted_why = 'expired' where issue_id = r.id and lifted_at is null;
    perform public._ops_log(r.id, 'db', 'mute_expired', null);
  end loop;
  -- A fixer that stopped without letting go: release its claim.
  for r in select id, claimed_by from public.ops_issues where status = 'fixing' and lease_until < now() loop
    perform set_config('ops.actor', 'db', true);
    update public.ops_issues set status = 'open', claimed_by = null, lease_until = null where id = r.id;
    perform public._ops_log(r.id, 'db', 'lease_expired', jsonb_build_object('was', r.claimed_by));
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'fp', fingerprint, 'status', status, 'fixed_at', fixed_at, 'fix_deploy', fix_deploy,
                                               'fix_commit', fix_commit, 'parked', parked_at is not null)), '[]'::jsonb)
    into v_issues
    from (select id, fingerprint, status, fixed_at, fix_deploy, fix_commit, parked_at from public.ops_issues
           where v_since is not null and status_changed_at > v_since - interval '5 seconds' and status_changed_by <> 'collector'
           order by status_changed_at limit 50) i;
  -- Parked issues whose daily rate the collector has not measured yet. Sent
  -- every minute until it answers with ops_park_rate.
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'fp', fingerprint)), '[]'::jsonb)
    into v_parks
    from (select id, fingerprint from public.ops_issues
           where status = 'ignored' and parked_at is not null and park_rate_by is distinct from 'collector'
           order by parked_at limit 20) k;
  select coalesce(jsonb_agg(jsonb_build_object('attempt_id', a.id, 'issue_id', a.issue_id, 'fp', i.fingerprint,
                    'live_at', a.live_at, 'change_ref', a.change_ref, 'expected', a.expected,
                    'rejudged', a.rejudged_at is not null)), '[]'::jsonb)
    into v_watches
    from public.ops_attempts a join public.ops_issues i on i.id = a.issue_id
   where a.live_at is not null and a.verdict is null and a.live_at > now() - interval '21 days'
     -- A withdrawn verdict is judged again only by a collector that can do it
     -- from history; an older one would rerun its first-ten-minutes check
     -- over days of data.
     and (a.rejudged_at is null or v_v >= 2);

  return jsonb_build_object(
    'ok', true, 'now', now(),
    'max_conn', current_setting('max_connections')::integer,
    'conns', v_conns, 'active', v_active,
    'longest_s', coalesce(round(v_longest), 0), 'longest_q', v_longest_q,
    'dead', v_db.deadlocks, 'hit', v_db.blks_hit, 'read', v_db.blks_read, 'commits', v_db.xact_commit, 'temp', v_db.temp_files,
    'ins', jsonb_build_object(
      'signups', pg_stat_get_tuples_inserted('auth.users'::regclass),
      'trades', pg_stat_get_tuples_inserted('public.transactions'::regclass),
      'views', pg_stat_get_tuples_inserted('public.web_events'::regclass),
      'actions', pg_stat_get_tuples_inserted('public.user_events'::regclass),
      'ai', pg_stat_get_tuples_inserted('public.llm_usage'::regclass)),
    'cron', jsonb_build_object('jobs', v_jobs, 'runs', v_runs, 'running', v_running,
                               'cursor', coalesce(v_max_run, v_cron_cursor), 'changed', v_changed),
    'net', jsonb_build_object('cursor', coalesce(v_max_net, v_net_cursor), 'fails', v_fails),
    'issues', v_issues, 'watches', v_watches, 'parks', v_parks,
    'freeze', coalesce((select (value ->> 'on')::boolean from public.ops_config where key = 'freeze'), false));
end $$;
revoke execute on function public.ops_db_pulse(text, jsonb) from public, authenticated;
grant execute on function public.ops_db_pulse(text, jsonb) to anon;
