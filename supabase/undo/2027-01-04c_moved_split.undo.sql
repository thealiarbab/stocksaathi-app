-- Undo of 2027-01-04c_moved_split.sql. The website first: its reader sends the days of
-- the list, and the function before cannot read them. The two columns stay: they say
-- who got a split before its day was moved.
--
-- It stops while there is a split with another day that students got on the old one:
-- the text before would give it to them a second time.
begin;
set local lock_timeout = '3s';
do $stop$
declare v_who text;
begin
  select string_agg(distinct e.symbol || ' ' || e.ex_date, ', ') into v_who
    from public.share_events e join public.holding_adjustments a on a.symbol = e.symbol and a.ex_date = any(e.moved_from)
   where not exists (select 1 from public.holding_adjustments b where b.user_id = a.user_id and b.symbol = e.symbol and b.ex_date = e.ex_date);
  if v_who is not null then
    raise exception 'STOP: students got % before its day was moved and would get it again. Nothing was changed.', v_who;
  end if;
end $stop$;

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public.admin_apply_share_events(boolean)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$a.symbol = e.symbol and (a.ex_date = e.ex_date
                          or (a.ex_date = any(e.moved_from) and not exists (select 1 from public.holdings n
                                where n.user_id = a.user_id and n.symbol = a.symbol and n.first_bought_at > a.applied_at))))
$a$,
     $a$a.symbol = e.symbol and a.ex_date = e.ex_date)
$a$],
    [$a$  loop
    if exists (select 1 from public.holding_adjustments a where a.user_id = r.user_id and a.symbol = r.symbol and a.ex_date <> r.ex_date
                  and abs(a.ex_date - r.ex_date) <= 60 and abs(ln(a.factor / r.factor)) < 0.01 and not public._own_split(r.symbol, a.ex_date, r.ex_date)
                  and not exists (select 1 from public.holdings n where n.user_id = a.user_id and n.symbol = a.symbol and n.first_bought_at > a.applied_at)) then continue; end if;
    v_open := public._share_event_open(r.ex_date);
    if not p_dry then
$a$,
     $a$  loop
    v_open := public._share_event_open(r.ex_date);
    if not p_dry then
$a$],
    [$a$l.status = 'pending' and l.created_at < v_open
                and not exists (select 1 from public.share_event_log g
                      where g.kind = 'order' and g.row_id = l.id and g.symbol = l.symbol and g.ex_date <> r.ex_date and abs(g.ex_date - r.ex_date) <= 60
                        and not public._own_split(r.symbol, g.ex_date, r.ex_date)
                        and (g.detail->>'qty')::numeric > 0 and abs(ln(l.qty / (g.detail->>'qty')::numeric / r.factor)) < 0.01)
              for update loop
$a$,
     $a$l.status = 'pending' and l.created_at < v_open for update loop
$a$],
    [$a$set qty = case when o.side = 'SELL' and exists (select 1 from public.holding_adjustments a where a.user_id = o.user_id and a.symbol = r.symbol
                             and a.applied_at < o.created_at and (a.ex_date = any(r.moved_from) or (a.ex_date <> r.ex_date
                             and abs(a.ex_date - r.ex_date) <= 60 and abs(ln(a.factor / r.factor)) < 0.01 and not public._own_split(r.symbol, a.ex_date, r.ex_date))))
                          and not exists (select 1 from public.holding_adjustments a where a.user_id = o.user_id and a.symbol = r.symbol and a.ex_date = r.ex_date)
                        then o.qty else public._whole_shares(o.qty * r.factor, r.symbol) end, limit$a$,
     $a$set qty = public._whole_shares(o.qty * r.factor, r.symbol), limit$a$]];
begin
  if position('moved_from' in v_def) = 0 then return; end if;   -- done already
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
    [$a$  if public._split_not_come(p_order_id, v_fill_price) then
    perform public._ops_notify('split-not-come:' || v_order_symbol, interval '20 hours', 'A split is on file, but the price does not show it',
      v_order_symbol || ' at Rs ' || to_char(v_fill_price / 100.0, 'FM999999990.00') || '. Its waiting orders wait. Has the exchange moved the day?');
    return jsonb_build_object('ok', false, 'waiting', true, 'reason', 'split_not_come', 'user_id', v_user_id);
  end if;
  if v_type <> 'MF' and public._split_not_on_file($a$,
     $a$  if v_type <> 'MF' and public._split_not_on_file($a$]];
begin
  if position('_split_not_come' in v_def) = 0 then return; end if;   -- done already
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
    [$a$insert into public.share_events (symbol, ex_date, factor, subject, orders_done_at, moved_from, off_list, by_hand)
      select r.new_symbol, e.ex_date, e.factor, e.subject, e.orders_done_at, e.moved_from, e.off_list, e.by_hand from$a$,
     $a$insert into public.share_events (symbol, ex_date, factor, subject, orders_done_at)
      select r.new_symbol, e.ex_date, e.factor, e.subject, e.orders_done_at from$a$]];
begin
  if position('moved_from' in v_def) = 0 then return; end if;   -- done already
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: admin_apply_symbol_changes(boolean), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

drop function if exists public._split_put_back(text, date, numeric);
drop function if exists public._split_not_come(uuid, numeric);
drop function if exists public._own_split(text, date, date);
drop function if exists public._split_in_prices(text, date, numeric, numeric);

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
revoke execute on function public.admin_ingest_share_events(jsonb) from public, anon, authenticated;
grant execute on function public.admin_ingest_share_events(jsonb) to service_role;
commit;
