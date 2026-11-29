-- Ops watcher repair, from the review of 29 Nov 2026.
--
-- What changes:
--   * "Not a bug" becomes final: ops_park() parks an issue for good, with the
--     cause written on it and the daily rate it was parked at. The collector
--     reopens it only when a day goes well above that rate (ops_issue_upsert
--     event 'unpark').
--   * A mute or a park always leaves the cause on the issue.
--   * A "no effect" verdict can be withdrawn and judged again
--     (ops_attempt_rejudge), and a collector from before the rate rule can no
--     longer record one.
--   * One row per agent start: the collector's run reference is the key
--     (ops_run_start, ops_episode_add), and a start nothing picked up is
--     marked as such instead of counting as a run that died.
--   * Small defects: ops_map_set took no one-character component ("/"),
--     ops_review_pack listed an issue once per mute row.
--
-- Columns are added and functions replaced; nothing is taken away.

alter table public.ops_issues add column if not exists parked_at timestamptz;
alter table public.ops_issues add column if not exists park_hits_day integer;
alter table public.ops_issues add column if not exists park_people_day integer;
alter table public.ops_issues add column if not exists park_rate_by text;
alter table public.ops_attempts add column if not exists rejudged_at timestamptz;
alter table public.ops_attempts add column if not exists rejudge_note text;
alter table public.ops_episodes add column if not exists session text;
alter table public.ops_episodes add column if not exists unpicked_at timestamptz;
create index if not exists ops_episodes_run_ref on public.ops_episodes (run_ref) where run_ref is not null;

-- ---------------------------------------------------------------------------
-- Guards (triggers).

-- Leaving "ignored" by any road ends a park: the rate an issue was parked at
-- belongs to that decision, not to the issue.
create or replace function public._ops_issue_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_actor text := coalesce(nullif(current_setting('ops.actor', true), ''), 'db');
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    new.status_changed_at := now();
    new.status_changed_by := v_actor;
    if old.status = 'ignored' then
      new.parked_at := null; new.park_hits_day := null; new.park_people_day := null; new.park_rate_by := null;
    end if;
    if new.status = 'fixed' then
      if coalesce(trim(new.cause), '') = '' then
        raise exception 'issue % cannot be marked fixed without a written cause', new.id;
      end if;
      if v_actor = 'owner' then
        if coalesce(trim(new.fix_note), '') = '' then
          raise exception 'issue % needs a note to be marked fixed by hand', new.id;
        end if;
      elsif not exists (select 1 from public.ops_attempts a
                        where (a.issue_id = new.id or a.id = new.same_fix_attempt)
                          and a.verdict = 'held' and a.verdict_by = 'collector') then
        raise exception 'issue % cannot be marked fixed: no attempt has a "held" verdict from the collector', new.id;
      end if;
      new.fixed_at := coalesce(new.fixed_at, now());
      new.closed_at := now();
      new.claimed_by := null; new.lease_until := null;
    elsif new.status in ('open', 'regressed') then
      new.closed_at := null; new.fixed_at := null;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public._ops_issue_guard() from public, anon, authenticated;

-- A verdict still cannot be changed by hand. The one way to take a "no
-- effect" back is ops_attempt_rejudge(), which says so for the length of its
-- own statement.
create or replace function public._ops_attempt_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.hypothesis is distinct from old.hypothesis or new.expected is distinct from old.expected
     or new.undo is distinct from old.undo or new.tier is distinct from old.tier
     or new.change_kind is distinct from old.change_kind or new.issue_id is distinct from old.issue_id then
    raise exception 'an attempt''s plan (hypothesis, expected, undo, tier, kind) cannot be changed after it is written';
  end if;
  if (new.verdict is distinct from old.verdict or new.verdict_by is distinct from old.verdict_by
      or new.watch_ok_at is distinct from old.watch_ok_at)
     and coalesce(current_setting('ops.verdict_by', true), '') not in ('collector', 'owner', 'fixer') then
    raise exception 'a verdict is set by ops_attempt_verdict(), not by hand';
  end if;
  if new.verdict is distinct from old.verdict and old.verdict is not null and old.verdict <> 'held'
     and coalesce(current_setting('ops.rejudge', true), '') <> 'on' then
    raise exception 'this attempt already has a verdict';
  end if;
  return new;
end $$;
revoke execute on function public._ops_attempt_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Muting and parking.

-- A mute with an end date: for something that is over, or that should be
-- looked at again later. It now leaves the reason on the issue as its cause
-- when none is written (a muted issue used to come back looking unsolved),
-- and ends any earlier mute row instead of stacking a second one.
create or replace function public.ops_mute(p_actor text, p_issue bigint, p_reason text, p_days integer default 30)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_until timestamptz := now() + make_interval(days => least(greatest(coalesce(p_days, 30), 1), 180));
begin
  perform public._ops_actor(p_actor);
  if length(trim(coalesce(p_reason, ''))) < 8 then
    return jsonb_build_object('ok', false, 'why', 'ignoring needs a reason');
  end if;
  update public.ops_mutes set lifted_at = now(), lifted_why = 'replaced by a newer mute' where issue_id = p_issue and lifted_at is null;
  update public.ops_issues
     set status = 'ignored', muted_until = v_until, mute_reason = p_reason,
         cause = coalesce(nullif(btrim(cause), ''), p_reason),
         parked_at = null, park_hits_day = null, park_people_day = null, park_rate_by = null,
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

