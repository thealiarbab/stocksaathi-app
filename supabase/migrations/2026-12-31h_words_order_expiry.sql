-- The notice before an order expires (28 December 2026, NOT RUN YET).
--
-- It said "30 days, like a good-till-cancelled order at a real broker". A real
-- order ends with the trading day, and a good-till-triggered one can wait a
-- year. Only these words change, not the 30 days.
--
-- Order: any, the website does not depend on it. Notices already sent keep
-- their words. Running it twice changes nothing.
-- Undo: supabase/undo/2026-12-31h_words_order_expiry.undo.sql
-- admin_expire_orders: md5 e689c3447c0a24501909003d734fb95c before, bd35764ba3f60c24e89669cbc8396f07 after.
begin;
set local lock_timeout = '5s';

do $guard$
declare v text;
begin
  select md5(replace(prosrc, chr(13), '')) into v from pg_proc where oid = to_regprocedure('public.admin_expire_orders()');
  if v is null or v not in ('e689c3447c0a24501909003d734fb95c', 'bd35764ba3f60c24e89669cbc8396f07') then
    raise exception 'STOP: admin_expire_orders is a version nobody has compared (%). Nothing was changed.', v;
  end if;
end
$guard$;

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
    format('An order here waits up to 30 days, longer than a real day order: that one ends with the trading day. %s will close on %s unless %s first. Any cash held for %s comes back automatically.',
      case when count(*) = 1 then 'This one' else 'These' end,
      to_char(min(expires_at) at time zone 'Asia/Kolkata', 'FMDD Mon'),
      case when count(*) = 1 then 'it fills' else 'they fill' end,
      case when count(*) = 1 then 'it' else 'them' end),
    jsonb_build_object('cta', jsonb_build_object('label', 'See my orders', 'href', '/portfolio'),
      'orders', jsonb_agg(jsonb_build_object('side', side, 'symbol', symbol, 'qty', qty,
        'price_inr', round(limit_price_paise / 100.0, 2), 'outcome', 'expiring',
        'note', 'closes ' || to_char(expires_at at time zone 'Asia/Kolkata', 'FMDD Mon')) order by expires_at))
  from _warn group by user_id;

  create temp table _exp on commit drop as
    with e as (
      update public.limit_orders
         set status = 'cancelled', cancelled_at = now(), cancel_reason = 'expired'
       where status = 'pending' and expires_at <= now()
      returning user_id, symbol, side, qty, limit_price_paise, reserved_cash)
    select * from e;
  get diagnostics n_expired = row_count;

  update public.portfolios p set cash_paise = p.cash_paise + r.amt, updated_at = now()
    from (select user_id, sum(reserved_cash) amt from _exp where side = 'BUY' and reserved_cash > 0 group by 1) r
   where p.user_id = r.user_id;

  insert into public.user_notices (user_id, kind, title, body, payload)
  select user_id, 'order_expired',
    case when count(*) = 1 then 'An order expired' else format('%s orders expired', count(*)) end,
    'These orders reached the 30-day limit without filling, so they have closed.' ||
      case when sum(case when side = 'BUY' then reserved_cash else 0 end) > 0
           then ' The cash held for them is back in your account.' else '' end ||
      ' Place them again any time if you still want them.',
    jsonb_build_object(
      'refund_total_inr', round(sum(case when side = 'BUY' then reserved_cash else 0 end) / 100.0, 2),
      'cta', jsonb_build_object('label', 'See my orders', 'href', '/portfolio'),
      'orders', jsonb_agg(jsonb_build_object('side', side, 'symbol', symbol, 'qty', qty,
        'price_inr', round(limit_price_paise / 100.0, 2), 'outcome', 'expired') order by symbol))
  from _exp group by user_id;

  return jsonb_build_object('ok', true, 'warned', n_warned, 'expired', n_expired, 'ts', now());
end;
$function$;
revoke execute on function public.admin_expire_orders() from public, anon, authenticated;
grant execute on function public.admin_expire_orders() to service_role;

commit;
