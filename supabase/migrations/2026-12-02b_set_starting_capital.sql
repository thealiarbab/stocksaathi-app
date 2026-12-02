-- set_starting_capital(target_user, amount): an admin gives ONE account a
-- different starting amount (rupees). Service role (the /a page: Database,
-- RPC) or an owner account (is_admin()) only.
--
-- It only acts on an account that has never traded: no transactions, no
-- holdings, no open orders. Then starting cash and cash both become the
-- amount and the one-time reveal is queued. An account that HAS traded is
-- refused with an error that says what it holds, and nothing is changed: the
-- owner decides between a reset and a rescale.
--
-- Giving the default back (1,00,000) clears the reveal flags, so one call
-- undoes it.
--
-- Every change writes an admin_audit_log row (action 'set_starting_capital')
-- with the before and after numbers.

create or replace function public.set_starting_capital(target_user uuid, amount numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_default constant bigint := 10000000;      -- Rs 1,00,000 in paise
  v_paise   bigint;
  pf        public.portfolios;
  v_name    text;
  n_txn     integer;
  n_hold    integer;
  n_ord     integer;
  v_pending boolean;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or coalesce(public.is_admin(), false)) then
    raise exception 'set_starting_capital: admins only' using errcode = '42501';
  end if;
  if target_user is null then raise exception 'set_starting_capital: target_user is required'; end if;
  if amount is null or amount < 1 or amount > 10000000 then
    raise exception 'set_starting_capital: amount must be between 1 and 1,00,00,000 rupees (got %)', amount;
  end if;
  v_paise := round(amount * 100)::bigint;

  select * into pf from public.portfolios where user_id = target_user for update;
  if not found then raise exception 'set_starting_capital: no portfolio for user %', target_user; end if;
  select username into v_name from public.profiles where id = target_user;

  select count(*) into n_txn  from public.transactions where user_id = target_user;
  select count(*) into n_hold from public.holdings     where user_id = target_user;
  select count(*) into n_ord  from public.limit_orders where user_id = target_user and status = 'pending';
  if n_txn > 0 or n_hold > 0 or n_ord > 0 then
    raise exception 'set_starting_capital: % has % trades, % holdings and % open orders. Nothing was changed. Decide first: reset the account or rescale it.',
      coalesce(v_name, target_user::text), n_txn, n_hold, n_ord
      using errcode = 'P0001';
  end if;

  v_pending := v_paise <> c_default;

  update public.portfolios
     set starting_cash_paise    = v_paise,
         cash_paise             = v_paise,
         capital_reveal_pending = v_pending,
         capital_reveal_seen_at = null,
         updated_at             = now()
   where user_id = target_user;

  -- An account that never traded can only hold flat "start" points in its
  -- saved value line; keep them equal to the new start.
  update public.portfolio_history
     set total_value_paise = v_paise, cash_paise = v_paise, holdings_value_paise = 0
   where user_id = target_user;

  insert into public.admin_audit_log (action, target_user_id, target_kind, target_id, before_state, after_state, reason, note)
  values ('set_starting_capital', target_user, 'user', target_user::text,
          jsonb_build_object('starting_cash_paise', pf.starting_cash_paise, 'cash_paise', pf.cash_paise,
                             'capital_reveal_pending', pf.capital_reveal_pending, 'capital_reveal_seen_at', pf.capital_reveal_seen_at),
          jsonb_build_object('starting_cash_paise', v_paise, 'cash_paise', v_paise, 'capital_reveal_pending', v_pending),
          'starting capital set to Rs ' || trim(to_char(amount, 'FM99999999990.00')),
          'username=' || coalesce(v_name, '?') || ' by=' || coalesce(auth.uid()::text, coalesce(auth.role(), 'database')));

  return jsonb_build_object(
    'ok', true, 'user_id', target_user, 'username', v_name,
    'starting_cash_paise', v_paise, 'cash_paise', v_paise, 'capital_reveal_pending', v_pending,
    'was', jsonb_build_object('starting_cash_paise', pf.starting_cash_paise, 'cash_paise', pf.cash_paise));
end;
$$;

revoke all on function public.set_starting_capital(uuid, numeric) from public, anon;
grant execute on function public.set_starting_capital(uuid, numeric) to authenticated, service_role;
