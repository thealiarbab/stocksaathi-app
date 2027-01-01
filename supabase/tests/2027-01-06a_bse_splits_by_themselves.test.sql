-- Test for migration 2027-01-06a (splits of shares that trade only at BSE).
--
-- FOR A LOCAL DATABASE ONLY: it makes up students, closes and answers of Yahoo.
-- One block. It ENDS BY RAISING AN ERROR on purpose, so nothing it wrote is kept:
--     BSE_SPLITS_TEST_OK: <n> checks passed (everything rolled back)
-- Otherwise the error names every check that failed.
-- Checks marked (old) failed before the repair of 1 January 2027.
--
-- The day of the split (w0) is a Monday 8 to 14 days ago, so whole weeks lie on
-- both sides of it and the open of that day is always over.

do $$
declare
  w0 constant date := date_trunc('week', (now() at time zone 'Asia/Kolkata')::date - 8)::date;
  ok int := 0; bad text[] := '{}'; r jsonb; u uuid; v uuid; x uuid; h uuid; n numeric; d date; s text;
  -- One check: fills "bad" instead of stopping, so that one run shows all.
  c record;
begin
  create temp table t_check (name text, got text, want text) on commit drop;
  create temp table t_day (i int primary key, d date) on commit drop;    -- trading days around w0
  insert into t_day select row_number() over (order by g::date) - 1, g::date from generate_series(w0, w0 + 20, interval '1 day') g where extract(isodow from g) < 6;
  insert into t_day select -row_number() over (order by g::date desc), g::date from generate_series(w0 - 20, w0 - 1, interval '1 day') g where extract(isodow from g) < 6;
  create function pg_temp.at(i int, clock text) returns timestamptz language sql as 'select ((select d from t_day where t_day.i = $1) + $2::time) at time zone ''Asia/Kolkata''';
  create function pg_temp.day(i int) returns date language sql as 'select d from t_day where t_day.i = $1';
  create function pg_temp.close(s text, i int, o numeric, c numeric) returns void language sql as
    'insert into public.bse_eod_prices (symbol, trade_date, scrip_code, open_paise, close_paise) select $1, pg_temp.day($2), 1, $3 * 100, $4 * 100 on conflict (symbol, trade_date) do update set open_paise = excluded.open_paise, close_paise = excluded.close_paise';
  create function pg_temp.student(s text, q numeric, paid numeric, i int) returns uuid language plpgsql as $f$
    declare id uuid := gen_random_uuid(); begin
      insert into auth.users (id) values (id); insert into public.portfolios (user_id, cash_paise, starting_cash_paise) values (id, 10000000, 10000000);
      insert into public.transactions (user_id, symbol, side, qty, price_paise, value_paise, created_at, idempotency_key) values (id, s, 'BUY', q, paid * 100, q * paid * 100, pg_temp.at(i, '11:00'), 'k' || id);
      insert into public.holdings (user_id, symbol, qty, avg_cost_paise, first_bought_at) values (id, s, q, paid * 100, pg_temp.at(i, '11:00')); return id; end $f$;
  create function pg_temp.has(who uuid, s text) returns text language sql as 'select trim_scale(round(qty, 4))::text from public.holdings where user_id = $1 and symbol = $2';
  create function pg_temp.event(s text) returns text language sql as 'select string_agg(ex_date || '' '' || trim_scale(round(factor, 3)), '', '') from public.share_events where symbol = $1';
  -- Yahoo's answer for one share. split: day, before, after (null: none named).
  create function pg_temp.say(s text, sd date, b int, a int, price numeric, o numeric, pi int, pc text, ni int, nc text) returns jsonb language sql as $f$
    select public.admin_splits_answer(jsonb_build_array(jsonb_build_object('symbol', s, 'ok', true, 'price', round(price * 100), 'open', round(o * 100),
      'at', (extract(epoch from pg_temp.at(pi, pc)) * 1000)::bigint, 'splits', case when sd is null then '[]'::jsonb else jsonb_build_array(jsonb_build_array(sd, b, a, b || ':' || a)) end)), pg_temp.at(ni, nc)) $f$;
  create function pg_temp.told(s text) returns bigint language sql as 'select count(*) from told where body like $1 || '' %''';
  create function pg_temp.asked(s text, i int, clock text) returns boolean language sql as 'select public.admin_splits_to_ask(500, pg_temp.at($2, $3)) ? $1';
  -- Every trading day has a list of closes: this share is in all of them.
  insert into public.bse_eod_prices (symbol, trade_date, scrip_code, close_paise) select 'EVERYDAY', t_day.d, 1, 10000 from t_day;

  -- 1. (old) A fall some days before Yahoo's day is not the split, and nothing is decided
  --    before that day has traded. Bonus of 1 for 10.
  perform pg_temp.close('EARLY', -4, 120, 120), pg_temp.close('EARLY', -3, 112, 110), pg_temp.close('EARLY', -2, 110, 110), pg_temp.close('EARLY', -1, 110, 110);
  u := pg_temp.student('EARLY', 100, 120, -6); v := pg_temp.student('EARLY', 100, 110, -2);
  perform pg_temp.say('EARLY', w0, 10, 11, 110, 110, -2, '15:30', -1, '09:10');
  insert into t_check values ('1 named the day before: nothing yet', concat_ws(' ', pg_temp.has(u, 'EARLY'), pg_temp.has(v, 'EARLY'), pg_temp.event('EARLY')), '100 100');
  perform pg_temp.say('EARLY', w0, 10, 11, 110, 110, -1, '15:30', 0, '08:45');
  insert into t_check values ('1 named before the open of its day: nothing yet', concat_ws(' ', pg_temp.has(u, 'EARLY'), pg_temp.has(v, 'EARLY'), pg_temp.event('EARLY')), '100 100');
  perform pg_temp.say('EARLY', w0, 10, 11, 100.5, 100, 0, '09:16', 0, '09:17');
  insert into t_check values ('1 after the first trade: everybody, for the right day', concat_ws(' ', pg_temp.has(u, 'EARLY'), pg_temp.has(v, 'EARLY'), pg_temp.event('EARLY')), '110 110 ' || w0 || ' 1.1');

  -- 2. (old) A later fall is not the split. The first day was a good one: the owner is told that day.
  perform pg_temp.close('LATER', -2, 110, 110), pg_temp.close('LATER', -1, 110, 110);
  u := pg_temp.student('LATER', 100, 110, -6);
  perform pg_temp.say('LATER', w0, 10, 11, 105.6, 105.5, 0, '09:16', 0, '09:17');
  insert into t_check values ('2 the day is not over: nobody is told yet', pg_temp.told('LATER')::text, '0');
  perform pg_temp.say('LATER', w0, 10, 11, 106, 105.5, 0, '15:29', 0, '15:50');
  insert into t_check values ('2 the owner is told on the day itself', pg_temp.told('LATER')::text, '1');
  perform pg_temp.close('LATER', 0, 105.5, 106); perform pg_temp.say('LATER', w0, 10, 11, 106, 106, 0, '15:29', 1, '08:45');
  perform pg_temp.close('LATER', 1, 106, 106); v := pg_temp.student('LATER', 100, 106, 1);
  perform pg_temp.say('LATER', w0, 10, 11, 98.5, 99.5, 2, '09:30', 2, '09:31'); perform pg_temp.close('LATER', 2, 99.5, 98); perform pg_temp.say('LATER', w0, 10, 11, 98, 99.5, 2, '15:29', 3, '08:45');
  insert into t_check values ('2 nobody gets shares for the fall two days later', concat_ws(' ', pg_temp.has(u, 'LATER'), pg_temp.has(v, 'LATER'), pg_temp.event('LATER')), '100 100');
  insert into t_check values ('2 told once', pg_temp.told('LATER')::text, '1');
  insert into t_check values ('2 the evening close decides against the last look', (select state from public.split_claims where symbol = 'LATER'), 'refused');

  -- 3. A ratio that is not one of whole numbers: the owner is told at once, nothing is done.
  perform pg_temp.close('PARTED', -2, 1000, 1000), pg_temp.close('PARTED', -1, 1000, 1000); u := pg_temp.student('PARTED', 4, 1000, -6);
  perform pg_temp.say('PARTED', w0, null, null, 805, 800, 0, '09:16', 0, '09:17');
  insert into t_check values ('3 (old) a ratio against 1000: told, nothing given', concat_ws(' ', pg_temp.has(u, 'PARTED'), pg_temp.event('PARTED'), pg_temp.told('PARTED')), '4 1');

  -- 4. (old) The first trade comes seven or more days after Yahoo's day.
  perform pg_temp.close('RARE', -2, 144, 143.95); u := pg_temp.student('RARE', 10, 140, -6);
  perform pg_temp.say('RARE', w0, 1, 5, 143.95, 144, -2, '15:00', 0, '09:17');
  perform pg_temp.say('RARE', w0, 1, 5, 143.95, 144, -2, '15:00', 6, '09:17');
  insert into t_check values ('4 no trade yet: open, nobody is told', concat_ws(' ', (select state from public.split_claims where symbol = 'RARE'), pg_temp.told('RARE')), 'open 0');
  insert into t_check values ('4 and still asked about', pg_temp.asked('RARE', 6, '09:30')::text, 'true');
  -- Until that first trade everybody saw the old price: orders and graph values are of the old size.
  insert into public.limit_orders (user_id, symbol, side, qty, limit_price_paise, created_at) values (u, 'RARE', 'BUY', 10, 13000, pg_temp.at(3, '12:00')) returning id into h;
  insert into public.portfolio_history (user_id, ts, total_value_paise, cash_paise, holdings_value_paise, source) values (u, pg_temp.at(3, '16:00'), 10143950, 10000000, 143950, 'daily_snapshot') returning id into x;
  perform pg_temp.say('RARE', w0, 1, 5, 28.8, 28.8, 6, '11:00', 6, '11:10');
  insert into t_check values ('4 the first trade decides, and the split counts from its day', concat_ws(' ', pg_temp.has(u, 'RARE'), pg_temp.event('RARE')), '50 ' || pg_temp.day(6) || ' 5');
  insert into t_check values ('4 an order from the days without a trade', (select concat_ws(' ', trim_scale(l.qty), l.limit_price_paise) from public.limit_orders l where l.id = h), '50 2600');
  perform pg_temp.close('RARE', 6, 28.8, 28.8); perform public.admin_run_share_events();   -- the run of the next morning
  insert into t_check values ('4 a graph value from the days without a trade stays', (select g.holdings_value_paise::text from public.portfolio_history g where g.id = x), '143950');
  insert into t_check values ('4 no alarm about a split that is not on file', (select count(*)::text from public.admin_share_event_gaps(15) g where g.symbol = 'RARE'), '0');
  begin
    perform pg_temp.say('RARE', pg_temp.day(1), 1, 5, 28.8, 28.8, 6, '11:00', 6, '11:20'); s := (select string_agg(k.state, ' ' order by k.yahoo_day) from public.split_claims k where k.symbol = 'RARE');
  exception when others then s := sqlerrm;
  end;
  insert into t_check values ('4 Yahoo moves its day afterwards: nothing twice', concat_ws(' ', s, pg_temp.has(u, 'RARE'), pg_temp.event('RARE')), 'taken known 50 ' || pg_temp.day(6) || ' 5');

  -- 4b. Students bought between Yahoo's day and the first close we have: it did trade, in the new size.
  perform pg_temp.close('NOROW', -2, 144, 143.95); u := pg_temp.student('NOROW', 10, 140, -6); v := pg_temp.student('NOROW', 7, 28.8, 2);
  perform pg_temp.say('NOROW', w0, 1, 5, 28.8, 28.8, 6, '11:00', 6, '11:10');
  insert into t_check values ('4b who bought in the new size keeps his number', concat_ws(' ', pg_temp.has(u, 'NOROW'), pg_temp.has(v, 'NOROW'), pg_temp.event('NOROW')), '50 7 ' || w0 || ' 5');

  -- 5. (old) Not traded yet at 09:16: asked again in some minutes, not in an hour.
  perform pg_temp.close('SLEEPY', -2, 100, 100), pg_temp.close('SLEEPY', -1, 100, 100); u := pg_temp.student('SLEEPY', 9, 100, -6);
  perform pg_temp.say('SLEEPY', null, null, null, 100, 100, -1, '15:00', 0, '08:50'); perform pg_temp.say('SLEEPY', null, null, null, 100, 100, -1, '15:00', 0, '09:16');
  insert into t_check values ('5 not at once', pg_temp.asked('SLEEPY', 0, '09:18')::text, 'false'), ('5 after five minutes', pg_temp.asked('SLEEPY', 0, '09:21')::text, 'true');
  perform pg_temp.say('SLEEPY', null, null, null, 100, 100, -1, '15:00', 0, '10:31');
  insert into t_check values ('5 from 10:30 once an hour', concat_ws(' ', pg_temp.asked('SLEEPY', 0, '10:50'), pg_temp.asked('SLEEPY', 0, '11:30')), 'f t');

  -- 9. (old) A bonus of 1 for 10 moves the price by 9%: that is asked about again too.
  perform pg_temp.close('TENTH', -2, 110, 110), pg_temp.close('TENTH', -1, 110, 110); u := pg_temp.student('TENTH', 10, 110, -6);
  perform pg_temp.say('TENTH', null, null, null, 110, 110, -1, '15:30', 0, '08:50'); perform pg_temp.say('TENTH', null, null, null, 100.5, 100, 0, '09:16', 0, '09:17');
  insert into t_check values ('9 asked again', pg_temp.asked('TENTH', 0, '09:30')::text, 'true');
  perform pg_temp.say('TENTH', w0, 10, 11, 100.5, 100, 0, '09:16', 0, '09:31');
  insert into t_check values ('9 and given on the day', pg_temp.has(u, 'TENTH'), '11');

  -- 7. (old) The way back when one student has sold what he never had.
  perform pg_temp.close('WRONG', -2, 144, 143.95), pg_temp.close('WRONG', -1, 144, 143.95), pg_temp.close('WRONG', 0, 28.8, 28.8);
  u := pg_temp.student('WRONG', 10, 140, -6); v := pg_temp.student('WRONG', 10, 140, -6); x := pg_temp.student('WRONG', 10, 140, -6);
  perform pg_temp.say('WRONG', w0, 1, 5, 28.8, 28.8, 0, '15:29', 1, '08:45');
  insert into t_check values ('7 all three have it', concat_ws(' ', pg_temp.has(u, 'WRONG'), pg_temp.has(v, 'WRONG'), pg_temp.has(x, 'WRONG')), '50 50 50');
  insert into public.transactions (user_id, symbol, side, qty, price_paise, value_paise, created_at, idempotency_key) values (u, 'WRONG', 'SELL', 20, 2880, 57600, pg_temp.at(1, '10:00'), 'sale'), (x, 'WRONG', 'SELL', 4, 2880, 11520, pg_temp.at(1, '10:00'), 'sale');
  update public.holdings t set qty = case when t.user_id = u then 30 else 46 end where t.symbol = 'WRONG' and t.user_id in (u, x);
  insert into public.portfolio_history (user_id, ts, total_value_paise, cash_paise, holdings_value_paise, source) values (v, now() + interval '1 second', 10144000, 10000000, 144000, 'daily_snapshot') returning id into h;
  r := public.admin_undo_share_event('WRONG', w0);
  insert into t_check values ('7 shown only: changes nothing', concat_ws(' ', r->>'ok', r->>'holdings', jsonb_array_length(r->'do_not_add_up'), pg_temp.has(v, 'WRONG'), pg_temp.event('WRONG')), 'true 2 1 50 ' || w0 || ' 5');
  begin
    r := public.admin_undo_share_event('WRONG', w0, false);
  exception when others then r := jsonb_build_object('ok', sqlerrm);
  end;
  insert into t_check values ('7 everybody else is put back', concat_ws(' ', r->>'ok', pg_temp.has(v, 'WRONG'), pg_temp.has(x, 'WRONG'), pg_temp.event('WRONG')), 'true 10 6');
  insert into t_check values ('7 the one is left alone and named', concat_ws(' ', pg_temp.has(u, 'WRONG'), r->'do_not_add_up'->>0 = u::text, (select count(*) from told where body like '%' || u || '%')), '30 t 1');
  insert into t_check values ('7 a graph value from in between has 10 shares again', (select holdings_value_paise || ' ' || total_value_paise from public.portfolio_history where id = h), '28800 10028800');

  -- 8. (old) The close before is divided once, for a share that only BSE has.
  perform pg_temp.close('BADDAY', -1, 1000, 1000); insert into public.share_events (symbol, ex_date, factor, subject, by_hand) values ('BADDAY', w0, 1.25, 'x', true);
  insert into public.quote_cache (symbol, price_paise, prev_close_paise, ts_ms) values ('BADDAY', 64000, 80000, (extract(epoch from pg_temp.at(0, '11:00')) * 1000)::bigint);
  insert into t_check values ('8 divided already: stays', (select prev_close_paise::text from public.quote_cache where symbol = 'BADDAY'), '80000');
  update public.quote_cache set price_paise = 80000, prev_close_paise = 100000 where symbol = 'BADDAY';
  insert into t_check values ('8 not divided yet: is', (select prev_close_paise::text from public.quote_cache where symbol = 'BADDAY'), '80000');

  -- 10. The list of closes of Yahoo's day itself is not there yet (that run was late): the day is
  --     not clear, so it waits. When the list is in, it decides.
  delete from public.bse_eod_prices b where b.trade_date = w0;
  perform pg_temp.close('NOLIST', -2, 100, 100), pg_temp.close('NOLIST', -1, 100, 100); u := pg_temp.student('NOLIST', 10, 100, -6);
  perform pg_temp.say('NOLIST', w0, 1, 2, 50, 50, 1, '09:16', 1, '09:17');
  insert into t_check values ('10 no list for the day: waits', concat_ws(' ', pg_temp.has(u, 'NOLIST'), pg_temp.event('NOLIST'), pg_temp.told('NOLIST')), '10 0');
  insert into public.bse_eod_prices (symbol, trade_date, scrip_code, close_paise) values ('EVERYDAY', w0, 1, 10000); perform pg_temp.close('NOLIST', 0, 50, 50);
  perform pg_temp.say('NOLIST', w0, 1, 2, 50, 50, 1, '09:26', 1, '09:27');
  insert into t_check values ('10 the list is in', pg_temp.has(u, 'NOLIST'), '20');
  -- The first trade comes more than a week after Yahoo's day, and yesterday's list is late: that
  -- is no old hole, it waits too.
  delete from public.bse_eod_prices b where b.trade_date = pg_temp.day(5);
  perform pg_temp.close('LATELIST', -2, 100, 100); u := pg_temp.student('LATELIST', 10, 100, -6);
  perform pg_temp.say('LATELIST', w0, 1, 2, 50, 50, 6, '09:16', 6, '09:17');
  insert into t_check values ('10 yesterday''s list is late: waits', concat_ws(' ', (select state from public.split_claims where symbol = 'LATELIST'), pg_temp.told('LATELIST')), 'open 0');
  insert into public.bse_eod_prices (symbol, trade_date, scrip_code, close_paise) values ('EVERYDAY', pg_temp.day(5), 1, 10000);
  perform pg_temp.say('LATELIST', w0, 1, 2, 50, 50, 6, '11:30', 6, '11:31');
  insert into t_check values ('10 and is in', concat_ws(' ', pg_temp.has(u, 'LATELIST'), pg_temp.event('LATELIST')), '20 ' || pg_temp.day(6) || ' 2');

  -- 11. No close before the day to compare with: nobody gets shares, the owner is told.
  perform pg_temp.close('NEWONE', 0, 50, 50); u := pg_temp.student('NEWONE', 10, 100, 0); update public.holdings t set first_bought_at = pg_temp.at(-3, '11:00') where t.user_id = u;
  perform pg_temp.say('NEWONE', w0, 1, 2, 50, 50, 0, '15:29', 1, '08:45');
  insert into t_check values ('11 nothing to compare with', concat_ws(' ', pg_temp.has(u, 'NEWONE'), pg_temp.event('NEWONE'), pg_temp.told('NEWONE')), '10 1');

  -- 12. 9 become 14. Without 2027-01-04b the ratio has six decimals: 14.000004.
  perform pg_temp.close('NINE', -1, 467, 467.2); u := pg_temp.student('NINE', 9, 460, -6);
  perform pg_temp.say('NINE', w0, 9, 14, 306.4, 300, 0, '10:00', 0, '10:01');
  insert into t_check values ('12 nine become fourteen', pg_temp.has(u, 'NINE'), '14');
  if to_regprocedure('public._exact_ratio(numeric)') is not null then
    insert into t_check values ('12 to the last decimal', (select trim_scale(t.qty)::text from public.holdings t where t.user_id = u), '14');
  end if;

  select count(*) filter (where got is not distinct from want), array_agg(name || ': got ' || coalesce(got, 'null') || ', want ' || want) filter (where got is distinct from want) into ok, bad from t_check;
  if bad is not null then raise exception 'FAILED % of %: %', array_length(bad, 1), ok + array_length(bad, 1), E'\n  ' || array_to_string(bad, E'\n  '); end if;
  raise exception 'BSE_SPLITS_TEST_OK: % checks passed (everything rolled back)', ok;
end $$;
