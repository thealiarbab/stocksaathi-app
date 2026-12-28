-- Undo of 2027-01-02b: a fund without a new NAV takes orders again.
-- The helper stays, nobody calls it.
begin;
set local lock_timeout = '3s';
do $do$
declare d text := pg_get_functiondef('public._place_limit_order_core(text, text, numeric, bigint, text, text, bigint, boolean)'::regprocedure);
begin
  if d !~ '_fund_quiet_since' then
    raise notice 'quiet funds: not in place, nothing changed';
    return;
  end if;
  d := regexp_replace(d, 'if public\._fund_quiet_since\(p_symbol\) is not null then raise exception [^;]*; end if;\s+(v_least :=)', '\1');
  if d ~ '_fund_quiet_since' then raise exception 'STOP: the lines were not found. Nothing was changed.'; end if;
  execute d;
end
$do$;
commit;
