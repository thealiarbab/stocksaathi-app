-- AI abuse watcher: count what is SENT to the model, not only what it writes.
--
-- Until now ops_ai_watch() summed output + reasoning tokens only. A script that
-- sent huge prompts and asked for one word cost real money (input is billed)
-- and was never blocked, never alerted, never locked down. Measured 1 Dec 2026:
-- such a script could drain the month's $100 vendor credit in under an hour.
--
-- Input measure (same units as llm_usage): input_tokens + cache_write_tokens
-- + cache_read_tokens / 10 (a cache read is billed at a tenth).
--
-- Thresholds are 2x the worst real value, with floors measured on 1 Dec 2026
-- (28 days of totals; 48 h of per-caller hashes, the only history kept):
--   one browser in 60 min   max 284,416  -> floor 300,000   (block at 600,000)
--   one IP in 60 min        max 993,844  -> floor 2,000,000 (block at 4,000,000:
--                           schools and our own server jobs share one IP)
--   whole site, 15 min      max 663,311  -> floor 700,000
--   whole site, 60 min      max 1,483,748 -> floor 1,500,000
--   whole site, one day     max 8,127,994 -> floor 8,500,000
-- Logged-out (no ss_vid cookie) input is 0.4% of input on average, 2.3% at
-- most, so a high share of it is an attack signal.
--
-- NOT added (tried and pulled the same day): "3x the 28-day peak = lockdown
-- on its own". On 1 Dec real traffic (a classroom of ~25 students on one IP
-- plus a busy market open) already sat at 2.7x the output peak, so it would
-- have put a captcha in front of students on a normal day.

alter table public.ai_watch_baseline
  add column if not exists in_day bigint,
  add column if not exists in_15m_max bigint,
  add column if not exists in_60m_max bigint,
  add column if not exists in_key_ip_60m_max bigint,
  add column if not exists in_key_dev_60m_max bigint;

create or replace function public.ai_watch_baseline_refresh(p_days integer default 28)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  d date; n int := 0; t0 timestamptz; t1 timestamptz;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  have_out boolean; have_in boolean;
  v_in_day bigint; v_in15 bigint; v_in60 bigint; v_in_ip bigint; v_in_dev bigint;
begin
  for d in select g::date from generate_series(greatest(today - p_days, date '2026-10-24'), today - 1, interval '1 day') g loop
    have_out := null; have_in := null;
    select true, b.in_day is not null into have_out, have_in from public.ai_watch_baseline b where b.day = d;
    have_out := coalesce(have_out, false);
    have_in := coalesce(have_in, false);
    continue when have_out and have_in;
    t0 := d::timestamp at time zone 'Asia/Kolkata';
    t1 := t0 + interval '1 day';

    -- Input side (totals always computable; per-caller only while hashes exist).
    with x as (
      select ts, coalesce(input_tokens, 0) + coalesce(cache_write_tokens, 0) + coalesce(cache_read_tokens, 0) / 10 as i,
             ip_hash, dev_hash
      from public.llm_usage where ts >= t0 and ts < t1)
    select coalesce((select sum(i) from x), 0),
           coalesce((select max(s) from (select sum(i) as s from x group by date_bin('15 minutes', ts, t0)) q), 0),
           coalesce((select max(s) from (select sum(i) as s from x group by date_bin('1 hour', ts, t0)) q), 0),
           (select max(s) from (select sum(i) as s from x where ip_hash is not null group by date_bin('1 hour', ts, t0), ip_hash) q),
           (select max(s) from (select sum(i) as s from x where dev_hash is not null group by date_bin('1 hour', ts, t0), dev_hash) q)
      into v_in_day, v_in15, v_in60, v_in_ip, v_in_dev;

    if have_out then
      update public.ai_watch_baseline
         set in_day = v_in_day, in_15m_max = v_in15, in_60m_max = v_in60,
             in_key_ip_60m_max = v_in_ip, in_key_dev_60m_max = v_in_dev
       where day = d;
      n := n + 1;
      continue;
    end if;

    insert into public.ai_watch_baseline (day, tok_day, tok_15m_max, tok_60m_max, key_ip_60m_max, key_dev_60m_max,
                                          top5_ip_share, nocookie_share, hour_tok, skip_peak,
                                          in_day, in_15m_max, in_60m_max, in_key_ip_60m_max, in_key_dev_60m_max)
    with x as (
      select ts, coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0) as o, ip_hash, dev_hash
      from public.llm_usage where ts >= t0 and ts < t1),
    hb as (select date_bin('1 hour', ts, t0) as b, sum(o) as s,
                  sum(o) filter (where ip_hash is not null) as sh from x group by 1),
    ki as (select date_bin('1 hour', ts, t0) as b, ip_hash, sum(o) as s from x where ip_hash is not null group by 1, 2),
    kd as (select date_bin('1 hour', ts, t0) as b, dev_hash, sum(o) as s from x where dev_hash is not null group by 1, 2),
    top5 as (select b, sum(s) as s from (select b, s, row_number() over (partition by b order by s desc) as r from ki) z
             where r <= 5 group by b),
    hr as (select extract(hour from ts at time zone 'Asia/Kolkata')::int as hh, sum(o) as s from x group by 1)
    select d,
      coalesce((select sum(o) from x), 0),
      coalesce((select max(s) from (select sum(o) as s from x group by date_bin('15 minutes', ts, t0)) q), 0),
      coalesce((select max(s) from hb), 0),
      (select max(s) from ki),
      (select max(s) from kd),
      (select avg(top5.s::numeric / hb.sh) from top5 join hb using (b) where hb.sh >= 50000),
      case when exists (select 1 from x where dev_hash is not null)
           then (select sum(o) filter (where dev_hash is null)::numeric / nullif(sum(o), 0) from x) end,
      array(select coalesce(hr.s, 0) from generate_series(0, 23) g left join hr on hr.hh = g order by g),
      exists (select 1 from public.ai_watch_runs r where r.verdict = 'attack' and r.ts >= t0 and r.ts < t1),
      v_in_day, v_in15, v_in60, v_in_ip, v_in_dev;
    n := n + 1;
  end loop;
  return n;
end $function$;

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

  select coalesce(sum(s), 0) into top5 from (
    select sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)) as s from public.llm_usage
    where ts > now() - interval '60 minutes' and ip_hash is not null group by ip_hash order by 1 desc limit 5) t;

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
      from public.llm_usage where ts > now() - interval '60 minutes' and ip_hash is not null
      group by ip_hash having sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)) >= 2 * pip
    union all
    select 'dev', 'output', dev_hash, sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)), count(*), 2 * pdev
      from public.llm_usage where ts > now() - interval '60 minutes' and dev_hash is not null
      group by dev_hash having sum(coalesce(output_tokens, 0) + coalesce(reasoning_tokens, 0)) >= 2 * pdev
    union all
    select 'ip', 'input', ip_hash, sum(coalesce(input_tokens, 0) + coalesce(cache_write_tokens, 0) + coalesce(cache_read_tokens, 0) / 10), count(*), 2 * piip
      from public.llm_usage where ts > now() - interval '60 minutes' and ip_hash is not null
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
    'baseline_days', n_days, 'per_caller_days', key_days, 'blocks', blocks);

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
revoke all on function public.ai_watch_baseline_refresh(integer) from public, anon, authenticated;
revoke all on function public.ops_ai_watch() from public, anon, authenticated;
