-- Shares and funds that change their name on the exchange (28 December 2026).
--
-- ICICIPRULI trades as ICICILIFE since 23 October. Holdings, orders and
-- watchlists kept the old name, so their price stood still on the last day of
-- the old one: 11 names, 18 holdings, 3 waiting orders that could never fill.
--
-- scripts/sync_share_events.py posts NSE's own list of changes every day.
-- NSE announces a change days ahead, so it is on file before its day. On that
-- morning, before the market opens (cron symbol-changes, 08:50), it is applied
-- when the old name traded on the last trading day and the new name never did:
-- 22 of 24 changes since October 2026 went exactly like that.
-- Anything else waits for the exchange's prices to prove it: the new name's
-- "previous close" on its first day is the old name's last close, and the old
-- name has not traded since. The morning's changes are held against that in
-- the evening. Everything moved is written down first.
-- The share count, the average cost and cash are not touched.
begin;

create table if not exists public.symbol_changes (
  old_symbol text not null,
  new_symbol text not null,
  changed_on date not null,
  source     text not null default 'nse',
  added_at   timestamptz not null default now(),
  applied_at timestamptz,
  primary key (old_symbol, new_symbol, changed_on),
  check (old_symbol <> new_symbol)
);
create table if not exists public.symbol_change_log (
  id         bigint generated always as identity primary key,
  kind       text not null,
  row_id     text not null,
  user_id    uuid,
  old_symbol text not null,
  new_symbol text not null,
  at         timestamptz not null default now()
);
alter table public.symbol_changes enable row level security;
alter table public.symbol_change_log enable row level security;
revoke all on public.symbol_changes, public.symbol_change_log from anon, authenticated;

create or replace function public.admin_apply_symbol_changes(p_dry boolean default true)
returns table (old_symbol text, new_symbol text, status text, holdings int, trades int, orders int, watched int)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare r record; v_last record; v_first record; v_user uuid; v_morning boolean;
        v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for r in select c.* from public.symbol_changes c where c.applied_at is null
              and c.changed_on <= (now() at time zone 'Asia/Kolkata')::date order by c.changed_on, c.old_symbol loop
    old_symbol := r.old_symbol; new_symbol := r.new_symbol; trades := 0; orders := 0; watched := 0;
    select count(*) into holdings from public.holdings h where h.symbol = r.old_symbol;
    select count(*) into trades from public.transactions t where t.symbol = r.old_symbol;
    select count(*) into orders from public.limit_orders l where l.symbol = r.old_symbol;
    select count(*) into watched from public.watchlist w where w.symbol = r.old_symbol;
    if holdings + trades + orders + watched = 0 then continue; end if;

    select e.trade_date, e.close_paise into v_last from public.nse_eod_prices e
     where e.symbol = r.old_symbol order by e.trade_date desc limit 1;
    select e.trade_date, e.prev_close_paise into v_first from public.nse_eod_prices e
     where e.symbol = r.new_symbol and e.trade_date >= r.changed_on order by e.trade_date limit 1;
    -- The day itself: the new name has no prices yet.
    v_morning := r.source = 'nse' and r.changed_on > v_today - 4
      and not exists (select 1 from public.nse_eod_prices e where e.symbol = r.new_symbol)
      and r.changed_on - v_last.trade_date <= 10
      and v_last.trade_date = (select max(e.trade_date) from public.nse_eod_prices e where e.trade_date < r.changed_on)
      and not exists (select 1 from public.nse_eod_prices e where e.trade_date >= r.changed_on);
    -- 'isin': put in by hand, both names have the same ISIN.
    if r.source <> 'isin' and v_morning is not true and (v_last.trade_date is null or v_first.trade_date is null or v_last.trade_date >= v_first.trade_date
       or v_first.trade_date - v_last.trade_date > 10 or v_last.close_paise is distinct from v_first.prev_close_paise) then
      status := 'not proven by prices'; return next; continue;
    end if;
    if exists (select 1 from public.holdings a join public.holdings b on b.user_id = a.user_id and b.symbol = r.new_symbol
                where a.symbol = r.old_symbol) then
      status := 'held under both names'; return next; continue;
    end if;
    status := 'apply';
    if p_dry then return next; continue; end if;

    -- The lock apply_trade takes, in the same order for everyone.
    for v_user in select distinct x.user_id from (
        select h.user_id from public.holdings h where h.symbol = r.old_symbol
        union select l.user_id from public.limit_orders l where l.symbol = r.old_symbol and l.status = 'pending') x order by 1 loop
      perform 1 from public.portfolios p where p.user_id = v_user for update;
    end loop;

    insert into public.symbol_change_log (kind, row_id, user_id, old_symbol, new_symbol)
      select 'holding', h.id::text, h.user_id, r.old_symbol, r.new_symbol from public.holdings h where h.symbol = r.old_symbol
      union all select 'trade', t.id::text, t.user_id, r.old_symbol, r.new_symbol from public.transactions t where t.symbol = r.old_symbol
      union all select 'order', l.id::text, l.user_id, r.old_symbol, r.new_symbol from public.limit_orders l where l.symbol = r.old_symbol
      union all select 'split', a.id::text, a.user_id, r.old_symbol, r.new_symbol from public.holding_adjustments a where a.symbol = r.old_symbol
      union all select 'watch', w.user_id::text, w.user_id, r.old_symbol, r.new_symbol from public.watchlist w where w.symbol = r.old_symbol
         and not exists (select 1 from public.watchlist z where z.user_id = w.user_id and z.symbol = r.new_symbol);
    -- Splits first, with the note of who already got them: none is applied twice.
    insert into public.share_events (symbol, ex_date, factor, subject, orders_done_at)
      select r.new_symbol, e.ex_date, e.factor, e.subject, e.orders_done_at from public.share_events e where e.symbol = r.old_symbol
      on conflict do nothing;
    update public.holding_adjustments a set symbol = r.new_symbol where a.symbol = r.old_symbol;
    update public.holdings h set symbol = r.new_symbol, updated_at = now() where h.symbol = r.old_symbol;
    update public.transactions t set symbol = r.new_symbol where t.symbol = r.old_symbol;
    update public.limit_orders l set symbol = r.new_symbol where l.symbol = r.old_symbol;
    update public.watchlist w set symbol = r.new_symbol where w.symbol = r.old_symbol
       and not exists (select 1 from public.watchlist z where z.user_id = w.user_id and z.symbol = r.new_symbol);
    -- The last price goes along, so the share keeps its value until the first trade.
    insert into public.quote_cache (symbol, price_paise, prev_close_paise, day_high_paise, day_low_paise, volume, change_pct, ts_ms, source, updated_at, cached_at_ms)
      select r.new_symbol, q.price_paise, q.prev_close_paise, q.day_high_paise, q.day_low_paise, q.volume, q.change_pct, q.ts_ms, q.source, q.updated_at, q.cached_at_ms
        from public.quote_cache q where q.symbol = r.old_symbol
      on conflict do nothing;
    update public.symbol_changes c set applied_at = now()
     where c.old_symbol = r.old_symbol and c.new_symbol = r.new_symbol and c.changed_on = r.changed_on;
    status := 'applied'; return next;
  end loop;
