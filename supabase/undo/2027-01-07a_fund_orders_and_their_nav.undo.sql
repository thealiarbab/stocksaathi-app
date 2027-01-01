-- Takes back 2027-01-07a_fund_orders_and_their_nav.sql. NAVs that were kept stay, they are right.
begin;
set local lock_timeout = '3s';

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public.cancel_limit_order(uuid)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$  v_status       text;
  v_nav_out      boolean;
begin
$a$,
     $a$  v_status       text;
begin
$a$],
    [$a$  if v_status <> 'pending' then raise exception 'order already %', v_status; end if;
  -- A fund order whose NAV is out: cancelling now would be a choice without a
  -- risk. Up to a week ahead, because liquid funds publish the NAVs of a weekend
  -- on Friday. A date further ahead is a typing mistake and blocks nothing.
  select exists (select 1 from public.limit_orders o
                   join lateral (select k.nav_date from public.mf_order_navs k where k.symbol = o.symbol
                                 union all
                                 select m.nav_date from public.mf_master m where m.symbol = o.symbol and m.nav > 0) n on true
                  where o.id = p_order_id and o.order_type = 'MF'
                    and n.nav_date between o.nav_from_date and (now() at time zone 'Asia/Kolkata')::date + 7)
    into v_nav_out;
  if v_nav_out then
    raise exception 'The NAV for this order is out, so it can no longer be cancelled. It is booked while the market is open, from 9:15 AM.';
  end if;
$a$,
     $a$  if v_status <> 'pending' then raise exception 'order already %', v_status; end if;
$a$]];
begin
  if position('v_nav_out' in v_def) = 0 then return; end if;   -- not there
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: cancel_limit_order(uuid), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

create or replace function public._mf_nav_for_order(p_symbol text, p_from date)
 returns table (nav numeric, nav_date date)
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select x.nav, x.nav_date from (
    select k.nav, k.nav_date, 1 as kept from public.mf_order_navs k where k.symbol = p_symbol and k.nav_date >= p_from
    union all
    select m.nav, m.nav_date, 0 from public.mf_master m where m.symbol = p_symbol and m.nav > 0) x
   -- The list's own, when it is older than the order's day: the fill then says "not yet published".
   order by coalesce(x.nav_date < p_from, false), x.nav_date nulls last, x.kept
   limit 1;
$$;
revoke execute on function public._mf_nav_for_order(text, date) from public, anon, authenticated;
drop function if exists public.admin_keep_order_navs(jsonb);

commit;
