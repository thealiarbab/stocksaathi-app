-- Unit splits of ETFs, also in the fund list, and splits the owner enters
-- himself (28 December 2026, NOT RUN YET).
--
-- 1. An ETF stands on the site twice: as a share (GOLDADD) and in the fund list
--    (MF_151737). scripts/sync_share_events.py now reads NSE's list of unit splits
--    and stores each one for both names. Units, average and waiting orders were
--    changed by name already; new here is the NAV: until the evening of the day
--    the newest NAV is of the old unit. It is divided when the event is applied, and
--    again when the list of NAVs brings the same old one.
-- 2. A share that trades only at BSE: BSE refuses our server, so the owner enters
--    symbol, ratio and day on his page (Tools, Markets). admin_share_event_by_hand()
--    takes it only when the closes of a day that has passed say the same. When NSE
--    names the same event later, for another day, it still counts once.
-- 3. Two runs at the same time (the daily job and the owner's button) wait for each
--    other, so no price and no NAV is divided twice.
--
-- After 2026-12-24b. Before the website: the website asks for the new function.
-- Old pages see no change. Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-02h_splits_of_funds_and_by_hand.undo.sql
begin;
set local lock_timeout = '3s';
alter table public.share_events add column if not exists by_hand boolean not null default false;
create table if not exists public.share_events_taken_out (
  symbol text not null, ex_date date not null, at timestamptz not null default now(), primary key (symbol, ex_date));
comment on table public.share_events_taken_out is 'Splits the owner had entered and taken out again, so that the site list drops them too.';
alter table public.share_events_taken_out enable row level security;
revoke all on table public.share_events_taken_out from public, anon, authenticated;

-- Only before insert: the list comes in as insert ... on conflict do update, and
-- that update already has the divided value. A second trigger would divide it twice.
create or replace function public._nav_in_todays_units() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_f numeric;
begin
  select round(exp(sum(ln(e.factor::float8)))::numeric, 6) into v_f from public.share_events e
   where e.symbol = new.symbol and e.ex_date > new.nav_date and e.orders_done_at is not null;
  if v_f is not null then new.nav := new.nav / v_f; end if;
  return new;
end $$;
create or replace trigger trg_nav_in_todays_units before insert on public.mf_master
  for each row when (new.nav > 0) execute function public._nav_in_todays_units();
revoke execute on function public._nav_in_todays_units() from public, anon, authenticated;

do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_apply_share_events(boolean)'::regprocedure), E'\r', '');
  v_old1 constant text := replace($t$begin
  for r in
    select e.symbol, e.ex_date, e.factor, u.user_id
$t$, E'\r', ''); v_new1 constant text := replace($t$begin
  if not p_dry then perform pg_advisory_xact_lock(hashtext('share_events')); end if;   -- one run at a time
  for r in
    select e.symbol, e.ex_date, e.factor, u.user_id
$t$, E'\r', '');
  v_old constant text := replace($t$    update public.share_events e set orders_done_at = now() where e.symbol = r.symbol and e.ex_date = r.ex_date;
$t$, E'\r', ''); v_new constant text := replace($t$    -- An ETF in the fund list: the NAVs of days before the event, in the new size.
    if left(r.symbol, 3) = 'MF_' then
      if to_regclass('public.mf_order_navs') is not null then
        execute 'update public.mf_order_navs set nav = nav / $1 where symbol = $2 and nav_date < $3' using r.factor, r.symbol, r.ex_date;
      end if;
      update public.mf_master m set nav = m.nav / r.factor where m.symbol = r.symbol and m.nav_date < r.ex_date;
    end if;
    update public.share_events e set orders_done_at = now() where e.symbol = r.symbol and e.ex_date = r.ex_date;
$t$, E'\r', '');
begin
  if position('mf_order_navs' in v_def) > 0 then return; end if;   -- done already
  if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) or (length(v_def) - length(replace(v_def, v_old1, ''))) <> length(v_old1) then
    raise exception 'STOP: the text of admin_apply_share_events is not the one expected. Nothing was changed.';
  end if;
  execute replace(replace(v_def, v_old1, v_new1), v_old, v_new);
end $mig$;

