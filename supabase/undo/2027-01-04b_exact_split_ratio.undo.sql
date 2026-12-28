-- Undo of 2027-01-04b_exact_split_ratio.sql. Holdings and orders that were changed
-- by a split stay as they are.
begin;
set local lock_timeout = '3s';
drop trigger if exists trg_share_event_ratio on public.share_events;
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
  if position('_whole_shares' in v_def) > 0 then
    for i in 1 .. array_length(v_rows, 1) loop v_def := replace(v_def, v_rows[i][2], v_rows[i][1]); end loop;
    if position('_whole_shares' in v_def) > 0 then raise exception 'STOP: admin_apply_share_events is not the text expected. Nothing was changed.'; end if;
    execute v_def;
  end if;
  for v_name, v_old, v_new in
    select * from (values ('admin_run_dividends()', '(sum(ln(e.factor)))::numeric, 6)', '(sum(ln(e.factor)))::numeric, 12)'),
                          ('admin_share_event_by_hand(jsonb)', 'v_f := round(v_after / nullif(v_before, 0), 6);', 'v_f := public._exact_ratio(round(v_after / nullif(v_before, 0), 6));'),
                          ('_ach_facts(uuid[])', '(sum(ln(sh.x)))::numeric, 6)', '(sum(ln(sh.x)))::numeric, 12)'),
                          ('_ach_season(uuid[])', '(sum(ln(s.factor::float8)))::numeric, 6)', '(sum(ln(s.factor::float8)))::numeric, 12)')) v loop
    if to_regprocedure('public.' || v_name) is not null then
      v_def := pg_get_functiondef(to_regprocedure('public.' || v_name));
      if position(v_new in v_def) > 0 then execute replace(v_def, v_new, v_old); end if;
    end if;
  end loop;
end $mig$;
drop function if exists public._share_event_ratio();
drop function if exists public._whole_shares(numeric, text);
drop function if exists public._exact_ratio(numeric);
-- Six decimals again: the values are rounded by this.
alter table public.share_events alter column factor type numeric(14,6);
alter table public.holding_adjustments alter column factor type numeric(14,6);
commit;
