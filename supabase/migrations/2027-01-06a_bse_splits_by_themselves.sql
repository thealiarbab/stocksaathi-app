-- Splits and bonuses of shares that trade only at BSE, by themselves
-- (1 January 2027, NOT RUN YET).
--
-- NSE's list does not name these shares and BSE refuses our server. Yahoo names
-- their splits. Two things are needed, always both:
--   1. Yahoo names the split, with its ratio.
--   2. Our own prices show the same ratio: the last close against the opening
--      price AND the price (or close) of the day. A drop alone is never a split:
--      CUPID fell 1.47 times on 31 December 2026 and was none.
--
-- On time: cron job bse-splits, every minute from 08:45 to 09:29 IST, then every
-- 10 minutes until 16:20. split_watch() calls /api/admin-split-watch only when
-- there is a share to ask about; the handler asks Yahoo for at most 20 shares
-- and hands the answers to admin_splits_answer(). GitHub starts its runs up to
-- 8 hours late, so nothing here waits for one.
--
-- Asked about: shares students hold or have an order for, before and after
-- the open. One that trades near its last close is done for the day. Of the others
-- only those whose closes moved by more than 1.12 times, once a day.
--
-- What is taken goes into share_events with by_hand = true, which means "not out of
-- NSE's list": the site's own list, the owner's page and the rule "NSE names it
-- too, for another day" of 2027-01-02h work for it without a change.
--
-- After 2027-01-02h and after the website with /api/admin-split-watch.
-- Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-06a_bse_splits_by_themselves.undo.sql
begin;
set local lock_timeout = '3s';

create table if not exists public.split_claims (
  symbol     text not null,
  yahoo_day  date not null,
  before     int,
  after      int,
  state      text not null default 'open' check (state in ('open', 'taken', 'known', 'refused')),
  ex_date    date,                     -- the day our own prices show it
  note       text,
  named_at   timestamptz not null default now(),
  decided_at timestamptz,
  primary key (symbol, yahoo_day)
);
comment on table public.split_claims is 'Splits Yahoo names for shares that trade only at BSE. Taken only when our own prices show the same ratio.';
create table if not exists public.split_asks (
  symbol      text primary key,
  asked_at    timestamptz not null,    -- also when Yahoo did not answer
  ok_at       timestamptz,
  price_paise bigint,
  open_paise  bigint,
  price_at    timestamptz
);
comment on table public.split_asks is 'When Yahoo was last asked about the splits of a share, and its price then.';
alter table public.split_claims enable row level security;
alter table public.split_asks enable row level security;
revoke all on table public.split_claims, public.split_asks from public, anon, authenticated;

-- Shares students hold or have an order for, and only BSE has.
create or replace function public._bse_only_in_use() returns setof text
language sql stable security definer set search_path = public, pg_temp as $$
  select u.symbol from (
    select h.symbol from public.holdings h where h.qty > 0 and h.symbol not like 'MF\_%'
    union select l.symbol from public.limit_orders l where l.status = 'pending' and l.symbol not like 'MF\_%') u
   where exists (select 1 from public.bse_eod_prices b where b.symbol = u.symbol and b.trade_date > current_date - 30)
     and not exists (select 1 from public.nse_eod_prices n where n.symbol = u.symbol and n.trade_date > current_date - 30)
$$;

