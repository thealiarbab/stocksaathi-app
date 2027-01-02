-- A split or a bonus whose day the exchange moves counts once (29 December 2026,
-- changed on 1 January 2027, NOT RUN YET).
--
-- The exchange moves a split of 1 to 5 from 8 to 15 January. Until now both days
-- stayed on file and 10 shares became 250. Now the reader also sends which days NSE's
-- list covers:
-- 1. An event of such a day that is not on the list any more goes out, as long as it
--    has reached nobody. The site's own list drops it by the answer.
-- 2. When students got it already: the event moves to the new day, they do not get it
--    a second time, and everybody else gets it on the new day. The owner is told how
--    many have it. Only a day with the same ratio is taken for the new one.
-- 3. Called off after students got it: it stays on file, and the owner is told once.
--    When it is named again later, 2. goes on from there.
-- 4. In both cases a waiting order gets its old number and its old limit back, and so
--    does a saved price from before the day. The new day changes them once more.
-- 5. Nobody gets the same ratio of the same share twice within 60 days, by whatever
--    way it comes: entered by hand as well, two days on one list, a list not read.
--    A split and a later bonus with the same ratio are two events.
-- 6. A split is on file and applied, but the exchange's prices show that it did not
--    take place: the waiting orders of that share wait and the owner is told. A sale of
--    50 at 700.00 (10 at 3,500.00 before) was filled at 3,200.00.
-- 7. A list that misses more than three known events and more than a fifth of them
--    looks cut short: nothing is taken out.
-- What the owner entered himself stays. A share with a new name keeps the notes.
--
-- Not solved: who got it on the old day and bought more before the new one keeps
-- those new shares as they are (50 and 5 stay 55).
--
-- After 2027-01-02h, 2027-01-04b, 2027-01-07b and 2027-01-07c; when 02h or 04b is run
-- again, run this one again. admin_apply_share_events, _fill_limit_order_core and
-- admin_apply_symbol_changes are each put together whole from their live text and put
-- in once.
-- BEFORE the website: scripts/sync_share_events.py sends the days from then on, and
-- the function before this one cannot read them. The list as it was sent so far still
-- works and takes nothing out. Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-04c_moved_split.undo.sql
begin;
set local lock_timeout = '3s';
alter table public.share_events add column if not exists moved_from date[] not null default '{}';
alter table public.share_events add column if not exists off_list boolean not null default false;
comment on column public.share_events.moved_from is 'Days it stood for before, on which students got it.';
comment on column public.share_events.off_list is 'The exchange took it off its list after students had got it.';

-- Do the exchange's prices show this split on its day? true: yes. false: the share went
-- on at the old price. null: nobody can tell (no price, or a ratio as small as the move
-- of a day). Looked at are the opening price and the close of the first day from p_day
-- on, both against the last close before. p_price: a price of now, while there is none.
create or replace function public._split_in_prices(p_symbol text, p_day date, p_factor numeric, p_price numeric default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  with c as (
    select n.trade_date, n.open_paise, n.close_paise from public.nse_eod_prices n
     where n.symbol = p_symbol and n.close_paise > 0 and n.trade_date between p_day - 30 and p_day + 15
    union all
    select b.trade_date, b.open_paise, b.close_paise from public.bse_eod_prices b
     where b.symbol = p_symbol and b.close_paise > 0 and b.trade_date between p_day - 30 and p_day + 15
       and not exists (select 1 from public.nse_eod_prices n where n.symbol = p_symbol and n.trade_date > p_day - 30)
  ), was as (select c.close_paise::numeric as p from c where c.trade_date < p_day order by c.trade_date desc limit 1),
  f as (select x.p from (select c.trade_date, coalesce(nullif(c.open_paise, 0), c.close_paise)::numeric as o, c.close_paise::numeric as z from c
                          where c.trade_date >= p_day order by c.trade_date limit 1) d cross join lateral (values (d.o), (d.z)) x(p)
        union all select p_price where p_price > 0 and not exists (select 1 from c where c.trade_date >= p_day)),
  s as (select count(*) as n, count(*) filter (where abs(ln(was.p / f.p / p_factor)) < abs(ln(was.p / f.p))) as yes from f cross join was)
  select case when abs(ln(p_factor)) <= 0.2 or s.n = 0 then null when s.yes = s.n then true when s.yes = 0 then false end from s
$$;

-- A split and a bonus with the same ratio some weeks apart are two events (1 for 2 and
-- then 1 for 1), as long as the closes do not say that the first one did not come.
create or replace function public._own_split(p_symbol text, p_first date, p_second date) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.share_events a join public.share_events b on b.symbol = a.symbol and b.ex_date = p_second
     where a.symbol = p_symbol and a.ex_date = p_first and not a.off_list
       and ((a.subject ~* 'bonus' and b.subject !~* 'bonus' and b.subject ~* 'split|division|consolidat')
         or (b.subject ~* 'bonus' and a.subject !~* 'bonus' and a.subject ~* 'split|division|consolidat'))
       and public._split_in_prices(a.symbol, a.ex_date, a.factor) is not false)