end $$;

-- p: [[old, new, day], ...] from scripts/sync_share_events.py.
create or replace function public.admin_ingest_symbol_changes(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_done text; v_left text; v_wrong text;
begin
  insert into public.symbol_changes (old_symbol, new_symbol, changed_on)
    select upper(trim(x->>0)), upper(trim(x->>1)), (x->>2)::date from jsonb_array_elements(p) x
     where (x->>2)::date between current_date - 200 and current_date + 60
       and trim(x->>0) <> '' and trim(x->>1) <> '' and upper(trim(x->>0)) <> upper(trim(x->>1))
  on conflict do nothing;
  select string_agg(old_symbol || ' > ' || new_symbol, ', ') filter (where status = 'applied'),
         string_agg(old_symbol || ' > ' || new_symbol || ' (' || status || ')', ', ') filter (where status <> 'applied' and holdings + orders > 0)
    into v_done, v_left from public.admin_apply_symbol_changes(false);
  if v_left is not null then
    perform public._ops_notify('symbol-change-open', interval '7 days', 'A held share has a new name and was not moved', v_left);
  end if;
  -- Moved in the morning: does the first day under the new name agree?
  select string_agg(c.old_symbol || ' > ' || c.new_symbol, ', ') into v_wrong
    from public.symbol_changes c
    cross join lateral (select e.close_paise from public.nse_eod_prices e where e.symbol = c.old_symbol order by e.trade_date desc limit 1) o
    cross join lateral (select e.prev_close_paise from public.nse_eod_prices e where e.symbol = c.new_symbol and e.trade_date >= c.changed_on order by e.trade_date limit 1) n
   where c.source = 'nse' and c.applied_at > now() - interval '7 days' and o.close_paise is distinct from n.prev_close_paise;
  if v_wrong is not null then
    perform public._ops_notify('symbol-change-doubt', interval '7 days', 'A share was moved to a new name, but the prices do not follow on', v_wrong);
  end if;
  return jsonb_build_object('ok', true, 'moved', v_done, 'open', v_left, 'doubt', v_wrong);
end $$;

revoke execute on function public.admin_apply_symbol_changes(boolean), public.admin_ingest_symbol_changes(jsonb) from public, anon, authenticated;
grant execute on function public.admin_apply_symbol_changes(boolean), public.admin_ingest_symbol_changes(jsonb) to service_role;

-- What is on file today. The last two are missing in NSE's list; their first
-- day under the new name continues at the last close of the old one.
insert into public.symbol_changes (old_symbol, new_symbol, changed_on, source) values
  ('ICICIPRULI', 'ICICILIFE',  '2026-10-23', 'nse'), ('SETF10GILT', 'SBI10YGILT', '2026-10-30', 'nse'),
  ('SETFNN50',   'SBINEXT50',  '2026-10-30', 'nse'), ('ABCOTS',     'ABCIND',     '2026-11-02', 'nse'),
  ('SHUKRAPHAR', 'SHUKRAMED',  '2026-11-20', 'nse'), ('MAHSCOOTER', 'BAJAJNIV',   '2026-12-08', 'nse'),
  ('MOM100',     'MOMID100',   '2026-12-16', 'nse'), ('MOM50',      'MONIFTY',    '2026-12-16', 'nse'),
  ('TAJGVK',     'KRISHNAGVK', '2026-12-17', 'nse'),
  ('SETFGOLD',   'SBIGOLD',    '2026-10-30', 'prices'), ('SETFNIF50', 'SBINIFTY50', '2026-10-30', 'prices'),
  -- Renamed before our closing prices begin. ISIN of both: INE0OWX01025.
  ('KEL',        'VISDEM',     '2026-08-06', 'isin')
on conflict do nothing;

-- 08:50 in India, before the market opens. The list is on file by then.
select cron.schedule('symbol-changes', '20 3 * * 1-5', $$select public.admin_ingest_symbol_changes('[]'::jsonb)$$);
commit;
-- Then: select * from admin_apply_symbol_changes();  look at it, then (false).
