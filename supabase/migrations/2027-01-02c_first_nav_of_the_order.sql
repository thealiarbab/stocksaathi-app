-- A fund order gets the first NAV on or after its day (28 December 2026, NOT RUN YET).
--
-- mf_master keeps one NAV per fund, the newest. Orders are filled on weekdays
-- from 08:30. A liquid fund has a NAV for Sunday too, so an order of Friday
-- that was filled on Monday took Sunday's.
--
-- Now the NAVs that a waiting order may need are kept by day (mf_order_navs),
-- written by a trigger each time the list comes in, only for funds with a
-- waiting order. The fill takes the first one on or after the order's day,
-- else the newest as before.
--
-- One line changes in _fill_limit_order_core, where it stands. AFTER
-- 2026-12-31e, which writes that function anew. 2026-12-28q (four decimals)
-- may run before or after this file. Trades already booked stay as they are.
-- Order: before or after the website, nothing on a page changes.
-- Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-02c_first_nav_of_the_order.undo.sql
begin;
set local lock_timeout = '3s';

create table if not exists public.mf_order_navs (
  symbol   text not null,
  nav_date date not null,
  nav      numeric not null check (nav > 0),
  primary key (symbol, nav_date)
);
comment on table public.mf_order_navs is 'NAVs by day of funds with a waiting order. Written by a trigger on mf_master, read by the fill of a fund order.';
alter table public.mf_order_navs enable row level security;
revoke all on table public.mf_order_navs from public, anon, authenticated;
grant select on table public.mf_order_navs to service_role;

create or replace function public._keep_order_navs()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  -- The same day again is a correction by the fund house: the newer one counts.
  insert into public.mf_order_navs as k (symbol, nav_date, nav)
  select n.symbol, n.nav_date, n.nav from fresh n
   where n.nav > 0 and n.nav_date is not null
     and exists (select 1 from public.limit_orders o
                  where o.symbol = n.symbol and o.status = 'pending' and o.order_type = 'MF' and o.nav_from_date <= n.nav_date)
  on conflict (symbol, nav_date) do update set nav = excluded.nav where k.nav <> excluded.nav;
  return null;
exception when others then
  -- The NAV list itself must come in, whatever happens here.
  raise warning 'mf_order_navs: %', sqlerrm;
  return null;
end;
$function$;
revoke execute on function public._keep_order_navs() from public, anon, authenticated;

create or replace trigger trg_keep_order_navs_new after insert on public.mf_master
  referencing new table as fresh for each statement execute function public._keep_order_navs();
create or replace trigger trg_keep_order_navs_changed after update on public.mf_master
  referencing new table as fresh for each statement execute function public._keep_order_navs();

-- What the list holds now, for the orders that wait now.
insert into public.mf_order_navs (symbol, nav_date, nav)
select m.symbol, m.nav_date, m.nav from public.mf_master m
 where m.nav > 0 and m.nav_date is not null
   and exists (select 1 from public.limit_orders o
                where o.symbol = m.symbol and o.status = 'pending' and o.order_type = 'MF' and o.nav_from_date <= m.nav_date)
on conflict (symbol, nav_date) do nothing;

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

do $do$
declare
  f constant regprocedure := to_regprocedure('public._fill_limit_order_core(uuid, bigint, boolean, bigint)');
  was constant text := 'from public\.mf_master\s+where symbol = v_order_symbol and nav is not null and nav > 0;';
  d text;
begin
  if f is null or to_regprocedure('public.admin_fill_order_at_open(uuid, bigint)') is null then
    raise exception 'STOP: 2026-12-31e has to run first. Nothing was changed.';
  end if;
  d := pg_get_functiondef(f);
  if d ~ '_mf_nav_for_order' then
    raise notice 'first nav: already in place, nothing changed';
    return;
  end if;
  if (select count(*) from regexp_matches(d, was, 'g')) <> 1 then
    raise exception 'STOP: _fill_limit_order_core is not the version this was written for. Nothing was changed.';
  end if;
  execute regexp_replace(d, was, 'from public._mf_nav_for_order(v_order_symbol, v_nav_from);');
end
$do$;

commit;
