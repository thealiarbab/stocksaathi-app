-- Test for migrations 2026-12-02a and 2026-12-02b (per-user starting capital
-- and the one-time reveal).
--
-- One block. It uses the two robot accounts in ops_test_accounts (one that
-- never traded, one that has), acts as each role in turn, and ENDS BY RAISING
-- AN ERROR on purpose:
--     STARTING_CAPITAL_TEST_OK: <n> checks passed (everything rolled back)
-- so nothing it wrote is kept. Any other error is a failed check and names it.
--
-- What it proves:
--   * a signed-in account cannot change its own starting cash, cash or reveal
--     flags by writing the table, and cannot call the admin setter;
--   * a signed-out visitor can call neither function;
--   * the setter changes an account that never traded, refuses one that has,
--     logs the change, and one call with the default undoes it;
--   * an account can mark only its own pending reveal as seen, once.

do $$
declare
  v_new   uuid;      -- robot that never traded
  v_old   uuid;      -- robot with trades
  pf      public.portfolios;
  before_old public.portfolios;
  r       jsonb;
  n       integer;
  ok      integer := 0;
  as_user text;
begin
  select o.uid into v_new from public.ops_test_accounts o
   where not exists (select 1 from public.transactions t where t.user_id = o.uid)
     and not exists (select 1 from public.holdings h where h.user_id = o.uid)
     and exists (select 1 from public.portfolios p where p.user_id = o.uid) limit 1;
  select o.uid into v_old from public.ops_test_accounts o
   where exists (select 1 from public.transactions t where t.user_id = o.uid) limit 1;
  if v_new is null or v_old is null then raise exception 'FAILED: need one robot account without trades and one with'; end if;
  select * into before_old from public.portfolios where user_id = v_old;

  -- ---- a signed-in account writing the table itself ----
  as_user := json_build_object('sub', v_new, 'role', 'authenticated')::text;
  perform set_config('request.jwt.claims', as_user, true);
  set local role authenticated;
  begin
    update public.portfolios set starting_cash_paise = 1 where user_id = v_new;
    raise exception 'FAILED: an account changed its own starting cash';
  exception when insufficient_privilege then ok := ok + 1; end;
  begin
    update public.portfolios set cash_paise = 999999999 where user_id = v_new;
    raise exception 'FAILED: an account changed its own cash';
  exception when insufficient_privilege then ok := ok + 1; end;
  begin
    update public.portfolios set capital_reveal_pending = true, capital_reveal_seen_at = now() where user_id = v_new;
    raise exception 'FAILED: an account changed its own reveal flags';
  exception when insufficient_privilege then ok := ok + 1; end;
  begin
    insert into public.portfolios (user_id, cash_paise, starting_cash_paise) values (gen_random_uuid(), 1, 1);
    raise exception 'FAILED: an account inserted a portfolio row';
  exception when insufficient_privilege then ok := ok + 1; end;
  -- ...and calling the admin setter as an ordinary account
  begin
    perform public.set_starting_capital(v_new, 5);
    raise exception 'FAILED: an ordinary account ran set_starting_capital';
  exception when insufficient_privilege then ok := ok + 1; end;
  -- nothing pending: marking does nothing, and gives no badge
  r := public.mark_capital_reveal_seen();
  reset role;
  select * into pf from public.portfolios where user_id = v_new;
  if (r ->> 'marked')::boolean or pf.capital_reveal_seen_at is not null or pf.capital_reveal_pending then
    raise exception 'FAILED: marking with nothing pending changed the row: % / %', r, pf; end if;
  ok := ok + 1;
  if pf.starting_cash_paise <> 10000000 then raise exception 'FAILED: the robot does not start at the default (%).', pf.starting_cash_paise; end if;

  -- ---- a signed-out visitor ----
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  begin
    perform public.set_starting_capital(v_new, 5);
    raise exception 'FAILED: a signed-out visitor ran set_starting_capital';
  exception when insufficient_privilege then ok := ok + 1; end;
  begin
    perform public.mark_capital_reveal_seen();
    raise exception 'FAILED: a signed-out visitor ran mark_capital_reveal_seen';
  exception when insufficient_privilege then ok := ok + 1; end;
  reset role;

  -- ---- the admin setter, as the service role ----
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  begin
    perform public.set_starting_capital(v_new, 0);
    raise exception 'FAILED: an amount of 0 was accepted';
  exception when raise_exception then
    if sqlerrm like 'FAILED%' then raise; end if;
    ok := ok + 1;
  end;
  begin
    perform public.set_starting_capital(v_old, 100);
    raise exception 'FAILED: an account with trades was changed';
  exception when raise_exception then
    if sqlerrm like 'FAILED%' then raise; end if;
    if sqlerrm not like '%Nothing was changed%' then raise exception 'FAILED: wrong refusal: %', sqlerrm; end if;
    ok := ok + 1;
  end;
  r := public.set_starting_capital(v_new, 100);
  reset role;
  select * into pf from public.portfolios where user_id = v_old;
  if pf is distinct from before_old then raise exception 'FAILED: the refused account''s row changed'; end if;
  ok := ok + 1;
  select * into pf from public.portfolios where user_id = v_new;
  if not (r ->> 'ok')::boolean or pf.starting_cash_paise <> 10000 or pf.cash_paise <> 10000
     or not pf.capital_reveal_pending or pf.capital_reveal_seen_at is not null then
    raise exception 'FAILED: Rs 100 was not applied: % / %', r, pf; end if;
  ok := ok + 1;
  select count(*) into n from public.admin_audit_log
   where action = 'set_starting_capital' and target_user_id = v_new
     and (after_state ->> 'starting_cash_paise')::bigint = 10000
     and (before_state ->> 'starting_cash_paise')::bigint = 10000000;
  if n <> 1 then raise exception 'FAILED: % audit rows for the change', n; end if;
  ok := ok + 1;

  -- ---- another account cannot mark it; the account itself can, once ----
  perform set_config('request.jwt.claims', json_build_object('sub', v_old, 'role', 'authenticated')::text, true);
  set local role authenticated;
  r := public.mark_capital_reveal_seen();
  reset role;
  select * into pf from public.portfolios where user_id = v_new;
  if (r ->> 'marked')::boolean or not pf.capital_reveal_pending then raise exception 'FAILED: another account marked the reveal'; end if;
  ok := ok + 1;

  perform set_config('request.jwt.claims', as_user, true);
  set local role authenticated;
  r := public.mark_capital_reveal_seen();
  reset role;
  select * into pf from public.portfolios where user_id = v_new;
  if not (r ->> 'marked')::boolean or pf.capital_reveal_pending or pf.capital_reveal_seen_at is null
     or pf.starting_cash_paise <> 10000 or pf.cash_paise <> 10000 then
    raise exception 'FAILED: the account could not mark its own reveal: % / %', r, pf; end if;
  ok := ok + 1;
  set local role authenticated;
  r := public.mark_capital_reveal_seen();
  -- a reset goes back to the account's own start, not to the default
  perform public.reset_my_portfolio();
  reset role;
  if (r ->> 'marked')::boolean then raise exception 'FAILED: the reveal was marked twice'; end if;
  ok := ok + 1;
  select * into pf from public.portfolios where user_id = v_new;
  if pf.cash_paise <> 10000 or pf.starting_cash_paise <> 10000 or pf.capital_reveal_seen_at is null then
    raise exception 'FAILED: a reset did not return to the account''s own start: %', pf; end if;
  ok := ok + 1;

  -- ---- one call with the default undoes it ----
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  r := public.set_starting_capital(v_new, 100000);
  reset role;
  select * into pf from public.portfolios where user_id = v_new;
  if pf.starting_cash_paise <> 10000000 or pf.cash_paise <> 10000000 or pf.capital_reveal_pending or pf.capital_reveal_seen_at is not null then
    raise exception 'FAILED: the default was not restored: %', pf; end if;
  ok := ok + 1;

  raise exception 'STARTING_CAPITAL_TEST_OK: % checks passed (everything rolled back)', ok;
end;
$$;
