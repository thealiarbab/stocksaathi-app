-- Undo of 2027-01-03c_weekly_email_true_day.sql.
begin;
drop function if exists public.weekly_report_days(uuid[]);
commit;
