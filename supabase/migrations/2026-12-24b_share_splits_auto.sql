-- Share splits and bonus issues by themselves, from now on.
--   scripts/sync_share_events.py reads NSE's list every day and posts it to
--   /api/admin-ingest-eod, which calls admin_ingest_share_events().
--   cron job share-events applies the day's events at 09:14 IST.
-- Also new: a student who traded after the event, and the saved graph values
-- of the days before a correction.

alter table public.share_events add column if not exists orders_done_at timestamptz;

create table if not exists public.share_event_log (
  id       bigint generated always as identity primary key,
  kind     text not null check (kind in ('order','history')),
  row_id   uuid not null,
  symbol   text not null,
  ex_date  date not null,
  detail   jsonb not null,
  at       timestamptz not null default now(),
  unique (kind, row_id, symbol, ex_date)
);
alter table public.share_event_log enable row level security;
revoke all on public.share_event_log from anon, authenticated;

-- When an event starts to count: the market open of its day.
create or replace function public._share_event_open(p_day date) returns timestamptz
language sql immutable set search_path = public, pg_temp as $$
  select (p_day + time '09:15') at time zone 'Asia/Kolkata'
$$;

-- Shares and average cost from a student's own trades up to a moment, with
-- every event placed at its own open.
create or replace function public._share_book(p_user uuid, p_symbol text, p_until timestamptz,
                                              out qty numeric, out avg_paise numeric)
language plpgsql stable set search_path = public, pg_temp as $$
declare r record;
begin
  qty := 0; avg_paise := 0;
  for r in
    select t.created_at as at, 1 as ord, t.side, t.qty as q, t.price_paise::numeric as px
      from public.transactions t
     where t.user_id = p_user and t.symbol = p_symbol and t.created_at < p_until
    union all
    select public._share_event_open(e.ex_date), 0, 'EVENT', e.factor, 0
      from public.share_events e
     where e.symbol = p_symbol and public._share_event_open(e.ex_date) < p_until
     order by 1, 2
  loop
    if r.side = 'EVENT' then
      qty := qty * r.q; avg_paise := avg_paise / r.q;
    elsif r.side = 'BUY' then
      avg_paise := (avg_paise * qty + r.px * r.q) / (qty + r.q); qty := qty + r.q;
    else
      qty := greatest(qty - r.q, 0);
      if qty = 0 then avg_paise := 0; end if;
    end if;
  end loop;
end $$;

-- The close at the new share size to value a day with: that day's own, else
-- the nearest one on or after the event.
create or replace function public._share_event_close(p_symbol text, p_ex date, p_day date) returns bigint
language sql stable set search_path = public, pg_temp as $$
  select z.close_paise from (
    select trade_date, close_paise from public.nse_eod_prices where symbol = p_symbol and close_paise > 0 and trade_date >= p_ex
    union all
    select trade_date, close_paise from public.bse_eod_prices where symbol = p_symbol and close_paise > 0 and trade_date >= p_ex
  ) z
  order by (z.trade_date > p_day), abs(z.trade_date - p_day) limit 1
$$;

create or replace function public.admin_apply_share_events(p_dry boolean default true)
returns table (symbol text, ex_date date, factor numeric, qty_before numeric, qty_after numeric,
               avg_before_paise bigint, avg_after_paise bigint, status text)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  c_from constant timestamptz := now() + interval '2 minutes';   -- the 09:14 run
  r record; o record;
  v_qty numeric; v_avg bigint; v_hid uuid; v_open timestamptz; v_before timestamptz;
  v_new_qty numeric; v_new_avg bigint; v_status text;
  v_pre numeric; v_pre_avg numeric; v_book numeric; v_book_avg numeric; v_traded boolean;
