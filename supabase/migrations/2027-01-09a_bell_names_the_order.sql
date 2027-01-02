-- The bell and the phone name the order that ends (2 January 2027, NOT RUN YET).
--
-- "An order expires soon. This one will close on 5 Jan" did not say which one. The
-- card in the middle of the page shows the orders; the line in the bell and the
-- phone alert took over only its words. Now: "Buy 10 TCS at ₹3,000.00 closes on
-- 5 Jan unless it fills first." The same for an order that has expired.
-- And in the card itself: with two orders that end on 4 and 6 January it said
-- "These will close on 4 Jan", and "These orders" for a single one.
--
-- An order for the open and a fund order have no price of their own: none is named.
--
-- Order: after 2026-12-31h. The website does not depend on it. Notes already
-- written keep their words. Running it twice changes nothing. No row is changed.
-- Undo: supabase/undo/2027-01-09a_bell_names_the_order.undo.sql
-- Test: supabase/tests/2027-01-09a_bell_names_the_order.test.sql (local only)
-- md5 before and after: admin_expire_orders bd35764ba3f60c24e89669cbc8396f07, 4bfaccf4fd6cbdbee99a0672a0f47b85;
-- _mirror_user_notice 9cf833150ed2b830fbec8b548141e0ee, 8c3466eb938d8103faa2674d7e1ab57a.
begin;
set local lock_timeout = '5s';

do $guard$
declare e text; m text;
begin
  select md5(replace(prosrc, chr(13), '')) into e from pg_proc where oid = to_regprocedure('public.admin_expire_orders()');
  select md5(replace(prosrc, chr(13), '')) into m from pg_proc where oid = to_regprocedure('public._mirror_user_notice()');
  if e is null or e not in ('bd35764ba3f60c24e89669cbc8396f07', '4bfaccf4fd6cbdbee99a0672a0f47b85') or m is null or m not in ('9cf833150ed2b830fbec8b548141e0ee', '8c3466eb938d8103faa2674d7e1ab57a') then
    raise exception 'STOP: admin_expire_orders (%) or _mirror_user_notice (%) is a version nobody has compared. Nothing was changed.', e, m;
  end if;
end
$guard$;

-- The line for the bell from the orders in a notice. Null when there are none:
-- the notice's own words stay.
create or replace function public._order_notice_words(p_kind text, p_payload jsonb) returns text
language sql stable set search_path to 'public' as $$
  with o as (
    select x.ord, initcap(lower(x.v->>'side')) || ' '
        || case when x.v->>'symbol' like 'MF\_%' then coalesce((select m.name from public.mf_master m where m.symbol = x.v->>'symbol'), x.v->>'symbol')
                else trim_scale(round((x.v->>'qty')::numeric, 4)) || ' ' || (x.v->>'symbol') end
        || case when x.v->>'type' = 'LIMIT' then ' at ₹' || to_char((x.v->>'price_inr')::numeric, 'FM99,99,99,99,990.00') else '' end
        || case when p_kind = 'order_expiring' then replace(' ' || (x.v->>'note'), ' closes ', ' closes on ') else '' end as line
      from jsonb_array_elements(case when jsonb_typeof(p_payload->'orders') = 'array' then p_payload->'orders' else '[]'::jsonb end) with ordinality x(v, ord)),
  n as (select count(*) as n, count(line) as good from o),
  l as (select max(line) filter (where ord = 1) as one,
               string_agg(line, ', ' order by ord) filter (where ord < least(n.n, 4)) as head, max(line) filter (where ord = n.n) as tail
          from o, n)
  select case
    when n.n = 0 or n.good < n.n then null
    when p_kind = 'order_expiring' and n.n = 1 then l.one || ' unless it fills first. Any cash held for it comes back automatically.'
    when p_kind = 'order_expiring' then l.head || ' and ' || case when n.n > 3 then (n.n - 3) || ' more' else l.tail end
         || ', unless they fill first. Any cash held for them comes back automatically.'
    when p_kind = 'order_expired' and n.n = 1 then l.one || ' did not fill in 30 days, so it has closed.'
         || case when (p_payload->>'refund_total_inr')::numeric > 0 then ' The cash held for it is back in your account.' else '' end
         || ' Place it again any time if you still want it.'
    when p_kind = 'order_expired' then 'These did not fill in 30 days, so they have closed: ' || l.head || ' and '
         || case when n.n > 3 then (n.n - 3) || ' more' else l.tail end || '.'
         || case when (p_payload->>'refund_total_inr')::numeric > 0 then ' The cash held for them is back in your account.' else '' end
         || ' Place them again any time if you still want them.'
  end from n, l;
$$;
revoke execute on function public._order_notice_words(text, jsonb) from public, anon, authenticated;

