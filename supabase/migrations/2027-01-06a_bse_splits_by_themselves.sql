-- Splits and bonuses of shares that trade only at BSE, by themselves
-- (1 January 2027, NOT RUN YET).
--
-- NSE's list does not name these shares and BSE refuses our server. Yahoo names
-- their splits. Two things are needed, always both:
--   1. Yahoo names the split, with its ratio and its day.
--   2. Our own prices show the same ratio on that day, or on the first day with a
--      trade after it: the last close before against the opening price AND the price
--      (or close). A drop alone is never a split: CUPID fell 1.47 times on
--      31 December 2026 and was none.
-- A fall on any other day counts for nothing, and before Yahoo's day has traded nothing
-- is decided. It is entered for the day of that first price. When the first day does not show it, or the ratio is odd, nobody gets
-- shares and the owner is told once.
--
-- On time: cron jobs bse-splits and bse-splits-open, every minute from 08:45 to 10:29
-- IST, then bse-splits-day every 10 minutes until 16:20. split_watch() calls
-- /api/admin-split-watch only when there is a share to ask about; the handler asks Yahoo
-- for at most 20 shares and hands the answers to admin_splits_answer(). GitHub starts
-- its runs up to 8 hours late, so nothing here waits for one.
--
-- Asked about: shares students hold or have an order for, before and after
-- the open. One that trades near its last close is done for the day, one that has not
-- traded is asked again every few minutes until 10:30. Of the shares nobody holds only those whose closes moved by more than 1.12 times, once a day.
--
-- What is taken goes into share_events with by_hand = true, which means "not out of
-- NSE's list": the site's own list, the owner's page and the rule "NSE names it
-- too, for another day" of 2027-01-02h work for it without a change.
--
-- The close before a split is divided once for these shares too (_quote_share_event).
--
-- Better after 2027-01-04b: without it 9 shares become 14.000004. It runs without 04b
-- and 04c as well, and before or after them.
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
  ex_date    date,                     -- set when it was taken
  note       text,
  named_at   timestamptz not null default now(),
  decided_at timestamptz,
  told_at    timestamptz,              -- the owner was told that it was not entered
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
   -- A share that rarely trades stays in until its named split is decided.
   where (exists (select 1 from public.bse_eod_prices b where b.symbol = u.symbol and b.trade_date > current_date - 30)
          or exists (select 1 from public.split_claims k where k.symbol = u.symbol and k.state = 'open'))
     and not exists (select 1 from public.nse_eod_prices n where n.symbol = u.symbol and n.trade_date > current_date - 30)
$$;

