-- The list of the weekly email is read once at 09:57 on Sundays (live since 1 January 2027, 21:11).
-- Its first run after a quiet time took up to 7.4 of the 8 seconds allowed, later ones 0.7:
-- the data has to come from the disk first. This job only reads.
-- Undo: select cron.unschedule('weekly-report-warm');
select cron.schedule('weekly-report-warm', '27 4 * * 0', 'select count(*) from public.weekly_report_due(5000)');