$$;

-- Was this order brought to the size of a split that did not take place? Then a price
-- of the old size must not fill it. One placed on the day itself: when its limit is of
-- the new size, or when it sells shares he got by the split. A buy at the real price
-- goes on. A fund has no closes: the price it was placed at counts.
create or replace function public._split_not_come(p_order uuid, p_price numeric) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.limit_orders o join public.share_events e on e.symbol = o.symbol
     where o.id = p_order and e.orders_done_at is not null and not e.off_list
       and e.ex_date between (now() at time zone 'Asia/Kolkata')::date - 40 and (now() at time zone 'Asia/Kolkata')::date
       and o.created_at < (e.ex_date + 1)::timestamp at time zone 'Asia/Kolkata'
       and (left(o.symbol, 3) = 'MF_' or o.created_at < public._share_event_open(e.ex_date)
         or abs(ln(nullif(o.limit_price_paise, 0) * e.factor / nullif(p_price, 0))) < abs(ln(nullif(o.limit_price_paise, 0) / nullif(p_price, 0)))
         or (o.side = 'SELL' and exists (select 1 from public.holding_adjustments a where a.user_id = o.user_id and a.symbol = o.symbol and a.ex_date = e.ex_date)))
       and case when left(o.symbol, 3) <> 'MF_' then public._split_in_prices(o.symbol, e.ex_date, e.factor, p_price) is false
                else o.side = 'SELL' and p_price > 0 and o.limit_price_paise > 0 and abs(ln(e.factor)) > 0.2
                     and abs(ln(p_price / o.limit_price_paise / e.factor)) < abs(ln(p_price / o.limit_price_paise)) end)
$$;

-- The split of p_day did not take place: orders that still wait, the saved price and
-- the NAV get the size from before it. Nothing to do when it was not applied yet.
-- An order placed on the day itself can have the real price as its limit: then the limit
-- stays, and only a sale of shares he got by the split gets the old number.
create or replace function public._split_put_back(p_symbol text, p_day date, p_factor numeric) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_was constant numeric := case when left(p_symbol, 3) <> 'MF_' then coalesce(
    (select n.close_paise from public.nse_eod_prices n where n.symbol = p_symbol and n.close_paise > 0 and n.trade_date between p_day - 30 and p_day - 1 order by n.trade_date desc limit 1),
    (select b.close_paise from public.bse_eod_prices b where b.symbol = p_symbol and b.close_paise > 0 and b.trade_date between p_day - 30 and p_day - 1 order by b.trade_date desc limit 1)) end;
