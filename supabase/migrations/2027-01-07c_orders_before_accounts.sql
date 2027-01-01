-- Everybody locks the waiting orders first and the account after that (1 January
-- 2027, live since 1 January 2027, 20:15).
--
-- 1. The split run of 09:14 took the accounts first and the orders later. A cancel or
--    a fill does it the other way round. When both met, the database ended one of
--    them: if it was the run, nobody got the split that morning. The same in the run
--    for new names at 08:50, and in "reset my portfolio".
-- 2. A second split run at 09:15. It changes nothing when the first went through.
-- 3. The owner's reset of an account took the account last. A fill at that moment left
--    the shares there with the full cash. Now it waits for the fill.
--
-- After 2027-01-02h and 2027-01-02j; the files 2027-01-04b and 2027-01-04c may run
-- before or after it. Before or after the website, no page sees a difference. Running
-- it twice changes nothing. No row is changed. The resets delete what they always did.
-- Undo: supabase/undo/2027-01-07c_orders_before_accounts.undo.sql
begin;
set local lock_timeout = '3s';

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public.admin_apply_share_events(boolean)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$  if not p_dry then perform pg_advisory_xact_lock(hashtext('share_events')); end if;   -- one run at a time
$a$,
     $a$  if not p_dry then perform pg_advisory_xact_lock(hashtext('share_events')); end if;   -- one run at a time
  if not p_dry then
    -- Waiting orders before accounts, like a cancel and a fill, so that nobody waits in a circle.
    perform 1 from public.limit_orders l
      where l.status = 'pending' and l.symbol in (select e.symbol from public.share_events e
            where e.orders_done_at is null and public._share_event_open(e.ex_date) <= c_from)
      order by l.id for update;
  end if;
$a$]];
begin
  if position('nobody waits in a circle' in v_def) > 0 then return; end if;   -- done already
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
  v_def text := replace(pg_get_functiondef('public.admin_apply_symbol_changes(boolean)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$begin
  for r in select c.* from public.symbol_changes c where c.applied_at is null
$a$,
     $a$begin
  if not p_dry then
    -- Waiting orders before accounts, like a cancel and a fill, so that nobody waits in a circle.
    perform 1 from public.limit_orders l
      where l.status = 'pending' and l.symbol in (select c.old_symbol from public.symbol_changes c where c.applied_at is null and c.changed_on <= v_today)
      order by l.id for update;
  end if;
  for r in select c.* from public.symbol_changes c where c.applied_at is null
$a$]];
begin
  if position('nobody waits in a circle' in v_def) > 0 then return; end if;   -- done already
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: admin_apply_symbol_changes(boolean), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public.admin_reset_user(uuid)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$begin
  delete from public.holdings $a$,
     $a$begin
  -- Waiting orders, then the account, in the order of a fill. A fill that runs is over
  -- before anything is deleted, so its shares go too.
  perform 1 from public.limit_orders o where o.user_id = p_user_id and o.status = 'pending' order by o.id for update;
  perform 1 from public.portfolios p where p.user_id = p_user_id for update;
  delete from public.holdings $a$]];
begin
  if position('in the order of a fill' in v_def) > 0 then return; end if;   -- done already
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: admin_reset_user(uuid), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public.reset_my_portfolio()'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$  if v_user_id is null then raise exception 'not logged in'; end if;
$a$,
     $a$  if v_user_id is null then raise exception 'not logged in'; end if;
  -- Waiting orders, then the account, in the order of a fill. A fill that runs is over
  -- before anything is deleted, so its shares go too.
  perform 1 from public.limit_orders o where o.user_id = v_user_id and o.status = 'pending' order by o.id for update;
  perform 1 from public.portfolios p where p.user_id = v_user_id for update;
$a$]];
begin
  if position('in the order of a fill' in v_def) > 0 then return; end if;   -- done already
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: reset_my_portfolio(), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

select cron.schedule('share-events-again', '45 3 * * 1-5', 'select public.admin_run_share_events()');

commit;
