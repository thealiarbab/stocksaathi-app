-- Undo of 2026-12-28r_refund_in_saved_days.sql. Days that were already put
-- right stay right, and the column stays: it says which refunds were done.
begin;
do $do$
declare
  d text := pg_get_functiondef('public._price_refund_apply(uuid, text)'::regprocedure);
begin
  if position('_price_refund_days(' in d) = 0 then
    raise notice 'refund in the saved days: not in place, nothing changed';
    return;
  end if;
  execute replace(d, E'\n    perform public._price_refund_days(p_user, v_at);', '');
end
$do$;
drop function if exists public._price_refund_days(uuid, timestamptz);
commit;