begin
  update public.limit_orders o
     set qty = case when k.new_size or (o.side = 'SELL' and exists (select 1 from public.holding_adjustments a where a.user_id = o.user_id and a.symbol = p_symbol and a.ex_date = p_day))
                    then public._whole_shares(o.qty / p_factor, p_symbol) else o.qty end,
         limit_price_paise = case when k.new_size then greatest(round(o.limit_price_paise * p_factor), 1)::bigint else o.limit_price_paise end
    from (select l.id, v_was is null or abs(ln(l.limit_price_paise * p_factor / v_was)) < abs(ln(l.limit_price_paise / v_was)) as new_size
            from public.limit_orders l where l.symbol = p_symbol and l.status = 'pending') k
   where k.id = o.id
     and o.created_at >= public._share_event_open(p_day) and o.created_at < (p_day + 1)::timestamp at time zone 'Asia/Kolkata';
  update public.limit_orders o set qty = (g.detail->>'qty')::numeric, limit_price_paise = (g.detail->>'limit_price_paise')::bigint
    from public.share_event_log g where g.kind = 'order' and g.symbol = p_symbol and g.ex_date = p_day and g.row_id = o.id and o.status = 'pending';
  delete from public.share_event_log g where g.kind = 'order' and g.symbol = p_symbol and g.ex_date = p_day;
  update public.quote_cache q
     set price_paise = round(q.price_paise * p_factor), prev_close_paise = round(q.prev_close_paise * p_factor),
         day_high_paise = round(q.day_high_paise * p_factor), day_low_paise = round(q.day_low_paise * p_factor),
         bid_paise = round(q.bid_paise * p_factor), ask_paise = round(q.ask_paise * p_factor)
   where q.symbol = p_symbol and q.ts_ms < (extract(epoch from public._share_event_open(p_day)) * 1000)::bigint;
  if left(p_symbol, 3) = 'MF_' then
    update public.mf_order_navs n set nav = n.nav * p_factor where n.symbol = p_symbol and n.nav_date < p_day;
    update public.mf_master m set nav = m.nav * p_factor where m.symbol = p_symbol and m.nav_date < p_day;
  end if;
end $$;
revoke execute on function public._split_in_prices(text, date, numeric, numeric), public._split_not_come(uuid, numeric), public._own_split(text, date, date),
  public._split_put_back(text, date, numeric) from public, anon, authenticated;

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public.admin_apply_share_events(boolean)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$a.symbol = e.symbol and a.ex_date = e.ex_date)
$a$,
     $a$a.symbol = e.symbol and (a.ex_date = e.ex_date
                          or (a.ex_date = any(e.moved_from) and not exists (select 1 from public.holdings n
                                where n.user_id = a.user_id and n.symbol = a.symbol and n.first_bought_at > a.applied_at))))
$a$],
    [$a$  loop
    v_open := public._share_event_open(r.ex_date);
    if not p_dry then
$a$,
     $a$  loop
    if exists (select 1 from public.holding_adjustments a where a.user_id = r.user_id and a.symbol = r.symbol and a.ex_date <> r.ex_date
                  and abs(a.ex_date - r.ex_date) <= 60 and abs(ln(a.factor / r.factor)) < 0.01 and not public._own_split(r.symbol, a.ex_date, r.ex_date)
                  and not exists (select 1 from public.holdings n where n.user_id = a.user_id and n.symbol = a.symbol and n.first_bought_at > a.applied_at)) then continue; end if;
    v_open := public._share_event_open(r.ex_date);
    if not p_dry then
$a$],
    [$a$l.status = 'pending' and l.created_at < v_open for update loop
$a$,
     $a$l.status = 'pending' and l.created_at < v_open
                and not exists (select 1 from public.share_event_log g
                      where g.kind = 'order' and g.row_id = l.id and g.symbol = l.symbol and g.ex_date <> r.ex_date and abs(g.ex_date - r.ex_date) <= 60
                        and not public._own_split(r.symbol, g.ex_date, r.ex_date)
                        and (g.detail->>'qty')::numeric > 0 and abs(ln(l.qty / (g.detail->>'qty')::numeric / r.factor)) < 0.01)
              for update loop
$a$],
    [$a$set qty = public._whole_shares(o.qty * r.factor, r.symbol), limit$a$,
     $a$set qty = case when o.side = 'SELL' and exists (select 1 from public.holding_adjustments a where a.user_id = o.user_id and a.symbol = r.symbol
                             and a.applied_at < o.created_at and (a.ex_date = any(r.moved_from) or (a.ex_date <> r.ex_date
                             and abs(a.ex_date - r.ex_date) <= 60 and abs(ln(a.factor / r.factor)) < 0.01 and not public._own_split(r.symbol, a.ex_date, r.ex_date))))
                          and not exists (select 1 from public.holding_adjustments a where a.user_id = o.user_id and a.symbol = r.symbol and a.ex_date = r.ex_date)
                        then o.qty else public._whole_shares(o.qty * r.factor, r.symbol) end, limit$a$]];
