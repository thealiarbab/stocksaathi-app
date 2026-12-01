-- Two small server-only tables (owner's request, 1 Dec 2026).
--
-- 1. user_geo_days: where signed-in accounts use the app from, city level,
--    one row per account per IST day. Filled by /api/ai op=ev on a
--    session_start, from Vercel's own location headers (x-vercel-ip-city,
--    x-vercel-ip-country-region, x-vercel-ip-country). No IP is stored here.
--
-- 2. ai_block_ips: the real IP of a caller the AI abuse watcher has BLOCKED,
--    written only when that blocked caller comes back (api/_guard.js
--    noteBlockedIp), so the owner can add it to the Vercel firewall. Everyone
--    else keeps only the daily fingerprint in llm_usage. ai_watch_daily()
--    blanks the IP 7 days after it was last seen.
--
-- Note: Supabase Auth already keeps the IP of every sign-in session in
-- auth.sessions; privacy.html says so from this change on.

create table if not exists public.user_geo_days (
  user_id uuid not null,
  day date not null,
  country text,
  region text,
  city text,
  first_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.user_geo_days enable row level security;
revoke all on table public.user_geo_days from public, anon, authenticated;

create table if not exists public.ai_block_ips (
  id bigserial primary key,
  ip text,
  key_hash text,
  kind text,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  hits int not null default 1
);
create unique index if not exists ai_block_ips_ip_uq on public.ai_block_ips (ip) where ip is not null;
alter table public.ai_block_ips enable row level security;
revoke all on table public.ai_block_ips from public, anon, authenticated;
revoke all on sequence public.ai_block_ips_id_seq from public, anon, authenticated;

create or replace function public.user_geo_seen(p_uid uuid, p_country text, p_region text, p_city text)
returns void
language sql
security definer
set search_path to ''
as $$
  insert into public.user_geo_days (user_id, day, country, region, city)
  values (p_uid, (now() at time zone 'Asia/Kolkata')::date,
          left(nullif(p_country, ''), 2), left(nullif(p_region, ''), 10), left(nullif(p_city, ''), 80))
  on conflict (user_id, day) do nothing;
$$;
revoke all on function public.user_geo_seen(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.user_geo_seen(uuid, text, text, text) to service_role;

create or replace function public.ai_block_ip_seen(p_ip text, p_key text, p_kind text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if coalesce(p_ip, '') = '' then return; end if;
  update public.ai_block_ips
     set last_seen = now(), hits = hits + 1, key_hash = coalesce(p_key, key_hash), kind = coalesce(p_kind, kind)
   where ip = left(p_ip, 64);
  if not found then
    insert into public.ai_block_ips (ip, key_hash, kind) values (left(p_ip, 64), p_key, p_kind)
      on conflict (ip) where ip is not null do update set last_seen = now(), hits = public.ai_block_ips.hits + 1;
  end if;
end $$;
revoke all on function public.ai_block_ip_seen(text, text, text) from public, anon, authenticated;
grant execute on function public.ai_block_ip_seen(text, text, text) to service_role;

-- Nightly job: also blank blocked IPs 7 days after they were last seen.
create or replace function public.ai_watch_daily()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare n int; m int; b int;
begin
  n := public.ai_watch_baseline_refresh(28);
  update public.llm_usage set ip_hash = null, dev_hash = null
    where ts < now() - interval '48 hours' and ts > now() - interval '10 days'
      and (ip_hash is not null or dev_hash is not null);
  get diagnostics m = row_count;
  update public.ai_block_ips set ip = null
    where ip is not null and last_seen < now() - interval '7 days';
  get diagnostics b = row_count;
  return jsonb_build_object('baselines_added', n, 'hashes_cleared', m, 'blocked_ips_cleared', b);
end $function$;

-- Watcher: a real shared network (school, office, carrier) is never blocked
-- as one caller. 1 Dec 2026 a DPS Varanasi class (26 browsers, one IP) went
-- over the per-IP limit and the clustering signal, so a watcher run during
-- their period would have cut the AI off for the whole school. Over the 48 h
-- before this, 3 of 1,967 IP-hours met the rule; every other IP stayed at
-- or under 144 calls an hour.
create or replace function public.ops_ai_watch()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  now_ist timestamp := now() at time zone 'Asia/Kolkata';
  today date := (now() at time zone 'Asia/Kolkata')::date;
  mid timestamptz := ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata';
  p15 bigint; p60 bigint; pday bigint; pip bigint; pdev bigint;
  pi15 bigint; pi60 bigint; piday bigint; piip bigint; pidev bigint;
  key_days int; n_days int; base_top5 numeric; base_nc numeric; typ_h numeric;
  c15 bigint; c60 bigint; cday bigint; c60h bigint; top5 bigint; nocookie bigint; calls60 int;
  i15 bigint; i60 bigint; iday bigint; inocookie bigint;
  v numeric; v_out numeric; v_in numeric; odd_ratio numeric; sv numeric; sc numeric := 0; sn numeric := 0; so numeric;
  score int; verdict text; k record; blocks jsonb := '[]'; detail jsonb; msg text;
  real_nets text[];
begin
  if not exists (select 1 from public.ai_watch_baseline where day = today - 1 and in_day is not null) then
    perform public.ai_watch_baseline_refresh(28);
  end if;

  select greatest(coalesce(max(tok_15m_max), 0), 200000),
         greatest(coalesce(max(tok_60m_max), 0), 700000),
         greatest(coalesce(max(tok_day), 0), 4000000),
         greatest(coalesce(max(key_ip_60m_max), 0), 300000),
         greatest(coalesce(max(key_dev_60m_max), 0), 100000),
         greatest(coalesce(max(in_15m_max), 0), 700000),
         greatest(coalesce(max(in_60m_max), 0), 1500000),
         greatest(coalesce(max(in_day), 0), 8500000),
         greatest(coalesce(max(in_key_ip_60m_max), 0), 2000000),
         greatest(coalesce(max(in_key_dev_60m_max), 0), 300000),
         count(*) filter (where key_dev_60m_max is not null),
         count(*),
         coalesce(avg(top5_ip_share), 0.35),
         coalesce(avg(nocookie_share), 0.25),
         coalesce(avg(hour_tok[extract(hour from now_ist)::int + 1]), 0)
    into p15, p60, pday, pip, pdev, pi15, pi60, piday, piip, pidev, key_days, n_days, base_top5, base_nc, typ_h
    from public.ai_watch_baseline where day >= today - 28 and day < today and not skip_peak;

  select coalesce(sum(o) filter (where ts > now() - interval '15 minutes'), 0),
         coalesce(sum(o) filter (where ts > now() - interval '60 minutes'), 0),
         coalesce(sum(o) filter (where ts >= mid), 0),
         coalesce(sum(o) filter (where ts > now() - interval '60 minutes' and ip_hash is not null), 0),
         coalesce(sum(o) filter (where ts > now() - interval '60 minutes' and dev_hash is null), 0),
         count(*) filter (where ts > now() - interval '60 minutes'),
         coalesce(sum(i) filter (where ts > now() - interval '15 minutes'), 0),
         coalesce(sum(i) filter (where ts > now() - interval '60 minutes'), 0),
         coalesce(sum(i) filter (where ts >= mid), 0),
         coalesce(sum(i) filter (where ts > now() - interval '60 minutes' and dev_hash is null), 0)
    into c15, c60, cday, c60h, nocookie, calls60, i15, i60, iday, inocookie
    from (select ts, coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0) as o,
                 coalesce(input_tokens, 0) + coalesce(cache_write_tokens, 0) + coalesce(cache_read_tokens, 0) / 10 as i,
                 ip_hash, dev_hash
          from public.llm_usage where ts >= least(mid, now() - interval '60 minutes')) x;

  -- A real shared network (a school, an office, a mobile carrier): 4+ browsers
  -- with 3+ calls each in the hour. Never IP-blocked and not counted as
  -- 'one group' clustering; each browser on it is still judged on its own.
  select coalesce(array_agg(ip_hash), '{}') into real_nets from (
    select ip_hash from (
      select ip_hash, dev_hash, count(*) as c from public.llm_usage
      where ts > now() - interval '60 minutes' and ip_hash is not null and dev_hash is not null
      group by 1, 2) d
    where c >= 3 group by ip_hash having count(*) >= 4) z;

  select coalesce(sum(s), 0) into top5 from (
    select sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)) as s from public.llm_usage
    where ts > now() - interval '60 minutes' and ip_hash is not null and not (ip_hash = any(real_nets))
    group by ip_hash order by 1 desc limit 5) t;

  v_out := greatest(c15::numeric / p15, c60::numeric / p60, cday::numeric / pday);
  v_in  := greatest(i15::numeric / pi15, i60::numeric / pi60, iday::numeric / piday);
  v     := greatest(v_out, v_in);
  sv := 60 * least(v / 2, 1.5);
  if key_days >= 3 and c60 >= 100000 then
    if c60h > 0 then
      sc := 20 * greatest(0, least(1, (top5::numeric / c60h - base_top5) / greatest(1 - base_top5, 0.05)));
    end if;
    sn := 10 * greatest(0, least(1, (nocookie::numeric / c60 - base_nc) / greatest(1 - base_nc, 0.05)));
  end if;
  -- Logged-out share of INPUT: normally 0.4% (max 2.3%).
  if i60 >= 200000 then
    sn := greatest(sn, 10 * greatest(0, least(1, (inocookie::numeric / i60 - 0.05) / 0.95)));
  end if;
  odd_ratio := c60 / greatest(typ_h, 50000);
  so := 10 * greatest(0, least(1, ln(greatest(odd_ratio, 1)) / ln(2) / 3));
  score := least(100, round(sv + sc + sn + so))::int;
  verdict := case when score >= 60 and (sc >= 10 or sn >= 5) then 'attack'
                  when score >= 60 then 'alert'
                  when score >= 40 then 'elevated'
                  else 'normal' end;

  for k in
    select 'ip' as kind, 'output' as what, ip_hash as h, sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)) as s, count(*) as n, 2 * pip as lim
      from public.llm_usage where ts > now() - interval '60 minutes' and ip_hash is not null and not (ip_hash = any(real_nets))
      group by ip_hash having sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)) >= 2 * pip
    union all
    select 'dev', 'output', dev_hash, sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)), count(*), 2 * pdev
      from public.llm_usage where ts > now() - interval '60 minutes' and dev_hash is not null
      group by dev_hash having sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)) >= 2 * pdev
    union all
    select 'ip', 'input', ip_hash, sum(coalesce(input_tokens, 0) + coalesce(cache_write_tokens, 0) + coalesce(cache_read_tokens, 0) / 10), count(*), 2 * piip
      from public.llm_usage where ts > now() - interval '60 minutes' and ip_hash is not null and not (ip_hash = any(real_nets))
      group by ip_hash having sum(coalesce(input_tokens, 0) + coalesce(cache_write_tokens, 0) + coalesce(cache_read_tokens, 0) / 10) >= 2 * piip
    union all
    select 'dev', 'input', dev_hash, sum(coalesce(input_tokens, 0) + coalesce(cache_write_tokens, 0) + coalesce(cache_read_tokens, 0) / 10), count(*), 2 * pidev
      from public.llm_usage where ts > now() - interval '60 minutes' and dev_hash is not null
      group by dev_hash having sum(coalesce(input_tokens, 0) + coalesce(cache_write_tokens, 0) + coalesce(cache_read_tokens, 0) / 10) >= 2 * pidev
  loop
    insert into public.ai_blocks as b (key_hash, kind, until, shadow, reason)
    values (k.h, k.kind, now() + interval '1 hour', k.kind = 'ip' and key_days < 7,
            format('%s %s tokens / %s calls in 60 min (limit %s)', k.s, k.what, k.n, k.lim))
    on conflict (key_hash) do update set
      hits   = case when b.until < now() then b.hits + 1 else b.hits end,
      until  = greatest(b.until, now() + least(case when b.until < now() then b.hits + 1 else b.hits end, 24) * interval '1 hour'),
      shadow = excluded.shadow,
      reason = excluded.reason;
    blocks := blocks || jsonb_build_object('kind', k.kind, 'what', k.what, 'hash', left(k.h, 6), 'tokens', k.s, 'calls', k.n,
                                           'enforced', not (k.kind = 'ip' and key_days < 7));
  end loop;

  detail := jsonb_build_object(
    'score', score, 'verdict', verdict,
    'parts', jsonb_build_object('volume', round(sv), 'clustering', round(sc), 'no_cookie', round(sn), 'odd_hour', round(so)),
    'now', jsonb_build_object('t15', c15, 't60', c60, 'today', cday, 'calls60', calls60),
    'now_in', jsonb_build_object('t15', i15, 't60', i60, 'today', iday),
    'peak', jsonb_build_object('t15', p15, 't60', p60, 'day', pday, 'ip60', pip, 'dev60', pdev),
    'peak_in', jsonb_build_object('t15', pi15, 't60', pi60, 'day', piday, 'ip60', piip, 'dev60', pidev),
    'ratio', round(v, 2), 'ratio_out', round(v_out, 2), 'ratio_in', round(v_in, 2),
    'baseline_days', n_days, 'per_caller_days', key_days, 'real_networks', coalesce(array_length(real_nets, 1), 0), 'blocks', blocks);

  if verdict in ('alert', 'attack') then
    msg := format(
      E'Score %s/100 (%s). AI spend is %sx its 28-day peak (written %sx, sent %sx).\n'
      'Written, last 15 min: %s tokens (peak %s). Last hour: %s tokens, %s calls (peak %s). Today: %s (peak day %s).\n'
      'Sent, last 15 min: %s tokens (peak %s). Last hour: %s (peak %s). Today: %s (peak day %s).\n'
      'Parts: volume %s, one-group clustering %s, no browser id %s, unusual hour %s.\n'
      'Callers blocked this minute: %s.\n'
      'Hard stop if needed: lower the Vertex AI quota in Google Cloud, or pause the project in Vercel.',
      score, verdict, round(v, 1), round(v_out, 1), round(v_in, 1),
      to_char(c15, 'FM999,999,999'), to_char(p15, 'FM999,999,999'),
      to_char(c60, 'FM999,999,999'), calls60, to_char(p60, 'FM999,999,999'),
      to_char(cday, 'FM999,999,999'), to_char(pday, 'FM999,999,999'),
      to_char(i15, 'FM999,999,999'), to_char(pi15, 'FM999,999,999'),
      to_char(i60, 'FM999,999,999'), to_char(pi60, 'FM999,999,999'),
      to_char(iday, 'FM999,999,999'), to_char(piday, 'FM999,999,999'),
      round(sv), round(sc), round(sn), round(so), jsonb_array_length(blocks));
    if verdict = 'attack' then
      insert into public.ai_guard_state (id, lockdown_until, reason) values (1, now() + interval '30 minutes', format('score %s', score))
        on conflict (id) do update set lockdown_until = greatest(public.ai_guard_state.lockdown_until, now() + interval '30 minutes'),
                                       reason = excluded.reason, updated_at = now();
      msg := msg || E'\nAI LOCKDOWN ON for 30 min: saved answers still served, no new paid AI calls. End it early: update ai_guard_state set lockdown_until = now();';
    end if;
    perform public._ops_notify(case when verdict = 'attack' then 'ai_attack' else 'ai_alert' end,
                               case when verdict = 'attack' then interval '30 minutes' else interval '2 hours' end,
                               'StockSaathi: AI spend ' || verdict, msg);
  end if;
  if jsonb_array_length(blocks) > 0 then
    perform public._ops_notify('ai_block', interval '1 hour', 'StockSaathi: AI caller blocked',
      format(E'%s caller(s) went over 2x the worst real single-caller hour (tokens written or sent) and were put on the blocklist:\n%s',
             jsonb_array_length(blocks), blocks::text));
  end if;

  if score >= 30 or jsonb_array_length(blocks) > 0 or extract(minute from now()) = 0 then
    insert into public.ai_watch_runs (ts, score, verdict, detail) values (now(), score, verdict, detail)
      on conflict (ts) do nothing;
  end if;
  return detail;
end $function$;

-- Same grants as before: service role / cron only.

revoke all on function public.ops_ai_watch() from public, anon, authenticated;