begin
  for r in
    select e.symbol, e.ex_date, e.factor, u.user_id
      from public.share_events e
      join lateral (
        select h.user_id from public.holdings h
         where h.symbol = e.symbol and h.qty > 0 and h.first_bought_at < public._share_event_open(e.ex_date)
        union
        select t.user_id from public.transactions t
         where t.symbol = e.symbol
         group by t.user_id
        having bool_or(t.created_at >= public._share_event_open(e.ex_date))
           and sum(case when t.side = 'BUY' then t.qty else -t.qty end)
               filter (where t.created_at < public._share_event_open(e.ex_date)) > 0
      ) u on true
     where public._share_event_open(e.ex_date) <= c_from
       and not exists (select 1 from public.holding_adjustments a
                        where a.user_id = u.user_id and a.symbol = e.symbol and a.ex_date = e.ex_date)
     order by e.ex_date, e.symbol, u.user_id
  loop
    v_open := public._share_event_open(r.ex_date);
    if not p_dry then
      -- same lock order as apply_trade, so a trade cannot run in between
      perform 1 from public.portfolios p where p.user_id = r.user_id for update;
    end if;
    v_hid := null; v_qty := 0; v_avg := 0;
    select h.id, h.qty, h.avg_cost_paise into v_hid, v_qty, v_avg
      from public.holdings h where h.user_id = r.user_id and h.symbol = r.symbol;
    v_qty := coalesce(v_qty, 0); v_avg := coalesce(v_avg, 0);
    v_traded := exists (select 1 from public.transactions t
                         where t.user_id = r.user_id and t.symbol = r.symbol and t.created_at >= v_open);

    if not v_traded then
      if v_qty <= 0 then continue; end if;
      v_new_qty := round(v_qty * r.factor, 6);
      v_new_avg := round(v_avg / r.factor)::bigint;
      v_status := case when v_new_qty >= 1000000000 or v_avg <= 0 then 'skipped: odd holding' else 'apply' end;
    else
      -- Traded since: replay the student's own trades with the event in its
      -- place. Only when the shares they are short of come to exactly that.
      select b.qty, b.avg_paise into v_pre, v_pre_avg from public._share_book(r.user_id, r.symbol, v_open) b;
      select b.qty, b.avg_paise into v_book, v_book_avg from public._share_book(r.user_id, r.symbol, now()) b;
      if v_pre <= 0 then continue; end if;
      v_new_qty := round(v_qty + v_pre * (r.factor - 1), 6);
      v_new_avg := round(v_book_avg)::bigint;
      if v_avg = 0 then v_avg := round(v_pre_avg)::bigint; end if;   -- sold out: the log keeps the old average
      v_status := case when abs(v_new_qty - v_book) > 0.00001 then 'skipped: trades do not add up'
                       when v_new_qty <= 0 or v_new_qty >= 1000000000 or v_new_avg <= 0 then 'skipped: odd holding'
                       else 'apply, traded since' end;
    end if;

    if left(v_status, 5) = 'apply' and not p_dry then
      if v_hid is null then
        insert into public.holdings (user_id, symbol, qty, avg_cost_paise, first_bought_at)
          select r.user_id, r.symbol, v_new_qty, v_new_avg, min(t.created_at) from public.transactions t
           where t.user_id = r.user_id and t.symbol = r.symbol and t.side = 'BUY'
          returning id into v_hid;
      else
        update public.holdings h set qty = v_new_qty, avg_cost_paise = v_new_avg, updated_at = now() where h.id = v_hid;
      end if;
      insert into public.holding_adjustments
        (holding_id, user_id, symbol, ex_date, factor, qty_before, qty_after, avg_before_paise, avg_after_paise)
        values (v_hid, r.user_id, r.symbol, r.ex_date, r.factor, v_qty, v_new_qty, v_avg, v_new_avg);
      v_status := replace(v_status, 'apply', 'applied');
    end if;
    symbol := r.symbol; ex_date := r.ex_date; factor := r.factor; qty_before := v_qty;
    qty_after := v_new_qty; avg_before_paise := v_avg; avg_after_paise := v_new_avg; status := v_status;
    return next;
  end loop;

  if p_dry then return; end if;

  -- Orders placed before the event: the same money, in the new share size.
  for r in select e.* from public.share_events e
            where e.orders_done_at is null and public._share_event_open(e.ex_date) <= c_from loop
    v_open := public._share_event_open(r.ex_date);
    for o in select * from public.limit_orders l
              where l.symbol = r.symbol and l.status = 'pending' and l.created_at < v_open for update loop
      begin
        update public.limit_orders l
           set qty = round(o.qty * r.factor, 6), limit_price_paise = greatest(round(o.limit_price_paise / r.factor), 1)::bigint
         where l.id = o.id;
        insert into public.share_event_log (kind, row_id, symbol, ex_date, detail)
          values ('order', o.id, r.symbol, r.ex_date, jsonb_build_object('qty', o.qty, 'limit_price_paise', o.limit_price_paise));
      exception when others then
        raise warning 'share event %: order % left as it is: %', r.symbol, o.id, sqlerrm;
      end;
    end loop;
    -- The last price from before the event, until the first trade of the day.
    update public.quote_cache q
       set price_paise = round(q.price_paise / r.factor), prev_close_paise = round(q.prev_close_paise / r.factor),
           day_high_paise = round(q.day_high_paise / r.factor), day_low_paise = round(q.day_low_paise / r.factor),
           bid_paise = round(q.bid_paise / r.factor), ask_paise = round(q.ask_paise / r.factor)
     where q.symbol = r.symbol and q.ts_ms < (extract(epoch from v_open) * 1000)::bigint;
    update public.share_events e set orders_done_at = now() where e.symbol = r.symbol and e.ex_date = r.ex_date;
  end loop;