create or replace function public._mirror_user_notice() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.kind = 'whats_new' then return new; end if;
  insert into public.notifications (user_id, kind, category, title, body, url, payload)
  values (new.user_id, new.kind,
    case when new.kind like 'order%' then 'orders' else 'account' end,
    coalesce(nullif(new.title, ''), 'A note from StockSaathi'),
    left(coalesce(public._order_notice_words(new.kind, new.payload), new.body, ''), 600),
    case when new.kind like 'order%' then '/orders' else null end,
    jsonb_build_object('notice_id', new.id));
  return new;
end;
$$;
revoke execute on function public._mirror_user_notice() from public, anon, authenticated;

create or replace function public.admin_expire_orders()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  n_warned int := 0;
  n_expired int := 0;
begin
  drop table if exists _warn;
  drop table if exists _exp;
  create temp table _warn on commit drop as
    with w as (
      update public.limit_orders
         set expiry_warned_at = now()
       where status = 'pending' and expiry_warned_at is null
         and expires_at > now() and expires_at <= now() + interval '3 days'
      returning user_id, symbol, side, qty, limit_price_paise, order_type, expires_at)
    select * from w;
  get diagnostics n_warned = row_count;

  insert into public.user_notices (user_id, kind, title, body, payload)
  select user_id, 'order_expiring',
    case when count(*) = 1 then 'An order expires soon' else format('%s orders expire soon', count(*)) end,
    format('An order here waits up to 30 days, longer than a real day order: that one ends with the trading day. %s on %s unless %s first. Any cash held for %s comes back automatically.',
      case when count(*) = 1 then 'This one will close'
           when count(distinct (expires_at at time zone 'Asia/Kolkata')::date) = 1 then 'These will close' else 'The first closes' end,
      to_char(min(expires_at) at time zone 'Asia/Kolkata', 'FMDD Mon'),
      case when count(distinct (expires_at at time zone 'Asia/Kolkata')::date) = 1 and count(*) > 1 then 'they fill' else 'it fills' end,
      case when count(*) = 1 then 'it' else 'them' end),
    jsonb_build_object('cta', jsonb_build_object('label', 'See my orders', 'href', '/portfolio'),
      'orders', jsonb_agg(jsonb_build_object('side', side, 'symbol', symbol, 'qty', qty, 'type', order_type,
        'price_inr', round(limit_price_paise / 100.0, 2), 'outcome', 'expiring',
        'note', 'closes ' || to_char(expires_at at time zone 'Asia/Kolkata', 'FMDD Mon')) order by expires_at))
  from _warn group by user_id;

  create temp table _exp on commit drop as
    with e as (
      update public.limit_orders
         set status = 'cancelled', cancelled_at = now(), cancel_reason = 'expired'
       where status = 'pending' and expires_at <= now()
      returning user_id, symbol, side, qty, limit_price_paise, order_type, reserved_cash)
    select * from e;
  get diagnostics n_expired = row_count;

  update public.portfolios p set cash_paise = p.cash_paise + r.amt, updated_at = now()
    from (select user_id, sum(reserved_cash) amt from _exp where side = 'BUY' and reserved_cash > 0 group by 1) r
   where p.user_id = r.user_id;

  insert into public.user_notices (user_id, kind, title, body, payload)
  select user_id, 'order_expired',
    case when count(*) = 1 then 'An order expired' else format('%s orders expired', count(*)) end,
    case when count(*) = 1 then 'This order reached the 30-day limit without filling, so it has closed.'
         else 'These orders reached the 30-day limit without filling, so they have closed.' end ||
      case when sum(case when side = 'BUY' then reserved_cash else 0 end) > 0
           then format(' The cash held for %s is back in your account.', case when count(*) = 1 then 'it' else 'them' end) else '' end ||
      case when count(*) = 1 then ' Place it again any time if you still want it.' else ' Place them again any time if you still want them.' end,
    jsonb_build_object(
      'refund_total_inr', round(sum(case when side = 'BUY' then reserved_cash else 0 end) / 100.0, 2),
      'cta', jsonb_build_object('label', 'See my orders', 'href', '/portfolio'),
      'orders', jsonb_agg(jsonb_build_object('side', side, 'symbol', symbol, 'qty', qty, 'type', order_type,
        'price_inr', round(limit_price_paise / 100.0, 2), 'outcome', 'expired') order by symbol))
  from _exp group by user_id;

  return jsonb_build_object('ok', true, 'warned', n_warned, 'expired', n_expired, 'ts', now());
end;
$function$;
revoke execute on function public.admin_expire_orders() from public, anon, authenticated;
grant execute on function public.admin_expire_orders() to service_role;

commit;
