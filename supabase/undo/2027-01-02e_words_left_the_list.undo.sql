-- Undo of 2027-01-02e: the words of 2026-10-19b again. To open the shares it
-- marked: update public.instrument_status set status = 'active' where source = 'nse_master';
create or replace function public.instrument_block_reason(p_symbol text)
returns text language sql stable security definer set search_path to 'public'
as $$
  select case s.status
    when 'delisted' then format('%s has been delisted%s, so it can no longer be bought or sold.',
      s.symbol, coalesce(' (' || to_char(s.effective_date, 'FMDD Mon YYYY') || ')', ''))
    when 'suspended' then format('The exchange has suspended trading in %s%s. Orders are paused until it lifts the suspension.',
      s.symbol, coalesce(' since ' || to_char(s.effective_date, 'FMDD Mon YYYY'), ''))
    when 'expired' then format('%s was a rights entitlement, a temporary security that trades only during a rights issue. Its trading window ended%s, so it can no longer be bought or sold.',
      s.symbol, coalesce(' after ' || to_char(s.last_trade_date, 'FMDD Mon YYYY'), ''))
  end
  from public.instrument_status s
  where s.symbol = p_symbol and s.status <> 'active';
$$;
grant execute on function public.instrument_block_reason(text) to anon, authenticated;
