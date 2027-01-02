-- Undo of 2027-01-04g_dividends_after_a_moved_split: the sums of the dividends go by the trades and the new day only.
-- What was paid stays paid. Running it twice changes nothing.
begin;
set local lock_timeout = '3s';

do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_run_dividends()'::regprocedure), E'\r', '');
  v_old constant text := replace($t$    select m.symbol, m.ex_date, m.user_id, round(sum(m.qty * case when exists (select 1 from public.share_events v where v.symbol = m.symbol and cardinality(v.moved_from) > 0)
             then public._moved_split_factor(m.symbol, m.user_id, m.at, m.ex_date, m.open_at) else coalesce(
             (select round(exp(sum(ln(e.factor)))::numeric, 12) from public.share_events e
               where e.symbol = m.symbol and e.ex_date < m.ex_date and public._share_event_open(e.ex_date) > m.at), 1) end), 6) as qty
$t$, E'\r', '');
  v_new constant text := replace($t$    select m.symbol, m.ex_date, m.user_id, round(sum(m.qty * coalesce(
             (select round(exp(sum(ln(e.factor)))::numeric, 12) from public.share_events e
               where e.symbol = m.symbol and e.ex_date < m.ex_date and public._share_event_open(e.ex_date) > m.at), 1)), 6) as qty
$t$, E'\r', '');
begin
  if position(v_old in v_def) = 0 and position(v_new in v_def) > 0 then return; end if;   -- done already
  if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) then
    raise exception 'STOP: the text of admin_run_dividends is not the one expected. Nothing was changed.';
  end if;
  execute replace(v_def, v_old, v_new);
end $mig$;
drop function if exists public._moved_split_factor(text, uuid, timestamptz, date, timestamptz);
commit;
