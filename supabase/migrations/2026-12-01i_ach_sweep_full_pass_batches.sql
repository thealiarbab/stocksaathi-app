-- achievements-sweep: the nightly full pass runs in batches.
--
-- The full pass after 02:30 IST awarded every user active in 14 days in one
-- statement. With ~2,400 such users it took 1 min 51 s to 1 min 54 s on
-- 28-30 Nov, against the 2-minute statement limit (it hit the limit once,
-- 27 Nov). Measured 1 Dec: building the 14-day user list alone took 13 s;
-- the rest is _ach_award, about 40 ms per user.
--
-- Now each tick of the full pass takes the next 400 users in user-id order
-- (cursor in achievement_settings.full_cursor) together with the users
-- active since the last tick, so a tick stays well under the limit. The pass
-- is marked done for the day (last_full_sweep) only when a batch comes back
-- short. _ach_award works per user, so splitting the set changes nothing in
-- what is awarded.

alter table public.achievement_settings add column if not exists full_cursor uuid;

create or replace function public.ach_sweep()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  s public.achievement_settings%rowtype;
  v_since timestamptz;
  v_users uuid[];
  v_batch uuid[];
  v_full boolean;
  v_done boolean := false;
  v_batch_size constant int := 400;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  res jsonb;
begin
  select * into s from public.achievement_settings where id for update;
  v_since := coalesce(s.last_sweep, now() - interval '1 day') - interval '2 minutes';
  v_full := (s.last_full_sweep is distinct from v_today) and (now() at time zone 'Asia/Kolkata')::time >= time '02:30';

  if s.rollout = 'owner' then
    select array_agg(distinct x) into v_users from (
      select user_id as x from public.admin_users
      union select '63aee5be-4eaa-409d-9c1e-f60c4daa5823'::uuid
      union select '73c89104-24ab-47c0-9c71-5fe7c82323dc'::uuid) z
     where exists (select 1 from auth.users au where au.id = z.x);
    v_done := v_full;
  else
    select array_agg(distinct x) into v_users from (
      select user_id as x from public.transactions where created_at >= v_since
      union select user_id from public.user_events where occurred_at >= v_since and user_id is not null
      union select user_id from public.coach_messages where created_at >= v_since
      union select user_id from public.learn_events where occurred_at >= v_since) z;

    if v_full then
      -- Time-based achievements only move for a user who has been around in
      -- the last 14 days (_ach_facts), so the nightly pass covers those users
      -- only: the next batch of them after the cursor.
      select array_agg(x order by x) into v_batch from (
        select x from (
          select user_id as x from public.user_events where occurred_at >= now() - interval '14 days' and user_id is not null
          union select user_id from public.transactions where created_at >= now() - interval '14 days'
          union select user_id from public.coach_messages where created_at >= now() - interval '14 days'
          union select user_id from public.learn_events where occurred_at >= now() - interval '14 days') z
         where s.full_cursor is null or x > s.full_cursor
         order by x
         limit v_batch_size) q;
      v_done := coalesce(cardinality(v_batch), 0) < v_batch_size;
      v_users := array(select distinct u from unnest(coalesce(v_users, '{}'::uuid[]) || coalesce(v_batch, '{}'::uuid[])) u);
    end if;
  end if;

  res := public._ach_award(coalesce(v_users, '{}'::uuid[]), false);
  update public.achievement_settings
     set last_sweep = now(),
         last_full_sweep = case when v_full and v_done then v_today else last_full_sweep end,
         full_cursor = case when not v_full or v_done then null else v_batch[cardinality(v_batch)] end
   where id;
  return res || jsonb_build_object('full', v_full, 'full_done', v_full and v_done,
                                   'batch', coalesce(cardinality(v_batch), 0), 'rollout', s.rollout);
end $$;
revoke all on function public.ach_sweep() from public, anon, authenticated;
