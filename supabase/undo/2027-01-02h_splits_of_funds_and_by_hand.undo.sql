-- Undo of 2027-01-02h. Events that were applied stay applied, and the column
-- by_hand and the short list of what was taken out stay: they say who entered what.
-- The website before it, or its line on the owner's page says "not there".
begin;
drop trigger if exists trg_nav_in_todays_units on public.mf_master;
drop function if exists public._nav_in_todays_units();
drop function if exists public.admin_share_event_by_hand(jsonb);
do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_apply_share_events(boolean)'::regprocedure), E'\r', '');
  v_old1 constant text := replace($t$  if not p_dry then perform pg_advisory_xact_lock(hashtext('share_events')); end if;   -- one run at a time
$t$, E'\r', '');
  v_old constant text := replace($t$    -- An ETF in the fund list: the NAVs of days before the event, in the new size.
    if left(r.symbol, 3) = 'MF_' then
      if to_regclass('public.mf_order_navs') is not null then
        execute 'update public.mf_order_navs set nav = nav / $1 where symbol = $2 and nav_date < $3' using r.factor, r.symbol, r.ex_date;
      end if;
      update public.mf_master m set nav = m.nav / r.factor where m.symbol = r.symbol and m.nav_date < r.ex_date;
    end if;
    update public.share_events e set orders_done_at = now() where e.symbol = r.symbol and e.ex_date = r.ex_date;
$t$, E'\r', ''); v_new constant text := replace($t$    update public.share_events e set orders_done_at = now() where e.symbol = r.symbol and e.ex_date = r.ex_date;
$t$, E'\r', '');
begin
  if position('mf_order_navs' in v_def) = 0 then return; end if;   -- done already
  if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) then
    raise exception 'STOP: the text of admin_apply_share_events is not the one expected. Nothing was changed.';
  end if;
  execute replace(replace(v_def, v_old1, ''), v_old, v_new);
end $mig$;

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
revoke execute on function public.admin_ingest_share_events(jsonb) from public, anon, authenticated;
grant execute on function public.admin_ingest_share_events(jsonb) to service_role;
commit;
