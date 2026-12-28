-- Three things on the admin page (28 December 2026, NOT RUN YET).
--
-- 1. Cancel an order: admin_cancel_order() locks the order, takes only a
--    waiting one and pays the held cash back, like the student's own cancel.
--    Until now the page only wrote "cancelled": the held 20,000.00 stayed gone,
--    and an order that had filled could be marked cancelled too.
-- 2. Reverse a trade: only the last trade of a share, and not when a split, a
--    bonus or a price correction came after it. Shares and average are counted
--    again from the trades that remain. Until now: buy 10 at 1,000.00, split 1
--    to 5, reverse, and 10,000.00 came back while 40 shares stayed.
-- 3. admin_returns(): what each account needs for the return the site shows
--    everywhere else (js/data/tradeStats.js, returnSummary). The list of
--    winners and losers counted cash held for orders as a loss.
--
-- Order: database first, then the website. The admin page of today then still
-- reverses trades, but does not read a refusal: it says "reversed" although
-- nothing changed. So put the website in the same evening.
-- Running it twice changes nothing.
-- Undo: supabase/undo/2026-12-31g_admin_order_and_trade.undo.sql
-- admin_reverse_trade: md5 2f3fd576f45827541c111dc394bdf670 before, 21d7a34e3c32baa3560671a2ccf17894 after.
begin;
set local lock_timeout = '5s';

do $guard$
declare v text;
begin
  select md5(replace(prosrc, chr(13), '')) into v from pg_proc where oid = to_regprocedure('public.admin_reverse_trade(uuid)');
  if v is null or v not in ('2f3fd576f45827541c111dc394bdf670', '21d7a34e3c32baa3560671a2ccf17894') then
    raise exception 'STOP: admin_reverse_trade is a version nobody has compared (%). Nothing was changed.', v;
  end if;
end
$guard$;

create or replace function public.admin_cancel_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare o public.limit_orders; v_back bigint := 0;
begin
  select * into o from public.limit_orders where id = p_order_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found', 'message', 'This order is not there any more.');
  end if;
  if o.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'not_waiting', 'message',
      case o.status when 'filled' then 'This order has filled already.' when 'cancelled' then 'This order is cancelled already.' else 'This order is not waiting any more.' end);
  end if;
  update public.limit_orders set status = 'cancelled', cancelled_at = now(), cancel_reason = 'admin'
   where id = p_order_id returning * into o;
  if o.side = 'BUY' and o.reserved_cash > 0 then
    update public.portfolios set cash_paise = cash_paise + o.reserved_cash, updated_at = now() where user_id = o.user_id;
    if not found then raise exception 'no account to pay back to'; end if;
    v_back := o.reserved_cash;
  end if;
  return jsonb_build_object('ok', true, 'refunded_paise', v_back, 'order', to_jsonb(o));
end;
$function$;
revoke execute on function public.admin_cancel_order(uuid) from public, anon, authenticated;
grant execute on function public.admin_cancel_order(uuid) to service_role;

