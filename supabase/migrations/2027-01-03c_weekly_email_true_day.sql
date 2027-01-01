-- The weekly email names the true day (live since 1 January 2027, 20:15).
--
-- weekly_report_due() compares with the last nightly value from a week ago or
-- earlier, or with the starting money of a younger account. The email called
-- both "A week ago". This function says which of the two it was, the day of it,
-- and how many shares the student holds, so that "Your stock" stands there only
-- when there is one. It is a function of its own: weekly_report_due() stays as
-- it is, and the website asks for both.
--
-- Run twice it changes nothing.
-- Order: before or after the website, both work. Without this function the email
-- says "Before" and "One of your stocks".
-- Undo: supabase/undo/2027-01-03c_weekly_email_true_day.undo.sql

begin;
set local lock_timeout = '3s';

create or replace function public.weekly_report_days(p_users uuid[])
returns table (user_id uuid, since date, from_start boolean, held int)
language sql stable security definer set search_path = public, pg_temp as $$
  -- An older account without a value from then (it was set back since): the start,
  -- without a day.
  select p.id,
         (case when s.ts is not null then s.ts when p.created_at > now() - interval '7 days' then p.created_at end
          at time zone 'Asia/Kolkata')::date,
         s.ts is null,
         (select count(*)::int from public.holdings h where h.user_id = p.id and h.qty > 0 and left(h.symbol, 3) <> 'MF_')
  from public.profiles p
  left join lateral (select h.ts from public.portfolio_history h
                      where h.user_id = p.id and h.source = 'daily_snapshot' and h.ts <= now() - interval '7 days'
                      order by h.ts desc limit 1) s on true
  where p.id = any(p_users);
$$;
revoke all on function public.weekly_report_days(uuid[]) from public, anon, authenticated;
grant execute on function public.weekly_report_days(uuid[]) to service_role;

commit;