-- Parked: looked at, not a fault of ours at this rate, nothing to change.
-- No end date. The cause is written on the issue, with the daily rate it was
-- parked at; the collector measures that rate itself within a minute
-- (ops_park_rate) and reopens the issue only when a day goes well above it.
create or replace function public.ops_park(p_actor text, p_issue bigint, p_cause text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  i public.ops_issues;
  v_hits integer; v_people integer;
  v_from date := (now() at time zone 'Asia/Kolkata')::date - 6;
begin
  perform public._ops_actor(p_actor);
  if length(btrim(coalesce(p_cause, ''))) < 20 then
    return jsonb_build_object('ok', false, 'why', 'parking needs the cause in a sentence: what it is and why nothing of ours has to change');
  end if;
  select * into i from public.ops_issues where id = p_issue for update;
  if not found or i.status = 'fixed' then
    return jsonb_build_object('ok', false, 'why', 'no such issue, or it is already fixed');
  end if;
  -- First figure, from the counts stored with the issue: the busiest of the
  -- last seven days. The collector replaces it with its own count.
  select greatest(coalesce((i.evidence -> 'today' ->> 'hits')::integer, 0), coalesce(max((d ->> 'hits')::integer), 0)),
         greatest(coalesce((i.evidence -> 'today' ->> 'people')::integer, 0), coalesce(max((d ->> 'people')::integer), 0))
    into v_hits, v_people
    from jsonb_array_elements(case when jsonb_typeof(i.evidence -> 'days') = 'array' then i.evidence -> 'days' else '[]'::jsonb end) d
   where (d ->> 'day') >= v_from::text;
  update public.ops_mutes set lifted_at = now(), lifted_why = 'parked' where issue_id = p_issue and lifted_at is null;
  update public.ops_issues
     set status = 'ignored', muted_until = null, mute_reason = p_cause,
         cause = coalesce(nullif(btrim(cause), ''), p_cause),
         parked_at = now(), park_hits_day = coalesce(v_hits, 0), park_people_day = coalesce(v_people, 0), park_rate_by = 'evidence',
         status_changed_at = now(), status_changed_by = p_actor,
         claimed_by = null, lease_until = null
   where id = p_issue;
  perform public._ops_log(p_issue, p_actor, 'parked', jsonb_build_object('cause', left(p_cause, 600), 'hits_day', coalesce(v_hits, 0), 'people_day', coalesce(v_people, 0)));
  return jsonb_build_object('ok', true, 'parked', true, 'hits_day', coalesce(v_hits, 0), 'people_day', coalesce(v_people, 0),
    'note', 'Parked for good. It reopens by itself only when a day goes well above this rate.');
end $$;
revoke execute on function public.ops_park(text, bigint, text) from public, anon, authenticated;
grant execute on function public.ops_park(text, bigint, text) to service_role;

-- The collector's own measurement of a parked issue's daily rate.
create or replace function public.ops_park_rate(p_secret text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
begin
  if not public._ops_collector(p_secret) then
    return jsonb_build_object('ok', false);
  end if;
  perform set_config('ops.actor', 'collector', true);
  update public.ops_issues
     set park_hits_day = greatest(coalesce((p ->> 'hits_day')::integer, 0), 0),
         park_people_day = greatest(coalesce((p ->> 'people_day')::integer, 0), 0),
         park_rate_by = 'collector'
   where fingerprint = p ->> 'fp' and status = 'ignored' and parked_at is not null
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('ok', true, 'found', false);
  end if;
  perform public._ops_log(v_id, 'collector', 'park_rate', jsonb_build_object('hits_day', p -> 'hits_day', 'people_day', p -> 'people_day'));
  return jsonb_build_object('ok', true, 'found', true, 'id', v_id);
end $$;
revoke execute on function public.ops_park_rate(text, jsonb) from public, authenticated;
grant execute on function public.ops_park_rate(text, jsonb) to anon;

-- ---------------------------------------------------------------------------
-- Taking back a "no effect" verdict so the collector judges the change again.
-- For verdicts given on leftovers (a tab on the old build, a check still
-- looking back over the time before the change). Not for the agent that made
-- the change: the owner, a PC session or the weekly review.
create or replace function public.ops_attempt_rejudge(p_actor text, p_attempt bigint, p_why text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.ops_attempts; i public.ops_issues;
begin
  perform public._ops_actor(p_actor);
  if p_actor not in ('owner', 'pc_fixer', 'review') then
    return jsonb_build_object('ok', false, 'why', 'a verdict is taken back by the owner, a PC session or the weekly review, not by the run that made the change');
  end if;
  if length(btrim(coalesce(p_why, ''))) < 20 then
    return jsonb_build_object('ok', false, 'why', 'say in a sentence what the verdict was judged on');
  end if;
  select * into a from public.ops_attempts where id = p_attempt for update;
  if not found or a.verdict is distinct from 'no_effect' or a.verdict_by is distinct from 'collector'
     or a.live_at is null or a.reverted_at is not null then
    return jsonb_build_object('ok', false, 'why', 'only a "no effect" verdict from the collector, on a change that is still live, can be taken back');
  end if;
  if a.live_at < now() - interval '20 days' then
    return jsonb_build_object('ok', false, 'why', 'that change went live more than 20 days ago: the collector no longer watches it');
  end if;
  perform set_config('ops.verdict_by', 'owner', true);
  perform set_config('ops.rejudge', 'on', true);
  update public.ops_attempts
     set verdict = null, verdict_at = null, verdict_by = null, verdict_note = null, rejudged_at = now(),
         rejudge_note = left(format('no_effect of %s taken back by %s: %s. It said: %s',
                                    to_char(a.verdict_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI'), p_actor, btrim(p_why), coalesce(a.verdict_note, '')), 900)
   where id = a.id;
  perform set_config('ops.rejudge', 'off', true);
  select * into i from public.ops_issues where id = a.issue_id for update;
  -- Back to "a fix is live and being watched", unless something newer has
  -- happened to the issue since.
  if i.status in ('open', 'regressed')
     and not exists (select 1 from public.ops_attempts x where x.issue_id = a.issue_id and x.id > a.id) then
    update public.ops_issues
       set status = 'fix_live', failed_attempts = greatest(failed_attempts - 1, 0),
           fix_commit = coalesce(fix_commit, a.change_ref), claimed_by = null, lease_until = null
     where id = i.id;
  else
    update public.ops_issues set failed_attempts = greatest(failed_attempts - 1, 0) where id = i.id;
  end if;
  update public.ops_cases set outcome = 'pending', contradicted = greatest(contradicted - 1, 0)
   where attempt_id = a.id and outcome = 'did_not_hold';
  perform public._ops_log(a.issue_id, p_actor, 'verdict_taken_back', jsonb_build_object('attempt_id', a.id, 'why', left(p_why, 600), 'it_said', a.verdict_note));
  return jsonb_build_object('ok', true, 'attempt_id', a.id,
    'note', 'The collector judges it again from its own counts: the rate before against the rate after, reports from older builds left out.');
end $$;
revoke execute on function public.ops_attempt_rejudge(text, bigint, text) from public, anon, authenticated;
grant execute on function public.ops_attempt_rejudge(text, bigint, text) to service_role;

-- ---------------------------------------------------------------------------
-- One row per agent start.

-- Called by the collector when it starts the agent. `run` is the reference
-- the collector also puts in the start message; the agent hands it back in
-- ops_episode_add, so the two always meet on the same row, with or without
-- issue numbers and in either order (this call waits in the collector's
-- outbox when the database is down). `unpicked: true` marks a start that was
-- accepted but that nothing ever picked up.
create or replace function public.ops_run_start(p_secret text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
  v_ref text := left(nullif(btrim(p ->> 'run'), ''), 120);
  v_session text := left(nullif(p ->> 'session', ''), 120);
  v_at timestamptz := nullif(p ->> 'at', '')::timestamptz;
  v_issues bigint[] := coalesce((select array_agg(x::bigint) from jsonb_array_elements_text(coalesce(p -> 'issues', '[]'::jsonb)) x), '{}');
begin
  if not public._ops_collector(p_secret) then
    return jsonb_build_object('ok', false);
  end if;
  if v_ref is not null then
    select id into v_id from public.ops_episodes where run_ref = v_ref order by id limit 1 for update;
  end if;
  if coalesce((p ->> 'unpicked')::boolean, false) then
    update public.ops_episodes
       set unpicked_at = now(), ended_at = coalesce(ended_at, now()),
           summary = coalesce(summary, 'Never ran: the start was accepted, but nothing picked the work up.')
     where id = v_id and ended_at is null;
    return jsonb_build_object('ok', true, 'episode_id', v_id);
  end if;
  if v_id is not null then
    update public.ops_episodes
       set session = coalesce(session, v_session), mode = coalesce(mode, left(p ->> 'mode', 20)), limits = coalesce(limits, p -> 'limits'),
           issue_ids = (select coalesce(array_agg(distinct x), '{}') from unnest(issue_ids || v_issues) x),
           started_at = least(started_at, coalesce(v_at, started_at))
     where id = v_id;
  else
    insert into public.ops_episodes (started_at, run_ref, session, mode, issue_ids, limits)
    values (coalesce(v_at, now()), coalesce(v_ref, v_session), v_session, left(p ->> 'mode', 20), v_issues, p -> 'limits')
    returning id into v_id;
  end if;
  return jsonb_build_object('ok', true, 'episode_id', v_id);
end $$;
revoke execute on function public.ops_run_start(text, jsonb) from public, authenticated;
grant execute on function public.ops_run_start(text, jsonb) to anon;

-- The run's own record. Matched to its start by the run reference first; the
-- older rule (overlapping issue numbers) stays for runs without one.
create or replace function public.ops_episode_add(p_actor text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
  v_ref text := left(nullif(btrim(p ->> 'run_ref'), ''), 120);
  v_issues bigint[] := coalesce((select array_agg(x::bigint) from jsonb_array_elements_text(coalesce(p -> 'issue_ids', '[]'::jsonb)) x), '{}');
  v_cases bigint[] := coalesce((select array_agg(x::bigint) from jsonb_array_elements_text(coalesce(p -> 'case_ids', '[]'::jsonb)) x), '{}');
  v_dec jsonb := coalesce(p -> 'decisions', '[]'::jsonb);
begin
  perform public._ops_actor(p_actor);
  if length(btrim(coalesce(p ->> 'summary', ''))) < 20 then
    return jsonb_build_object('ok', false, 'why', 'summary: a sentence or two on what you were started for, what you decided and why');
  end if;
  if jsonb_typeof(v_dec) <> 'array' or exists (
       select 1 from jsonb_array_elements(v_dec) d
        where coalesce(d ->> 'decision', '') not in ('fixed', 'rolled_back', 'muted', 'parked', 'not_now', 'watching', 'handed_to_owner', 'diagnosed', 'no_action')
           or length(btrim(coalesce(d ->> 'reason', ''))) < 10) then
    return jsonb_build_object('ok', false, 'why', 'decisions: a list of {"issue": n, "decision": "fixed|rolled_back|muted|parked|not_now|watching|handed_to_owner|diagnosed|no_action", "reason": "...", "confidence": "low|medium|high"}');
  end if;
  begin
    v_dec := public._ops_scrub(v_dec::text)::jsonb;
  exception when others then
    null;
  end;
  if v_ref is not null then
    select e.id into v_id from public.ops_episodes e
     where (e.run_ref = v_ref or e.session = v_ref) and e.started_at > now() - interval '24 hours'
     order by (e.ended_at is null) desc, e.started_at desc limit 1;
  end if;
  if v_id is null then
    select e.id into v_id from public.ops_episodes e
     where e.ended_at is null and e.unpicked_at is null and e.actor = p_actor and e.started_at > now() - interval '8 hours'
       and (v_ref is null or e.run_ref is null)
       and (e.issue_ids && v_issues or (cardinality(v_issues) = 0 and cardinality(e.issue_ids) = 0))
     order by e.started_at desc limit 1;
  end if;
  if v_id is not null then
    update public.ops_episodes
       set ended_at = now(), unpicked_at = null, decisions = v_dec, summary = public._ops_scrub(p ->> 'summary'), changed = nullif(public._ops_scrub(p ->> 'changed'), ''),
           dead_ends = nullif(public._ops_scrub(p ->> 'dead_ends'), ''), case_ids = v_cases,
           issue_ids = (select coalesce(array_agg(distinct x), '{}') from unnest(issue_ids || v_issues) x),
           mode = coalesce(mode, p ->> 'mode'), run_ref = coalesce(run_ref, v_ref), actor = p_actor
     where id = v_id;
  else
    insert into public.ops_episodes (started_at, ended_at, run_ref, mode, issue_ids, decisions, summary, changed, dead_ends, case_ids, actor)
    values (coalesce(nullif(p ->> 'started_at', '')::timestamptz, now()), now(), v_ref, p ->> 'mode', v_issues, v_dec,
            public._ops_scrub(p ->> 'summary'), nullif(public._ops_scrub(p ->> 'changed'), ''), nullif(public._ops_scrub(p ->> 'dead_ends'), ''), v_cases, p_actor)
    returning id into v_id;
  end if;
  return jsonb_build_object('ok', true, 'episode_id', v_id);
end $$;
revoke execute on function public.ops_episode_add(text, jsonb) from public, anon, authenticated;
grant execute on function public.ops_episode_add(text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Small defects.

-- The home page's component is "/": one character is a name.
create or replace function public.ops_map_set(p_actor text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  perform public._ops_actor(p_actor);
  if length(btrim(coalesce(p ->> 'component', ''))) < 1 or length(btrim(coalesce(p ->> 'what', ''))) < 20 then
    return jsonb_build_object('ok', false, 'why', 'component and what (a sentence) are needed');
  end if;
  insert into public.ops_system_map (component, what, depends_on, logs, weak_spots, files, area, updated_by)
  values (left(btrim(p ->> 'component'), 80), public._ops_scrub(p ->> 'what'),
          coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p -> 'depends_on', '[]'::jsonb)) x), '{}'),
          public._ops_scrub(p ->> 'logs'), public._ops_scrub(p ->> 'weak_spots'),
          coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(p -> 'files', '[]'::jsonb)) x), '{}'),
          nullif(p ->> 'area', ''), p_actor)
  on conflict (component) do update set what = excluded.what, depends_on = excluded.depends_on, logs = excluded.logs,
         weak_spots = excluded.weak_spots, files = excluded.files, area = excluded.area, updated_at = now(), updated_by = excluded.updated_by
  returning id into v_id;
  return jsonb_build_object('ok', true, 'map_id', v_id);
end $$;
revoke execute on function public.ops_map_set(text, jsonb) from public, anon, authenticated;
grant execute on function public.ops_map_set(text, jsonb) to service_role;

-- The weekly review's pack. Mutes: one line per muted issue (it used to be
-- one per mute row, so an issue muted twice showed twice, and issues that
-- had long left "ignored" still showed). Parked issues get their own list.
create or replace function public.ops_review_pack()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'scoreboard_7d', public.ops_scoreboard(7),
    'scoreboard_30d', public.ops_scoreboard(30),
    'trust', coalesce((select jsonb_agg(to_jsonb(t)) from public.ops_trust t), '[]'::jsonb),
    'repeat_offenders', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'component', component, 'reopened', reopened_count, 'failed_attempts', failed_attempts))
                                    from public.ops_issues where reopened_count > 0 or failed_attempts > 1), '[]'::jsonb),
    'components_with_most_issues', coalesce((select jsonb_agg(x) from (select jsonb_build_object('component', component, 'issues', count(*)) x
                                                 from public.ops_issues where opened_at > now() - interval '30 days' and component is not null
                                                group by component having count(*) > 1 order by count(*) desc limit 10) c), '[]'::jsonb),
    'mutes', coalesce((select jsonb_agg(jsonb_build_object('issue_id', i.id, 'title', i.title, 'reason', i.mute_reason,
                                'who', (select m.who from public.ops_mutes m where m.issue_id = i.id order by m.id desc limit 1),
                                'expires_at', i.muted_until, 'times_muted', (select count(*) from public.ops_mutes m where m.issue_id = i.id)) order by i.muted_until)
                         from public.ops_issues i where i.status = 'ignored' and i.parked_at is null), '[]'::jsonb),
    'parked', coalesce((select jsonb_agg(jsonb_build_object('issue_id', i.id, 'title', i.title, 'cause', left(i.cause, 300), 'parked_at', i.parked_at,
                                 'hits_day', i.park_hits_day, 'people_day', i.park_people_day, 'rate_by', i.park_rate_by) order by i.id)
                          from public.ops_issues i where i.status = 'ignored' and i.parked_at is not null), '[]'::jsonb),
    'recipes', coalesce((select jsonb_agg(to_jsonb(r)) from public.ops_recipes r), '[]'::jsonb),
    'cases_without_prevention', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'added', added))
                                            from public.ops_cases where added ? 'none_because' and created_at > now() - interval '30 days'), '[]'::jsonb),
    'stuck', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'status', status, 'opened_at', opened_at))
                         from public.ops_issues where status in ('open', 'regressed', 'needs_pc', 'needs_owner') and opened_at < now() - interval '3 days'), '[]'::jsonb));
