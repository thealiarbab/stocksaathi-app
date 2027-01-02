-- Takes 2027-01-09a back: the words as 2026-12-31h and 2026-10-19f had them.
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

create or replace function public._mirror_user_notice() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.kind = 'whats_new' then return new; end if;
  insert into public.notifications (user_id, kind, category, title, body, url, payload)
  values (new.user_id, new.kind,
    case when new.kind like 'order%' then 'orders' else 'account' end,
    coalesce(nullif(new.title, ''), 'A note from StockSaathi'),
    left(coalesce(new.body, ''), 600),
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

drop function if exists public._order_notice_words(text, jsonb);

commit;
