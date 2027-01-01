-- Test for migrations 2027-01-04b, 2027-01-04c and 2027-01-04g (a split whose day is moved).
--
-- FOR A LOCAL DATABASE ONLY: it makes up students, closes and lists of NSE.
-- One block. It ENDS BY RAISING AN ERROR on purpose, so nothing it wrote is kept:
--     MOVED_SPLIT_TEST_OK: <n> checks passed (everything rolled back)
-- Otherwise the error names every check that failed.
-- Checks marked (old) failed on the first version of 04c.
--
-- 10 shares at 3,200.00, split 1 to 5, given out on d8. The exchange goes on at 3,200.00.

do $$
declare
  today constant date := (now() at time zone 'Asia/Kolkata')::date;
  d8 constant date := today - 7; d15 constant date := today - 3; d2 constant date := today - 1;
  u uuid; b uuid; o uuid; s uuid; ok int; bad text; r jsonb; e text;
begin
  create temp table t_check (name text, got text, want text) on commit drop;
  create function pg_temp.at(d date, clock time) returns timestamptz language sql as 'select (d + clock) at time zone ''Asia/Kolkata''';
  create function pg_temp.student(s text, q numeric, since date) returns uuid language plpgsql as $f$
    declare id uuid := gen_random_uuid(); begin
      insert into auth.users (id) values (id); insert into public.portfolios (user_id, cash_paise, starting_cash_paise) values (id, 100000000, 100000000);
      insert into public.transactions (user_id, symbol, side, qty, price_paise, value_paise, created_at, idempotency_key) values (id, s, 'BUY', q, 320000, q * 320000, pg_temp.at(since, '11:00'), 'k' || id);
      insert into public.holdings (user_id, symbol, qty, avg_cost_paise, first_bought_at) values (id, s, q, 320000, pg_temp.at(since, '11:00')); return id; end $f$;
  create function pg_temp.has(who uuid, s text) returns text language sql as 'select trim_scale(round(qty, 4))::text from public.holdings where user_id = $1 and symbol = $2';
  create function pg_temp.wants(o uuid) returns text language sql as 'select trim_scale(qty) || '' at '' || limit_price_paise / 100 || '' '' || status from public.limit_orders where id = $1';
  create function pg_temp.event(s text) returns text language sql as 'select string_agg(ex_date || '' '' || moved_from::text || case when off_list then '' off'' else '''' end, '', '' order by ex_date) from public.share_events where symbol = $1';
  -- NSE's list: this share on these days, nothing else of ours missing.
  create function pg_temp.list(s text, f numeric, variadic days date[]) returns jsonb language sql as $f$
    select public.admin_ingest_share_events(jsonb_build_object('from', (now() at time zone 'Asia/Kolkata')::date - 9, 'to', (now() at time zone 'Asia/Kolkata')::date + 45, 'unclear', '[]'::jsonb,
      'rows', (select coalesce(jsonb_agg(jsonb_build_array($1, d, $2, 'Face Value Split')), '[]'::jsonb) from unnest($3) d)
           || (select coalesce(jsonb_agg(jsonb_build_array(x.symbol, x.ex_date, x.factor, x.subject)), '[]'::jsonb) from public.share_events x where x.symbol <> $1))) $f$;
  create function pg_temp.closes(s text) returns void language sql as
    'insert into public.nse_eod_prices (symbol, trade_date, open_paise, high_paise, low_paise, close_paise, prev_close_paise, series) select $1, g::date, 320000, 325000, 315000, 320000, 320000, ''EQ''
       from generate_series((now() at time zone ''Asia/Kolkata'')::date - 12, (now() at time zone ''Asia/Kolkata'')::date - 1, interval ''1 day'') g';

  -- 1. (old) Given out, then the exchange goes on at the old price: no order is filled at it.
  perform pg_temp.closes('MOVEDA'); u := pg_temp.student('MOVEDA', 10, today - 20);
  insert into public.quote_cache (symbol, price_paise, ts_ms, source) values ('MOVEDA', 320000, (extract(epoch from pg_temp.at(d8 - 1, '15:29')) * 1000)::bigint, 'yahoo');
  insert into public.limit_orders (user_id, symbol, side, qty, limit_price_paise, reserved_cash, status, order_type, created_at) values (u, 'MOVEDA', 'SELL', 10, 350000, 0, 'pending', 'LIMIT', pg_temp.at(d8 - 1, '12:00')) returning id into s;
  insert into public.limit_orders (user_id, symbol, side, qty, limit_price_paise, reserved_cash, status, order_type, created_at) values (u, 'MOVEDA', 'BUY', 10, 300000, 3000000, 'pending', 'LIMIT', pg_temp.at(d8 - 1, '12:00')) returning id into o;
  perform pg_temp.list('MOVEDA', 5, d8);
  insert into t_check values ('1 given out', concat_ws(', ', pg_temp.has(u, 'MOVEDA'), pg_temp.wants(s), pg_temp.wants(o)), '50, 50 at 700 pending, 50 at 600 pending');
  r := public._fill_limit_order_core(s, 320000, false, 320000);
  insert into t_check values ('1 (old) 50 are not sold at 3,200.00', concat_ws(', ', pg_temp.wants(s), r->>'reason'), '50 at 700 pending, split_not_come');
  -- 2. Moved: orders and price go back, he keeps 50 and does not get it again.
  b := pg_temp.student('MOVEDA', 5, d8 + 1);
  r := pg_temp.list('MOVEDA', 5, today + 20);
  insert into t_check values ('2 (old) the orders go back', concat_ws(', ', pg_temp.wants(s), pg_temp.wants(o)), '10 at 3500 pending, 10 at 3000 pending');
  insert into t_check values ('2 who got it is noted', pg_temp.event('MOVEDA'), (today + 20) || ' {' || d8 || '}');
  insert into t_check values ('2 the site is told', (r->'given_before')::text, jsonb_build_array(jsonb_build_array('MOVEDA', today + 20, jsonb_build_array(d8)))::text);
  insert into t_check values ('2 the saved price', (select price_paise::text from public.quote_cache where symbol = 'MOVEDA'), '320000');
  -- 3. (old) Then called off, and named once more.
  perform pg_temp.list('MOVEDA', 5, variadic '{}'::date[]);
  insert into t_check values ('3 (old) the note stays', pg_temp.event('MOVEDA'), d8 || ' {} off');
  perform pg_temp.list('MOVEDA', 5, d2);
  insert into t_check values ('3 (old) named again: 50, and 25 for who bought since', concat_ws(', ', pg_temp.has(u, 'MOVEDA'), pg_temp.has(b, 'MOVEDA'), pg_temp.wants(s), pg_temp.wants(o)), '50, 25, 50 at 700 pending, 50 at 600 pending');
  perform public.admin_run_share_events();
  insert into t_check values ('3 and the next run changes nothing', concat_ws(', ', pg_temp.has(u, 'MOVEDA'), pg_temp.has(b, 'MOVEDA'), pg_temp.wants(s)), '50, 25, 50 at 700 pending');
  delete from public.share_events where symbol = 'MOVEDA';

  -- 4. (old) The owner enters the new day himself.
  perform pg_temp.closes('MOVEDB'); u := pg_temp.student('MOVEDB', 10, today - 20); perform pg_temp.list('MOVEDB', 5, d8);
  insert into public.share_events (symbol, ex_date, factor, subject, by_hand) values ('MOVEDB', d2, 5, 'Entered by hand', true);
  perform public.admin_run_share_events();
  insert into t_check values ('4 (old) before the list is read', pg_temp.has(u, 'MOVEDB'), '50');
  perform pg_temp.list('MOVEDB', 5, variadic '{}'::date[]);
  insert into t_check values ('4 (old) and after it', concat_ws(', ', pg_temp.has(u, 'MOVEDB'), pg_temp.event('MOVEDB')), '50, ' || d2 || ' {' || d8 || '}');
  delete from public.share_events where symbol = 'MOVEDB';

  -- 5. (old) A bonus some weeks after a split that was called off is an event of its own.
  perform pg_temp.closes('MOVEDC'); u := pg_temp.student('MOVEDC', 10, today - 20); perform pg_temp.list('MOVEDC', 5, d8); perform pg_temp.list('MOVEDC', 5, variadic '{}'::date[]);
  perform pg_temp.list('MOVEDC', 2, d2);
  insert into t_check values ('5 (old) 50 and a bonus of 1 for 1', pg_temp.has(u, 'MOVEDC'), '100');
  delete from public.share_events where symbol = 'MOVEDC';

  -- 6. (old) Two days on one list.
  perform pg_temp.closes('MOVEDD'); u := pg_temp.student('MOVEDD', 10, today - 20); perform pg_temp.list('MOVEDD', 5, d8, d2);
  insert into t_check values ('6 (old) two days on one list', pg_temp.has(u, 'MOVEDD'), '50');
  delete from public.share_events where symbol = 'MOVEDD';

  -- 7. Nobody has it yet: the new day counts, and called off it goes. A short list takes nothing out.
  perform pg_temp.list('MOVEDE', 5, today + 3); perform pg_temp.list('MOVEDE', 5, today + 9);
  insert into t_check values ('7 moved before its day', pg_temp.event('MOVEDE'), (today + 9) || ' {}');
  perform pg_temp.list('MOVEDE', 5, variadic '{}'::date[]);
  insert into t_check values ('7 called off before its day', coalesce(pg_temp.event('MOVEDE'), 'none'), 'none');
  insert into public.share_events (symbol, ex_date, factor, subject) select 'MOVEDF' || i, today + 5 + i, 2, 'Bonus 1:1' from generate_series(1, 9) i;
  perform public.admin_ingest_share_events(jsonb_build_object('from', today - 9, 'to', today + 45, 'rows', jsonb_build_array(jsonb_build_array('MOVEDF1', today + 6, 2, 'Bonus 1:1'))));
  insert into t_check values ('7 (old) a short list', (select count(*)::text from public.share_events where symbol like 'MOVEDF%'), '9');

  select count(*) filter (where c.got is not distinct from c.want), string_agg(c.name || ': got ' || coalesce(c.got, 'null') || ', want ' || c.want, E'\n') filter (where c.got is distinct from c.want) into ok, bad from t_check c;
  if bad is not null then raise exception E'MOVED_SPLIT_TEST_FAILED\n%', bad; end if;
  raise exception 'MOVED_SPLIT_TEST_OK: % checks passed (everything rolled back)', ok;
end $$;
