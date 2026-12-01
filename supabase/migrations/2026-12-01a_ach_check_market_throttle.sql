-- 1 Dec 2026: ach_check runs _ach_award (~0.4 s) per user; at the busy open
-- it helped starve the Micro database. While NSE is open (Mon-Fri 09:00-15:30
-- IST) a user is re-checked at most every 5 minutes; otherwise every 30 s.
CREATE OR REPLACE FUNCTION public.ach_check()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  me uuid := auth.uid();
  last timestamptz;
  res jsonb;
  ist timestamp := now() at time zone 'Asia/Kolkata';
  gap interval := case
    when extract(isodow from ist) <= 5 and ist::time >= time '09:00' and ist::time < time '15:30'
      then interval '5 minutes' else interval '30 seconds' end;
begin
  if me is null or not public._ach_in_scope(me) then return jsonb_build_object('enabled', false); end if;
  select last_check_at into last from public.user_achievement_state where user_id = me;
  if last is not null and last > now() - gap then
    return jsonb_build_object('enabled', true, 'throttled', true);
  end if;
  insert into public.user_achievement_state (user_id, last_check_at) values (me, now())
  on conflict (user_id) do update set last_check_at = now();
  res := public._ach_award(array[me], false);
  return jsonb_build_object('enabled', true, 'awarded', coalesce((res->>'awarded')::int, 0));
end $function$;

-- Also applied by hand the same day (cron, not a migration):
--   select cron.alter_job(21, schedule := '*/10 0-2,11-23 * * *');  -- achievements-sweep off market hours
