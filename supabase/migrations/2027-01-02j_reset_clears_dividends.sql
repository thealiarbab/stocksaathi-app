-- A reset clears the dividends too (29 December 2026, NOT RUN YET).
--
-- reset_my_portfolio (the student's own button) and admin_reset_user (the owner's)
-- empty holdings, trades and orders and put the cash back to the start. The lines
-- of dividend_payouts stayed: a dividend paid before the reset went on counting as
-- profit, although its money is gone. "Coming" ones were already called off by the
-- next run of the job, because the trades they come from are gone; now they go at once.
--
-- No dividend can be paid a second time: after a reset there are no trades to count.
-- Right after 2027-01-02i, before the first payment (30 days later). Running it
-- twice changes nothing. Old and new pages: no difference.
-- Undo: supabase/undo/2027-01-02j_reset_clears_dividends.undo.sql
begin;
set local lock_timeout = '3s';

do $mig$
declare
  f record; v_def text; v_line text;
begin
  if to_regclass('public.dividend_payouts') is null then
    raise exception 'dividend_payouts is not there: run 2027-01-02i first';
  end if;
  for f in select * from (values ('public.reset_my_portfolio()', 'v_user_id'), ('public.admin_reset_user(uuid)', 'p_user_id')) x(fn, who) loop
    v_def := replace(pg_get_functiondef(f.fn::regprocedure), E'\r', '');
    if position('public.dividend_payouts' in v_def) > 0 then continue; end if;
    v_line := (regexp_match(v_def, '\n  delete from public\.transactions +where user_id = ' || f.who || ';'))[1];
    if v_line is null or (select count(*) from regexp_matches(v_def, 'delete from public\.transactions ', 'g')) <> 1 then
      raise exception '% is not the one this file knows', f.fn;
    end if;
    execute replace(v_def, v_line, v_line || E'\n  delete from public.dividend_payouts where user_id = ' || f.who || ';');
  end loop;
end $mig$;

commit;
