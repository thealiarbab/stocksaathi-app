-- Test for migration 2026-12-30a (order keys, exact fund amounts, Max, fund minimum).
--
-- One block. It uses one robot account in ops_test_accounts that never traded,
-- gives it cash and holdings of its own for the length of the transaction,
-- and ENDS BY RAISING AN ERROR on purpose:
--     ORDER_KEYS_TEST_OK: <n> checks passed (everything rolled back)
-- so nothing it wrote is kept. Any other error is a failed check and names it.
-- Checks marked (old) failed before the migration.
--
-- It cannot test two calls at the same moment: one block is one connection.

do $$
declare
  c_start  constant bigint := 10000000;     -- Rs 1,00,000
  v_uid    uuid;
  v_fund   text;  v_nav bigint;
  v_share  text;  v_px  bigint;
  k        constant text := 'test_' || md5(random()::text);
  r        jsonb;  r2 jsonb;
  o        public.limit_orders;
  t        public.transactions;
  v_cash   bigint;  v_cash2 bigint;
  v_units  numeric;
  n        integer;
  ok       integer := 0;
  c        record;
begin
  select a.uid into v_uid from public.ops_test_accounts a
   where not exists (select 1 from public.transactions x where x.user_id = a.uid)
     and not exists (select 1 from public.holdings h where h.user_id = a.uid)
     and not exists (select 1 from public.limit_orders l where l.user_id = a.uid)
     and exists (select 1 from public.portfolios p where p.user_id = a.uid) limit 1;
  if v_uid is null then raise exception 'FAILED: need one robot account without trades, holdings or orders'; end if;
  select symbol, round(nav * 100)::bigint into v_fund, v_nav from public.mf_master
   where nav between 100 and 5000 order by nav_date desc nulls last, symbol limit 1;
  select q.symbol, q.price_paise into v_share, v_px from public.quote_cache q
   where q.price_paise between 10000 and 500000 and q.symbol not like 'MF\_%'
     and public.instrument_block_reason(q.symbol) is null order by q.symbol limit 1;
  if v_fund is null or v_share is null then raise exception 'FAILED: no fund or no share to test with'; end if;
  update public.portfolios set starting_cash_paise = c_start, cash_paise = c_start where user_id = v_uid;

  -- ---- who may call what ----
  for c in select * from (values
      ('anon',          format('select public.place_limit_order_v2(%L, ''BUY'', %L, p_amount_paise => 100000)', v_fund, k)),
      ('anon',          format('select public.place_limit_order(%L, ''BUY'', 1, 100)', v_fund)),
      ('anon',          format('select public._fund_minimum_paise(%L, %L)', v_uid, v_fund)),
      ('authenticated', format('select public._fund_minimum_paise(%L, %L)', v_uid, v_fund)),
      ('authenticated', 'select public._most_waiting_orders()'),
      ('authenticated', format('select public._place_limit_order_core(%L, ''BUY'', 1, 100, ''MF'', null, null, false)', v_fund)),
      ('authenticated', format('insert into public.limit_orders (user_id, symbol, side, qty, limit_price_paise, idempotency_key) values (%L, %L, ''BUY'', 1, 100, %L)', v_uid, v_fund, k)),
      ('authenticated', format('update public.limit_orders set idempotency_key = null where user_id = %L', v_uid))
    ) as x(who, stmt)
  loop
    perform set_config('request.jwt.claims', json_build_object('sub', case when c.who = 'anon' then null else v_uid end, 'role', c.who)::text, true);
    perform set_config('role', c.who, true);
    begin
      execute c.stmt;
      raise exception 'FAILED: % could run: %', c.who, c.stmt;
    exception when insufficient_privilege then ok := ok + 1; end;
    reset role;
  end loop;

  -- From here on every call is made as the signed-in robot.
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);

  -- ---- refusals: the words, and no money moved ----
  for c in select * from (values
      ('no key',                 format('select public.place_limit_order_v2(%L, ''BUY'', null, p_amount_paise => 100000)', v_fund), 'an order needs a key%'),
      ('a short key',            format('select public.place_limit_order_v2(%L, ''BUY'', ''abc'', p_amount_paise => 100000)', v_fund), 'an order needs a key%'),
      ('an amount for a share',  format('select public.place_limit_order_v2(%L, ''BUY'', %L, p_amount_paise => 100000)', v_share, k || 'a'), 'an amount is only%'),
      ('sell all of a share',    format('select public.place_limit_order_v2(%L, ''SELL'', %L, p_sell_all => true)', v_share, k || 'b'), 'sell all is only%'),
      ('sell all, none held',    format('select public.place_limit_order_v2(%L, ''SELL'', %L, p_sell_all => true)', v_fund, k || 'c'), 'insufficient holding%'),
      ('an amount of 0',         format('select public.place_limit_order_v2(%L, ''BUY'', %L, p_amount_paise => 0)', v_fund, k || 'd'), 'qty and price must be positive%'),
      ('no quantity at all',     format('select public.place_limit_order_v2(%L, ''BUY'', %L, p_limit_price_paise => 100)', v_share, k || 'e'), 'qty and price must be positive%'),
      ('first buy, Rs 499.99',   format('select public.place_limit_order_v2(%L, ''BUY'', %L, p_amount_paise => 49999)', v_fund, k || 'f'), 'The smallest amount for this fund is ₹500.00.'),
      ('(old) first buy, Rs 1, old call', format('select public.place_limit_order(%L, ''BUY'', %s, %s, ''MF'')', v_fund, round(100.0 / v_nav, 6), v_nav), 'The smallest amount for this fund is ₹500.00.'),
      ('Rs 1 with a made-up price, old call', format('select public.place_limit_order(%L, ''BUY'', 0.0000001, 1000000000, ''MF'')', v_fund), 'The smallest amount for this fund is ₹500.00.'),
      ('more than the cash',     format('select public.place_limit_order_v2(%L, ''BUY'', %L, p_amount_paise => %s)', v_fund, k || 'g', c_start + 1), 'insufficient cash%'),
      ('a limit far away',       format('select public.place_limit_order_v2(%L, ''BUY'', %L, 1, %s)', v_share, k || 'h', v_px * 2), 'Limit must be within 20%')
    ) as x(what, stmt, said)
  loop
    set local role authenticated;
    begin
      execute c.stmt;
      raise exception 'FAILED: accepted: %', c.what;
    exception when raise_exception then
      if sqlerrm like 'FAILED%' then raise; end if;
      if sqlerrm not like c.said then raise exception 'FAILED: % gave the wrong words: %', c.what, sqlerrm; end if;
      ok := ok + 1;
    end;
    reset role;
  end loop;
  select cash_paise into v_cash from public.portfolios where user_id = v_uid;
  select count(*) into n from public.limit_orders where user_id = v_uid;
  if v_cash <> c_start or n <> 0 then raise exception 'FAILED: a refused order moved money or left a row: % / %', v_cash, n; end if;
  ok := ok + 1;

  -- ---- a fund buy holds exactly the typed amount ----
  set local role authenticated;
  r := public.place_limit_order_v2(v_fund, 'BUY', k, p_amount_paise => 50000);
  reset role;
  select cash_paise into v_cash from public.portfolios where user_id = v_uid;
  if (r ->> 'reserved_paise')::bigint <> 50000 or v_cash <> c_start - 50000 or (r ->> 'order_type') <> 'MF' or (r ->> 'nav_from_date') is null then
    raise exception 'FAILED: Rs 500.00 did not hold Rs 500.00: % / cash %', r, v_cash; end if;
  ok := ok + 1;

  -- ---- (old) the same order again: nothing new ----
  set local role authenticated;
  r2 := public.place_limit_order_v2(v_fund, 'BUY', k, p_amount_paise => 50000);
  reset role;
  select cash_paise into v_cash2 from public.portfolios where user_id = v_uid;
  select count(*) into n from public.limit_orders where user_id = v_uid;
  if r2 ->> 'order_id' <> r ->> 'order_id' or not (r2 ->> 'idempotent')::boolean or n <> 1 or v_cash2 <> v_cash then
    raise exception 'FAILED: the same key placed a second order: % / % rows / cash %', r2, n, v_cash2; end if;
  ok := ok + 1;
  begin
    set local role authenticated;
    perform public.place_limit_order_v2(v_fund, 'BUY', k, p_amount_paise => 60000);
    raise exception 'FAILED: a key was used for another amount';
  exception when raise_exception then
    if sqlerrm like 'FAILED%' then raise; end if;
    if sqlerrm not like 'This key belongs to another order%' then raise exception 'FAILED: wrong words: %', sqlerrm; end if;
    ok := ok + 1;
  end;
  reset role;
  -- The account sees its own key: this is how the app asks whether it arrived.
  set local role authenticated;
  select count(*) into n from public.limit_orders where idempotency_key = k;
  reset role;
  if n <> 1 then raise exception 'FAILED: the account cannot find its own order by its key'; end if;
  ok := ok + 1;

  -- ---- a waiting first order is not a holding: still Rs 500 ----
  if public._fund_minimum_paise(v_uid, v_fund) <> 50000 then raise exception 'FAILED: a waiting order counted as a holding'; end if;
  ok := ok + 1;

  -- ---- the fill never costs more than the amount ----
  r2 := public._fill_limit_order_core((r ->> 'order_id')::uuid, 1, false);
  select * into t from public.transactions where id = (r2 ->> 'txn_id')::uuid;
  select cash_paise into v_cash from public.portfolios where user_id = v_uid;
  if t.value_paise > 50000 or v_cash <> c_start - t.value_paise or 50000 - t.value_paise > v_nav * 0.0001 + 1 then
    raise exception 'FAILED: Rs 500.00 cost % paise, cash %', t.value_paise, v_cash; end if;
  ok := ok + 1;
  set local role authenticated;
  r2 := public.place_limit_order_v2(v_fund, 'BUY', k, p_amount_paise => 50000);
  reset role;
  select count(*) into n from public.limit_orders where user_id = v_uid;
  if r2 ->> 'status' <> 'filled' or n <> 1 then raise exception 'FAILED: repeating a filled order: % / % rows', r2, n; end if;
  ok := ok + 1;

  -- ---- adding to a fund already held: Rs 100 ----
  begin
    set local role authenticated;
    perform public.place_limit_order_v2(v_fund, 'BUY', k || '1', p_amount_paise => 9999);
    raise exception 'FAILED: Rs 99.99 more was accepted';
  exception when raise_exception then
    if sqlerrm like 'FAILED%' then raise; end if;
    if sqlerrm <> 'The smallest amount for this fund is ₹100.00.' then raise exception 'FAILED: wrong words: %', sqlerrm; end if;
    ok := ok + 1;
  end;
  reset role;
  -- An old tab that types Rs 100 sends rounded units: accepted, with or without a few paise.
  v_units := round(10000.0 / v_nav, 4);
  set local role authenticated;
  r := public.place_limit_order(v_fund, 'BUY', v_units, v_nav, 'MF');
  perform public.cancel_limit_order((r ->> 'order_id')::uuid);
  reset role;
  if (r ->> 'reserved_paise')::bigint <> round(v_units * v_nav) then raise exception 'FAILED: the old call holds another amount than before: %', r; end if;
  ok := ok + 1;

  -- ---- (old) all the cash there is, to the paisa ----
  update public.portfolios set cash_paise = 100000 where user_id = v_uid;
  set local role authenticated;
  r := public.place_limit_order_v2(v_fund, 'BUY', k || '2', p_amount_paise => 100000);
  reset role;
  select cash_paise into v_cash from public.portfolios where user_id = v_uid;
  if v_cash <> 0 then raise exception 'FAILED: Rs 1,000.00 of Rs 1,000.00 left %', v_cash; end if;
  set local role authenticated;
  perform public.cancel_limit_order((r ->> 'order_id')::uuid);
  r2 := public.place_limit_order_v2(v_fund, 'BUY', k || '2', p_amount_paise => 100000);
  reset role;
  select cash_paise into v_cash from public.portfolios where user_id = v_uid;
  if v_cash <> 100000 or r2 ->> 'status' <> 'cancelled' then raise exception 'FAILED: a cancelled order came back to life: % / cash %', r2, v_cash; end if;
  ok := ok + 1;

  -- ---- (old) Max sells every unit, all 6 decimals ----
  update public.holdings set qty = 33.783784 where user_id = v_uid and symbol = v_fund;
  set local role authenticated;
  r := public.place_limit_order(v_fund, 'SELL', 3.7838, v_nav, 'MF');            -- some units are waiting already
  r2 := public.place_limit_order_v2(v_fund, 'SELL', k || '3', p_sell_all => true);
  reset role;
  if (r2 ->> 'qty')::numeric <> 33.783784 - 3.7838 then raise exception 'FAILED: Max did not take every free unit: %', r2; end if;
  ok := ok + 1;
  begin
    set local role authenticated;
    perform public.place_limit_order_v2(v_fund, 'SELL', k || '4', p_sell_all => true);
    raise exception 'FAILED: units were promised twice';
  exception when raise_exception then
    if sqlerrm like 'FAILED%' then raise; end if;
    if sqlerrm not like '%already queued to sell%' then raise exception 'FAILED: wrong words: %', sqlerrm; end if;
    ok := ok + 1;
  end;
  reset role;
  perform public._fill_limit_order_core((r ->> 'order_id')::uuid, 1, false);
  perform public._fill_limit_order_core((r2 ->> 'order_id')::uuid, 1, false);
  if exists (select 1 from public.holdings where user_id = v_uid and symbol = v_fund) then raise exception 'FAILED: a crumb is left'; end if;
  ok := ok + 1;

  -- ---- all the cash in an old tab: the last digit is cut there, never refused ----
  update public.portfolios set cash_paise = 50000 where user_id = v_uid;
  v_units := floor(50000.0 / v_nav * 10000) / 10000;
  if v_units * v_nav < 50000 then
    set local role authenticated;
    r := public.place_limit_order(v_fund, 'BUY', v_units, v_nav, 'MF');
    perform public.cancel_limit_order((r ->> 'order_id')::uuid);
    reset role;
  end if;
  ok := ok + 1;

  -- ---- an account that starts with little ----
  update public.portfolios set starting_cash_paise = 10000, cash_paise = 5075 where user_id = v_uid;
  if public._fund_minimum_paise(v_uid, v_fund) <> 5000 then raise exception 'FAILED: Rs 50.75 left should allow Rs 50, not %', public._fund_minimum_paise(v_uid, v_fund); end if;
  update public.portfolios set cash_paise = 40 where user_id = v_uid;
  if public._fund_minimum_paise(v_uid, v_fund) <> 100 then raise exception 'FAILED: the floor is Rs 1'; end if;
  update public.portfolios set starting_cash_paise = 500000, cash_paise = 5075 where user_id = v_uid;
  if public._fund_minimum_paise(v_uid, v_fund) <> 50000 then raise exception 'FAILED: Rs 5,000 at the start is not a small account'; end if;
  ok := ok + 1;

  -- ---- shares: a key works, and the old call is as before ----
  update public.portfolios set starting_cash_paise = c_start, cash_paise = c_start where user_id = v_uid;
  set local role authenticated;
  r  := public.place_limit_order_v2(v_share, 'BUY', k || '5', 1, v_px, 'LIMIT');
  r2 := public.place_limit_order_v2(v_share, 'BUY', k || '5', 1, v_px, 'LIMIT');
  reset role;
  select count(*) into n from public.limit_orders where user_id = v_uid and symbol = v_share;
  select cash_paise into v_cash from public.portfolios where user_id = v_uid;
  if n <> 1 or r2 ->> 'order_id' <> r ->> 'order_id' or v_cash <> c_start - v_px then raise exception 'FAILED: a limit order with a key: % rows, cash %', n, v_cash; end if;
  ok := ok + 1;
  set local role authenticated;
  r := public.place_limit_order_v2(v_share, 'BUY', k || '6', 1, v_px, 'AMO_MARKET');
  reset role;
  if (r ->> 'reserved_paise')::bigint <> round(v_px * 1.2) then raise exception 'FAILED: an order at the open holds 20%% extra: %', r; end if;
  ok := ok + 1;
  set local role authenticated;
  r  := public.place_limit_order(p_symbol => v_share, p_side => 'BUY', p_qty => 1, p_limit_price_paise => v_px);
  r2 := public.place_limit_order(p_symbol => v_share, p_side => 'BUY', p_qty => 1, p_limit_price_paise => v_px);
  reset role;
  if r ->> 'order_id' = r2 ->> 'order_id' then raise exception 'FAILED: two old calls became one order'; end if;
  select * into o from public.limit_orders where id = (r ->> 'order_id')::uuid;
  if o.idempotency_key is not null or o.order_type <> 'LIMIT' or o.reserved_cash <> v_px or o.expires_at is null then raise exception 'FAILED: the old call writes another row than before: %', o; end if;
  ok := ok + 1;

  -- ---- a share split rewrites a waiting order: its key still finds it ----
  set local role authenticated;
  r := public.place_limit_order_v2(v_share, 'BUY', k || '7', 1, v_px, 'LIMIT');
  reset role;
  update public.limit_orders set qty = 2, limit_price_paise = greatest(v_px / 2, 1) where id = (r ->> 'order_id')::uuid;
  insert into public.share_event_log (kind, row_id, symbol, ex_date, detail) values ('order', (r ->> 'order_id')::uuid, v_share, current_date, '{}');
  set local role authenticated;
  r2 := public.place_limit_order_v2(v_share, 'BUY', k || '7', 1, v_px, 'LIMIT');
  reset role;
  if r2 ->> 'order_id' <> r ->> 'order_id' or not (r2 ->> 'idempotent')::boolean then raise exception 'FAILED: after a split the key does not find its order: %', r2; end if;
  ok := ok + 1;

  raise exception 'ORDER_KEYS_TEST_OK: % checks passed (everything rolled back)', ok;
end;
$$;
