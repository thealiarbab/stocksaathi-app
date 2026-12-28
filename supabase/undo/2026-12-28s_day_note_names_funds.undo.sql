-- Undo of 2026-12-28s_day_note_names_funds.sql.
begin;
do $do$
declare
  d text := pg_get_functiondef('public.send_daily_recap(boolean)'::regprocedure);
begin
  if position('_recap_fund_words(' in d) = 0 then
    raise notice 'funds in the evening note: not in place, nothing changed';
    return;
  end if;
  execute replace(d, ' || public._recap_fund_words(r.user_id)', '');
end
$do$;
do $do$
declare
  d text := pg_get_functiondef('public.daily_recap_rows(date)'::regprocedure);
begin
  if position('p.bv, p.sv) w' in d) > 0 then
    execute replace(d, 'p.bv, p.sv) w', 'p.bv) w');
  end if;
end
$do$;
drop function if exists public._recap_fund_words(uuid);
commit;
