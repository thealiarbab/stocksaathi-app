-- A dividend counts the shares a student really has when a split was moved late
-- (1 January 2027, NOT RUN YET).
--
-- 2027-01-04c: students had a split already, then the exchange moves it. They keep the
-- new shares and do not get them again. The sums of the dividends took the trades and
-- the new day only, which is right for everybody who did not trade in between. Who did:
-- 10 shares became 50 and 30 were sold: he has 20, the sum said 10 less 30, so no
-- dividend, also later. Or 5 were bought: he has 55, the sum said 75.
-- Now his split counts from the moment he got it. A dividend that lies before the new
-- day is paid for the old share: 20 of the new ones are 4 of the old ones.
-- Shares without a moved split are counted by the same words as before.
--
-- After 2027-01-02i, 2027-01-04b and 2027-01-04c; when 02i is run again, run 04b and this
-- one again. Before or after the website. Running it twice changes nothing. What was
-- paid stays paid.
-- Undo: supabase/undo/2027-01-04g_dividends_after_a_moved_split.undo.sql
begin;
set local lock_timeout = '3s';

-- What one share of a trade at p_at is on the day before the dividend, for this student.
create or replace function public._moved_split_factor(p_symbol text, p_user uuid, p_at timestamptz, p_ex date, p_open timestamptz) returns numeric
language sql stable set search_path = public, pg_temp as $$
  select coalesce(round(exp(sum(ln(e.factor) * (
           -- Everybody else, and who sold all and bought anew and so got it on the new day.
           case when (g.at is null or g.again) and e.ex_date < p_ex and public._share_event_open(e.ex_date) > p_at then 1 else 0 end
           -- Who had it on the old day: from the moment he got it ...
         + case when g.at > p_at and (e.ex_date < p_ex or g.at < p_open) then 1 else 0 end
           -- ... and back into old shares as long as the new day has not come.
         - case when g.at < p_open and e.ex_date >= p_ex and not g.anew then 1 else 0 end)))::numeric, 12), 1)
    from public.share_events e
   cross join lateral (
     select min(a.applied_at) as at,
            exists (select 1 from public.holding_adjustments b where b.user_id = p_user and b.symbol = e.symbol and b.ex_date = e.ex_date) as again,
            exists (select 1 from public.holdings n where n.user_id = p_user and n.symbol = e.symbol and n.first_bought_at > min(a.applied_at)) as anew
       from public.holding_adjustments a where a.user_id = p_user and a.symbol = e.symbol and a.ex_date = any(e.moved_from)) g
   where e.symbol = p_symbol
$$;
revoke execute on function public._moved_split_factor(text, uuid, timestamptz, date, timestamptz) from public, anon, authenticated;

do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_run_dividends()'::regprocedure), E'\r', '');
  v_old constant text := replace($t$    select m.symbol, m.ex_date, m.user_id, round(sum(m.qty * coalesce(
             (select round(exp(sum(ln(e.factor)))::numeric, 12) from public.share_events e
               where e.symbol = m.symbol and e.ex_date < m.ex_date and public._share_event_open(e.ex_date) > m.at), 1)), 6) as qty
$t$, E'\r', '');
  v_new constant text := replace($t$    select m.symbol, m.ex_date, m.user_id, round(sum(m.qty * case when exists (select 1 from public.share_events v where v.symbol = m.symbol and cardinality(v.moved_from) > 0)
             then public._moved_split_factor(m.symbol, m.user_id, m.at, m.ex_date, m.open_at) else coalesce(
             (select round(exp(sum(ln(e.factor)))::numeric, 12) from public.share_events e
               where e.symbol = m.symbol and e.ex_date < m.ex_date and public._share_event_open(e.ex_date) > m.at), 1) end), 6) as qty
$t$, E'\r', '');
begin
  if position(v_new in v_def) > 0 then return; end if;   -- done already
  if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) then
    raise exception 'STOP: the text of admin_run_dividends is not the one expected. Nothing was changed.';
  end if;
  execute replace(v_def, v_old, v_new);
end $mig$;
commit;
