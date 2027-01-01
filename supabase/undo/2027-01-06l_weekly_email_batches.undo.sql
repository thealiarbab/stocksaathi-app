-- Undo of 2027-01-06l_weekly_email_batches.sql. The website does without the three
-- functions. Not on a Sunday between 10:00 and 10:25.
begin;
set local lock_timeout = '3s';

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
  on conflict (kind, day, user_id) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.mark_weekly_report_sent(jsonb) from public, anon, authenticated;
grant execute on function public.mark_weekly_report_sent(jsonb) to service_role;

drop function if exists public.weekly_batch_start(text, jsonb);
drop function if exists public.weekly_batches_open();
drop function if exists public.weekly_batch_done(text);
drop table if exists public.weekly_report_batches;

commit;
