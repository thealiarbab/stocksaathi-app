-- Takes 2026-12-31g back. Take the website part back first: its "Cancel order"
-- needs admin_cancel_order and answers with an error without it.
-- What was cancelled or reversed in between stays.
begin;
set local lock_timeout = '5s';

do $guard$
declare v text;
begin
  select md5(replace(prosrc, chr(13), '')) into v from pg_proc where oid = to_regprocedure('public.admin_reverse_trade(uuid)');
  if v is null or v not in ('21d7a34e3c32baa3560671a2ccf17894', '2f3fd576f45827541c111dc394bdf670') then
    raise exception 'STOP: admin_reverse_trade is a version nobody has compared (%). Nothing was changed.', v;
  end if;
end
$guard$;

create or replace function public.admin_reverse_trade(p_txn_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.transactions;
begin
  select * into t from public.transactions where id = p_txn_id;
  if t.id is null then return jsonb_build_object('error', 'not_found'); end if;

  if t.side = 'BUY' then
    -- Refund cash, reduce holding
    update public.portfolios set cash_paise = cash_paise + t.value_paise, updated_at = now()
     where user_id = t.user_id;
    update public.holdings set qty = qty - t.qty, updated_at = now()
     where user_id = t.user_id and symbol = t.symbol;
    delete from public.holdings where user_id = t.user_id and symbol = t.symbol and qty <= 0;
  else
    -- Un-sell: debit cash, add back holding
    update public.portfolios set cash_paise = cash_paise - t.value_paise, updated_at = now()
     where user_id = t.user_id;
    insert into public.holdings (user_id, symbol, qty, avg_cost_paise, first_bought_at)
      values (t.user_id, t.symbol, t.qty, t.price_paise, now())
      on conflict (user_id, symbol) do update
        set qty = public.holdings.qty + excluded.qty,
            updated_at = now();
  end if;

  delete from public.transactions where id = p_txn_id;
  return jsonb_build_object('ok', true, 'reversed_txn_id', p_txn_id);
end;
$$;
revoke execute on function public.admin_reverse_trade(uuid) from public, anon, authenticated;
grant execute on function public.admin_reverse_trade(uuid) to service_role;

revoke execute on function public.admin_cancel_order(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.admin_returns() from public, anon, authenticated, service_role;

commit;
