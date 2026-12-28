-- A bonus of 1 for 3 gives whole shares (29 December 2026, NOT RUN YET).
--
-- The ratio stood as 1.333333, so 30 shares became 39.99999. Only 39 could be
-- sold, and the trade was never counted as finished. Now:
-- 1. The ratio keeps the value of its two whole numbers: 4/3 is
--    1.3333333333333333. _exact_ratio() makes that out of 1.333333, so it does not
--    matter which version of the reader or of the website sends the list.
-- 2. A holding or a waiting order that comes within 0.0001 of a whole share gets
--    the whole one. Units of a fund stay as they are.
-- 3. A waiting order gets a limit on the right side: a buy rounds down, a sale up.
--    10 at 100.10 become 30 at 33.36, not at 33.37 for ten paise more than was set
--    aside.
-- 4. The sums of the dividends and of the pins use the same ratio.
--
-- Holdings that have 39.99999 already are NOT changed here: see the read-only query
-- and the draft of the correction in the handover.
--
-- After 2027-01-02h. After 2027-01-02g and 2027-01-02i where those are run; when one
-- of them comes later, run this one again. Before or after the website. Running it
-- twice changes nothing.
-- Undo: supabase/undo/2027-01-04b_exact_split_ratio.undo.sql
begin;
set local lock_timeout = '3s';

create or replace function public._exact_ratio(p numeric) returns numeric
language sql immutable set search_path = public, pg_temp as $$
  select coalesce((select round(round(p * d) / d, 16) from generate_series(1, 200) d
                    where abs(round(p * d) / d - p) <= 0.00000051 order by d limit 1), p)
$$;
create or replace function public._whole_shares(p_qty numeric, p_symbol text) returns numeric
language sql immutable set search_path = public, pg_temp as $$
  select case when left(p_symbol, 3) <> 'MF_' and round(p_qty) > 0 and abs(p_qty - round(p_qty)) <= 0.0001 then round(p_qty) else round(p_qty, 6) end
$$;
create or replace function public._share_event_ratio() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.factor := public._exact_ratio(new.factor);
  return new;
end $$;
revoke execute on function public._exact_ratio(numeric), public._whole_shares(numeric, text), public._share_event_ratio() from public, anon, authenticated;

do $col$
begin
  if (select numeric_scale from information_schema.columns where table_schema = 'public' and table_name = 'share_events' and column_name = 'factor') < 16 then
    alter table public.share_events alter column factor type numeric(20,16);
    alter table public.holding_adjustments alter column factor type numeric(20,16);
  end if;
end $col$;
-- Every way in: the daily list, the owner's own entries, a share with a new name.
create or replace trigger trg_share_event_ratio before insert or update of factor on public.share_events
  for each row execute function public._share_event_ratio();
update public.share_events set factor = public._exact_ratio(factor) where factor <> public._exact_ratio(factor);

do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_apply_share_events(boolean)'::regprocedure), E'\r', '');
  v_name text; v_old text; v_new text; i int;
  v_rows constant text[] := array[
    ['round(v_qty * r.factor, 6)', 'public._whole_shares(v_qty * r.factor, r.symbol)'],
    ['round(v_qty + v_pre * (r.factor - 1), 6)', 'public._whole_shares(v_qty + v_pre * (r.factor - 1), r.symbol)'],
    ['abs(v_new_qty - v_book) > 0.00001', 'abs(v_new_qty - v_book) > 0.0002'],
    ['set qty = round(o.qty * r.factor, 6), limit_price_paise = greatest(round(o.limit_price_paise / r.factor), 1)::bigint',
     'set qty = public._whole_shares(o.qty * r.factor, r.symbol), limit_price_paise = greatest(case o.side when ''BUY'' then floor(o.limit_price_paise / r.factor + 0.000001) else ceil(o.limit_price_paise / r.factor - 0.000001) end, 1)::bigint']];
begin
  if position('_whole_shares' in v_def) = 0 then
    for i in 1 .. array_length(v_rows, 1) loop
      if (length(v_def) - length(replace(v_def, v_rows[i][1], ''))) <> length(v_rows[i][1]) then
        raise exception 'STOP: admin_apply_share_events, part %, is not the text expected. Nothing was changed.', i;
      end if;
      v_def := replace(v_def, v_rows[i][1], v_rows[i][2]);
    end loop;
    execute v_def;
  end if;
  -- Several events after one another, multiplied: with twelve decimals 30 become 40.
  for v_name, v_old, v_new in
    select * from (values ('admin_run_dividends()', '(sum(ln(e.factor)))::numeric, 6)', '(sum(ln(e.factor)))::numeric, 12)'),
                          ('admin_share_event_by_hand(jsonb)', 'v_f := round(v_after / nullif(v_before, 0), 6);', 'v_f := public._exact_ratio(round(v_after / nullif(v_before, 0), 6));'),
                          ('_ach_facts(uuid[])', '(sum(ln(sh.x)))::numeric, 6)', '(sum(ln(sh.x)))::numeric, 12)'),
                          ('_ach_season(uuid[])', '(sum(ln(s.factor::float8)))::numeric, 6)', '(sum(ln(s.factor::float8)))::numeric, 12)')) v loop
    if to_regprocedure('public.' || v_name) is not null then
      v_def := pg_get_functiondef(to_regprocedure('public.' || v_name));
      if position(v_old in v_def) > 0 then execute replace(v_def, v_old, v_new); end if;
    end if;
  end loop;
end $mig$;
commit;
