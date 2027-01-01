-- Undo of 2027-01-06a. Splits that were taken stay: students hold the new number of
-- shares. A wrong one is taken back BEFORE this, with
--   select public.admin_undo_share_event('SYMBOL', 'YYYY-MM-DD');         -- shows only
--   select public.admin_undo_share_event('SYMBOL', 'YYYY-MM-DD', false);  -- does it
-- To stop it only for a while, the first line after "begin" is enough.
begin;
select cron.unschedule(jobname) from cron.job where jobname in ('bse-splits', 'bse-splits-open', 'bse-splits-day');
drop function if exists public.split_watch();
drop function if exists public.admin_undo_share_event(text, date, boolean);
drop function if exists public.admin_splits_answer(jsonb, timestamptz);
drop function if exists public._take_split_claims(timestamptz);
drop function if exists public.admin_splits_to_ask(int, timestamptz);
drop function if exists public._split_shown(text, date, numeric, timestamptz);
drop function if exists public._bse_only_in_use();
drop table if exists public.split_claims;
drop table if exists public.split_asks;
-- As 2026-12-28j left it.
create or replace function public._quote_share_event() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_f numeric;
begin
  select e.factor into v_f from public.share_events e
   where e.symbol = new.symbol and e.ex_date = (to_timestamp(new.ts_ms / 1000.0) at time zone 'Asia/Kolkata')::date
     and abs(ln(new.prev_close_paise::numeric / new.price_paise / e.factor)) < 0.22
     -- Divided already? Then it is nearer to NSE's last close divided by the
     -- factor than to that close as it was.
     and not exists (
       select 1 from (
         select n.close_paise / coalesce((select exp(sum(ln(o.factor))) from public.share_events o
                                           where o.symbol = e.symbol and o.ex_date > n.trade_date and o.ex_date < e.ex_date), 1) as was
           from public.nse_eod_prices n
          where n.symbol = e.symbol and n.close_paise > 0
            and n.trade_date < e.ex_date and n.trade_date >= e.ex_date - 60
          order by n.trade_date desc limit 1) c
        where abs(ln(new.prev_close_paise / c.was * e.factor)) < abs(ln(new.prev_close_paise / c.was)));
  if v_f is not null then
    new.prev_close_paise := round(new.prev_close_paise / v_f);
    new.change_pct := new.price_paise::float8 / new.prev_close_paise - 1;
  end if;
  return new;
end $$;

revoke execute on function public._quote_share_event() from public, anon, authenticated;
commit;
