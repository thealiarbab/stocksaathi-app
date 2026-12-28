-- SBI's bank ETF has a new name: SETFNIFBK is SBIBANKNIF since 30 October 2026
-- (28 December 2026, NOT RUN YET). NSE's list of new names leaves three of SBI's
-- ETFs out; 2026-12-28h put the other two in by hand. Same ISIN (INF200KA1580),
-- last close 564.60 under the old name, "previous close" 564.60 on the first day
-- under the new one. 'prices': it is moved only when our own closes show that.
--
-- After 2026-12-28h. The move itself comes with the next run of the job
-- symbol-changes (08:50 on a trading day). Before or after the website.
-- Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-02d_new_name_bank_etf.undo.sql
insert into public.symbol_changes (old_symbol, new_symbol, changed_on, source)
values ('SETFNIFBK', 'SBIBANKNIF', '2026-10-30', 'prices')
on conflict do nothing;
