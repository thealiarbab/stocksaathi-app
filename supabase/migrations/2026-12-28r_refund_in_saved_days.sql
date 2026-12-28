-- A refund is no gain of one day (28 December 2026, NOT RUN YET).
--
-- "Put it in my cash" books the difference of an order with a wrong price on
-- the day of the tap. The saved totals of the days between that order and the
-- tap were short of it, so the graph jumped up on the day of the tap, by up to
-- 11,385.00, and it read like a gain. Now those days get the amount too.
--
-- Not a trade's point from before 2026-12-28p that was saved at cost after a
-- buy: there the shares stand with the price that was paid, so the total had
-- the amount already.
--
-- price_refunds.days_done_at keeps each refund to one time. It stays empty for
-- those taken before this file; the correction for them is a draft in the
-- handover and is NOT part of this file.
--
-- Needs 2026-12-28p first (column at_prices).
-- Order: before or after the website, both work.
-- Undo: supabase/undo/2026-12-28r_refund_in_saved_days.undo.sql

begin;
set local lock_timeout = '3s';

alter table public.price_refunds add column if not exists days_done_at timestamptz;

create or replace function public._price_refund_days(p_user uuid, p_at timestamptz)
returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int;
begin
  with mine as (
    update public.price_refunds f set days_done_at = now()
     where f.user_id = p_user and f.taken_at = p_at and f.status = 'taken' and f.days_done_at is null
    returning f.side, f.bought_at, f.taken_at, f.refund_paise
  ), short as (
    select ph.id, sum(m.refund_paise)::bigint as add_paise
      from mine m
      join public.portfolio_history ph
        on ph.user_id = p_user and ph.ts >= m.bought_at and ph.ts < m.taken_at
       and (ph.source <> 'trade' or ph.at_prices or m.side = 'SELL')
     group by ph.id
  )
  update public.portfolio_history ph
     set cash_paise = ph.cash_paise + s.add_paise, total_value_paise = ph.total_value_paise + s.add_paise
    from short s where s.id = ph.id;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public._price_refund_days(uuid, timestamptz) from public, anon, authenticated;

do $do$
declare
  d text := pg_get_functiondef('public._price_refund_apply(uuid, text)'::regprocedure);
  mark constant text := '    update public.portfolios set cash_paise = v_cash, updated_at = v_at where user_id = p_user;';
  extra constant text := '    perform public._price_refund_days(p_user, v_at);';
begin
  if position('_price_refund_days(' in d) > 0 then
    raise notice 'refund in the saved days: already in place, nothing changed';
    return;
  end if;
  if (length(d) - length(replace(d, mark, ''))) <> length(mark) then
    raise exception 'STOP: _price_refund_apply is not the version this was written for. Nothing was changed.';
  end if;
  execute replace(d, mark, mark || E'\n' || extra);
end
$do$;

commit;
