-- Undo of 2027-01-06a. Splits that were taken stay: students hold the new number of
-- shares. A wrong one is taken back BEFORE this, with
--   select public.admin_undo_share_event('SYMBOL', 'YYYY-MM-DD');         -- shows only
--   select public.admin_undo_share_event('SYMBOL', 'YYYY-MM-DD', false);  -- does it
-- To stop it only for a while, the two cron.unschedule lines are enough.
begin;
select cron.unschedule(jobname) from cron.job where jobname in ('bse-splits', 'bse-splits-day');
drop function if exists public.split_watch();
drop function if exists public.admin_undo_share_event(text, date, boolean);
drop function if exists public.admin_splits_answer(jsonb, timestamptz);
drop function if exists public._take_split_claims(timestamptz);
drop function if exists public.admin_splits_to_ask(int, timestamptz);
drop function if exists public._split_day_in_our_prices(text, date, numeric, timestamptz);
drop function if exists public._bse_only_in_use();
drop table if exists public.split_claims;
drop table if exists public.split_asks;
commit;
