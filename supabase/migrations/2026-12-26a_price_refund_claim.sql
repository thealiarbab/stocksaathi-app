-- Live since 26 December 2026, 10:10 IST.
--
-- Giving 39 students their virtual difference back, part 1 of 2: the record
-- table and the one function a signed-in student may call. This file changes
-- nobody's money and shows nobody anything. Part 2 (2026-12-26b) makes the offers.
--
-- A tap on "Put it in my cash" calls claim_price_refund(). It takes nothing:
-- no amount, no order, no student. It can only ever book the caller's own open
-- refunds, once, under the lock on his cash row that every trade takes first.
begin;
set local lock_timeout = '3s';

do $guard$
begin
  if to_regclass('public.price_refunds') is not null then
    raise exception 'price refund: already in place, nothing changed';
  end if;
  if to_regclass('public.share_events') is null or to_regclass('public.holding_adjustments') is null then
    raise exception 'price refund: the share split tables are missing (2026-12-24a), nothing changed';
  end if;
end $guard$;

-- One row per order with a wrong price, with before and after. Server only.
create table public.price_refunds (
  id               bigint generated always as identity primary key,
  user_id          uuid not null references auth.users(id) on delete cascade,
  txn_id           uuid not null unique,
  order_id         uuid,
  notice_id        uuid,
  side             text not null check (side in ('BUY', 'SELL')),
  -- Where the right price comes from: the day's opening, highest or lowest price.
  rule             text not null check (rule in ('open', 'high', 'low')),
  symbol           text not null,
  qty              numeric(18,6) not null check (qty > 0),
  session          date not null,
  bought_at        timestamptz not null,
  paid_paise       bigint not null,   -- the price as it was booked; for a sale what he got
  right_paise      bigint not null check (right_paise > 0),
  paid_value       bigint not null,
  right_value      bigint not null,
  refund_paise     bigint not null check (refund_paise > 0 and refund_paise = case side when 'BUY' then paid_value - right_value else right_value - paid_value end),
  status           text not null default 'open' check (status in ('open', 'taken', 'by_hand', 'withdrawn', 'reversed')),
  stop_reason      text,
  offered_at       timestamptz not null default now(),
  -- filled in the moment it is booked
  taken_at         timestamptz,
  taken_by         text check (taken_by = 'student'),   -- nothing books by itself, it waits for ever
  cash_before      bigint,
  cash_after       bigint,
  qty_held         numeric(18,6),
  avg_before_paise bigint,
  avg_after_paise  bigint
);
create index price_refunds_user on public.price_refunds (user_id, status);
alter table public.price_refunds enable row level security;
revoke all on table public.price_refunds from public, anon, authenticated;

-- Which evening fills cost a student money, and what the right price was. The
-- one place that says so: the check file and part 2 both read it.
--   rule 'open': the order was waiting before 09:00 of that day. It gets the
--     day's opening price when that is better, as the evening check does it now
--     (16-fair-fills). An opening price outside the day's own range is no price.
--   rule 'high' (a buy) or 'low' (a sale): placed later that day. Then only the
--     part outside the day is sure to be wrong, so it goes back to that edge.
-- "paid" is the price of the trade as it was booked, for a sale what he got.
create function public._price_refund_find()
returns table (user_id uuid, txn_id uuid, order_id uuid, side text, rule text, symbol text, qty numeric, session date,
               bought_at timestamptz, paid_paise bigint, right_paise bigint, paid_value bigint, right_value bigint, refund_paise bigint)
language sql stable set search_path = public, pg_temp as $$
  with fills as (
    select t.user_id, t.id as txn_id, o.id as order_id, t.side, t.symbol, t.qty, (f->>'session')::date as session,
           t.created_at, t.price_paise, t.value_paise, o.created_at as placed
      from public.transactions t
      cross join lateral jsonb_array_elements(case when jsonb_typeof(t.bias_flags) = 'array' then t.bias_flags else '[]'::jsonb end) f
      join public.limit_orders o on o.filled_txn_id = t.id
     where f->>'via' = 'eod_sweep'
  ), ruled as (
    select x.*, e.open_paise, e.high_paise, e.low_paise,
           case when x.placed < (x.session + time '09:00') at time zone 'Asia/Kolkata' then 'open'
                when x.side = 'BUY' then 'high' else 'low' end as rule
      from fills x join public.nse_eod_prices e on e.symbol = x.symbol and e.trade_date = x.session
  ), priced as (
    select r.*, (case r.rule when 'high' then r.high_paise when 'low' then r.low_paise
                   else case when r.open_paise between r.low_paise and r.high_paise then r.open_paise end end)::bigint as fair
      from ruled r
  )
  select p.user_id, p.txn_id, p.order_id, p.side, p.rule, p.symbol, p.qty, p.session, p.created_at, p.price_paise, p.fair,
         p.value_paise, round(p.qty * p.fair)::bigint, abs(p.value_paise - round(p.qty * p.fair)::bigint)
    from priced p
   where p.fair > 0
     and case p.side when 'BUY' then p.price_paise > p.fair and p.value_paise > round(p.qty * p.fair)::bigint
                     else p.price_paise < p.fair and p.value_paise < round(p.qty * p.fair)::bigint end
