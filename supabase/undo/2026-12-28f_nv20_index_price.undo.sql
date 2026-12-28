-- Takes 2026-12-28f back: the three NV20 buys stand at the index price again.
-- The saved price is left at the fund's own.
begin;
do $$
declare a record;
begin
  for a in select * from public.remediation_audit_2026_09 where kind = 'nv20_index_price' loop
    perform 1 from public.portfolios where user_id = a.user_id for update;
    if not exists (select 1 from public.holdings where user_id = a.user_id and symbol = 'NV20' and qty = a.qty and avg_cost_paise = a.fair_paise) then
      raise exception 'NV20: the holding of trade % has changed since, nothing taken back', a.txn_id;
    end if;
    update public.portfolios set cash_paise = cash_paise - a.cash_delta_paise, updated_at = now() where user_id = a.user_id;
    update public.holdings set avg_cost_paise = a.before_paise, updated_at = now() where user_id = a.user_id and symbol = 'NV20';
    update public.transactions set price_paise = a.before_paise, value_paise = round(qty * a.before_paise)::bigint,
           bias_flags = (select coalesce(jsonb_agg(f), '[]'::jsonb) from jsonb_array_elements(bias_flags) f
                          where not (f->>'bias' = 'price_corrected' and f->>'on' = '2026-12-28'))
     where id = a.txn_id;
    update public.limit_orders set filled_price_paise = a.before_paise where filled_txn_id = a.txn_id;
    update public.remediation_audit_2026_09 set kind = 'nv20_index_price_undone' where id = a.id;
  end loop;
end $$;
commit;