$$;
revoke execute on function public.ops_review_pack() from public, anon, authenticated;
grant execute on function public.ops_review_pack() to service_role;

-- ---------------------------------------------------------------------------
-- The collector's once-a-minute read. New: the parked flag on status changes,
-- the list of parked issues still waiting for a measured rate, and withdrawn
-- verdicts only for a collector that can judge them again (p.v >= 2).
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
                                               'parked', parked_at is not null)), '[]'::jsonb)
    into v_issues
    from (select id, fingerprint, status, fixed_at, fix_deploy, parked_at from public.ops_issues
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

-- Intake of a new or changed issue. New: event 'unpark'.
create or replace function public.ops_issue_upsert(p_secret text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_event text := coalesce(p ->> 'event', 'open');
  v_fp text := p ->> 'fingerprint';
  v record;
  v_id bigint; v_status text; v_new boolean := false; v_notified boolean := false;
  v_suspects jsonb; v_first timestamptz; v_title text; v_body text; v_why text;
begin
  if not public._ops_collector(p_secret) then
    return jsonb_build_object('ok', false);
  end if;
  v_fp := coalesce(v_fp, p ->> 'fp');
  if coalesce(v_fp, '') = '' or coalesce(p ->> 'title', '') = '' then
    return jsonb_build_object('ok', false, 'why', 'missing fp or title');
  end if;
  v_first := coalesce(nullif(p ->> 'first_seen', '')::timestamptz, now());
  perform set_config('ops.actor', 'collector', true);

  select * into v from public.ops_issues where fingerprint = v_fp for update;
  if not found then
    -- What changed shortly before this first appeared?
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'at', c.at, 'kind', c.kind, 'component', c.component, 'ref', c.ref,
                       'summary', c.summary, 'minutes_before', round(extract(epoch from v_first - c.at) / 60)) order by c.rank), '[]'::jsonb)
      into v_suspects
      from (select ch.*, row_number() over (order by (ch.component is not distinct from p ->> 'component') desc, ch.at desc) as rank
              from public.ops_changes ch
             where ch.at between v_first - interval '6 hours' and v_first + interval '2 minutes'
             order by rank limit 8) c;
    insert into public.ops_issues (fingerprint, sig_version, source, kind, component, title, severity, trusted,
                                   first_seen, last_seen, hits, people, evidence, suspects, deploy_at_first_seen)
    values (v_fp, coalesce((p ->> 'sig_version')::integer, 1), p ->> 'source', p ->> 'kind', p ->> 'component',
            left(p ->> 'title', 200), coalesce(p ->> 'severity', 'medium'), coalesce((p ->> 'trusted')::boolean, false),
            v_first, coalesce(nullif(p ->> 'last_seen', '')::timestamptz, now()),
            coalesce((p ->> 'hits')::bigint, 1), coalesce((p ->> 'people')::integer, 0),
            p -> 'evidence', v_suspects, p ->> 'deploy')
    returning id, status into v_id, v_status;
    v_new := true;
    perform public._ops_log(v_id, 'collector', 'opened', jsonb_build_object('event', v_event, 'hits', p -> 'hits', 'people', p -> 'people'));
  else
    v_id := v.id; v_status := v.status;
    update public.ops_issues
       set last_seen = greatest(last_seen, coalesce(nullif(p ->> 'last_seen', '')::timestamptz, now())),
           hits = greatest(hits, coalesce((p ->> 'hits')::bigint, hits)),
           people = greatest(people, coalesce((p ->> 'people')::integer, people)),
           evidence = coalesce(p -> 'evidence', evidence)
     where id = v_id;
    if v.status = 'fixed' and v_event in ('open', 'regress') then
      v_event := 'regress';
    elsif v.status = 'ignored' and v_event not in ('unmute', 'unpark') then
      return jsonb_build_object('ok', true, 'id', v_id, 'status', v_status, 'notified', false);
    elsif v_event = 'open' then
      return jsonb_build_object('ok', true, 'id', v_id, 'status', v_status, 'notified', false);
    end if;
    if v_event = 'regress' then
      update public.ops_issues set status = 'regressed', reopened_count = reopened_count + 1,
             claimed_by = null, lease_until = null where id = v_id returning status into v_status;
      -- The fix that was believed to have held did not: count it against the record.
      update public.ops_attempts set came_back_at = now()
       where id = (select id from public.ops_attempts where issue_id = v_id and verdict = 'held' order by verdict_at desc limit 1);
      update public.ops_cases set outcome = 'did_not_hold', contradicted = contradicted + 1
       where issue_id = v_id and outcome = 'held';
    elsif v_event = 'unmute' then
      update public.ops_issues set status = 'open', muted_until = null where id = v_id returning status into v_status;
      update public.ops_mutes set lifted_at = now(), lifted_why = 'grew tenfold' where issue_id = v_id and lifted_at is null;
    elsif v_event = 'unpark' then
      -- Parked as "not a fault of ours at this rate"; the rate is now well
      -- above the one it was parked at. The guard clears the parked columns.
      update public.ops_issues set status = 'open', muted_until = null where id = v_id and status = 'ignored';
      update public.ops_mutes set lifted_at = now(), lifted_why = 'well above the parked rate' where issue_id = v_id and lifted_at is null;
      select status into v_status from public.ops_issues where id = v_id;
    end if;
    perform public._ops_log(v_id, 'collector', v_event, jsonb_build_object('hits', p -> 'hits', 'people', p -> 'people', 'today', p -> 'evidence' -> 'today'));
  end if;

  v_why := case v_event
    when 'open' then 'New problem'
    when 'regress' then 'Came back after being fixed'
    when 'spike' then 'Far above its own worst day'
    when 'spread' then 'Now reaching many more people'
    when 'unmute' then 'Ignored problem grew tenfold, un-ignored'
    when 'unpark' then 'Parked problem is now well above the rate it was parked at, reopened'
    else v_event end;
  v_title := format('StockSaathi issue #%s: %s', v_id, p ->> 'title');
  v_body := format(E'%s. Seen %s time(s) today%s. Source: %s%s.%s\n\nThe evidence is in the admin panel, Issues tab.',
    v_why, coalesce(p -> 'evidence' -> 'today' ->> 'hits', p ->> 'hits', '1'),
    case when coalesce((p -> 'evidence' -> 'today' ->> 'people')::integer, 0) > 0 then format(' by %s people', p -> 'evidence' -> 'today' ->> 'people') else '' end || format(' (%s in total since it first appeared)', coalesce(p ->> 'hits', '1')),
    p ->> 'source', case when p ->> 'component' is not null then ' ' || (p ->> 'component') else '' end,
    case when v_new and jsonb_array_length(coalesce(v_suspects, '[]'::jsonb)) > 0
         then format(E'\n\nChanged shortly before: %s (%s min earlier).', v_suspects -> 0 ->> 'summary', v_suspects -> 0 ->> 'minutes_before')
         else '' end);
  v_notified := public._ops_issue_notify(v_id, v_event, v_title, v_body, coalesce(p ->> 'severity', '') = 'critical');
  return jsonb_build_object('ok', true, 'id', v_id, 'status', v_status, 'notified', v_notified, 'new', v_new);