begin
  if position('moved_from' in v_def) > 0 then return; end if;   -- done already
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: admin_apply_share_events(boolean), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public._fill_limit_order_core(uuid, bigint, boolean, bigint)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$  if v_type <> 'MF' and public._split_not_on_file($a$,
     $a$  if public._split_not_come(p_order_id, v_fill_price) then
    perform public._ops_notify('split-not-come:' || v_order_symbol, interval '20 hours', 'A split is on file, but the price does not show it',
      v_order_symbol || ' at Rs ' || to_char(v_fill_price / 100.0, 'FM999999990.00') || '. Its waiting orders wait. Has the exchange moved the day?');
    return jsonb_build_object('ok', false, 'waiting', true, 'reason', 'split_not_come', 'user_id', v_user_id);
  end if;
  if v_type <> 'MF' and public._split_not_on_file($a$]];
begin
  if position('_split_not_come' in v_def) > 0 then return; end if;   -- done already
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: _fill_limit_order_core(uuid, bigint, boolean, bigint), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public.admin_apply_symbol_changes(boolean)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$insert into public.share_events (symbol, ex_date, factor, subject, orders_done_at)
      select r.new_symbol, e.ex_date, e.factor, e.subject, e.orders_done_at from$a$,
     $a$insert into public.share_events (symbol, ex_date, factor, subject, orders_done_at, moved_from, off_list, by_hand)
      select r.new_symbol, e.ex_date, e.factor, e.subject, e.orders_done_at, e.moved_from, e.off_list, e.by_hand from$a$]];
begin
  if position('moved_from' in v_def) > 0 then return; end if;   -- done already
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: admin_apply_symbol_changes(boolean), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