$$;

-- Shares and average price, worked out from the student's own trades the way
-- the trade functions do it: whole paise after every buy, a sale leaves the
-- average alone, and a share that was sold out starts new.
-- All fills of one evening check carry the same time. The check books them by
-- the time their waiting orders were placed, so they are replayed that way.
create function public._price_refund_book(p_user uuid, p_symbol text, out qty numeric, out avg_paise bigint)
language plpgsql stable set search_path = public, pg_temp as $$
declare r record;
begin
  qty := 0; avg_paise := 0;
  for r in
    select t.side, t.qty as q, t.price_paise as px, t.value_paise as v
      from public.transactions t
     where t.user_id = p_user and t.symbol = p_symbol
     order by t.created_at,
              (select min(o.created_at) from public.limit_orders o where o.user_id = p_user and o.filled_txn_id = t.id),
              t.id
  loop
    if r.side = 'BUY' then
      avg_paise := case when qty = 0 then r.px else round((avg_paise::numeric * qty + r.v) / (qty + r.q))::bigint end;
      qty := qty + r.q;
    else
      qty := qty - r.q;
      if qty <= 1e-9 then qty := 0; avg_paise := 0; end if;
    end if;
  end loop;
end $$;

-- Why a refund cannot be booked by itself, or null when it can.
create function public._price_refund_stop(p_id bigint) returns text
language plpgsql stable set search_path = public, pg_temp as $$
declare f public.price_refunds; t record; h record; b record;
begin
  select * into f from public.price_refunds where id = p_id;
  select * into t from public.transactions where id = f.txn_id;
  if not found then return 'the trade is gone'; end if;
  if t.user_id <> f.user_id or t.side <> f.side or t.symbol <> f.symbol or t.qty <> f.qty
     or t.price_paise <> f.paid_paise or t.value_paise <> f.paid_value then
    return 'the trade was changed since';
  end if;
  if exists (select 1 from public.share_events e
              where e.symbol = f.symbol
                and (e.ex_date + time '09:15') at time zone 'Asia/Kolkata' > f.bought_at
                and e.ex_date <= (now() at time zone 'Asia/Kolkata')::date)
     or exists (select 1 from public.holding_adjustments a
                 where a.user_id = f.user_id and a.symbol = f.symbol and a.applied_at > f.bought_at) then
    return 'a share split came in between';
  end if;
  select * into b from public._price_refund_book(f.user_id, f.symbol);
  select x.qty, x.avg_cost_paise into h from public.holdings x where x.user_id = f.user_id and x.symbol = f.symbol;
  if coalesce(h.qty, 0) <> b.qty or coalesce(h.avg_cost_paise, 0) <> b.avg_paise then
    return 'the shares held do not follow from the trades';
  end if;
  return null;
end $$;

