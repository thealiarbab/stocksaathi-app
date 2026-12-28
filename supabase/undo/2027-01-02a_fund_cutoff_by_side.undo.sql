-- Undo of 2027-01-02a: one cut-off for buying and redeeming again, and 13:30
-- for money market funds. The version with a side stays, nobody calls it.
-- Take the website back first. Orders placed in between keep their day.
begin;
set local lock_timeout = '3s';
create or replace function public._mf_nav_from_date(p_symbol text, p_ts timestamptz)
 returns date
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select case
    when (p_ts at time zone 'Asia/Kolkata')::time >=
         case when exists (select 1 from public.mf_master m
                            where m.symbol = p_symbol
                              and (m.category ilike '%liquid%' or m.category ilike '%overnight%'
                                   or m.category ilike '%money market%'))
              then time '13:30' else time '15:00' end
      then (p_ts at time zone 'Asia/Kolkata')::date + 1
    else (p_ts at time zone 'Asia/Kolkata')::date
  end;
$$;
revoke execute on function public._mf_nav_from_date(text, timestamptz) from public, anon, authenticated;
do $do$
declare d text := pg_get_functiondef('public._place_limit_order_core(text, text, numeric, bigint, text, text, bigint, boolean)'::regprocedure);
begin
  if position('_mf_nav_from_date(p_symbol, now(), p_side)' in d) = 0 then
    raise notice 'fund cut-off: not in place, nothing changed';
    return;
  end if;
  execute replace(d, '_mf_nav_from_date(p_symbol, now(), p_side)', '_mf_nav_from_date(p_symbol, now())');
end
$do$;
commit;
