-- Takes back 2027-01-07d_no_money_into_unclaimed_versions.sql.
begin;
set local lock_timeout = '3s';

do $mig$
declare
  v_def text := replace(pg_get_functiondef('public._place_limit_order_core(text, text, numeric, bigint, text, text, bigint, boolean)'::regprocedure), E'\r', '');
  v_old text; v_new text; i int;
  v_rows constant text[] := array[
    [$a$    if exists (select 1 from public.mf_master m where m.symbol = p_symbol
                  and m.name ~* 'unclaimed|redemption|discontinued|\m(up ?to|less than|more than|greater than|beyond|below)\M.*(years?|yrs?)\M') then
      raise exception 'This version of the fund takes no new money. Nothing was placed.';
    end if;
    if public._fund_quiet_since(p_symbol) is not null then raise exception$a$,
     $a$    if public._fund_quiet_since(p_symbol) is not null then raise exception$a$]];
begin
  if position('This version of the fund takes no new money' in v_def) = 0 then return; end if;   -- not there
  for i in 1 .. array_length(v_rows, 1) loop
    v_old := replace(v_rows[i][1], E'\r', ''); v_new := replace(v_rows[i][2], E'\r', '');
    if length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) then
      raise exception 'STOP: _place_limit_order_core(text, text, numeric, bigint, text, text, bigint, boolean), part %, is not the text expected. Nothing was changed.', i;
    end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;   -- the whole function, once
end $mig$;

commit;