-- The day our own prices show this ratio, at most 5 days from the one Yahoo names,
-- or null. Closer to the ratio than to "no split", for the opening price and the close.
create or replace function public._split_day_in_our_prices(p_symbol text, p_day date, p_factor numeric, p_now timestamptz default now()) returns date
language sql stable security definer set search_path = public, pg_temp as $$
  with today as (select (p_now at time zone 'Asia/Kolkata')::date as d),
  c as (
    select b.trade_date as d, b.open_paise as o, b.close_paise as c from public.bse_eod_prices b
     where b.symbol = p_symbol and b.close_paise > 0 and b.trade_date between p_day - 40 and p_day + 5
    union all
    -- No close of today yet: the price of now, if it is one of today. 09:07 is
    -- the end of the call auction; before that the source still sends the last close.
    select t.d, a.open_paise, a.price_paise from today t join public.split_asks a on a.symbol = p_symbol
     where a.price_paise > 0 and a.price_at >= (t.d + time '09:07') at time zone 'Asia/Kolkata' and a.price_at <= p_now + interval '5 minutes'
       and t.d <= p_day + 5
       and not exists (select 1 from public.bse_eod_prices b where b.symbol = p_symbol and b.trade_date = t.d)
  ), s as (
    select c.*, lag(c.c) over (order by c.d) as was, lag(c.d) over (order by c.d) as was_day from c
  )
  -- No trade between Yahoo's day and ours: then Yahoo's is the day.
  select case when s.was_day < p_day and p_day <= s.d then p_day else s.d end from s
   where s.d >= p_day - 5 and s.was > 0
     and abs(ln(s.was::numeric / s.c / p_factor)) < least(0.22, abs(ln(p_factor)) / 2)
     and (coalesce(s.o, 0) <= 0 or abs(ln(s.was::numeric / s.o / p_factor)) < least(0.22, abs(ln(p_factor)) / 2))
   order by abs(s.d - p_day) limit 1
$$;