end $$;
revoke execute on function public.ops_issue_upsert(text, jsonb) from public, authenticated;
grant execute on function public.ops_issue_upsert(text, jsonb) to anon;

-- The collector's verdict on a fix. New: an old collector's "no effect" is
-- written down as skipped.
create or replace function public.ops_attempt_verdict(p_secret text, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a public.ops_attempts; v_verdict text := p ->> 'verdict'; r record;
begin
  if not public._ops_collector(p_secret) then
    return jsonb_build_object('ok', false);
  end if;
  select * into a from public.ops_attempts where id = (p ->> 'attempt_id')::bigint for update;
  if not found or a.verdict is not null then
    return jsonb_build_object('ok', true, 'ignored', true);
  end if;
  -- A collector from before 29 Nov 2026 says "no effect" on one repeat, even
  -- from a browser tab still on the old build. Until the new one is deployed
  -- that verdict is written down as skipped, not recorded.
  if v_verdict = 'no_effect' and coalesce(nullif(p ->> 'v', '')::integer, 1) < 2 then
    perform public._ops_log(a.issue_id, 'collector', 'verdict_skipped', jsonb_build_object('attempt_id', a.id, 'verdict', v_verdict,
      'note', p ->> 'note', 'why', 'sent by a collector older than the rate rule'));
    return jsonb_build_object('ok', true, 'ignored', true);
  end if;
  perform set_config('ops.verdict_by', 'collector', true);
  -- Stamped as 'db' so the resulting status change is reported back to the
  -- collector on its next pulse like any other.
  perform set_config('ops.actor', 'db', true);
  if v_verdict is null then
    update public.ops_attempts set watch_ok_at = now(), after = p -> 'after' where id = a.id;
    perform public._ops_log(a.issue_id, 'collector', 'watch_passed', jsonb_build_object('attempt_id', a.id, 'after', p -> 'after'));
    return jsonb_build_object('ok', true);
  end if;
  if v_verdict not in ('held', 'no_effect', 'made_worse') then
    return jsonb_build_object('ok', false, 'why', 'bad verdict');
  end if;
  update public.ops_attempts set verdict = v_verdict, verdict_at = now(), verdict_by = 'collector',
         verdict_note = left(p ->> 'note', 600), after = coalesce(p -> 'after', after)
   where id = a.id;
  perform public._ops_log(a.issue_id, 'collector', 'verdict', jsonb_build_object('attempt_id', a.id, 'verdict', v_verdict, 'note', p ->> 'note'));

  if v_verdict = 'held' then
    update public.ops_issues set status = 'fixed', fix_note = coalesce(fix_note, left(p ->> 'note', 600)) where id = a.issue_id and status in ('fix_live', 'fixing', 'open');
    update public.ops_cases set outcome = 'held', confidence = case when confidence = 'low' then 'medium' else confidence end where attempt_id = a.id;
    update public.ops_cases set confirmed = confirmed + 1 where id = any (a.cases_used);
    if a.recipe_id is not null then
      update public.ops_recipes set uses = uses + 1, held = held + 1, last_used = now(), updated_at = now(),
             stage = case when stage = 'supervised' and held + 1 >= 8 and reverted = 0 then 'auto' else stage end
       where id = a.recipe_id;
    end if;
    perform public._ops_issue_notify(a.issue_id, 'fixed', format('StockSaathi issue #%s fixed and verified', a.issue_id),
      format(E'%s\n\nWhat changed: %s\n\nHow it was checked: %s',
        (select title from public.ops_issues where id = a.issue_id), left(a.hypothesis, 500), p ->> 'note'));
  elsif v_verdict = 'no_effect' then
    update public.ops_issues set status = 'open', failed_attempts = failed_attempts + 1, claimed_by = null, lease_until = null
     where id = a.issue_id and status in ('fix_live', 'fixing');
    update public.ops_cases set outcome = 'did_not_hold', contradicted = contradicted + 1 where attempt_id = a.id;
    if a.recipe_id is not null then
      update public.ops_recipes set uses = uses + 1, last_used = now(), updated_at = now() where id = a.recipe_id;
    end if;
  else
    update public.ops_issues set status = 'open', claimed_by = null, lease_until = null where id = a.issue_id and status in ('fix_live', 'fixing');
    perform public._ops_issue_notify(a.issue_id, 'made_worse', format('StockSaathi: a fix for issue #%s made things worse', a.issue_id),
      format(E'%s\n\nThe change (%s) is being undone: by the session that made it if it is still running, otherwise by the next fixer run. Undo on record: %s',
        p ->> 'note', coalesce(a.change_ref, a.change_kind), left(a.undo ->> 'how', 400)), true);
  end if;

  -- Issues linked to this attempt with ops_same_fix share its verdict. One
  -- that was seen again after the fix went live was not covered by it and
  -- goes back to open, whatever the verdict.
  for r in select id, last_seen from public.ops_issues where same_fix_attempt = a.id and status = 'fix_live' loop
    if v_verdict = 'held' and r.last_seen <= a.live_at then
      update public.ops_issues set status = 'fixed' where id = r.id;
      perform public._ops_log(r.id, 'collector', 'verdict', jsonb_build_object('attempt_id', a.id, 'verdict', 'held', 'same_fix_as', a.issue_id, 'note', p ->> 'note'));
    else
      update public.ops_issues set status = 'open', same_fix_as = null, same_fix_attempt = null, fix_note = null where id = r.id;
      perform public._ops_log(r.id, 'collector', 'same_fix_ended', jsonb_build_object('attempt_id', a.id, 'verdict', v_verdict,
        'why', case when v_verdict = 'held' then 'seen again after that fix went live' else 'that fix did not hold' end));
    end if;
  end loop;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.ops_attempt_verdict(text, jsonb) from public, authenticated;
grant execute on function public.ops_attempt_verdict(text, jsonb) to anon;

-- Sunday's score. New: starts nothing picked up are counted on their own line
-- and no longer as runs or as runs that died.
create or replace function public.ops_consolidate()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_week date := date_trunc('week', now() at time zone 'Asia/Kolkata')::date;
  v_since timestamptz := now() - interval '7 days';
  v_merged jsonb := '[]'::jsonb;
  v_retired jsonb := '[]'::jsonb;
  v_cand jsonb;
  v_score jsonb;
  v_profile text := 'ok';
  i int;
begin
  -- 1. Exact duplicates: the same commit, the same component, and near
  --    identical meaning. The weaker card points at the better one; memory
  --    search already skips cards that point elsewhere. Nothing is removed.
  with q as (
    select c.id, c.commit_ref, coalesce(c.component, '') comp,
           (case when c.outcome = 'held' then 2 when c.outcome = 'pending' then 1 else 0 end) * 1000
             + coalesce(c.confirmed, 0) - coalesce(c.contradicted, 0) as rank
      from public.ops_cases c
     where c.superseded_by is null and coalesce(c.commit_ref, '') <> ''
  ), pairs as (
    select a.id a_id, a.rank a_rank, b.id b_id, b.rank b_rank
      from q a join q b on b.id > a.id and b.commit_ref = a.commit_ref and b.comp = a.comp
      join public.ops_vectors va on va.t = 'case' and va.id = a.id
      join public.ops_vectors vb on vb.t = 'case' and vb.id = b.id
     where 1 - (va.embedding operator(extensions.<=>) vb.embedding) >= 0.90
  ), lose as (
    -- in each pair the lower rank loses; on a tie the newer card loses
    select case when a_rank >= b_rank then b_id else a_id end loser,
           case when a_rank >= b_rank then a_id else b_id end keeper,
           greatest(a_rank, b_rank) keeper_rank
      from pairs
  ), pick as (
    select distinct on (loser) loser, keeper from lose order by loser, keeper_rank desc, keeper
  ), done as (
    update public.ops_cases c set superseded_by = p.keeper
      from pick p where c.id = p.loser and c.superseded_by is null
    returning c.id, c.superseded_by
  )
  select coalesce(jsonb_agg(jsonb_build_object('card', id, 'into', superseded_by) order by id), '[]'::jsonb) into v_merged from done;
  -- A keeper that itself lost to a better card: point straight at the end.
  for i in 1..3 loop
    update public.ops_cases c set superseded_by = k.superseded_by
      from public.ops_cases k
     where c.superseded_by = k.id and k.superseded_by is not null and k.superseded_by <> c.id;
    exit when not found;
  end loop;

  -- 2. Lessons that misled more often than they helped are retired (kept,
  --    not shown to the agent any more).
  with r as (
    update public.ops_lessons set status = 'retired', updated_at = now()
     where status = 'active' and coalesce(misled, 0) >= 2 and coalesce(misled, 0) > coalesce(helped, 0)
    returning id
  )
  select coalesce(jsonb_agg(id order by id), '[]'::jsonb) into v_retired from r;

  -- 3. What needs judgement: lists for the agent's weekly review.
  select jsonb_build_object(
    'near_duplicates', coalesce((
      select jsonb_agg(x order by (x ->> 'alike')::numeric desc) from (
        select jsonb_build_object('a', a.id, 'b', b.id, 'alike', round((1 - (va.embedding operator(extensions.<=>) vb.embedding))::numeric, 3),
                                  'a_title', left(a.title, 80), 'b_title', left(b.title, 80)) x
          from public.ops_cases a
          join public.ops_cases b on b.id > a.id and b.superseded_by is null
          join public.ops_vectors va on va.t = 'case' and va.id = a.id
          join public.ops_vectors vb on vb.t = 'case' and vb.id = b.id
         where a.superseded_by is null and 1 - (va.embedding operator(extensions.<=>) vb.embedding) >= 0.93
         order by va.embedding operator(extensions.<=>) vb.embedding
         limit 20) n), '[]'::jsonb),
    'contradicted_cards', coalesce((
      select jsonb_agg(jsonb_build_object('card', id, 'confirmed', confirmed, 'contradicted', contradicted, 'title', left(title, 80)) order by id)
        from public.ops_cases
       where superseded_by is null and coalesce(contradicted, 0) >= 2 and coalesce(contradicted, 0) > coalesce(confirmed, 0)), '[]'::jsonb),
    'skill_candidates', coalesce((
      select jsonb_agg(jsonb_build_object('component', component, 'cards', n, 'card_ids', ids) order by n desc) from (
        select c.component, count(*) n, (array_agg(c.id order by c.id desc))[1:8] ids
          from public.ops_cases c
         where c.superseded_by is null and c.component is not null and c.outcome in ('pending', 'held')
           and not exists (select 1 from public.ops_skills s where s.component = c.component and s.stage <> 'suspended')
         group by 1 having count(*) >= 2) s), '[]'::jsonb),
    'failing_skills', coalesce((
      select jsonb_agg(jsonb_build_object('skill', id, 'name', name, 'bad_in_a_row', bad_streak) order by bad_streak desc)
        from public.ops_skills where coalesce(bad_streak, 0) >= 2), '[]'::jsonb),
    'map_missing', coalesce((
      select jsonb_agg(component order by component) from (
        select distinct i.component from public.ops_issues i
         where i.opened_at > now() - interval '30 days' and i.component is not null
           and not exists (select 1 from public.ops_system_map m where m.component = i.component)
         limit 30) m), '[]'::jsonb),
    'map_old', coalesce((
      select jsonb_agg(component order by component) from (
        select component from public.ops_system_map where updated_at < now() - interval '30 days' limit 30) m), '[]'::jsonb),
    'lessons_retired', v_retired
  ) into v_cand;

  -- 4. The hour-by-hour picture of a normal week.
  begin
    perform public.ops_profile_refresh();
  exception when others then
    v_profile := left(sqlerrm, 120);
  end;

  -- 5. The agent's score for the last 7 days.
  select jsonb_build_object(
    'days', 7,
    'issues_opened', (select count(*) from public.ops_issues where opened_at > v_since),
    'fixed', (select count(*) from public.ops_issues where opened_at > v_since and status = 'fixed'),
    -- from the first report to the issue being opened
    'notice_min_median', (select round((percentile_cont(0.5) within group (order by extract(epoch from opened_at - first_seen) / 60))::numeric, 1)
                            from public.ops_issues where opened_at > v_since and first_seen is not null and source <> 'manual'),
    'fix_min_median', (select round((percentile_cont(0.5) within group (order by extract(epoch from fixed_at - opened_at) / 60))::numeric)
                         from public.ops_issues where opened_at > v_since and status = 'fixed' and fixed_at is not null),
    'missed_reported_by_owner', (select count(*) from public.ops_issues where opened_at > v_since and source = 'manual'),
    'changes_made', (select count(*) from public.ops_attempts where started_at > v_since and actor <> 'owner' and live_at is not null),
    'wrong_diagnoses', (select count(*) from public.ops_attempts
                         where started_at > v_since and actor <> 'owner' and verdict in ('made_worse', 'reverted', 'no_effect')),
    -- A start nothing picked up (limit full, routine off) is not a run.
    'runs', (select count(*) from public.ops_episodes where started_at > v_since and coalesce(mode, '') <> 'test' and unpicked_at is null),
    'wakes_not_picked_up', (select count(*) from public.ops_episodes where started_at > v_since and unpicked_at is not null),
    -- finished, wrote no card, recorded no change, tried nothing
    'runs_not_worth_it', (select count(*) from public.ops_episodes e
                           where e.started_at > v_since and coalesce(e.mode, '') <> 'test' and e.ended_at is not null and e.unpicked_at is null
                             and coalesce(cardinality(e.case_ids), 0) = 0 and btrim(coalesce(e.changed, '')) = ''
                             and not exists (select 1 from public.ops_attempts a where a.actor <> 'owner' and a.started_at between e.started_at and e.ended_at)
                             and not exists (select 1 from public.ops_changes ch where ch.at between e.started_at and e.ended_at and ch.actor <> 'owner')),
    'runs_died', (select count(*) from public.ops_episodes
                   where started_at > v_since and ended_at is null and unpicked_at is null and started_at < now() - interval '2 hours'),
    'cards_written', (select count(*) from public.ops_cases where created_at > v_since and outcome <> 'seeded'),
    'profile_refresh', v_profile,
    'board', public.ops_scoreboard(7)
  ) into v_score;

  insert into public.ops_weekly (week_start, built_at, score, merged, candidates)
  values (v_week, now(), v_score, v_merged, v_cand)
  on conflict (week_start) do update
    set built_at = now(), score = excluded.score, candidates = excluded.candidates,
        -- a second run in the same week adds to the merge list, never forgets it
        merged = public.ops_weekly.merged || excluded.merged;

  return jsonb_build_object('ok', true, 'week_start', v_week, 'merged', jsonb_array_length(v_merged),
    'lessons_retired', jsonb_array_length(v_retired),
    'near_duplicates', jsonb_array_length(v_cand -> 'near_duplicates'),
    'skill_candidates', jsonb_array_length(v_cand -> 'skill_candidates'));
end $$;
revoke execute on function public.ops_consolidate() from public, anon, authenticated;
grant execute on function public.ops_consolidate() to service_role;
