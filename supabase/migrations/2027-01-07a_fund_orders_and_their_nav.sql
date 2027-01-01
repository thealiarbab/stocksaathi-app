-- Fund orders and the NAV they get (1 January 2027, live since 1 January 2027, 20:15).
--
-- 1. An order cannot be cancelled any more once the NAV it gets is out. It could:
--    50,000.00 on Friday at 14:59, the NAV came at 21:15, the order was booked on
--    Monday. Until then the student saw the NAV and all news of the weekend and
--    could take the money back. A fund without a new NAV: cancelling stays open.
-- 2. A NAV with a day that has not come yet is not used for an order. The wrong day
--    05-Feb in the list of 5 January would have filled an order of the 6th at once.
--    The other half of this stands in 2027-01-07b.
-- 3. admin_keep_order_navs(): the matcher brings the NAV of a day that our list had
--    gone past already. UTI Liquid had Friday's at 18:33 and Saturday's at 19:36, our
--    list comes at 21:15, so an order of Friday got Saturday's.
--
-- After 2027-01-02c. Before the website. Open pages show the refusal in the words of
-- the server. Running it twice changes nothing. No row is changed.
-- Undo: supabase/undo/2027-01-07a_fund_orders_and_their_nav.undo.sql
begin;
set local lock_timeout = '3s';

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public.cancel_limit_order(uuid)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$  v_status       text;
begin
$a$,
     $a$  v_status       text;
  v_nav_out      boolean;
begin
$a$],
    [$a$  if v_status <> 'pending' then raise exception 'order already %', v_status; end if;
$a$,
     $a$  if v_status <> 'pending' then raise exception 'order already %', v_status; end if;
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
$a$]];
begin
  if position('v_nav_out' in v_def) > 0 then return; end if;   -- done already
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
   -- A day that has not come yet stands behind everything else, and the fill waits for it.
   order by coalesce(x.nav_date > (now() at time zone 'Asia/Kolkata')::date, false),
            coalesce(x.nav_date < p_from, false), x.nav_date nulls last, x.kept
   limit 1;
$$;
revoke execute on function public._mf_nav_for_order(text, date) from public, anon, authenticated;

-- NAVs of a day the saved list had already gone past, from mfapi.in (the matcher asks).
-- p_rows: [[symbol, day, nav], ...]. What our own list kept is never changed.
create or replace function public.admin_keep_order_navs(p_rows jsonb)
 returns int
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare n int;
begin
  insert into public.mf_order_navs (symbol, nav_date, nav)
  select distinct on (r->>0, (r->>1)::date) r->>0, (r->>1)::date, (r->>2)::numeric
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
    join public.mf_master m on m.symbol = r->>0
   where (r->>2)::numeric between m.nav / 2 and m.nav * 2
     and (r->>2)::numeric > 0
     and (r->>1)::date <= (now() at time zone 'Asia/Kolkata')::date
     and exists (select 1 from public.limit_orders o
                  where o.symbol = r->>0 and o.status = 'pending' and o.order_type = 'MF' and o.nav_from_date <= (r->>1)::date)
  on conflict (symbol, nav_date) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$function$;
revoke execute on function public.admin_keep_order_navs(jsonb) from public, anon, authenticated;
grant execute on function public.admin_keep_order_navs(jsonb) to service_role;

commit;
