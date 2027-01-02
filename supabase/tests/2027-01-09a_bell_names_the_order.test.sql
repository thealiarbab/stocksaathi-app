-- Test for migrations 2027-01-09a and 2027-01-09b (the bell names the order, no tiny minus).
--
-- FOR A LOCAL DATABASE ONLY: it makes up students and orders.
-- One block. It ENDS BY RAISING AN ERROR on purpose, so nothing it wrote is kept:
--     BELL_WORDS_TEST_OK: <n> checks passed (everything rolled back)
-- Otherwise the error names every check that failed.
do $$
declare
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid(); d uuid := gen_random_uuid(); e uuid := gen_random_uuid(); f uuid := gen_random_uuid();
  t4 timestamptz := ((now() at time zone 'Asia/Kolkata')::date + 1 + time '12:00') at time zone 'Asia/Kolkata';
  t5 timestamptz := ((now() at time zone 'Asia/Kolkata')::date + 2 + time '12:00') at time zone 'Asia/Kolkata';
  d4 text; d5 text; ok int := 0; bad text[] := '{}'; r record; u uuid;
begin
  d4 := to_char(t4 at time zone 'Asia/Kolkata', 'FMDD Mon'); d5 := to_char(t5 at time zone 'Asia/Kolkata', 'FMDD Mon');
  create temp table t_check (name text, got text, want text) on commit drop;
  foreach u in array array[a, b, c, d, e, f] loop
    insert into auth.users (id) values (u); insert into public.portfolios (user_id, cash_paise, starting_cash_paise) values (u, 0, 10000000);
  end loop;
  alter table public.limit_orders disable trigger user;
  insert into public.limit_orders (user_id, symbol, side, qty, limit_price_paise, reserved_cash, order_type, expires_at) values
    (a, 'TCS', 'BUY', 10, 300000, 3000000, 'LIMIT', t4),
    (b, 'TCS', 'BUY', 10, 300000, 3000000, 'LIMIT', t4), (b, 'INFY', 'SELL', 2.5, 15000050, 0, 'LIMIT', t5),
    (c, 'TCS', 'BUY', 1, 300000, 300000, 'AMO_MARKET', t4), (c, 'MF_999999', 'BUY', 12.3456, 100, 100, 'MF', t4),
    (d, 'A1', 'SELL', 1, 100, 0, 'LIMIT', t4), (d, 'A2', 'SELL', 1, 100, 0, 'LIMIT', t4 + interval '1 minute'), (d, 'A3', 'SELL', 1, 100, 0, 'LIMIT', t4 + interval '2 minutes'),
    (d, 'A4', 'SELL', 1, 100, 0, 'LIMIT', t4 + interval '3 minutes'), (d, 'A5', 'SELL', 1, 100, 0, 'LIMIT', t4 + interval '4 minutes'),
    (e, 'TCS', 'BUY', 10, 300000, 3000000, 'LIMIT', now() - interval '1 minute'),
    (f, 'INFY', 'SELL', 3, 150000, 0, 'LIMIT', now() - interval '1 minute'), (f, 'TCS', 'SELL', 1, 300000, 0, 'LIMIT', now() - interval '1 minute');
  alter table public.limit_orders enable trigger user;
  perform public.admin_expire_orders();

  insert into t_check
    select 'bell, one order', (select body from public.notifications where user_id = a),
      'Buy 10 TCS at ₹3,000.00 closes on ' || d4 || ' unless it fills first. Any cash held for it comes back automatically.'
    union all select 'bell, two orders on two days', (select body from public.notifications where user_id = b),
      'Buy 10 TCS at ₹3,000.00 closes on ' || d4 || ' and Sell 2.5 INFY at ₹1,50,000.50 closes on ' || d5 || ', unless they fill first. Any cash held for them comes back automatically.'
    union all select 'card, two orders on two days', (select split_part(body, 'trading day. ', 2) from public.user_notices where user_id = b),
      'The first closes on ' || d4 || ' unless it fills first. Any cash held for them comes back automatically.'
    union all select 'card, one order', (select split_part(body, 'trading day. ', 2) from public.user_notices where user_id = a),
      'This one will close on ' || d4 || ' unless it fills first. Any cash held for it comes back automatically.'
    union all select 'card, five orders on one day', (select split_part(body, 'trading day. ', 2) from public.user_notices where user_id = d),
      'These will close on ' || d4 || ' unless they fill first. Any cash held for them comes back automatically.'
    union all select 'bell, no price for the open and for a fund', (select (body like '%Buy 1 TCS closes on ' || d4 || '%' and body like '%Buy MF\_999999 closes on%' and body not like '%₹%')::text from public.notifications where user_id = c), 'true'
    union all select 'bell, five orders', (select body from public.notifications where user_id = d),
      'Sell 1 A1 at ₹1.00 closes on ' || d4 || ', Sell 1 A2 at ₹1.00 closes on ' || d4 || ', Sell 1 A3 at ₹1.00 closes on ' || d4 || ' and 2 more, unless they fill first. Any cash held for them comes back automatically.'
    union all select 'bell, expired', (select body from public.notifications where user_id = e),
      'Buy 10 TCS at ₹3,000.00 did not fill in 30 days, so it has closed. The cash held for it is back in your account. Place it again any time if you still want it.'
    union all select 'card, expired', (select body from public.user_notices where user_id = e),
      'This order reached the 30-day limit without filling, so it has closed. The cash held for it is back in your account. Place it again any time if you still want it.'
    union all select 'the money is back', (select cash_paise::text from public.portfolios where user_id = e), '3000000'
    union all select 'bell, two expired', (select body from public.notifications where user_id = f),
      'These did not fill in 30 days, so they have closed: Sell 3 INFY at ₹1,500.00 and Sell 1 TCS at ₹3,000.00. Place them again any time if you still want them.'
    union all select 'the title stays', (select title from public.notifications where user_id = a), 'An order expires soon';
  insert into public.user_notices (user_id, kind, title, body, payload) values (a, 'order_cancelled', 'Closed', 'Its own words.', '{"orders":[{"side":"BUY","symbol":"TCS","qty":1}]}'),
    (b, 'order_expiring', 'Old', 'No list.', null);
  insert into t_check
    select 'another notice keeps its words', (select body from public.notifications where user_id = a and kind = 'order_cancelled'), 'Its own words.'
    union all select 'no list, its own words', (select body from public.notifications where user_id = b and title = 'Old'), 'No list.'
    union all select 'tiny minus', public._signed_pct(-0.0004), '0.00%' union all select 'nothing', public._signed_pct(0), '0.00%'
    union all select 'minus', public._signed_pct(-0.005), '−0.01%' union all select 'plus', public._signed_pct(1234.5), '+1234.50%'
    union all select 'not for the browser', (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))::text, 'false'
      from pg_proc p where p.proname = '_order_notice_words';
  for r in select * from t_check loop
    if r.got is not distinct from r.want then ok := ok + 1; else bad := bad || format('%s: got [%s], want [%s]', r.name, r.got, r.want); end if;
  end loop;
  if array_length(bad, 1) is null then raise exception 'BELL_WORDS_TEST_OK: % checks passed (everything rolled back)', ok; end if;
  raise exception E'BELL_WORDS_TEST_FAILED, % right:\n%', ok, array_to_string(bad, E'\n');
end $$;