-- p: [[symbol, ex_date, factor, subject], ...] from scripts/sync_share_events.py.
-- Or {rows: the same, from, to: the days the exchange's list covers, unclear: [[symbol,
-- day], ...] it names without a clear ratio}. Only then is something taken out.
-- A ratio that already reached a student's holding is never changed.
create or replace function public.admin_ingest_share_events(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_n int; g record; v_new record; v_moved text; v_had text; v_off text; v_twice text; v_known int; v_gone int; v_days date[];
  v_rows constant jsonb := case jsonb_typeof(p) when 'object' then coalesce(p->'rows', '[]'::jsonb) else p end;
  v_unclear constant jsonb := case jsonb_typeof(p) when 'object' then coalesce(p->'unclear', '[]'::jsonb) else '[]'::jsonb end;
  v_from constant date := case jsonb_typeof(p) when 'object' then (p->>'from')::date end;
  v_to constant date := case jsonb_typeof(p) when 'object' then (p->>'to')::date end;
  v_today constant date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform pg_advisory_xact_lock(hashtext('share_events'));
  -- The owner had entered the same event for a day close by. As long as it has
  -- reached nobody the exchange's day takes its place, afterwards his stays. The
  -- other one goes out of the site's list too.
  with own as (
    select distinct e.symbol, e.ex_date as own_day, (x->>1)::date as nse_day,
           e.orders_done_at is not null or exists (select 1 from public.holding_adjustments a where a.symbol = e.symbol and a.ex_date = e.ex_date) as used
      from jsonb_array_elements(v_rows) x join public.share_events e on e.by_hand and e.symbol = upper(trim(x->>0))
       and e.ex_date <> (x->>1)::date and abs(e.ex_date - (x->>1)::date) <= 5
  ), dropped as (
    delete from public.share_events e using own where e.symbol = own.symbol and e.ex_date = own.own_day and e.by_hand and not own.used
  )
  insert into public.share_events_taken_out (symbol, ex_date)
    select symbol, case when used then nse_day else own_day end from own on conflict do nothing;
  -- An event the exchange has moved or called off. One that reached nobody goes out.
  -- Who got it on the old day does not get it again on the new one.
  -- On its list again for the same day: orders and prices turn once more.
  update public.share_events e set off_list = false, orders_done_at = null
   where e.off_list and exists (select 1 from jsonb_array_elements(v_rows) x where upper(trim(x->>0)) = e.symbol and (x->>1)::date = e.ex_date);
  -- Was the list cut short? Shares that are on it for another day are not missing. A
  -- fund after its day is not counted, see below.
  select count(*), count(*) filter (where not exists (select 1 from jsonb_array_elements(v_rows || v_unclear) x where upper(trim(x->>0)) = e.symbol))
    into v_known, v_gone from public.share_events e
   where e.ex_date between v_from and v_to and not e.by_hand and not e.off_list and not (left(e.symbol, 3) = 'MF_' and e.ex_date <= v_today);
  if v_gone > greatest(3, v_known / 5) then
    perform public._ops_notify('share-event-short', interval '20 hours', 'The list of splits looks cut short',
      format('%s of %s splits and bonuses on file are not on NSE''s list. Nothing was taken out.', v_gone, v_known));
  end if;
  for g in
    select e.*, (select count(distinct a.user_id) from public.holding_adjustments a where a.symbol = e.symbol and a.ex_date = e.ex_date) as holders
      from public.share_events e
     where v_from is not null and v_to is not null and not e.by_hand and v_gone <= greatest(3, v_known / 5)
       and (e.ex_date between v_from and v_to or (e.off_list and e.ex_date > v_today - 90))
       and not exists (select 1 from jsonb_array_elements(v_rows || v_unclear) x where upper(trim(x->>0)) = e.symbol and (x->>1)::date = e.ex_date)
       -- A share with a new name: the list may still have the old one, or the other way round.
       and not exists (select 1 from public.symbol_changes c where e.symbol in (c.old_symbol, c.new_symbol) and c.changed_on > v_today - 90)
     order by left(e.symbol, 3) = 'MF_', e.symbol, e.ex_date      -- an ETF's share before its fund
  loop
    -- The closes show that it did take place: a gap in the list changes nothing. Was it
    -- marked as called off before the closes were there, orders and prices turn once more.
    if g.orders_done_at is not null and public._split_in_prices(g.symbol, g.ex_date, g.factor) then
      update public.share_events e set off_list = false, orders_done_at = null where e.symbol = g.symbol and e.ex_date = g.ex_date and e.off_list;
      continue;
    end if;
    -- The days on which somebody got it.
    v_days := g.moved_from || case when g.holders > 0 then array[g.ex_date] else '{}'::date[] end;
    -- The new day: entered by the owner, or on the list. Only with the same ratio. Another
    -- one is an event of its own (a bonus some weeks after a split).
    select o.ex_date as day, o.factor, o.subject, true as own into v_new from public.share_events o
     where o.symbol = g.symbol and o.by_hand and o.ex_date > g.ex_date and o.ex_date <= g.ex_date + 90 and abs(ln(o.factor / g.factor)) <= 0.01
     order by o.ex_date limit 1;
    if v_new.day is null then
      select (x->>1)::date as day, (x->>2)::numeric as factor, left(x->>3, 300) as subject, false as own into v_new
        from jsonb_array_elements(v_rows) x
       where upper(trim(x->>0)) = g.symbol and (x->>1)::date <> g.ex_date and (x->>1)::date between v_today - 15 and v_today + 60
         and (x->>2)::numeric > 0 and (x->>2)::numeric <= 100 and abs(ln((x->>2)::numeric / g.factor)) <= 0.01
         -- Not one that stands on file as an event of its own: the owner's near that day, or
         -- one that has been given out.
         and not exists (select 1 from public.share_events o where o.symbol = g.symbol
                          and ((o.by_hand and abs(o.ex_date - (x->>1)::date) <= 5) or (o.ex_date = (x->>1)::date and o.orders_done_at is not null)))
       order by abs((x->>1)::date - g.ex_date) limit 1;
    end if;
    if v_new.day is null and left(g.symbol, 3) = 'MF_' and g.ex_date <= v_today then
      -- The fund of an ETF is found by its ISIN, and that changes with the split: after
      -- the day its absence says nothing. It was called off when the ETF's share was.
      update public.share_events e set off_list = true where e.symbol = g.symbol and e.ex_date = g.ex_date and not e.off_list
         and not exists (select 1 from public.share_events s where s.ex_date = e.ex_date and s.factor = e.factor and left(s.symbol, 3) <> 'MF_' and not s.off_list)
         and (exists (select 1 from public.share_events s where s.factor = e.factor and left(s.symbol, 3) <> 'MF_' and ((s.ex_date = e.ex_date and s.off_list) or e.ex_date = any(s.moved_from)))
           or exists (select 1 from public.share_events_taken_out t where t.ex_date = e.ex_date and left(t.symbol, 3) <> 'MF_'));
      if found then perform public._split_put_back(g.symbol, g.ex_date, g.factor); end if;
      continue;
    end if;
    if v_new.day is null and g.off_list then continue; end if;
    if g.orders_done_at is not null and not g.off_list then perform public._split_put_back(g.symbol, g.ex_date, g.factor); end if;
    if v_new.day is null and g.holders > 0 then
      update public.share_events e set off_list = true where e.symbol = g.symbol and e.ex_date = g.ex_date;
      v_off := concat_ws('; ', v_off, format('%s, %s: not on the list any more, %s students got it', g.symbol, to_char(g.ex_date, 'FMDD FMMonth YYYY'), g.holders));
      continue;
    end if;
    delete from public.share_events e where e.symbol = g.symbol and e.ex_date = g.ex_date;
    insert into public.share_events_taken_out (symbol, ex_date) values (g.symbol, g.ex_date) on conflict do nothing;
    if v_new.day is null and cardinality(v_days) > 0 then
      -- Moved, then called off: back to the last day on which students got it, as in 3.
      insert into public.share_events (symbol, ex_date, factor, subject, moved_from, off_list, orders_done_at)
        select g.symbol, max(d), g.factor, g.subject, array_remove(v_days, max(d)), true, now() from unnest(v_days) d
        on conflict (symbol, ex_date) do nothing;
      v_off := concat_ws('; ', v_off, format('%s, %s: not on the list any more, students got it on an earlier day', g.symbol, to_char(g.ex_date, 'FMDD FMMonth YYYY')));
    elsif v_new.day is null then
      v_moved := concat_ws('; ', v_moved, format('%s, %s: called off', g.symbol, to_char(g.ex_date, 'FMDD FMMonth YYYY')));
    else
      insert into public.share_events as e (symbol, ex_date, factor, subject, moved_from, by_hand)
        values (g.symbol, v_new.day, v_new.factor, v_new.subject, array_remove(v_days, v_new.day), v_new.own)
        on conflict (symbol, ex_date) do update set moved_from = e.moved_from || excluded.moved_from;
      if g.holders > 0 then
        v_had := concat_ws('; ', v_had, format('%s: %s is now %s, %s students got it on the old day already. They do not get it again', g.symbol,
          to_char(g.ex_date, 'FMDD FMMonth YYYY'), to_char(v_new.day, 'FMDD FMMonth YYYY'), g.holders));
      else
        v_moved := concat_ws('; ', v_moved, format('%s: %s is now %s', g.symbol, to_char(g.ex_date, 'FMDD FMMonth YYYY'), to_char(v_new.day, 'FMDD FMMonth YYYY')));
      end if;
    end if;
  end loop;
  if v_moved is not null then
    perform public._ops_notify('share-event-moved', interval '0 seconds', 'A split or a bonus has another day now', v_moved);
  end if;
  if v_had is not null then
    perform public._ops_notify('share-event-moved-late', interval '0 seconds', 'A split was moved after students had got it', v_had);
  end if;
  if v_off is not null then
    perform public._ops_notify('share-event-called-off-late', interval '0 seconds', 'A split was called off after students had got it', v_off);
  end if;
  insert into public.share_events as e (symbol, ex_date, factor, subject)
    select upper(trim(x->>0)), (x->>1)::date, (x->>2)::numeric, left(x->>3, 300)
      from jsonb_array_elements(v_rows) x
     where (x->>1)::date between current_date - 15 and current_date + 60
       and (x->>2)::numeric > 0 and (x->>2)::numeric <= 100 and (x->>2)::numeric <> 1
       and not exists (select 1 from public.share_events h where h.by_hand and h.symbol = upper(trim(x->>0))
                        and h.ex_date <> (x->>1)::date and abs(h.ex_date - (x->>1)::date) <= 5)
  on conflict (symbol, ex_date) do update set factor = excluded.factor, subject = excluded.subject
    where e.factor <> excluded.factor
      and not exists (select 1 from public.holding_adjustments a where a.symbol = e.symbol and a.ex_date = e.ex_date);
  get diagnostics v_n = row_count;
  -- Whatever way the new day came in: a day on which somebody got the same split, and
  -- that is not on file any more, is one it stood for before.
  update public.share_events e set moved_from = e.moved_from || d.days
    from (select o.symbol, o.ex_date, array_agg(distinct a.ex_date) as days
            from public.share_events o join public.holding_adjustments a on a.symbol = o.symbol and a.ex_date <> o.ex_date
             and abs(a.ex_date - o.ex_date) <= 60 and abs(ln(a.factor / o.factor)) < 0.01 and a.ex_date <> all(o.moved_from)
           where not o.off_list and o.ex_date > v_today - 15
             and not exists (select 1 from public.share_events f where f.symbol = a.symbol and f.ex_date = a.ex_date)
           group by o.symbol, o.ex_date) d
   where e.symbol = d.symbol and e.ex_date = d.ex_date;
  select string_agg(e.symbol || ': ' || e.ex_date || ' and ' || o.ex_date, '; ') into v_twice
    from public.share_events e join public.share_events o on o.symbol = e.symbol and o.ex_date > e.ex_date and o.ex_date <= e.ex_date + 60 and abs(ln(o.factor / e.factor)) < 0.01
   where o.ex_date >= v_today and not e.off_list and not o.off_list and not public._own_split(e.symbol, e.ex_date, o.ex_date);
  if v_twice is not null then
    perform public._ops_notify('share-event-twice', interval '20 hours', 'The same split is on file for two days', v_twice || '. Nobody gets it twice. Which day is right?');
  end if;
  -- For the site's own list (js/data/shareEvents.js): what the owner entered himself or
  -- NSE's list does not have any more, and who got an event before its day was moved.
  return public.admin_run_share_events() || jsonb_build_object('new_events', v_n, 'moved', v_moved, 'moved_late', v_had, 'called_off_late', v_off,
    'given_before', (select coalesce(jsonb_agg(jsonb_build_array(e.symbol, e.ex_date, to_jsonb(e.moved_from)) order by e.symbol, e.ex_date), '[]'::jsonb)
                       from public.share_events e where cardinality(e.moved_from) > 0 and not e.off_list),
    'by_hand', (select coalesce(jsonb_agg(jsonb_build_array(e.symbol, e.ex_date, e.factor) order by e.symbol, e.ex_date), '[]'::jsonb)
                  from public.share_events e where (e.by_hand or e.off_list) and e.ex_date > current_date - 60),
    'taken_out', (select coalesce(jsonb_agg(jsonb_build_array(t.symbol, t.ex_date) order by t.symbol, t.ex_date), '[]'::jsonb)
                    from public.share_events_taken_out t where t.ex_date > current_date - 60
                     and not exists (select 1 from public.share_events e where e.symbol = t.symbol and e.ex_date = t.ex_date)));
end $$;
revoke execute on function public.admin_ingest_share_events(jsonb) from public, anon, authenticated;
grant execute on function public.admin_ingest_share_events(jsonb) to service_role;
commit;
