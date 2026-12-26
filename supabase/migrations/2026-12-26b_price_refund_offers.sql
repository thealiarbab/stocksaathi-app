-- Part 2 of 2: finds the orders and makes the offers.
-- Run this LAST: after 2026-12-26a and after the website with the new popup is
-- live, and after checks/before-the-offers.sql. From this moment the 39 students
-- see the popup on their next visit, get a line in their inbox, and a push on
-- phones that allow order messages.
--
-- It names nobody. _price_refund_find() from part 1 says which orders and why:
-- orders waiting before the open get the opening price, all others go back to the
-- edge of the day. It stops unless the four totals are the ones counted on the
-- live server on 25 December 2026 at 13:45.
begin;
set local lock_timeout = '3s';

do $offers$
declare
  want_fills constant int := 46;
  want_students constant int := 39;
  want_sum constant bigint := 1505414;
  want_max constant bigint := 1138500;
  n int; s int; tot bigint; big bigint; r record; v_notice uuid; v_hand int := 0; v_sent int := 0; v_why text;
  rupees constant text := 'FM99,99,99,99,990.00';
begin
  perform pg_advisory_xact_lock(hashtext('price_refunds'));
  if exists (select 1 from public.price_refunds) then
    raise exception 'price refund: the offers were made already, nothing changed';
  end if;

  insert into public.price_refunds (user_id, txn_id, order_id, side, rule, symbol, qty, session, bought_at,
                                    paid_paise, right_paise, paid_value, right_value, refund_paise)
  select user_id, txn_id, order_id, side, rule, symbol, qty, session, bought_at,
         paid_paise, right_paise, paid_value, right_value, refund_paise
    from public._price_refund_find() order by bought_at, txn_id;

  select count(*), count(distinct user_id), coalesce(sum(refund_paise), 0), coalesce(max(refund_paise), 0)
    into n, s, tot, big from public.price_refunds;
  if (n, s, tot, big) is distinct from (want_fills, want_students, want_sum, want_max) then
    raise exception 'price refund: found % orders, % students, % paise, biggest %; expected %, %, %, %. Nothing changed',
      n, s, tot, big, want_fills, want_students, want_sum, want_max;
  end if;

  -- A student with one order that cannot be booked by itself gets no popup:
  -- nobody is offered money the button could not give. A person looks at it.
  for r in select id from public.price_refunds loop
    v_why := public._price_refund_stop(r.id);
    if v_why is not null then update public.price_refunds set stop_reason = v_why where id = r.id; end if;
  end loop;
  update public.price_refunds p set status = 'by_hand'
   where exists (select 1 from public.price_refunds q where q.user_id = p.user_id and q.stop_reason is not null);
  get diagnostics v_hand = row_count;

  for r in
    select user_id, sum(refund_paise) as total, count(*) as orders,
           jsonb_agg(jsonb_build_object('side', side, 'rule', rule, 'symbol', symbol, 'qty', qty, 'session', session,
             'paid_paise', paid_paise, 'right_paise', right_paise, 'refund_paise', refund_paise) order by id) as list,
           min(side || ' ' || rule) as kind
      from public.price_refunds where status = 'open' group by user_id
  loop
    -- Title and text stand alone: they are also the inbox line and the push.
    insert into public.user_notices (user_id, kind, title, body, payload)
    values (r.user_id, 'order_refund',
      'I owe you ₹' || to_char(r.total / 100.0, rupees),
      case when r.orders > 1 then r.orders || ' of your orders were filled at a wrong price.'
           when r.kind = 'BUY open' then 'One of your orders was filled above the opening price, and the opening price was the right one.'
           when r.kind = 'SELL open' then 'One of your sales was filled below the opening price, and the opening price was the right one.'
           when r.kind = 'BUY high' then 'One of your orders was filled above the highest price of that day.'
           else 'One of your sales was filled below the lowest price of that day.' end
        || ' That was a mistake in my code, and it is repaired. Tap here to put the money back in your virtual cash.',
      jsonb_build_object('total_paise', r.total, 'found_on', '2026-12-25', 'orders', r.list, 'signoff', 'Ali'))
    returning id into v_notice;
    update public.price_refunds set notice_id = v_notice where user_id = r.user_id and status = 'open';
    -- A tap on the inbox line opens the popup again (noticeModal.js knows this address).
    update public.notifications set url = '/portfolio?refund=open' where user_id = r.user_id and payload->>'notice_id' = v_notice::text;
    v_sent := v_sent + 1;
  end loop;
  raise notice 'price refund: % offers made, % orders left for a person', v_sent, v_hand;
end $offers$;
commit;
