-- Undo of 2027-01-02j. BEFORE the undo of 2027-01-02i: a reset would fail without the table.
begin;
set local lock_timeout = '3s';
do $mig$
declare f record; v_def text;
begin
  for f in select * from (values ('public.reset_my_portfolio()', 'v_user_id'), ('public.admin_reset_user(uuid)', 'p_user_id')) x(fn, who) loop
    v_def := replace(pg_get_functiondef(f.fn::regprocedure), E'\r', '');
    execute replace(v_def, E'\n  delete from public.dividend_payouts where user_id = ' || f.who || ';', '');
  end loop;
end $mig$;
commit;
