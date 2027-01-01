-- The weekly email: a batch is written down before it is sent (1 January 2027, live since 1 January 2027, 20:15).
--
-- 1. The mail service sends a batch once for each key, and the key is made of the
--    students in it. When a run was cut off between sending and marking and one of
--    the 100 turned the email off, the next run made another batch with another key:
--    99 students got it twice. Now the batch is written down with its key first, and
--    an unfinished one goes out again exactly as it was.
--    The rows hold the address and the numbers of the email. They are deleted as soon
--    as the batch is done, and what is left of another day at the next start.
-- 2. An email that failed first and went out in a later run stood as "send_failed".
--
-- After 2026-10-24e. Before or after the website, both work.
-- Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-06l_weekly_email_batches.undo.sql
begin;
set local lock_timeout = '3s';

create table if not exists public.weekly_report_batches (
  week_of    date not null,
  key        text not null,
  rows       jsonb not null,
  started_at timestamptz not null default now(),
  primary key (week_of, key)
);
alter table public.weekly_report_batches enable row level security;
revoke all on table public.weekly_report_batches from public, anon, authenticated;

create or replace function public.weekly_batch_start(p_key text, p_rows jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare d date := (now() at time zone 'Asia/Kolkata')::date;
begin
  delete from public.weekly_report_batches where week_of < d;
  insert into public.weekly_report_batches (week_of, key, rows) values (d, p_key, p_rows) on conflict do nothing;
end;
$$;
revoke all on function public.weekly_batch_start(text, jsonb) from public, anon, authenticated;
grant execute on function public.weekly_batch_start(text, jsonb) to service_role;

create or replace function public.weekly_batches_open()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('key', b.key, 'rows', b.rows) order by b.started_at, b.key), '[]'::jsonb)
  from public.weekly_report_batches b where b.week_of = (now() at time zone 'Asia/Kolkata')::date;
$$;
revoke all on function public.weekly_batches_open() from public, anon, authenticated;
grant execute on function public.weekly_batches_open() to service_role;

create or replace function public.weekly_batch_done(p_key text)
returns void language sql security definer set search_path = public, pg_temp as $$
  delete from public.weekly_report_batches where key = p_key;
$$;
revoke all on function public.weekly_batch_done(text) from public, anon, authenticated;
grant execute on function public.weekly_batch_done(text) to service_role;

create or replace function public.mark_weekly_report_sent(p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Kolkata')::date; n int;
begin
  create temp table _wk on commit drop as
    select (x->>'user_id')::uuid uid, nullif(x->>'email_id', '')::uuid email_id, x->>'resend_id' resend_id,
           x->>'subject' subject, x->>'title' title, x->>'body' body
    from jsonb_array_elements(p_rows) x;
  insert into public.weekly_report_log (user_id, week_of) select uid, d from _wk on conflict do nothing;
  insert into public.email_log (id, kind, user_id, resend_id, subject)
    select email_id, 'weekly_report', uid, resend_id, subject from _wk where email_id is not null
    on conflict (id) do nothing;
  with ins as (
    insert into public.notifications (user_id, kind, category, title, body, url, payload)
    select w.uid, 'weekly_report', 'recap', left(w.title, 140), left(w.body, 300), '/report-card', jsonb_build_object('week_of', d)
    from _wk w
    where not exists (select 1 from public.notifications n where n.user_id = w.uid and n.kind = 'weekly_report'
                      and n.created_at >= (d::timestamp) at time zone 'Asia/Kolkata')
    returning id, user_id)
  insert into public.outbound_log (kind, day, user_id, grp, status, notification_id, email_id)
  select 'weekly_report', d, w.uid, 'treatment', 'sent', ins.id, w.email_id
  from _wk w left join ins on ins.user_id = w.uid
  -- A batch that failed first and went out in a later run: sent.
  on conflict (kind, day, user_id) do update
    set status = 'sent', detail = '{}', notification_id = excluded.notification_id, email_id = excluded.email_id
    where outbound_log.status = 'send_failed';
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.mark_weekly_report_sent(jsonb) from public, anon, authenticated;
grant execute on function public.mark_weekly_report_sent(jsonb) to service_role;

commit;
