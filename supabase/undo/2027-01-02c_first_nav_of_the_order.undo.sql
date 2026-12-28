-- Undo of 2027-01-02c: a fund order takes the newest NAV again.
-- The two triggers go. The table and the helpers stay, nobody reads them.
begin;
set local lock_timeout = '3s';
do $do$
declare d text := pg_get_functiondef('public._fill_limit_order_core(uuid, bigint, boolean, bigint)'::regprocedure);
begin
  if position('from public._mf_nav_for_order(v_order_symbol, v_nav_from);' in d) = 0 then
    raise notice 'first nav: not in place, nothing changed';
    return;
  end if;
  execute replace(d, 'from public._mf_nav_for_order(v_order_symbol, v_nav_from);',
    'from public.mf_master' || chr(10) || '     where symbol = v_order_symbol and nav is not null and nav > 0;');
end
$do$;
drop trigger if exists trg_keep_order_navs_new on public.mf_master;
drop trigger if exists trg_keep_order_navs_changed on public.mf_master;
commit;