-- Books every open refund of one student. For the server only; the student's
-- own way in is claim_price_refund() below.
create function public._price_refund_apply(p_user uuid, p_by text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  f public.price_refunds; b record;
  v_cash bigint; v_why text; v_n int := 0; v_sum bigint := 0; v_state text; v_at timestamptz;
  v_before bigint; v_after bigint;
begin
  -- The same first lock as every trade: a second tap, a second tab or a trade
  -- at this moment waits here.
  select cash_paise into v_cash from public.portfolios where user_id = p_user for update;
  if not found then return jsonb_build_object('status', 'none'); end if;

  -- All or nothing: look at every order before the first change.
  for f in select * from public.price_refunds where user_id = p_user and status = 'open' order by id for update loop
    v_n := v_n + 1;
    v_why := public._price_refund_stop(f.id);
    if v_why is not null then
      update public.price_refunds set stop_reason = v_why where id = f.id;
      v_state := 'stopped';
    end if;
  end loop;
  if v_state = 'stopped' then
    -- A person has to look (query 4 in checks/how-it-stands.sql). He was told
    -- so just now, so the message does not come back with a button that fails.
    v_at := now();
    update public.user_notices set seen_at = coalesce(seen_at, v_at)
     where user_id = p_user and id in (select notice_id from public.price_refunds where user_id = p_user and status = 'open');
    update public.notifications set url = '/portfolio',
           body = 'I have to check this order by hand first. Nothing is booked yet.'
     where user_id = p_user and payload->>'notice_id' in (select notice_id::text from public.price_refunds where user_id = p_user and status = 'open');
    update public.price_refunds set status = 'by_hand' where user_id = p_user and status = 'open';
    return jsonb_build_object('status', 'stopped');
  end if;

  if v_n > 0 then
    v_at := now(); v_state := 'taken';
    for f in select * from public.price_refunds where user_id = p_user and status = 'open' order by id loop
      select * into b from public._price_refund_book(p_user, f.symbol);
      update public.price_refunds set avg_before_paise = nullif(b.avg_paise, 0), qty_held = b.qty where id = f.id;

      -- The trade gets the right price and keeps a note of the old one.
      update public.transactions set price_paise = f.right_paise, value_paise = f.right_value,
             bias_flags = (case when jsonb_typeof(bias_flags) = 'array' then bias_flags else '[]'::jsonb end)
               || jsonb_build_array(jsonb_build_object('bias', 'price_corrected', 'was_paise', f.paid_paise,
                    'evidence', case f.rule when 'open' then 'the opening price of ' when 'high' then 'the highest price of ' else 'the lowest price of ' end
                      || f.session || ' was the right one', 'refund', f.id))
       where id = f.txn_id;
      update public.limit_orders set filled_price_paise = f.right_paise where filled_txn_id = f.txn_id and user_id = p_user;

      -- Shares still held: their average price, worked out again from all trades.
      select * into b from public._price_refund_book(p_user, f.symbol);
      if b.qty > 0 then
        update public.holdings set avg_cost_paise = b.avg_paise, updated_at = v_at where user_id = p_user and symbol = f.symbol;
      end if;

      update public.price_refunds set status = 'taken', stop_reason = null, taken_at = v_at, taken_by = p_by,
             cash_before = v_cash, cash_after = v_cash + f.refund_paise, avg_after_paise = nullif(b.avg_paise, 0)
       where id = f.id;
      v_cash := v_cash + f.refund_paise; v_sum := v_sum + f.refund_paise;
    end loop;
    update public.portfolios set cash_paise = v_cash, updated_at = v_at where user_id = p_user;

    -- The popup is done, and the line in his inbox says so too.
    update public.user_notices set seen_at = coalesce(seen_at, v_at)
     where user_id = p_user and id in (select notice_id from public.price_refunds where user_id = p_user and taken_at = v_at);
    update public.notifications set title = '₹' || to_char(v_sum / 100.0, 'FM99,99,99,99,990.00') || ' is back in your cash',
           url = '/portfolio', body = case when v_n = 1 then 'The price of your order is corrected.' else 'The prices of your orders are corrected.' end
     where user_id = p_user and payload->>'notice_id' in (select notice_id::text from public.price_refunds where user_id = p_user and taken_at = v_at);
  else
    -- He was told in another tab that a person looks first: say the same here.
    if exists (select 1 from public.price_refunds where user_id = p_user and status = 'by_hand' and notice_id is not null) then
      return jsonb_build_object('status', 'stopped');
    end if;
    select max(taken_at) into v_at from public.price_refunds where user_id = p_user and status = 'taken';
    if v_at is null then return jsonb_build_object('status', 'none'); end if;
    v_state := 'already';
  end if;

  select sum(refund_paise), min(cash_before), max(cash_after) into v_sum, v_before, v_after
    from public.price_refunds where user_id = p_user and status = 'taken' and taken_at = v_at;
  return jsonb_build_object('status', v_state, 'taken_at', v_at, 'total_paise', v_sum,
    'cash_before_paise', v_before, 'cash_after_paise', v_after, 'cash_now_paise', v_cash,
    'orders', (select jsonb_agg(jsonb_build_object('txn_id', txn_id, 'side', side, 'rule', rule, 'symbol', symbol, 'qty', qty,
                 'paid_paise', paid_paise, 'right_paise', right_paise, 'refund_paise', refund_paise,
                 'qty_held', qty_held, 'avg_before_paise', avg_before_paise, 'avg_after_paise', avg_after_paise) order by id)
                 from public.price_refunds where user_id = p_user and status = 'taken' and taken_at = v_at));
end $$;

-- What the button calls. Takes nothing, so there is nothing to choose.
create function public.claim_price_refund() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not logged in' using errcode = '28000'; end if;
  return public._price_refund_apply(auth.uid(), 'student');
end $$;

revoke execute on function public._price_refund_find() from public, anon, authenticated;
revoke execute on function public._price_refund_book(uuid, text) from public, anon, authenticated;
revoke execute on function public._price_refund_stop(bigint) from public, anon, authenticated;
revoke execute on function public._price_refund_apply(uuid, text) from public, anon, authenticated;
revoke execute on function public.claim_price_refund() from public, anon;
grant execute on function public.claim_price_refund() to authenticated;
commit;
