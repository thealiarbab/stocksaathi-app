-- The close before a split is divided once (28 December 2026, NOT RUN YET).
--
-- On the day of a split the trigger quote_share_event divides the close before
-- it in quote_cache, when that close still looks like the old share size. The
-- server divides it too now (handlers/_prev_close.py). For a small bonus and a
-- bad day the trigger could not tell the two apart: 6 new shares for 5 old make
-- a factor of 1.2; a close of 1,000.00 comes in as 833.33; the price falls 15%
-- to 708.33; 833.33 / 708.33 is 1.18, near 1.2, so it was divided again to
-- 694.44 and the day showed +2.0% instead of -15.0%.
-- One save of an old-size close could do the same by itself: an insert that ends as
-- an update calls the trigger twice.
-- Now it looks at NSE's own last close first. Without one it goes as before.
--
-- Order: before or after the website, both work. Old open pages see no change.
-- Undo: supabase/undo/2026-12-28j_split_close_once.undo.sql
begin;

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
