-- AI abuse watcher: signed-in accounts (1 Dec 2026, owner's request).
--
-- The app now sends the student's access token to /api/* (cookie ss_at) and
-- api/_guard.js tags each llm_usage row with acct_hash: an HMAC of the user id
-- with a FIXED key, so an account's block follows it across days, browsers and
-- networks. Never the id itself; cleared after 48 h like ip_hash / dev_hash.
--
-- 1. A shared network (school, office, carrier) is only exempt from the
--    per-IP rules if 3+ signed-in accounts are on it, not just 4+ browsers:
--    a script faking browser cookies on one IP is blocked again. Until any
--    row carries an account (the hour after this ships, while browsers pick
--    up the new app), the browser-only rule stays, so schools are not hit.
-- 2. Per-account limits, same lines as per-browser (2x the worst real
--    browser hour, written or sent). ai_blocks.kind only allows 'ip' / 'dev'
--    (changing that needs a DROP the connector cannot run), so account blocks
--    are kind 'dev' with "account" in the reason.
-- 3. The lockdown itself now covers logged-out callers only (api/_guard.js
--    lockedOutBy): one abuser cannot take the AI away from signed-in students.

alter table public.llm_usage add column if not exists acct_hash text;

do $mig$
declare d text;
begin
  d := pg_get_functiondef('public.ops_ai_watch'::regproc);

  if position(E'  real_nets text[];\nbegin' in d) = 0 then raise exception 'declare anchor'; end if;
  d := replace(d, E'  real_nets text[];\nbegin', E'  real_nets text[];\n  acct_live boolean;\nbegin');

  if position(E'  select coalesce(array_agg(ip_hash), ''{}'') into real_nets from (\n    select ip_hash from (\n      select ip_hash, dev_hash, count(*) as c from public.llm_usage\n      where ts > now() - interval ''60 minutes'' and ip_hash is not null and dev_hash is not null\n      group by 1, 2) d\n    where c >= 3 group by ip_hash having count(*) >= 4) z;' in d) = 0 then
    raise exception 'real_nets anchor';
  end if;
  d := replace(d,
    E'  select coalesce(array_agg(ip_hash), ''{}'') into real_nets from (\n    select ip_hash from (\n      select ip_hash, dev_hash, count(*) as c from public.llm_usage\n      where ts > now() - interval ''60 minutes'' and ip_hash is not null and dev_hash is not null\n      group by 1, 2) d\n    where c >= 3 group by ip_hash having count(*) >= 4) z;',
    E'  acct_live := exists (select 1 from public.llm_usage where ts > now() - interval ''60 minutes'' and acct_hash is not null);\n'
    '  select coalesce(array_agg(ip_hash), ''{}'') into real_nets from (\n'
    '    select d.ip_hash from (\n'
    '      select ip_hash, dev_hash, count(*) as c from public.llm_usage\n'
    '      where ts > now() - interval ''60 minutes'' and ip_hash is not null and dev_hash is not null\n'
    '      group by 1, 2) d\n'
    '    where d.c >= 3 group by d.ip_hash having count(*) >= 4\n'
    '      and (not acct_live or (select count(distinct u.acct_hash) from public.llm_usage u\n'
    '             where u.ts > now() - interval ''60 minutes'' and u.ip_hash = d.ip_hash and u.acct_hash is not null) >= 3)) z;');

  if position(E'  loop\n    insert into public.ai_blocks as b' in d) = 0 then raise exception 'loop anchor'; end if;
  d := replace(d, E'  loop\n    insert into public.ai_blocks as b',
    E'    union all\n'
    '    select ''dev'', ''account output'', acct_hash, sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)), count(*), 2 * pdev\n'
    '      from public.llm_usage where ts > now() - interval ''60 minutes'' and acct_hash is not null\n'
    '      group by acct_hash having sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)) >= 2 * pdev\n'
    '    union all\n'
    '    select ''dev'', ''account input'', acct_hash, sum(coalesce(input_tokens, 0) + coalesce(cache_write_tokens, 0) + coalesce(cache_read_tokens, 0) / 10), count(*), 2 * pidev\n'
    '      from public.llm_usage where ts > now() - interval ''60 minutes'' and acct_hash is not null\n'
    '      group by acct_hash having sum(coalesce(input_tokens, 0) + coalesce(cache_write_tokens, 0) + coalesce(cache_read_tokens, 0) / 10) >= 2 * pidev\n'
    '  loop\n    insert into public.ai_blocks as b');

  if position(E'AI LOCKDOWN ON for 30 min: saved answers still served, no new paid AI calls.' in d) = 0 then raise exception 'msg anchor'; end if;
  d := replace(d, E'AI LOCKDOWN ON for 30 min: saved answers still served, no new paid AI calls.',
    E'AI LOCKDOWN ON for 30 min for LOGGED-OUT callers: saved answers still served; signed-in students keep the AI (limited per account).');

  execute d;

  d := pg_get_functiondef('public.ai_watch_daily'::regproc);
  if position('set ip_hash = null, dev_hash = null' in d) = 0 then raise exception 'daily anchor'; end if;
  d := replace(d, 'set ip_hash = null, dev_hash = null', 'set ip_hash = null, dev_hash = null, acct_hash = null');
  d := replace(d, 'and (ip_hash is not null or dev_hash is not null)', 'and (ip_hash is not null or dev_hash is not null or acct_hash is not null)');
  execute d;
end $mig$;
