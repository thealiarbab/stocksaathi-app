-- What a holder reads when NSE has taken a share off its list (28 December 2026,
-- NOT RUN YET). Until now no such share was ever marked: the build keeps it in
-- the file for a year, and the check only looked for shares missing there.
-- scripts/listing_status.py now sends them (source 'nse_master'). NSE's list
-- does not say why a share left it, so the words do not say "delisted".
--
-- Before or after the website. The other three texts stay as they are.
-- Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-02e_words_left_the_list.undo.sql
create or replace function public.instrument_block_reason(p_symbol text)
returns text language sql stable security definer set search_path to 'public'
as $$
  select case
    when s.status = 'delisted' and s.source = 'nse_master' then format('NSE took %s off its list%s, so it can no longer be bought or sold.',
      s.symbol, coalesce(' on ' || to_char(s.effective_date, 'FMDD Mon YYYY'), ''))
    when s.status = 'delisted' then format('%s has been delisted%s, so it can no longer be bought or sold.',
      s.symbol, coalesce(' (' || to_char(s.effective_date, 'FMDD Mon YYYY') || ')', ''))
    when s.status = 'suspended' then format('The exchange has suspended trading in %s%s. Orders are paused until it lifts the suspension.',
      s.symbol, coalesce(' since ' || to_char(s.effective_date, 'FMDD Mon YYYY'), ''))
    when s.status = 'expired' then format('%s was a rights entitlement, a temporary security that trades only during a rights issue. Its trading window ended%s, so it can no longer be bought or sold.',
      s.symbol, coalesce(' after ' || to_char(s.last_trade_date, 'FMDD Mon YYYY'), ''))
  end
  from public.instrument_status s
  where s.symbol = p_symbol and s.status <> 'active';
$$;
grant execute on function public.instrument_block_reason(text) to anon, authenticated;