-- Do our own prices show this ratio on Yahoo's day? Looked at is only the first trading
-- day with a price on or after it, however late that comes. The opening price and the
-- close both have to be nearer to the ratio than to "no split".
--   yes        - they do
--   no         - that day is over and its close does not show it
--   not today  - today is that day, the market is closed and it does not show; the close may still
--   null       - no price yet, or the list of closes of Yahoo's day is missing: wait
-- day: the day looked at.
create or replace function public._split_shown(p_symbol text, p_day date, p_factor numeric, p_now timestamptz default now(), out shown text, out day date)
language sql stable security definer set search_path = public, pg_temp as $$
  with t as (select (p_now at time zone 'Asia/Kolkata')::date as d),
  was as (
    select b.close_paise as c from public.bse_eod_prices b
     where b.symbol = p_symbol and b.close_paise > 0 and b.trade_date between p_day - 40 and p_day - 1 order by b.trade_date desc limit 1
  ), f as (
    select x.* from (
      select b.trade_date as d, b.open_paise as o, b.close_paise as c, true as is_close from public.bse_eod_prices b
       where b.symbol = p_symbol and b.close_paise > 0 and b.trade_date >= p_day
      union all
      -- No close of today yet: the price of now, if it is one of today. 09:07 is
      -- the end of the call auction; before that the source still sends the last close.
      select t.d, a.open_paise, a.price_paise, false from t join public.split_asks a on a.symbol = p_symbol
       where t.d >= p_day and a.price_paise > 0 and a.price_at >= (t.d + time '09:07') at time zone 'Asia/Kolkata' and a.price_at <= p_now + interval '5 minutes') x
     order by x.d, x.is_close desc limit 1
  )
  select case
    -- A trading day from Yahoo's on without any list of closes: the share may have
    -- traded then. Wait for the list, for a week at most.
    when hole.d is not null then case when hole.d < t.d - 7 then 'no' end
    when abs(ln(was.c::numeric / f.c / p_factor)) < least(0.22, abs(ln(p_factor)) / 2)
     and (coalesce(f.o, 0) <= 0 or abs(ln(was.c::numeric / f.o / p_factor)) < least(0.22, abs(ln(p_factor)) / 2)) then 'yes'
    when f.is_close then 'no'
    when p_now >= (t.d + time '15:40') at time zone 'Asia/Kolkata' then 'not today'
  end, f.d from t cross join f left join was on true
   cross join lateral (select min(g::date) as d from generate_series(p_day, f.d - 1, interval '1 day') g
                        where extract(isodow from g) < 6 and not exists (select 1 from public.nse_holidays h where h.day = g::date)
                          and not exists (select 1 from public.bse_eod_prices b where b.trade_date = g::date)) hole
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
           case when exists (select 1 from public.split_claims k where k.symbol = u.symbol and k.state = 'open' and k.after is not null and k.yahoo_day <= v_today)
                then case when p_now >= v_open - interval '8 minutes' or a.ok_at < v_open - interval '45 minutes' then 1 end
                when a.ok_at is null or a.ok_at < v_open - interval '45 minutes' then 2       -- the round before the open
                when p_now < v_open + interval '1 minute' then null
                when a.ok_at < v_open then 2                                                  -- the round after it
                -- Moved like a split or a small bonus (1 for 10 is 9%), and Yahoo named none yet.
                when a.price_at >= v_open and m.moved and not exists (select 1 from public.share_events e where e.symbol = u.symbol and abs(e.ex_date - v_today) <= 5)
                then case when a.ok_at < p_now - case when p_now < v_open + interval '2 hours' then interval '9 minutes' else interval '55 minutes' end then 1 end
                -- Not traded yet today: soon again until 10:30. A first price in the new
                -- size is shown and filled at until the split is known.
                when coalesce(a.price_at, '-infinity') < v_open and a.ok_at < p_now - case when p_now < v_open + interval '75 minutes' then interval '4 minutes' else interval '55 minutes' end then 3
           end as rank
      from u left join public.split_asks a on a.symbol = u.symbol
      left join lateral (
        select abs(ln(b.close_paise::numeric / nullif(a.price_paise, 0))) > 0.04 as moved from public.bse_eod_prices b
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
  r record; v_f numeric; v_shown text; v_day date; v_taken text[] := '{}'; v_odd text[] := '{}'; v_due boolean := false; v_run jsonb;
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
    v_f := round(r.after::numeric / r.before, 6);
    v_shown := null; v_day := null;
    if r.after is not null then select x.shown, x.day into v_shown, v_day from public._split_shown(r.symbol, r.yahoo_day, v_f, p_now) x; end if;
    if v_shown = 'yes' then
      -- It counts from the day of that first price. Until then everybody saw the old one,
      -- so orders, saved prices and graph values of the days before it are of the old
      -- size. Who traded in between had a price we have no close of: then Yahoo's day.
      if exists (select 1 from public.transactions t where t.symbol = r.symbol and t.created_at >= public._share_event_open(r.yahoo_day) and t.created_at < public._share_event_open(v_day)) then v_day := r.yahoo_day; end if;
      if exists (select 1 from public.share_events e where e.symbol = r.symbol and abs(e.ex_date - v_day) <= 5) then
        update public.split_claims k set state = 'known', note = 'on file already', decided_at = now() where k.symbol = r.symbol and k.yahoo_day = r.yahoo_day;
        continue;
      elsif exists (select 1 from public.share_events_taken_out t where t.symbol = r.symbol and abs(t.ex_date - v_day) <= 5) then
        update public.split_claims k set state = 'refused', note = 'taken out by the owner', decided_at = now() where k.symbol = r.symbol and k.yahoo_day = r.yahoo_day;
        continue;
      end if;
      insert into public.share_events (symbol, ex_date, factor, subject, by_hand)
        values (r.symbol, v_day, v_f, format('Yahoo and our own prices: %s become %s', r.before, r.after), true);
      update public.split_claims k set state = 'taken', ex_date = v_day, note = null, decided_at = now() where k.symbol = r.symbol and k.yahoo_day = r.yahoo_day;
      v_taken := v_taken || format('%s %s: %s become %s', r.symbol, v_day, r.before, r.after);
      v_due := v_due or public._share_event_open(v_day) <= p_now + interval '2 minutes';
      continue;
    end if;
    -- An odd ratio is told at once, the others when the day has not shown them.
    if r.told_at is null and (r.after is null or v_shown is not null) and exists (select 1 from public._bse_only_in_use() x(symbol) where x.symbol = r.symbol) then
      update public.split_claims k set told_at = now() where k.symbol = r.symbol and k.yahoo_day = r.yahoo_day;
      v_odd := v_odd || format('%s %s: %s', r.symbol, r.yahoo_day, coalesce(r.before || ' become ' || r.after || ', not in our prices', r.note));
    end if;
    if v_shown = 'no' or (r.after is null and r.yahoo_day < v_today - 7) then
      update public.split_claims k set state = 'refused', note = coalesce(r.note, 'our prices do not show it'), decided_at = now() where k.symbol = r.symbol and k.yahoo_day = r.yahoo_day;
    end if;
  end loop;
  if v_due then v_run := public.admin_run_share_events(); end if;
  if array_length(v_taken, 1) > 0 then
    perform public._ops_notify('split-taken', interval '0 seconds', 'A split was entered by itself', array_to_string(v_taken, '; '));
  end if;
  if array_length(v_odd, 1) > 0 then
    perform public._ops_notify('split-not-shown', interval '0 seconds', 'Yahoo names a split that was not entered',
      array_to_string(v_odd, '; ') || '. Nothing was changed. If the exchange names it too, enter it on your page: Tools, Markets.');
  end if;
  return jsonb_build_object('ok', true, 'taken', to_jsonb(v_taken), 'not_shown', to_jsonb(v_odd), 'run', v_run);
end $$;

-- p: [{symbol, ok, splits: [[day, before, after, words], ...], price, open, at}, ...]
-- from handlers/admin-split-watch.py; prices in paise, at in ms. before and after
-- are null when the ratio is not one of whole numbers.
create or replace function public.admin_splits_answer(p jsonb, p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtext('share_events'));   -- before any row, like _take_split_claims()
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
  on conflict (symbol, yahoo_day) do update set before = excluded.before, after = excluded.after, note = excluded.note, state = 'open', decided_at = null, told_at = null
    where k.state in ('open', 'refused') and (k.before, k.after) is distinct from (excluded.before, excluded.after);
  return public._take_split_claims(p_now);
end $$;

-- Takes a wrong one back: shares, average, waiting orders, saved price and graph
-- values. Only for one that is not out of NSE's list. p_dry: show only. Who sold more
-- than he had without it keeps what he has and is named, in the answer and in a note to
-- the owner; everybody else is put back.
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
  -- Waiting orders before accounts, like everybody since 2027-01-07c.
  if not p_dry then perform 1 from public.limit_orders l where l.status = 'pending' and l.symbol = p_symbol order by l.id for update; end if;
  -- First out of the list: the students' own trades are then counted without it.
  delete from public.share_events s where s.symbol = p_symbol and s.ex_date = p_day;
  for r in select a.* from public.holding_adjustments a where a.symbol = p_symbol and a.ex_date = p_day order by a.user_id loop
    perform 1 from public.portfolios p where p.user_id = r.user_id for update;
    select * into h from public.holdings x where x.user_id = r.user_id and x.symbol = p_symbol;
    -- Started anew since: those shares are gone, there is nothing to take back.
    if (h.id is null or h.first_bought_at >= r.applied_at)
       and not exists (select 1 from public.transactions t where t.user_id = r.user_id and t.symbol = p_symbol and t.created_at < r.applied_at) then continue; end if;
    v_traded := exists (select 1 from public.transactions t where t.user_id = r.user_id and t.symbol = p_symbol and t.created_at >= public._share_event_open(p_day));
    v_qty := coalesce(h.qty, 0) - (r.qty_after - r.qty_before); v_avg := r.avg_before_paise;
    if v_traded then
      select * into b from public._share_book(r.user_id, p_symbol, now());
      v_avg := round(b.avg_paise)::bigint;
      if abs(b.qty - v_qty) > 0.0002 then v_qty := -1; end if;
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
    -- Graph values saved since then have the wrong number of shares in them.
    update public.portfolio_history g set holdings_value_paise = g.holdings_value_paise - c.cut, total_value_paise = g.total_value_paise - c.cut
      from (select x.id, least(round((r.qty_after - r.qty_before) * coalesce(public._share_event_close(p_symbol, p_day, (x.ts at time zone 'Asia/Kolkata')::date),
                     (select q.price_paise from public.quote_cache q where q.symbol = p_symbol)))::bigint, x.holdings_value_paise) as cut
              from public.portfolio_history x where x.user_id = r.user_id and x.ts >= r.applied_at) c
     where g.id = c.id and c.cut is not null;
    delete from public.holding_adjustments a where a.user_id = r.user_id and a.symbol = p_symbol and a.ex_date = p_day;
  end loop;
  if p_dry then
    insert into public.share_events select e.*;
    return jsonb_build_object('ok', true, 'dry', true, 'holdings', v_back, 'do_not_add_up', to_jsonb(v_left));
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
  if array_length(v_left, 1) > 0 then
    perform public._ops_notify('split-undo-left', interval '0 seconds', 'A split was taken back, some holdings need you',
      format('%s %s: %s put back. These have sold shares they got by it and were left as they are: %s', p_symbol, p_day, v_back, array_to_string(v_left, ', ')));
  end if;
  return jsonb_build_object('ok', true, 'dry', false, 'holdings', v_back, 'do_not_add_up', to_jsonb(v_left));
end $$;

-- The close before a split is divided once (2026-12-28j). The server divides it too,
-- and whether it has was looked up in NSE's closes only. Now BSE's count where NSE has none.
create or replace function public._quote_share_event() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_f numeric;
begin
  select e.factor into v_f from public.share_events e
   where e.symbol = new.symbol and e.ex_date = (to_timestamp(new.ts_ms / 1000.0) at time zone 'Asia/Kolkata')::date
     and abs(ln(new.prev_close_paise::numeric / new.price_paise / e.factor)) < 0.22
     -- Divided already? Then it is nearer to the last close divided by the
     -- factor than to that close as it was.
     and not exists (
       select 1 from (
         select n.close_paise / coalesce((select exp(sum(ln(o.factor))) from public.share_events o
                                           where o.symbol = e.symbol and o.ex_date > n.trade_date and o.ex_date < e.ex_date), 1) as was
           from (select 1 as ord, x.trade_date, x.close_paise from public.nse_eod_prices x where x.symbol = e.symbol
                 union all select 2, y.trade_date, y.close_paise from public.bse_eod_prices y where y.symbol = e.symbol) n
          where n.close_paise > 0
            and n.trade_date < e.ex_date and n.trade_date >= e.ex_date - 60
          order by n.ord, n.trade_date desc limit 1) c
        where abs(ln(new.prev_close_paise / c.was * e.factor)) < abs(ln(new.prev_close_paise / c.was)));
  if v_f is not null then
    new.prev_close_paise := round(new.prev_close_paise / v_f);
    new.change_pct := new.price_paise::float8 / new.prev_close_paise - 1;
  end if;
  return new;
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

revoke execute on function public._bse_only_in_use(), public._split_shown(text, date, numeric, timestamptz),
  public.admin_splits_to_ask(int, timestamptz), public._take_split_claims(timestamptz), public.admin_splits_answer(jsonb, timestamptz),
  public.admin_undo_share_event(text, date, boolean), public.split_watch(), public._quote_share_event() from public, anon, authenticated;
grant execute on function public.admin_splits_to_ask(int, timestamptz), public.admin_splits_answer(jsonb, timestamptz),
  public.admin_undo_share_event(text, date, boolean), public.split_watch() to service_role;

-- The two that were missed (named by Yahoo, looked up on 30 December 2026). They go
-- in only if our closes show them, like every other one. The next 09:14 run does the rest.
insert into public.share_events (symbol, ex_date, factor, subject, by_hand)
  select x.symbol, x.day, round(x.after::numeric / x.before, 6),
         format('Yahoo and our own prices: %s become %s', x.before, x.after), true
    from (values ('JOJO', date '2026-12-11', 1, 5), ('INDUSFINL', date '2026-12-01', 9, 14)) x(symbol, day, before, after)
   where (public._split_shown(x.symbol, x.day, round(x.after::numeric / x.before, 6))).shown = 'yes'
     and not exists (select 1 from public.share_events e where e.symbol = x.symbol and abs(e.ex_date - x.day) <= 5)
     and not exists (select 1 from public.share_events_taken_out t where t.symbol = x.symbol and abs(t.ex_date - x.day) <= 5);

-- UTC: 08:45 to 10:29 IST each minute, then 10:30 to 16:20 every 10 minutes.
select cron.schedule('bse-splits', '15-59 3 * * 1-5', $c$set statement_timeout = '20s'; select public.split_watch()$c$);
select cron.schedule('bse-splits-open', '* 4 * * 1-5', $c$set statement_timeout = '20s'; select public.split_watch()$c$);
select cron.schedule('bse-splits-day', '*/10 5-10 * * 1-5', $c$set statement_timeout = '20s'; select public.split_watch()$c$);
commit;
