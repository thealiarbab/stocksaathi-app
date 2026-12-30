-- Undo of 2027-01-02i. No new dividend is counted or paid. What was paid stays paid
-- (admin_take_back_dividend() takes one back, call it BEFORE this file), and what was
-- on its way is not shown any more. The three tables stay: they say who got what, and
-- the day the payments began, so running the file again goes on where it stopped.
-- Before or after the website.
begin;
select cron.unschedule(jobname) from cron.job where jobname = 'dividends';
drop trigger if exists trg_dividends_new_name on public.symbol_changes;
drop function if exists public._dividends_new_name();
drop function if exists public.admin_ingest_dividends(jsonb);
drop function if exists public.admin_run_dividends();
drop function if exists public.admin_dividend_by_hand(text, date, numeric);
drop function if exists public.admin_take_back_dividend(text, date, boolean);
update public.dividend_payouts set status = 'void' where status = 'coming';
do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_returns()'::regprocedure), E'\r', '');
begin
  execute replace(replace(v_def, 'coalesce(t.sold, 0), coalesce(dv.v, 0)))', 'coalesce(t.sold, 0)))'), replace('
    left join (select user_id, sum(value_paise) v from public.dividend_payouts where status = ''paid'' group by 1) dv on dv.user_id = p.user_id;', E'\r', ''), ';');
end $mig$;
commit;