-- Which shares to ask Yahoo about now: ["JOJO", ...], most urgent first.
create or replace function public.admin_splits_to_ask(p_limit int default 20, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_today constant date := (p_now at time zone 'Asia/Kolkata')::date;
  v_open constant timestamptz := (v_today + time '09:15') at time zone 'Asia/Kolkata';
  v_out jsonb;
begin
  if extract(isodow from v_today) > 5 or exists (select 1 from public.nse_holidays h where h.day = v_today) then return '[]'::jsonb; end if;
  -- Yahoo refuses or is down: 5 minutes of quiet.
  if (select count(*) filter (where a.ok_at is distinct from a.asked_at) >= greatest(5, count(*) filter (where a.ok_at = a.asked_at))
        from public.split_asks a where a.asked_at > p_now - interval '5 minutes') then return '[]'::jsonb; end if;
  with u as (select x.symbol from public._bse_only_in_use() x(symbol)),
  due as (
    select u.symbol, a.ok_at,
           case when exists (select 1 from public.split_claims k where k.symbol = u.symbol and k.state = 'open' and k.yahoo_day >= v_today - 1)
                then case when p_now >= v_open - interval '8 minutes' or a.ok_at < v_open - interval '45 minutes' then 1 end
                when a.ok_at is null or a.ok_at < v_open - interval '45 minutes' then 2       -- the round before the open
                when p_now < v_open + interval '1 minute' then null
                when a.ok_at < v_open then 2                                                  -- the round after it
                -- Moved like a split, and Yahoo named none yet.
                when a.price_at >= v_open and m.moved and not exists (select 1 from public.share_events e where e.symbol = u.symbol and abs(e.ex_date - v_today) <= 5)
                then case when a.ok_at < p_now - case when p_now < v_open + interval '2 hours' then interval '9 minutes' else interval '55 minutes' end then 1 end
                -- Not traded yet today.
                when coalesce(a.price_at, '-infinity') < v_open and a.ok_at < p_now - interval '55 minutes' then 3
           end as rank
      from u left join public.split_asks a on a.symbol = u.symbol
      left join lateral (
        select abs(ln(b.close_paise::numeric / nullif(a.price_paise, 0))) > 0.12 as moved from public.bse_eod_prices b
         where b.symbol = u.symbol and b.trade_date < v_today and b.close_paise > 0 order by b.trade_date desc limit 1) m on true
     where a.asked_at is null or a.asked_at < p_now - case when a.ok_at = a.asked_at then interval '50 seconds' else interval '5 minutes' end
  )
  select coalesce(jsonb_agg(d.symbol order by d.rank, d.ok_at nulls first, d.symbol), '[]'::jsonb) into v_out
    from (select * from due where rank is not null order by rank, ok_at nulls first, symbol limit greatest(p_limit, 0)) d;
  if p_now < v_open + interval '45 minutes' or jsonb_array_length(v_out) >= p_limit then return v_out; end if;

  -- From 10:00 on, with the places left: the shares nobody holds. A split always shows
  -- in the closes, so only those that moved, once a day each.
  with s as (
    select b.symbol, b.trade_date, b.close_paise as c, lag(b.close_paise) over (partition by b.symbol order by b.trade_date) as was
      from public.bse_eod_prices b where b.trade_date > v_today - 30 and b.close_paise > 0
  ), m as (
    select s.symbol, max(s.trade_date) as d from s where s.was > 0 and abs(ln(s.was::numeric / s.c)) > 0.12 group by s.symbol
  )
  select v_out || coalesce(jsonb_agg(x.symbol), '[]'::jsonb) into v_out from (
    select m.symbol from m left join public.split_asks a on a.symbol = m.symbol
     where (a.asked_at is null or a.asked_at < v_open - interval '45 minutes')
       and not (v_out ? m.symbol)
       and not exists (select 1 from public.nse_eod_prices n where n.symbol = m.symbol and n.trade_date > v_today - 30)
       and not exists (select 1 from public.share_events e where e.symbol = m.symbol and abs(e.ex_date - m.d) <= 5)
     order by m.d desc, m.symbol limit p_limit - jsonb_array_length(v_out)) x;
  return v_out;
end $$;

-- Decides what Yahoo named: into share_events when our own prices show it.
create or replace function public._take_split_claims(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today constant date := (p_now at time zone 'Asia/Kolkata')::date;
  r record; v_f numeric; v_day date; v_taken text[] := '{}'; v_odd text[] := '{}'; v_due boolean := false; v_run jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('share_events'));
  for r in select k.* from public.split_claims k where k.state = 'open' order by k.yahoo_day, k.symbol loop
    if exists (select 1 from public.share_events e where e.symbol = r.symbol and abs(e.ex_date - r.yahoo_day) <= 5) then
      update public.split_claims k set state = 'known', note = 'on file already', decided_at = now() where k.symbol = r.symbol and k.yahoo_day = r.yahoo_day;
      continue;
    elsif exists (select 1 from public.share_events_taken_out t where t.symbol = r.symbol and abs(t.ex_date - r.yahoo_day) <= 5) then
      update public.split_claims k set state = 'refused', note = 'taken out by the owner', decided_at = now() where k.symbol = r.symbol and k.yahoo_day = r.yahoo_day;
      continue;
    elsif exists (select 1 from public.nse_eod_prices n where n.symbol = r.symbol and n.trade_date > v_today - 30) then
      update public.split_claims k set state = 'refused', note = 'NSE has this share, its list counts', decided_at = now() where k.symbol = r.symbol and k.yahoo_day = r.yahoo_day;
      continue;
    end if;
    v_f := round(r.after::numeric / r.before, 6); v_day := null;
    if r.after is not null then v_day := public._split_day_in_our_prices(r.symbol, r.yahoo_day, v_f, p_now); end if;
    if v_day is not null then
      insert into public.share_events (symbol, ex_date, factor, subject, by_hand)
        values (r.symbol, v_day, v_f, format('Yahoo and our own prices: %s become %s', r.before, r.after), true);
      update public.split_claims k set state = 'taken', ex_date = v_day, note = null, decided_at = now() where k.symbol = r.symbol and k.yahoo_day = r.yahoo_day;
      v_taken := v_taken || format('%s %s: %s become %s', r.symbol, v_day, r.before, r.after);
      v_due := v_due or public._share_event_open(v_day) <= p_now + interval '2 minutes';
    elsif r.yahoo_day < v_today - 7 then
      update public.split_claims k set state = 'refused', note = 'our prices never showed it', decided_at = now() where k.symbol = r.symbol and k.yahoo_day = r.yahoo_day;
      if exists (select 1 from public._bse_only_in_use() x(symbol) where x.symbol = r.symbol) then
        v_odd := v_odd || format('%s %s: %s', r.symbol, r.yahoo_day, coalesce(r.before || ' become ' || r.after, r.note));
      end if;
    end if;
  end loop;
  if v_due then v_run := public.admin_run_share_events(); end if;
  if array_length(v_taken, 1) > 0 then
    perform public._ops_notify('split-taken', interval '1 second', 'A split was entered by itself', array_to_string(v_taken, '; '));
  end if;
  if array_length(v_odd, 1) > 0 then
    perform public._ops_notify('split-not-shown', interval '1 second', 'Yahoo names a split our prices do not show', array_to_string(v_odd, '; ') || '. Nothing was changed.');
  end if;
  return jsonb_build_object('ok', true, 'taken', to_jsonb(v_taken), 'not_shown', to_jsonb(v_odd), 'run', v_run);
end $$;

-- p: [{symbol, ok, splits: [[day, before, after, words], ...], price, open, at}, ...]
-- from handlers/admin-split-watch.py; prices in paise, at in ms. before and after
-- are null when the ratio is not one of whole numbers.
create or replace function public.admin_splits_answer(p jsonb, p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.split_asks as a (symbol, asked_at, ok_at, price_paise, open_paise, price_at)
    select distinct on (x->>'symbol') x->>'symbol', p_now, case when (x->>'ok')::boolean then p_now end, (x->>'price')::bigint, (x->>'open')::bigint,
           to_timestamp((x->>'at')::bigint / 1000.0)
      from jsonb_array_elements(p) x where x->>'symbol' <> ''
  on conflict (symbol) do update set asked_at = excluded.asked_at, ok_at = coalesce(excluded.ok_at, a.ok_at),
    price_paise = case when excluded.ok_at is null then a.price_paise else excluded.price_paise end,
    open_paise = case when excluded.ok_at is null then a.open_paise else excluded.open_paise end,
    price_at = case when excluded.ok_at is null then a.price_at else excluded.price_at end;
  insert into public.split_claims as k (symbol, yahoo_day, before, after, note)
    select distinct on (s.symbol, s.day) s.symbol, s.day, case when s.good then s.b end, case when s.good then s.a end,
           case when not s.good then left('odd ratio: ' || coalesce(s.words, '?'), 120) end
      from (select x->>'symbol' as symbol, (y->>0)::date as day, (y->>1)::int as b, (y->>2)::int as a, y->>3 as words,
                   coalesce((y->>1)::int between 1 and 100 and (y->>2)::int between 1 and 100 and (y->>1)::int <> (y->>2)::int, false) as good
              from jsonb_array_elements(p) x cross join lateral jsonb_array_elements(coalesce(nullif(x->'splits', 'null'), '[]')) y
             where (x->>'ok')::boolean) s
     where s.day between (p_now at time zone 'Asia/Kolkata')::date - 30 and (p_now at time zone 'Asia/Kolkata')::date + 60
  -- Yahoo corrects itself: the new ratio is looked at from the start, unless it is in already.
  on conflict (symbol, yahoo_day) do update set before = excluded.before, after = excluded.after, note = excluded.note, state = 'open', decided_at = null
    where k.state in ('open', 'refused') and (k.before, k.after) is distinct from (excluded.before, excluded.after);
  return public._take_split_claims(p_now);
end $$;

-- Takes a wrong one back: shares, average, waiting orders, saved price and graph
-- values. Only for one that is not out of NSE's list. p_dry: show only. A holding
-- that no longer adds up stays as it is and is named.
create or replace function public.admin_undo_share_event(p_symbol text, p_day date, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e public.share_events; r record; h public.holdings; b record; v_traded boolean; v_qty numeric; v_avg bigint;
  v_back int := 0; v_left text[] := '{}';
begin
  perform pg_advisory_xact_lock(hashtext('share_events'));
  select * into e from public.share_events s where s.symbol = p_symbol and s.ex_date = p_day and s.by_hand;
  if not found then return jsonb_build_object('ok', false, 'why', 'No such event, or it is out of NSE''s list.'); end if;
  if exists (select 1 from public.share_events s where s.symbol = p_symbol and s.ex_date > p_day and s.orders_done_at is not null) then
    return jsonb_build_object('ok', false, 'why', 'A later split of this share has been applied. Take that one back first.');
  end if;
  -- First out of the list: the students' own trades are then counted without it.
  delete from public.share_events s where s.symbol = p_symbol and s.ex_date = p_day;
  for r in select a.* from public.holding_adjustments a where a.symbol = p_symbol and a.ex_date = p_day order by a.user_id loop
    perform 1 from public.portfolios p where p.user_id = r.user_id for update;
    select * into h from public.holdings x where x.user_id = r.user_id and x.symbol = p_symbol;
    v_traded := exists (select 1 from public.transactions t where t.user_id = r.user_id and t.symbol = p_symbol and t.created_at >= public._share_event_open(p_day));
    v_qty := coalesce(h.qty, 0) - (r.qty_after - r.qty_before); v_avg := r.avg_before_paise;
    if v_traded then
      select * into b from public._share_book(r.user_id, p_symbol, now());
      v_avg := round(b.avg_paise)::bigint;
      if abs(b.qty - v_qty) > 0.00001 then v_qty := -1; end if;
    end if;
    if v_qty < 0 or (v_qty > 0 and coalesce(v_avg, 0) <= 0) then v_left := v_left || r.user_id::text; continue; end if;
    v_back := v_back + 1;
    if p_dry then continue; end if;
    if v_qty = 0 then
      delete from public.holdings x where x.user_id = r.user_id and x.symbol = p_symbol;
    elsif h.id is null then
      insert into public.holdings (user_id, symbol, qty, avg_cost_paise, first_bought_at)
        select r.user_id, p_symbol, v_qty, v_avg, min(t.created_at) from public.transactions t where t.user_id = r.user_id and t.symbol = p_symbol and t.side = 'BUY';
    else
      update public.holdings x set qty = v_qty, avg_cost_paise = v_avg, updated_at = now() where x.id = h.id;
    end if;
    update public.portfolio_history g set holdings_value_paise = g.holdings_value_paise - (l.detail->>'add_paise')::bigint,
           total_value_paise = g.total_value_paise - (l.detail->>'add_paise')::bigint
      from public.share_event_log l where l.kind = 'history' and l.symbol = p_symbol and l.ex_date = p_day and l.row_id = g.id and g.user_id = r.user_id;
    delete from public.share_event_log l using public.portfolio_history g
     where l.kind = 'history' and l.symbol = p_symbol and l.ex_date = p_day and l.row_id = g.id and g.user_id = r.user_id;
    delete from public.holding_adjustments a where a.user_id = r.user_id and a.symbol = p_symbol and a.ex_date = p_day;
  end loop;
  if p_dry or array_length(v_left, 1) > 0 then
    -- Half an undo would be worse than none: with one that does not add up nothing is changed.
    if not p_dry then raise exception 'Nothing was changed: % holdings do not add up: %', array_length(v_left, 1), array_to_string(v_left, ', '); end if;
    insert into public.share_events select e.*;
    return jsonb_build_object('ok', array_length(v_left, 1) is null, 'dry', true, 'holdings', v_back, 'do_not_add_up', to_jsonb(v_left));
  end if;
  if e.orders_done_at is not null then
    update public.limit_orders o set qty = (l.detail->>'qty')::numeric, limit_price_paise = (l.detail->>'limit_price_paise')::bigint
      from public.share_event_log l where l.kind = 'order' and l.symbol = p_symbol and l.ex_date = p_day and l.row_id = o.id and o.status = 'pending';
    delete from public.share_event_log l where l.kind = 'order' and l.symbol = p_symbol and l.ex_date = p_day;
    update public.quote_cache q
       set price_paise = round(q.price_paise * e.factor), prev_close_paise = round(q.prev_close_paise * e.factor),
           day_high_paise = round(q.day_high_paise * e.factor), day_low_paise = round(q.day_low_paise * e.factor),
           bid_paise = round(q.bid_paise * e.factor), ask_paise = round(q.ask_paise * e.factor)
     where q.symbol = p_symbol and q.ts_ms < (extract(epoch from public._share_event_open(p_day)) * 1000)::bigint;
  end if;
  insert into public.share_events_taken_out (symbol, ex_date) values (p_symbol, p_day) on conflict do nothing;
  update public.split_claims k set state = 'refused', note = 'taken back', decided_at = now() where k.symbol = p_symbol and k.ex_date = p_day;
  return jsonb_build_object('ok', true, 'dry', false, 'holdings', v_back);
end $$;

-- The cron job: calls the website only when there is something to ask.
create or replace function public.split_watch() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today constant date := (now() at time zone 'Asia/Kolkata')::date;
  v_n int; v_all int; v_dark int;
begin
  if exists (select 1 from public.split_claims k where k.state = 'open') then perform public._take_split_claims(); end if;
  v_n := jsonb_array_length(public.admin_splits_to_ask(1));
  if v_n > 0 then
    -- The handler stops asking Yahoo after 5 s: pg_net also carries the order
    -- matcher and the sign-up mails, and waits for the slowest answer.
    perform net.http_post(
      url := 'https://stocksaathi.co.in/api/admin-split-watch',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := '{}'::jsonb, timeout_milliseconds := 12000);
    if (now() at time zone 'Asia/Kolkata')::time >= time '10:30' then
      select count(*), count(*) filter (where a.ok_at is null or a.ok_at < v_today::timestamp at time zone 'Asia/Kolkata') into v_all, v_dark
        from public._bse_only_in_use() x(symbol) left join public.split_asks a on a.symbol = x.symbol;
      if v_dark * 2 > v_all then
        perform public._ops_notify('split-watch', interval '20 hours', 'Splits of BSE shares are not being looked for',
          format('Yahoo gave no answer today for %s of %s shares. Look at /api/admin-split-watch.', v_dark, v_all));
      end if;
    end if;
  end if;
  return jsonb_build_object('ok', true, 'asked', v_n > 0);
end $$;

revoke execute on function public._bse_only_in_use(), public._split_day_in_our_prices(text, date, numeric, timestamptz),
  public.admin_splits_to_ask(int, timestamptz), public._take_split_claims(timestamptz), public.admin_splits_answer(jsonb, timestamptz),
  public.admin_undo_share_event(text, date, boolean), public.split_watch() from public, anon, authenticated;
grant execute on function public.admin_splits_to_ask(int, timestamptz), public.admin_splits_answer(jsonb, timestamptz),
  public.admin_undo_share_event(text, date, boolean), public.split_watch() to service_role;

-- The two that were missed (named by Yahoo, looked up on 30 December 2026). They go
-- in only if our closes show them, like every other one. The next 09:14 run does the rest.
insert into public.share_events (symbol, ex_date, factor, subject, by_hand)
  select x.symbol, public._split_day_in_our_prices(x.symbol, x.day, round(x.after::numeric / x.before, 6)), round(x.after::numeric / x.before, 6),
         format('Yahoo and our own prices: %s become %s', x.before, x.after), true
    from (values ('JOJO', date '2026-12-11', 1, 5), ('INDUSFINL', date '2026-12-01', 9, 14)) x(symbol, day, before, after)
   where public._split_day_in_our_prices(x.symbol, x.day, round(x.after::numeric / x.before, 6)) is not null
     and not exists (select 1 from public.share_events e where e.symbol = x.symbol and abs(e.ex_date - x.day) <= 5)
     and not exists (select 1 from public.share_events_taken_out t where t.symbol = x.symbol and abs(t.ex_date - x.day) <= 5);

-- UTC: 08:45 to 09:29 IST each minute, then 09:30 to 16:20 every 10 minutes.
select cron.schedule('bse-splits', '15-59 3 * * 1-5', $c$set statement_timeout = '20s'; select public.split_watch()$c$);
select cron.schedule('bse-splits-day', '*/10 4-10 * * 1-5', $c$set statement_timeout = '20s'; select public.split_watch()$c$);
commit;
