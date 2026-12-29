-- A split or a bonus whose day the exchange moves counts once (29 December 2026,
-- NOT RUN YET).
--
-- The exchange moves a bonus of 1 for 1 from 8 to 15 January. Until now both days
-- stayed on file. Now the reader also sends which days NSE's list covers:
-- 1. An event of such a day that is not on the list any more goes out, as long as it
--    has reached nobody. The site's own list drops it by the answer.
-- 2. When students got it already: the event moves to the new day, they do not get it
--    a second time, and everybody else gets it on the new day. A waiting order that
--    was changed is not changed again. The owner is told how many have it.
-- 3. Called off after students got it: it stays on file, and the owner is told once.
-- What the owner entered himself, and a share with a new name, are left alone.
--
-- After 2027-01-02h and 2027-01-04b; when one of them is run again, run this one again.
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

do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_apply_share_events(boolean)'::regprocedure), E'\r', '');
  v_old1 constant text := replace($t$       and not exists (select 1 from public.holding_adjustments a
                        where a.user_id = u.user_id and a.symbol = e.symbol and a.ex_date = e.ex_date)
$t$, E'\r', '');
  v_new1 constant text := replace($t$       and not exists (select 1 from public.holding_adjustments a
                        where a.user_id = u.user_id and a.symbol = e.symbol and (a.ex_date = e.ex_date
                          -- Got it before the day was moved, and has not sold all and bought anew since.
                          or (a.ex_date = any(e.moved_from) and not exists (select 1 from public.holdings n
                                where n.user_id = a.user_id and n.symbol = a.symbol and n.first_bought_at > a.applied_at))))
$t$, E'\r', '');
  v_old2 constant text := replace($t$l.status = 'pending' and l.created_at < v_open for update loop
$t$, E'\r', '');
  v_new2 constant text := replace($t$l.status = 'pending' and l.created_at < v_open
                and not exists (select 1 from public.share_event_log g where g.kind = 'order' and g.row_id = l.id and g.symbol = l.symbol and g.ex_date = any(r.moved_from))
              for update loop
$t$, E'\r', '');
begin
  if position('moved_from' in v_def) > 0 then return; end if;   -- done already
  if (length(v_def) - length(replace(v_def, v_old1, ''))) <> length(v_old1) or (length(v_def) - length(replace(v_def, v_old2, ''))) <> length(v_old2) then
    raise exception 'STOP: the text of admin_apply_share_events is not the one expected. Nothing was changed.';
  end if;
  execute replace(replace(v_def, v_old1, v_new1), v_old2, v_new2);
end $mig$;

-- p: [[symbol, ex_date, factor, subject], ...] from scripts/sync_share_events.py.
-- Or {rows: the same, from, to: the days the exchange's list covers, unclear: [[symbol,
-- day], ...] it names without a clear ratio}. Only then is something taken out.
-- A ratio that already reached a student's holding is never changed.
create or replace function public.admin_ingest_share_events(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_n int; g record; v_new record; v_moved text; v_had text;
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
  update public.share_events e set off_list = false
   where e.off_list and exists (select 1 from jsonb_array_elements(v_rows) x where upper(trim(x->>0)) = e.symbol and (x->>1)::date = e.ex_date);
  for g in
    select e.*, (select count(distinct a.user_id) from public.holding_adjustments a where a.symbol = e.symbol and a.ex_date = e.ex_date) as holders,
           exists (select 1 from public.share_event_log l where l.kind = 'order' and l.symbol = e.symbol and l.ex_date = e.ex_date) as orders
      from public.share_events e
     where v_from is not null and v_to is not null and not e.by_hand
       and (e.ex_date between v_from and v_to or (e.off_list and e.ex_date > v_today - 90))
       and not exists (select 1 from jsonb_array_elements(v_rows || v_unclear) x where upper(trim(x->>0)) = e.symbol and (x->>1)::date = e.ex_date)
       -- A share with a new name: the list may still have the old one, or the other way round.
       and not exists (select 1 from public.symbol_changes c where e.symbol in (c.old_symbol, c.new_symbol) and c.changed_on > v_today - 90)
     order by e.symbol, e.ex_date
  loop
    select (x->>1)::date as day, (x->>2)::numeric as factor, left(x->>3, 300) as subject into v_new
      from jsonb_array_elements(v_rows) x
     where upper(trim(x->>0)) = g.symbol and (x->>1)::date <> g.ex_date and (x->>1)::date between v_today - 15 and v_today + 60
       and (x->>2)::numeric > 0 and (x->>2)::numeric <= 100 and (x->>2)::numeric <> 1
       -- Not one that stands on file as an event of its own: the owner's near that day, one
       -- that has been given out, or one with another ratio (a bonus some weeks after a split).
       and not exists (select 1 from public.share_events o where o.symbol = g.symbol
                        and ((o.by_hand and abs(o.ex_date - (x->>1)::date) <= 5)
                          or (o.ex_date = (x->>1)::date and (o.orders_done_at is not null or abs(o.factor - (x->>2)::numeric) > 0.000001
                                                              or abs(ln(o.factor / g.factor)) > 0.01))))
     order by abs(ln((x->>2)::numeric / g.factor)), abs((x->>1)::date - g.ex_date) limit 1;
    -- The fund of an ETF is found by its ISIN, and that changes with the split: after
    -- the day its absence says nothing.
    if v_new.day is null and left(g.symbol, 3) = 'MF_' and g.ex_date <= v_today then continue; end if;
    if v_new.day is null and (g.holders > 0 or g.orders) then
      if not g.off_list then
        update public.share_events e set off_list = true where e.symbol = g.symbol and e.ex_date = g.ex_date;
        v_had := concat_ws('; ', v_had, format('%s, %s: not on the list any more, %s students got it', g.symbol, to_char(g.ex_date, 'FMDD FMMonth YYYY'), g.holders));
      end if;
      continue;
    end if;
    delete from public.share_events e where e.symbol = g.symbol and e.ex_date = g.ex_date;
    insert into public.share_events_taken_out (symbol, ex_date) values (g.symbol, g.ex_date) on conflict do nothing;
    if v_new.day is null then
      v_moved := concat_ws('; ', v_moved, format('%s, %s: called off', g.symbol, to_char(g.ex_date, 'FMDD FMMonth YYYY')));
    else
      insert into public.share_events as e (symbol, ex_date, factor, subject, moved_from)
        values (g.symbol, v_new.day, v_new.factor, v_new.subject, g.moved_from || case when g.holders > 0 or g.orders then array[g.ex_date] else '{}'::date[] end)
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
  -- What the owner entered himself, for the site's own list (js/data/shareEvents.js).
  return public.admin_run_share_events() || jsonb_build_object('new_events', v_n, 'moved', v_moved, 'moved_late', v_had,
    'by_hand', (select coalesce(jsonb_agg(jsonb_build_array(e.symbol, e.ex_date, e.factor) order by e.symbol, e.ex_date), '[]'::jsonb)
                  from public.share_events e where e.by_hand and e.ex_date > current_date - 60),
    'taken_out', (select coalesce(jsonb_agg(jsonb_build_array(t.symbol, t.ex_date) order by t.symbol, t.ex_date), '[]'::jsonb)
                    from public.share_events_taken_out t where t.ex_date > current_date - 60
                     and not exists (select 1 from public.share_events e where e.symbol = t.symbol and e.ex_date = t.ex_date)));
end $$;
revoke execute on function public.admin_ingest_share_events(jsonb) from public, anon, authenticated;
grant execute on function public.admin_ingest_share_events(jsonb) to service_role;
commit;