-- p: [[symbol, ex_date, factor, subject], ...] from scripts/sync_share_events.py.
-- A ratio that already reached a student's holding is never changed.
create or replace function public.admin_ingest_share_events(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int;
begin
  perform pg_advisory_xact_lock(hashtext('share_events'));
  -- The owner had entered the same event for a day close by. As long as it has
  -- reached nobody the exchange's day takes its place, afterwards his stays. The
  -- other one goes out of the site's list too.
  with own as (
    select distinct e.symbol, e.ex_date as own_day, (x->>1)::date as nse_day,
           e.orders_done_at is not null or exists (select 1 from public.holding_adjustments a where a.symbol = e.symbol and a.ex_date = e.ex_date) as used
      from jsonb_array_elements(p) x join public.share_events e on e.by_hand and e.symbol = upper(trim(x->>0))
       and e.ex_date <> (x->>1)::date and abs(e.ex_date - (x->>1)::date) <= 5
  ), dropped as (
    delete from public.share_events e using own where e.symbol = own.symbol and e.ex_date = own.own_day and e.by_hand and not own.used
  )
  insert into public.share_events_taken_out (symbol, ex_date)
    select symbol, case when used then nse_day else own_day end from own on conflict do nothing;
  insert into public.share_events as e (symbol, ex_date, factor, subject)
    select upper(trim(x->>0)), (x->>1)::date, (x->>2)::numeric, left(x->>3, 300)
      from jsonb_array_elements(p) x
     where (x->>1)::date between current_date - 15 and current_date + 60
       and (x->>2)::numeric > 0 and (x->>2)::numeric <= 100 and (x->>2)::numeric <> 1
       and not exists (select 1 from public.share_events h where h.by_hand and h.symbol = upper(trim(x->>0))
                        and h.ex_date <> (x->>1)::date and abs(h.ex_date - (x->>1)::date) <= 5)
  on conflict (symbol, ex_date) do update set factor = excluded.factor, subject = excluded.subject
    where e.factor <> excluded.factor
      and not exists (select 1 from public.holding_adjustments a where a.symbol = e.symbol and a.ex_date = e.ex_date);
  get diagnostics v_n = row_count;
  -- What the owner entered himself, for the site's own list (js/data/shareEvents.js).
  return public.admin_run_share_events() || jsonb_build_object('new_events', v_n,
    'by_hand', (select coalesce(jsonb_agg(jsonb_build_array(e.symbol, e.ex_date, e.factor) order by e.symbol, e.ex_date), '[]'::jsonb)
                  from public.share_events e where e.by_hand and e.ex_date > current_date - 60),
    'taken_out', (select coalesce(jsonb_agg(jsonb_build_array(t.symbol, t.ex_date) order by t.symbol, t.ex_date), '[]'::jsonb)
                    from public.share_events_taken_out t where t.ex_date > current_date - 60
                     and not exists (select 1 from public.share_events e where e.symbol = t.symbol and e.ex_date = t.ex_date)));
end $$;

-- p null: the list only. {symbol, day, before, after}: enter or correct.
-- {symbol, day, remove: true}: take out what has reached no holding yet.
create or replace function public.admin_share_event_by_hand(p jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today constant date := (now() at time zone 'Asia/Kolkata')::date;
  v_sym text := upper(trim(coalesce(p->>'symbol', ''))); v_day date; v_before numeric; v_after numeric; v_f numeric;
  v_why text; v_was numeric; v_is numeric; v_done jsonb;
begin
  if p is not null then
    perform pg_advisory_xact_lock(hashtext('share_events'));
    begin
      v_day := (p->>'day')::date; v_before := (p->>'before')::numeric; v_after := (p->>'after')::numeric;
    exception when others then v_why := 'The day or the ratio cannot be read.';
    end;
    if v_why is null and (v_sym = '' or v_day is null) then v_why := 'Symbol and day are needed.'; end if;
    if v_why is null and coalesce((p->>'remove')::boolean, false) then
      delete from public.share_events e where e.symbol = v_sym and e.ex_date = v_day and e.by_hand and e.orders_done_at is null
         and not exists (select 1 from public.holding_adjustments a where a.symbol = e.symbol and a.ex_date = e.ex_date);
      if found then insert into public.share_events_taken_out (symbol, ex_date) values (v_sym, v_day) on conflict do nothing;
      else v_why := 'It has reached holdings or orders already, or it is not one of yours.'; end if;
    elsif v_why is null then
      v_f := round(v_after / nullif(v_before, 0), 6);
      if v_before is null or v_after is null or v_before < 1 or v_after < 1 or v_before <> trunc(v_before) or v_after <> trunc(v_after)
         or v_f = 1 or v_f < 0.01 or v_f > 100 then
        v_why := 'The ratio needs two whole numbers, for example 1 share becomes 10.';
      elsif v_day < v_today - 15 or v_day > v_today + 60 then
        v_why := 'The day has to lie between 15 days ago and 60 days from now.';
      elsif not exists (select 1 from public.bse_eod_prices b where b.symbol = v_sym and b.trade_date > v_today - 30)
        and not exists (select 1 from public.nse_eod_prices n where n.symbol = v_sym and n.trade_date > v_today - 30) then
        v_why := format('No closing price of %s in the last 30 days. Is the symbol right?', v_sym);
      elsif exists (select 1 from public.share_events e where e.symbol = v_sym and abs(e.ex_date - v_day) <= 5 and not (e.by_hand and e.ex_date = v_day)) then
        v_why := format('%s already has a split or a bonus around that day.', v_sym);
      elsif exists (select 1 from public.share_events e where e.symbol = v_sym and e.ex_date = v_day and e.factor <> v_f
                     and (e.orders_done_at is not null or exists (select 1 from public.holding_adjustments a where a.symbol = v_sym and a.ex_date = v_day))) then
        v_why := 'It has reached holdings or orders already.';
      else
        with c as (select trade_date, close_paise from public.nse_eod_prices where symbol = v_sym and close_paise > 0
                   union all select b.trade_date, b.close_paise from public.bse_eod_prices b where b.symbol = v_sym and b.close_paise > 0
                     and not exists (select 1 from public.nse_eod_prices n where n.symbol = v_sym))
        select (select close_paise from c where trade_date < v_day order by trade_date desc limit 1),
               (select close_paise from c where trade_date >= v_day order by trade_date limit 1) into v_was, v_is;
        if v_was > 0 and v_is > 0 and abs(ln(v_was / v_is / v_f)) >= 0.22 then
          v_why := format('The closes do not say that: %s before the day and %s on it.', to_char(v_was / 100, 'FM999999990.00'), to_char(v_is / 100, 'FM999999990.00'));
        end if;
      end if;
      if v_why is null then
        insert into public.share_events as e (symbol, ex_date, factor, subject, by_hand)
          values (v_sym, v_day, v_f, format('Entered by hand: %s become %s', v_before, v_after), true)
          on conflict (symbol, ex_date) do update set factor = excluded.factor, subject = excluded.subject;
        delete from public.share_events_taken_out t where t.symbol = v_sym and t.ex_date = v_day;
        if public._share_event_open(v_day) <= now() + interval '2 minutes' then v_done := public.admin_run_share_events(); end if;
      end if;
    end if;
  end if;
  return jsonb_build_object('ok', v_why is null, 'why', v_why, 'run', v_done,
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('symbol', e.symbol, 'day', e.ex_date, 'subject', e.subject, 'done', e.orders_done_at is not null,
               'holdings', (select count(*) from public.holding_adjustments a where a.symbol = e.symbol and a.ex_date = e.ex_date)) order by e.ex_date desc, e.symbol), '[]'::jsonb)
               from public.share_events e where e.by_hand),
    'gaps', (select coalesce(jsonb_agg(jsonb_build_object('symbol', g.symbol, 'day', g.day, 'times', g.ratio) order by g.day desc, g.symbol), '[]'::jsonb)
               from public.admin_share_event_gaps(15) g));
end $$;
revoke execute on function public.admin_share_event_by_hand(jsonb), public.admin_ingest_share_events(jsonb) from public, anon, authenticated;
grant execute on function public.admin_share_event_by_hand(jsonb), public.admin_ingest_share_events(jsonb) to service_role;
commit;
