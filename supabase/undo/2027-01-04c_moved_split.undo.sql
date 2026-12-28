-- Undo of 2027-01-04c_moved_split.sql. The website first: its reader sends the days of
-- the list, and the function before cannot read them. The two columns stay: they say
-- who got a split before its day was moved.
begin;
set local lock_timeout = '3s';
do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_apply_share_events(boolean)'::regprocedure), E'\r', '');
  v_old1 constant text := replace($t$       and not exists (select 1 from public.holding_adjustments a
                        where a.user_id = u.user_id and a.symbol = e.symbol and (a.ex_date = e.ex_date
                          -- Got it before the day was moved, and has not sold all and bought anew since.
                          or (a.ex_date = any(e.moved_from) and not exists (select 1 from public.holdings n
                                where n.user_id = a.user_id and n.symbol = a.symbol and n.first_bought_at > a.applied_at))))
$t$, E'\r', '');
  v_new1 constant text := replace($t$       and not exists (select 1 from public.holding_adjustments a
                        where a.user_id = u.user_id and a.symbol = e.symbol and a.ex_date = e.ex_date)
$t$, E'\r', '');
  v_old2 constant text := replace($t$l.status = 'pending' and l.created_at < v_open
                and not exists (select 1 from public.share_event_log g where g.kind = 'order' and g.row_id = l.id and g.symbol = l.symbol and g.ex_date = any(r.moved_from))
              for update loop
$t$, E'\r', '');
  v_new2 constant text := replace($t$l.status = 'pending' and l.created_at < v_open for update loop
$t$, E'\r', '');
begin
  if position('moved_from' in v_def) = 0 then return; end if;   -- done already
  if (length(v_def) - length(replace(v_def, v_old1, ''))) <> length(v_old1) or (length(v_def) - length(replace(v_def, v_old2, ''))) <> length(v_old2) then
    raise exception 'STOP: the text of admin_apply_share_events is not the one expected. Nothing was changed.';
  end if;
  execute replace(replace(v_def, v_old1, v_new1), v_old2, v_new2);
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
revoke execute on function public.admin_ingest_share_events(jsonb) from public, anon, authenticated;
grant execute on function public.admin_ingest_share_events(jsonb) to service_role;
commit;
