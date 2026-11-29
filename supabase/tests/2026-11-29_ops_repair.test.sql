-- Test for migrations 2026-11-29a and 2026-11-29b (ops watcher repair).
--
-- One block. It makes its own issues, attempt and run rows, checks every new
-- rule, and ENDS BY RAISING AN ERROR on purpose:
--     OPS_REPAIR_TEST_OK: <n> checks passed (everything rolled back)
-- so nothing it wrote is kept (issue numbers it used are skipped, nothing
-- else). Any other error is a failed check and names it.
--
-- The collector's functions want the collector's secret. The block swaps in
-- a secret of its own for the length of its transaction; nobody else sees it.
--
-- Each check marked (old) failed before the migrations.

do $$
declare
  s constant text := 'ops-repair-test-secret-0123456789abcdef';
  fp constant text := 'test' || md5(random()::text);
  fp2 constant text := 'test' || md5(random()::text);
  today date := (now() at time zone 'Asia/Kolkata')::date;
  r jsonb; i public.ops_issues; a public.ops_attempts; e public.ops_episodes;
  v_issue bigint; v_issue2 bigint; v_att bigint; v_ep bigint;
  n integer; ok integer := 0;
begin
  update public.ops_config set value = to_jsonb(encode(sha256(convert_to(s, 'UTF8')), 'hex')) where key = 'collector_secret_sha256';

  -- An issue as the collector opens it: slow in browsers, 25 reports on its
  -- busiest recent day, and a much busier day three weeks ago.
  r := public.ops_issue_upsert(s, jsonb_build_object('fp', fp, 'title', 'TEST /api/test is slow in browsers', 'source', 'browser', 'kind', 'apislow',
         'component', '/api/test', 'severity', 'low', 'hits', 940, 'people', 520,
         'evidence', jsonb_build_object('today', jsonb_build_object('hits', 12, 'people', 9),
           'days', jsonb_build_array(jsonb_build_object('day', to_char(today - 1, 'YYYY-MM-DD'), 'hits', 25, 'people', 14),
                                     jsonb_build_object('day', to_char(today - 20, 'YYYY-MM-DD'), 'hits', 900, 'people', 500)))));
  v_issue := (r ->> 'id')::bigint;
  if v_issue is null then raise exception 'FAILED: the test issue was not opened: %', r; end if;

  -- ---- item 3: a mute leaves the cause on the issue ----
  r := public.ops_mute('pc_fixer', v_issue, 'Phone network noise: a handful of failed calls in several thousand.', 14);
  select * into i from public.ops_issues where id = v_issue;
  if i.cause is distinct from 'Phone network noise: a handful of failed calls in several thousand.' then raise exception 'FAILED (old): a mute did not write its reason as the cause: %', i.cause; end if;
  ok := ok + 1;
  r := public.ops_mute('pc_fixer', v_issue, 'Same finding, looked at again.', 14);
  select count(*) into n from public.ops_mutes where issue_id = v_issue and lifted_at is null;
  if n <> 1 then raise exception 'FAILED (old): % live mute rows after muting twice', n; end if;
  ok := ok + 1;
  select * into i from public.ops_issues where id = v_issue;
  if i.cause not like 'Phone network noise%' then raise exception 'FAILED: a second mute overwrote the cause'; end if;
  ok := ok + 1;
  select count(*) into n from jsonb_array_elements(public.ops_review_pack() -> 'mutes') m where (m ->> 'issue_id')::bigint = v_issue;
  if n <> 1 then raise exception 'FAILED (old): the review pack lists a twice-muted issue % times', n; end if;
  ok := ok + 1;

  -- ---- item 2: parked for good, with the rate it was parked at ----
  r := public.ops_park('pc_fixer', v_issue, 'too short');
  if (r ->> 'ok')::boolean then raise exception 'FAILED: parking without a cause was accepted'; end if;
  ok := ok + 1;
  r := public.ops_park('pc_fixer', v_issue, 'Slow only in visitors'' browsers; the server''s own timings do not agree.');
  select * into i from public.ops_issues where id = v_issue;
  if not (r ->> 'ok')::boolean or i.status <> 'ignored' or i.parked_at is null or i.muted_until is not null then
    raise exception 'FAILED (old): not parked: % / status % until %', r, i.status, i.muted_until; end if;
  ok := ok + 1;
  if i.park_hits_day <> 25 or i.park_people_day <> 14 or i.park_rate_by <> 'evidence' then
    raise exception 'FAILED: parked rate should be the busiest of the last 7 days (25 / 14), got % / % by %', i.park_hits_day, i.park_people_day, i.park_rate_by; end if;
  ok := ok + 1;
  if i.cause not like 'Phone network noise%' or i.mute_reason not like 'Slow only in visitors%' then raise exception 'FAILED: parking lost the cause or its own reason'; end if;
  ok := ok + 1;
  select count(*) into n from public.ops_mutes where issue_id = v_issue and lifted_at is null;
  if n <> 0 then raise exception 'FAILED: % mute rows still live on a parked issue', n; end if;
  ok := ok + 1;
  -- The collector is asked for its own count until it answers (20 at a time,
  -- oldest first: whatever is really waiting is set aside for this test).
  update public.ops_issues set park_rate_by = 'collector' where parked_at is not null and id <> v_issue and park_rate_by is distinct from 'collector';
  r := public.ops_db_pulse(s, '{"v": 2}'::jsonb);
  if not exists (select 1 from jsonb_array_elements(r -> 'parks') p where p ->> 'fp' = fp) then raise exception 'FAILED: the parked issue is not in the list for the collector'; end if;
  ok := ok + 1;
  r := public.ops_park_rate(s, jsonb_build_object('fp', fp, 'hits_day', 31, 'people_day', 17));
  select * into i from public.ops_issues where id = v_issue;
  if i.park_hits_day <> 31 or i.park_people_day <> 17 or i.park_rate_by <> 'collector' then raise exception 'FAILED: the collector''s rate was not stored'; end if;
  ok := ok + 1;
  r := public.ops_db_pulse(s, '{"v": 2}'::jsonb);
  if exists (select 1 from jsonb_array_elements(r -> 'parks') p where p ->> 'fp' = fp) then raise exception 'FAILED: still asked for a rate after it was given'; end if;
  select * into i from public.ops_issues where id = v_issue;
  if i.status <> 'ignored' then raise exception 'FAILED: a parked issue came back as % by itself', i.status; end if;
  ok := ok + 1;
  -- A mute on top of a park does not turn it back into something with an end date.
  r := public.ops_mute('cloud_fixer', v_issue, 'Not a bug, working as designed.', 30);
  select * into i from public.ops_issues where id = v_issue;
  if i.parked_at is null or i.muted_until is not null or not coalesce((r ->> 'parked')::boolean, false) then raise exception 'FAILED: ops_mute undid a park: %', r; end if;
  ok := ok + 1;
  -- More of the same does not reopen it; "well above the parked rate" does.
  r := public.ops_issue_upsert(s, jsonb_build_object('fp', fp, 'title', 'TEST', 'event', 'spike', 'hits', 990));
  select * into i from public.ops_issues where id = v_issue;
  if i.status <> 'ignored' then raise exception 'FAILED: a parked issue reopened on an ordinary report'; end if;
  ok := ok + 1;
  r := public.ops_issue_upsert(s, jsonb_build_object('fp', fp, 'title', 'TEST', 'event', 'unpark', 'hits', 1200, 'severity', 'low'));
  select * into i from public.ops_issues where id = v_issue;
  if i.status <> 'open' or i.parked_at is not null or i.park_hits_day is not null then raise exception 'FAILED (old): unpark did not reopen it cleanly: % %', i.status, i.parked_at; end if;
  ok := ok + 1;
  if i.cause not like 'Phone network noise%' then raise exception 'FAILED: the cause was lost when it reopened'; end if;
  ok := ok + 1;

  -- ---- item 1: a "no effect" verdict ----
  insert into public.ops_attempts (issue_id, actor, hypothesis, change_kind, tier, component, undo, expected, live_at, change_ref)
  values (v_issue, 'cloud_fixer', 'TEST: a change that should stop the slow reports.', 'code', 2, '/api/test',
          '{"how": "revert the commit"}'::jsonb, '{"what": "no more reports"}'::jsonb, now() - interval '2 hours', 'abc1234')
  returning id into v_att;
  update public.ops_issues set status = 'fix_live' where id = v_issue;
  -- From a collector that still judges on one repeat: written down, not recorded.
  r := public.ops_attempt_verdict(s, jsonb_build_object('attempt_id', v_att, 'verdict', 'no_effect', 'note', 'seen again 1 time(s) after the change'));
  select * into a from public.ops_attempts where id = v_att;
  if a.verdict is not null then raise exception 'FAILED (old): an old collector''s "no effect" was recorded'; end if;
  if not exists (select 1 from public.ops_timeline where issue_id = v_issue and kind = 'verdict_skipped') then raise exception 'FAILED: the skipped verdict left no trace'; end if;
  ok := ok + 1;
  -- "Held" and "made worse" from the old collector still count; so does "no effect" from the new one.
  r := public.ops_attempt_verdict(s, jsonb_build_object('attempt_id', v_att, 'verdict', 'no_effect', 'v', 2, 'note', '3 repeat(s) in 24 h, against 2.9 expected at the old rate: not clearly lower'));
  select * into a from public.ops_attempts where id = v_att;
  select * into i from public.ops_issues where id = v_issue;
  if a.verdict is distinct from 'no_effect' or i.status <> 'open' or i.failed_attempts <> 1 then raise exception 'FAILED: the new collector''s verdict was not recorded: % % %', a.verdict, i.status, i.failed_attempts; end if;
  ok := ok + 1;
  -- By hand it still cannot be changed.
  begin
    update public.ops_attempts set verdict = 'held' where id = v_att;
    raise exception 'FAILED: a verdict was changed by hand';
  exception when others then
    if sqlerrm like 'FAILED%' then raise; end if;
  end;
  ok := ok + 1;
  -- Taking it back: not by the agent that made the change, not without a reason.
  if (public.ops_attempt_rejudge('cloud_fixer', v_att, 'It was judged on a tab from before the change.') ->> 'ok')::boolean then raise exception 'FAILED: the agent took back its own verdict'; end if;
  if (public.ops_attempt_rejudge('pc_fixer', v_att, 'short') ->> 'ok')::boolean then raise exception 'FAILED: a verdict was taken back without a reason'; end if;
  ok := ok + 1;
  r := public.ops_attempt_rejudge('pc_fixer', v_att, 'It was judged on a tab opened before the change went live.');
  select * into a from public.ops_attempts where id = v_att;
  select * into i from public.ops_issues where id = v_issue;
  if not (r ->> 'ok')::boolean or a.verdict is not null or a.rejudged_at is null or a.rejudge_note not like '%not clearly lower%' then raise exception 'FAILED (old): the verdict was not taken back: %', r; end if;
  ok := ok + 1;
  if i.status <> 'fix_live' or i.failed_attempts <> 0 then raise exception 'FAILED: the issue is not back to "fix live": % with % failed', i.status, i.failed_attempts; end if;
  ok := ok + 1;
  -- Only a collector that can judge it from history gets it back to watch.
  if exists (select 1 from jsonb_array_elements(public.ops_db_pulse(s, '{}'::jsonb) -> 'watches') w where (w ->> 'attempt_id')::bigint = v_att) then
    raise exception 'FAILED: an old collector was handed a withdrawn verdict to judge'; end if;
  if not exists (select 1 from jsonb_array_elements(public.ops_db_pulse(s, '{"v": 2}'::jsonb) -> 'watches') w where (w ->> 'attempt_id')::bigint = v_att and (w ->> 'rejudged')::boolean) then
    raise exception 'FAILED: the new collector did not get the withdrawn verdict to judge'; end if;
  ok := ok + 1;
  if (public.ops_attempt_rejudge('pc_fixer', v_att, 'A second time, with nothing to take back.') ->> 'ok')::boolean then raise exception 'FAILED: took back a verdict that is not there'; end if;
  ok := ok + 1;

  -- ---- item 6: one row per start, whichever side writes first ----
  r := public.ops_run_start(s, jsonb_build_object('run', 'wtest1', 'session', 'cse_test1', 'mode', 'fix', 'issues', '[]'::jsonb, 'limits', '{"weekly": 35}'::jsonb));
  v_ep := (r ->> 'episode_id')::bigint;
  -- The start carried no issue number (the database was down); the agent hands the reference back.
  r := public.ops_episode_add('cloud_fixer', jsonb_build_object('run_ref', 'wtest1', 'issue_ids', jsonb_build_array(v_issue),
         'summary', 'TEST: started for an outage, found the cause, nothing to change.', 'decisions', jsonb_build_array(
           jsonb_build_object('issue', v_issue, 'decision', 'parked', 'reason', 'not a fault of ours at this rate', 'confidence', 'high'))));
  select count(*) into n from public.ops_episodes where run_ref = 'wtest1';
  select * into e from public.ops_episodes where id = v_ep;
  if not (r ->> 'ok')::boolean or (r ->> 'episode_id')::bigint <> v_ep or n <> 1 or e.ended_at is null or e.session <> 'cse_test1' or not (v_issue = any (e.issue_ids)) then
    raise exception 'FAILED (old): the run''s record did not land on the row its start opened: % (rows %)', r, n; end if;
  ok := ok + 1;
  -- The other order: the agent's record first, the collector's queued call later.
  r := public.ops_episode_add('cloud_fixer', jsonb_build_object('run_ref', 'wtest2', 'issue_ids', '[]'::jsonb,
         'summary', 'TEST: the collector could not reach the database when it started me.', 'decisions', '[]'::jsonb));
  perform public.ops_run_start(s, jsonb_build_object('run', 'wtest2', 'session', 'cse_test2', 'mode', 'fix', 'issues', jsonb_build_array(v_issue), 'at', (now() - interval '10 minutes')::text));
  select count(*) into n from public.ops_episodes where run_ref = 'wtest2';
  select * into e from public.ops_episodes where run_ref = 'wtest2';
  if n <> 1 or e.ended_at is null or e.session <> 'cse_test2' or e.mode <> 'fix' or e.started_at > now() - interval '9 minutes' then
    raise exception 'FAILED (old): a late start call made a second row (% rows)', n; end if;
  ok := ok + 1;
  -- A start nothing picked up.
  perform public.ops_run_start(s, jsonb_build_object('run', 'wtest3', 'session', 'cse_test3', 'mode', 'look', 'issues', jsonb_build_array(v_issue)));
  perform public.ops_run_start(s, jsonb_build_object('run', 'wtest3', 'unpicked', true));
  select * into e from public.ops_episodes where run_ref = 'wtest3';
  if e.unpicked_at is null or e.ended_at is null or e.summary not like 'Never ran%' then raise exception 'FAILED (old): an unpicked start is not marked'; end if;
  ok := ok + 1;
  -- A record without a reference still finds its start by the issue, but never an unpicked one.
  perform public.ops_run_start(s, jsonb_build_object('session', 'cse_test4', 'mode', 'small', 'issues', jsonb_build_array(v_issue)));
  r := public.ops_episode_add('cloud_fixer', jsonb_build_object('issue_ids', jsonb_build_array(v_issue),
         'summary', 'TEST: a run from before run references, matched by its issue.', 'decisions', '[]'::jsonb));
  select * into e from public.ops_episodes where id = (r ->> 'episode_id')::bigint;
  if e.session is distinct from 'cse_test4' or e.run_ref is distinct from 'cse_test4' then raise exception 'FAILED: the older matching rule broke: %', r; end if;
  ok := ok + 1;

  -- ---- item 8: small defects ----
  r := public.ops_map_set('pc_fixer', jsonb_build_object('component', '/', 'what', 'TEST: the home page, served as a static file.'));
  if not (r ->> 'ok')::boolean then raise exception 'FAILED (old): the component "/" was refused: %', r; end if;
  ok := ok + 1;
  if (public.ops_map_set('pc_fixer', jsonb_build_object('component', ' ', 'what', 'TEST: a component with no name at all.')) ->> 'ok')::boolean then raise exception 'FAILED: an empty component was accepted'; end if;
  ok := ok + 1;
  -- An issue that left "ignored" long ago is not listed as a mute.
  r := public.ops_issue_upsert(s, jsonb_build_object('fp', fp2, 'title', 'TEST second issue', 'source', 'server_py', 'kind', 'http', 'severity', 'low', 'hits', 3));
  v_issue2 := (r ->> 'id')::bigint;
  insert into public.ops_mutes (issue_id, reason, who, expires_at) values (v_issue2, 'an old mute row never lifted', 'cloud_fixer', now() + interval '5 days');
  select count(*) into n from jsonb_array_elements(public.ops_review_pack() -> 'mutes') m where (m ->> 'issue_id')::bigint = v_issue2;
  if n <> 0 then raise exception 'FAILED (old): an open issue with a stale mute row is listed as muted'; end if;
  ok := ok + 1;
  select count(*) into n from jsonb_array_elements(public.ops_review_pack() -> 'parked') m where (m ->> 'issue_id')::bigint = v_issue;
  if n <> 0 then raise exception 'FAILED: an issue that is no longer parked is listed as parked'; end if;
  perform public.ops_park('pc_fixer', v_issue2, 'TEST: an outside service, nothing of ours to change.');
  select count(*) into n from jsonb_array_elements(public.ops_review_pack() -> 'parked') m where (m ->> 'issue_id')::bigint = v_issue2;
  if n <> 1 then raise exception 'FAILED: a parked issue is missing from the review pack'; end if;
  ok := ok + 1;

  -- ---- found on the way: the collector's heartbeat is written again ----
  select count(*) into n from public.ops_collector_seen where at > now() - interval '1 minute';
  if n <> 1 then raise exception 'FAILED (old): ops_db_pulse did not record that the collector called'; end if;
  ok := ok + 1;

  raise exception 'OPS_REPAIR_TEST_OK: % checks passed (everything rolled back)', ok;
end $$;