end $$;

-- Saved graph values between the event and the correction: the shares the
-- student was short of, at that day's close. Each saved value once.
create or replace function public.admin_fix_share_event_history(p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int; v_users int; v_sum numeric;
begin
  with short as (
    select h.id, a.symbol, a.ex_date, h.user_id,
           round((a.qty_after - a.qty_before)
                 * public._share_event_close(a.symbol, a.ex_date, (h.ts at time zone 'Asia/Kolkata')::date))::bigint as add_paise
      from public.holding_adjustments a
      join public.portfolio_history h
        on h.user_id = a.user_id and h.ts >= public._share_event_open(a.ex_date) and h.ts < a.applied_at
     where not exists (select 1 from public.share_event_log l
                        where l.kind = 'history' and l.row_id = h.id and l.symbol = a.symbol and l.ex_date = a.ex_date)
  ), todo as (select * from short where add_paise <> 0),
  logged as (
    insert into public.share_event_log (kind, row_id, symbol, ex_date, detail)
      select 'history', id, symbol, ex_date, jsonb_build_object('add_paise', add_paise) from todo where not p_dry
    returning row_id
  ), fixed as (
    update public.portfolio_history h
       set holdings_value_paise = h.holdings_value_paise + t.add_paise, total_value_paise = h.total_value_paise + t.add_paise
      from (select id, sum(add_paise)::bigint as add_paise from todo where not p_dry group by id) t where t.id = h.id
    returning h.id
  )
  select count(*), count(distinct user_id), coalesce(sum(add_paise), 0) into v_n, v_users, v_sum from todo;
  return jsonb_build_object('rows', v_n, 'students', v_users, 'added_paise', v_sum, 'dry', p_dry);
end $$;

-- Held shares whose close moved like a split or a bonus with no event on file:
-- one listed only on BSE, or wording the reader could not turn into a ratio.
create or replace function public.admin_share_event_gaps(p_days int default 7)
returns table (symbol text, day date, ratio numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  with c as (
    select symbol, trade_date, close_paise from public.nse_eod_prices where trade_date > current_date - (p_days + 7) and close_paise > 0
    union all
    select b.symbol, b.trade_date, b.close_paise from public.bse_eod_prices b
     where b.trade_date > current_date - (p_days + 7) and b.close_paise > 0
       and not exists (select 1 from public.nse_eod_prices n where n.symbol = b.symbol)
  ), s as (
    select c.*, lag(close_paise) over (partition by symbol order by trade_date) as p from c
  )
  select s.symbol, s.trade_date, round(s.p::numeric / s.close_paise, 2) from s
   where s.trade_date > current_date - p_days
     and (s.p::numeric / s.close_paise > 1.3 or s.close_paise::numeric / s.p > 1.7)
     and exists (select 1 from public.holdings h where h.symbol = s.symbol and h.qty > 0
                  and h.first_bought_at < public._share_event_open(s.trade_date))
     and not exists (select 1 from public.share_events e where e.symbol = s.symbol and abs(e.ex_date - s.trade_date) <= 5)
$$;

-- The 09:14 run, and the one after each daily import: apply, mend the graphs,
-- and tell the owner about anything that needs a person.
create or replace function public.admin_run_share_events() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_done int; v_skip text; v_gaps text; v_hist jsonb;
begin
  select count(*) filter (where status like 'applied%'),
         string_agg(distinct symbol || ' ' || ex_date || ' (' || replace(status, 'skipped: ', '') || ')', ', ')
           filter (where status like 'skipped%' and qty_before < 1000000000)
    into v_done, v_skip from public.admin_apply_share_events(false);
  v_hist := public.admin_fix_share_event_history(false);
  select string_agg(symbol || ' ' || day || ' (' || ratio || ' times)', ', ') into v_gaps from public.admin_share_event_gaps();
  if v_skip is not null then
    perform public._ops_notify('share-event-skipped', interval '20 hours', 'A split was not applied to a holding', v_skip);
  end if;
  if v_gaps is not null then
    perform public._ops_notify('share-event-gap', interval '20 hours', 'A held share moved like a split, with none on file', v_gaps);
  end if;
  return jsonb_build_object('ok', true, 'applied', v_done, 'skipped', v_skip, 'gaps', v_gaps, 'history', v_hist);
end $$;

-- p: [[symbol, ex_date, factor, subject], ...] from scripts/sync_share_events.py.
-- A ratio that already reached a student's holding is never changed.
create or replace function public.admin_ingest_share_events(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int;
begin
  insert into public.share_events as e (symbol, ex_date, factor, subject)
    select upper(trim(x->>0)), (x->>1)::date, (x->>2)::numeric, left(x->>3, 300)
      from jsonb_array_elements(p) x
     where (x->>1)::date between current_date - 15 and current_date + 60
       and (x->>2)::numeric > 0 and (x->>2)::numeric <= 100 and (x->>2)::numeric <> 1
  on conflict (symbol, ex_date) do update set factor = excluded.factor, subject = excluded.subject
    where e.factor <> excluded.factor
      and not exists (select 1 from public.holding_adjustments a where a.symbol = e.symbol and a.ex_date = e.ex_date);
  get diagnostics v_n = row_count;
  return public.admin_run_share_events() || jsonb_build_object('new_events', v_n);
end $$;

-- Yesterday's close at today's share size, on the day of the event, for
-- everything that reads quote_cache (daily summary, movers, Saathi).
create or replace function public._quote_share_event() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_f numeric;
begin
  select e.factor into v_f from public.share_events e
   where e.symbol = new.symbol and e.ex_date = (to_timestamp(new.ts_ms / 1000.0) at time zone 'Asia/Kolkata')::date
     and abs(ln(new.prev_close_paise::numeric / new.price_paise / e.factor)) < 0.22;
  if v_f is not null then
    new.prev_close_paise := round(new.prev_close_paise / v_f);
    new.change_pct := new.price_paise::float8 / new.prev_close_paise - 1;
  end if;
  return new;
end $$;

create or replace trigger quote_share_event before insert or update on public.quote_cache
  for each row when (new.price_paise > 0 and (new.prev_close_paise > new.price_paise * 1.15 or new.prev_close_paise < new.price_paise * 0.85)
                     and new.prev_close_paise > 0)
  execute function public._quote_share_event();

revoke execute on function public._share_event_open(date), public._share_book(uuid, text, timestamptz),
  public._share_event_close(text, date, date), public.admin_apply_share_events(boolean),
  public.admin_fix_share_event_history(boolean), public.admin_share_event_gaps(int), public.admin_run_share_events(),
  public.admin_ingest_share_events(jsonb), public._quote_share_event() from public, anon, authenticated;
grant execute on function public.admin_apply_share_events(boolean), public.admin_fix_share_event_history(boolean),
  public.admin_share_event_gaps(int), public.admin_run_share_events(), public.admin_ingest_share_events(jsonb) to service_role;

-- The seven events of the first migration: their old orders stay as they are.
update public.share_events set orders_done_at = now() where orders_done_at is null and ex_date <= '2026-12-24';

-- 09:14 IST on trading days. A day the job missed is made up by the next run.
select cron.schedule('share-events', '44 3 * * 1-5', 'select public.admin_run_share_events()');
