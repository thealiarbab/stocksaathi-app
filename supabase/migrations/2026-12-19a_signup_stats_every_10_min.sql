-- 2026-12-19: the signup summary is rebuilt every 10 minutes, all day.
-- Since 12 Nov it skipped 08:30-16:29 IST every day (2026-11-12a), so the
-- admin Deck showed the morning's numbers until the evening, weekends too.
-- A rebuild costs about 6 s of database time (16 s at worst, 7 days to
-- 19 Dec). It still skips 09:00-09:29 IST on weekdays, the market-open rush
-- that overloaded the database on 1 Dec. The admin console adds live events
-- on top of the snapshot in the browser, so the 10-minute gap costs nothing.
-- Undo: select cron.alter_job(jobid, schedule := '13,43 0-2,11-23 * * *',
--   command := $$set statement_timeout = '60s'; select public.refresh_admin_signup_stats();$$)
--   from cron.job where jobname = 'signup-stats-cache';
select cron.alter_job(jobid,
  schedule := '*/10 * * * *',
  command := $$set statement_timeout = '60s';
select public.refresh_admin_signup_stats()
 where not (extract(isodow from now() at time zone 'Asia/Kolkata') < 6
        and (now() at time zone 'Asia/Kolkata')::time >= '09:00'
        and (now() at time zone 'Asia/Kolkata')::time <  '09:30');$$)
  from cron.job where jobname = 'signup-stats-cache';