create or replace function public.admin_reverse_trade(p_txn_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t        public.transactions;
  v_cash   bigint;
  h        public.holdings;
  v_before record;      -- shares and average just before this trade
  v_now    numeric;     -- shares now, counted from the list of trades
  v_queued numeric;
  v_first  timestamptz;
  v_no     text;
begin
  select * into t from public.transactions where id = p_txn_id;
  if t.id is null then return jsonb_build_object('ok', false, 'reason', 'not_found', 'message', 'This trade is not there any more.'); end if;
  -- The account first, as a new order does. Then look again: it may be gone.
  select cash_paise into v_cash from public.portfolios where user_id = t.user_id for update;
  select * into t from public.transactions where id = p_txn_id for update;
  if t.id is null or v_cash is null then return jsonb_build_object('ok', false, 'reason', 'not_found', 'message', 'This trade is not there any more.'); end if;
  select * into h from public.holdings where user_id = t.user_id and symbol = t.symbol for update;

  select qty, avg_paise into v_before from public._share_book(t.user_id, t.symbol, t.created_at);
  select qty into v_now from public._share_book(t.user_id, t.symbol, now() + interval '1 second');
  select coalesce(sum(qty), 0) into v_queued from public.limit_orders
   where user_id = t.user_id and symbol = t.symbol and side = 'SELL' and status = 'pending';

  if exists (select 1 from public.transactions x where x.user_id = t.user_id and x.symbol = t.symbol
              and x.id <> t.id and x.created_at >= t.created_at) then
    v_no := 'later_trade';
  elsif exists (select 1 from public.share_events e where e.symbol = t.symbol
                 and public._share_event_open(e.ex_date) >= t.created_at and public._share_event_open(e.ex_date) <= now()) then
    v_no := 'share_event';
  elsif exists (select 1 from public.price_refunds r where r.txn_id = t.id and r.status in ('open', 'taken', 'by_hand')) then
    v_no := 'price_refund';
  elsif abs(coalesce(h.qty, 0) - v_now) > 0.000001 then
    v_no := 'count_differs';
  elsif t.side = 'BUY' and v_queued > v_before.qty then
    v_no := 'queued_sales';
  elsif t.side = 'SELL' and v_cash < t.value_paise then
    v_no := 'too_little_cash';
  end if;
  if v_no is not null then
    return jsonb_build_object('ok', false, 'reason', v_no, 'message', case v_no
      when 'later_trade' then 'The student traded this share again after it. Only the last trade of a share can be reversed.'
      when 'share_event' then 'The share had a split or bonus after this trade, so it cannot be reversed.'
      when 'price_refund' then 'A price correction belongs to this trade, so it cannot be reversed.'
      when 'count_differs' then 'The shares held do not match the list of trades. Look at the account by hand first.'
      when 'queued_sales' then 'These shares are queued to sell. Cancel that order first.'
      else 'The student has already spent this money, so the sale cannot be reversed.' end);
  end if;

  if t.side = 'BUY' then
    update public.portfolios set cash_paise = cash_paise + t.value_paise, updated_at = now() where user_id = t.user_id;
    if v_before.qty > 0 then
      update public.holdings set qty = v_before.qty, avg_cost_paise = round(v_before.avg_paise), updated_at = now() where id = h.id;
    else
      delete from public.holdings where id = h.id;
    end if;
  else
    update public.portfolios set cash_paise = cash_paise - t.value_paise, updated_at = now() where user_id = t.user_id;
    if h.id is not null then
      update public.holdings set qty = v_before.qty, updated_at = now() where id = h.id;   -- a sale leaves the average as it is
    else
      -- Bought first: after the last time nothing was left.
      select min(b.created_at) into v_first from public.transactions b
       where b.user_id = t.user_id and b.symbol = t.symbol and b.side = 'BUY' and b.created_at < t.created_at
         and b.created_at > coalesce((
           select max(s.created_at) from public.transactions s
            where s.user_id = t.user_id and s.symbol = t.symbol and s.side = 'SELL' and s.created_at < t.created_at
              and (select k.qty from public._share_book(t.user_id, t.symbol, s.created_at + interval '1 microsecond') k) <= 0.000001), '-infinity');
      insert into public.holdings (user_id, symbol, qty, avg_cost_paise, first_bought_at)
        values (t.user_id, t.symbol, v_before.qty, round(v_before.avg_paise), coalesce(v_first, now()));
    end if;
  end if;
  delete from public.transactions where id = t.id;
  return jsonb_build_object('ok', true, 'reversed_txn_id', t.id, 'cash_paise', v_cash + case when t.side = 'BUY' then t.value_paise else -t.value_paise end,
    'qty', v_before.qty);
end;
$$;
revoke execute on function public.admin_reverse_trade(uuid) from public, anon, authenticated;
grant execute on function public.admin_reverse_trade(uuid) to service_role;

-- One row for each account: [user, cash, starting cash, cash held for orders,
-- holdings at the last price, holdings at cost, bought, sold], in paise. A
-- holding without a price counts at its cost.
create or replace function public.admin_returns()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  with held as (
    select user_id, sum(reserved_cash) v from public.limit_orders where status = 'pending' and side = 'BUY' group by 1
  ), shares as (
    select h.user_id, sum(round(h.qty * h.avg_cost_paise)) cost,
           sum(round(h.qty * coalesce(nullif(q.price_paise, 0), round(nullif(m.nav, 0) * 100), h.avg_cost_paise))) worth
      from public.holdings h
      left join public.quote_cache q on q.symbol = h.symbol and h.symbol not like 'MF\_%'
      left join public.mf_master m on m.symbol = h.symbol and h.symbol like 'MF\_%'
     group by 1
  ), trades as (
    select user_id, sum(value_paise) filter (where side = 'BUY') bought, sum(value_paise) filter (where side = 'SELL') sold
      from public.transactions group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_array(p.user_id, p.cash_paise, p.starting_cash_paise, coalesce(held.v, 0),
           coalesce(s.worth, 0), coalesce(s.cost, 0), coalesce(t.bought, 0), coalesce(t.sold, 0))), '[]'::jsonb)
    from public.portfolios p
    left join held on held.user_id = p.user_id
    left join shares s on s.user_id = p.user_id
    left join trades t on t.user_id = p.user_id;
$function$;
revoke execute on function public.admin_returns() from public, anon, authenticated;
grant execute on function public.admin_returns() to service_role;

commit;
