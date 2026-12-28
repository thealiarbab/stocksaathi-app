-- Takes 2026-12-28j back: the function as in 2026-12-24b.
begin;

create or replace function public._quote_share_event() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_f numeric;
begin
  select e.factor into v_f from public.share_events e
   where e.symbol = new.symbol and e.ex_date = (to_timestamp(new.ts_ms / 1000.0) at time zone 'Asia/Kolkata')::date
     and abs(ln(new.prev_close_paise::numeric / new.price_paise / e.factor)) < 0.22;
  if v_f is not null then
    new.prev_close_paise := round(new.prev_close_paise / v_f);
    new.change_pct := new.price_paise::float8 / new.prev_close_paise - 1;
  end if;
  return new;
end $$;

revoke execute on function public._quote_share_event() from public, anon, authenticated;
commit;
