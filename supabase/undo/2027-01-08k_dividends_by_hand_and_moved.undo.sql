-- Undo of 2027-01-08k: the functions of 2027-01-02i are back. What was corrected or
-- paid by then stays. Take the website part back first: its list asks for the new function.
begin;
set local lock_timeout = '3s';
do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_run_dividends()'::regprocedure), E'\r', '');
  v_new text; v_from text[]; v_to text[]; i int;
begin
  if position('v_twice' in v_def) = 0 then return; end if;   -- undone already
  v_to := array[
    replace($t$  v_tell text; v_coming int;$t$, E'\r', ''),
    replace($t$                                where n.symbol = s.symbol and n.trade_date < s.ex_date and n.close_paise > 0
$t$, E'\r', ''),
    replace($t$    returning d.symbol, d.ex_date, coalesce(d.doubt, d.words) as why
  ) select string_agg(symbol || ' ' || ex_date || ': ' || why, '; ' order by ex_date, symbol) into v_tell from open_ones;
  if v_tell is not null then
    perform public._ops_notify('dividend-unclear', interval '0 seconds', 'A dividend waits for its amount', v_tell);
  end if;
$t$, E'\r', '')];
  v_from := array[
    replace($t$  v_tell text; v_twice text; v_coming int;$t$, E'\r', ''),
    replace($t$                                where n.symbol = any (array(select s.symbol union all select g.old_symbol from public.symbol_changes g where g.new_symbol = s.symbol))
                                  and n.trade_date < s.ex_date and n.close_paise > 0
$t$, E'\r', ''),
    replace($t$    returning d.symbol, d.ex_date, d.kind, d.nr, coalesce(d.doubt, d.words) as why
  ) select string_agg(o.symbol || ' ' || o.ex_date || ': ' || o.why || coalesce('. Clear on that day: ' || c.sums || '. Your number stands for the whole day, so enter the sum', ''), '; ' order by o.ex_date, o.symbol)
      into v_tell from open_ones o
      left join lateral (select string_agg(format('%s (%s)', to_char(x.rupees, 'FM999999990.009999'), x.kind), ' and ' order by x.kind, x.nr) as sums
                           from public.share_dividends x where x.symbol = o.symbol and x.ex_date = o.ex_date
                            and x.gone_at is null and x.rupees is not null and x.doubt is null) c on true;
  if v_tell is not null then
    perform public._ops_notify('dividend-unclear', interval '0 seconds', 'A dividend waits for its amount', v_tell);
  end if;
  -- Two of one kind on one day: two dividends, or an old line beside the corrected one.
  with second as (
    update public.share_dividends d set told_at = now()
     where d.nr > 1 and not d.by_hand and d.told_at is null and d.done_at is null and d.gone_at is null and d.rupees is not null and d.doubt is null
       and exists (select 1 from _dividend_shares s where s.symbol = d.symbol and s.ex_date = d.ex_date)
    returning d.symbol, d.ex_date, d.kind
  ) select string_agg(o.symbol || ' ' || o.ex_date || ': ' || c.sums || ', both ' || o.kind || '. ' || c.total || ' a share is paid', '; ' order by o.ex_date, o.symbol)
      into v_twice from (select distinct symbol, ex_date, kind from second) o
      cross join lateral (select string_agg(to_char(x.rupees, 'FM999999990.009999'), ' and ' order by x.nr) as sums, to_char(sum(x.rupees), 'FM999999990.009999') as total
                            from public.share_dividends x where (x.symbol, x.ex_date, x.kind) = (o.symbol, o.ex_date, o.kind) and x.gone_at is null) c;
  if v_twice is not null then
    perform public._ops_notify('dividend-twice', interval '0 seconds', 'Two dividends of one kind on one day', v_twice || '. If one is only a correction, enter the right amount.');
  end if;
$t$, E'\r', '')];
  v_new := v_def;
  for i in 1..3 loop
    if (length(v_def) - length(replace(v_def, v_from[i], ''))) <> length(v_from[i]) then
      raise exception 'STOP: the text of admin_run_dividends is not the one expected (%). Nothing was changed.', i;
    end if;
    v_new := replace(v_new, v_from[i], v_to[i]);
  end loop;
  execute v_new;
end $mig$;

create or replace function public.admin_ingest_dividends(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_from date := greatest((p->>'from')::date, v_today - 29, (select day from public.dividend_start));
  v_to date := least((p->>'to')::date, v_today + 60);
  v_rows int; v_gone int; v_known int; v_new int;
begin
  perform pg_advisory_xact_lock(hashtext('dividends'));
  create temp table if not exists _nse_dividends
    (symbol text, ex_date date, kind text, nr smallint, rupees numeric(14,6), words text) on commit drop;
  truncate _nse_dividends;
  insert into _nse_dividends
    select distinct on (1, 2, 3, 4) coalesce(c.new_symbol, r.symbol), r.ex_date, r.kind, r.nr, r.rupees, r.words
      from (select upper(trim(x->>0)) as symbol, (x->>1)::date as ex_date, x->>2 as kind, (x->>3)::smallint as nr,
                   (x->>4)::numeric as rupees, left(x->>5, 300) as words
              from jsonb_array_elements(p->'rows') x) r
      -- NSE still writes the old name of a share that was moved here since, or that
      -- moves before its ex-date. Not when another company trades under that name now.
      left join lateral (select s.new_symbol from public.symbol_changes s
                          where s.old_symbol = r.symbol and s.applied_at is not null and s.changed_on > r.ex_date - 90
                            and not exists (select 1 from public.nse_eod_prices e where e.symbol = r.symbol and e.trade_date >= s.changed_on)
                          order by s.changed_on limit 1) c on true
     where r.ex_date between v_from and v_to
     order by 1, 2, 3, 4;
  select count(*) into v_rows from jsonb_array_elements(p->'rows');
  if v_rows = 0 or v_from is null or v_to is null then
    return jsonb_build_object('ok', false, 'error', 'empty list');
  end if;

  -- Named before and not any more: called off, or moved to another day.
  select count(*), count(*) filter (where not exists (select 1 from _nse_dividends n
           where (n.symbol, n.ex_date, n.kind, n.nr) = (d.symbol, d.ex_date, d.kind, d.nr)))
    into v_known, v_gone
    from public.share_dividends d where d.ex_date between v_from and v_to and not d.by_hand and d.gone_at is null;
  if v_gone > greatest(10, v_known / 5) then
    perform public._ops_notify('dividend-list', interval '20 hours', 'The list of dividends looks cut short',
      format('%s of %s known dividends are missing in it. Nothing was changed.', v_gone, v_known));
    return jsonb_build_object('ok', false, 'error', 'too many are missing', 'missing', v_gone, 'known', v_known);
  end if;
  update public.share_dividends d set gone_at = now()
   where d.ex_date between v_from and v_to and not d.by_hand and d.gone_at is null
     and not exists (select 1 from _nse_dividends n where (n.symbol, n.ex_date, n.kind, n.nr) = (d.symbol, d.ex_date, d.kind, d.nr));

  -- What the owner entered himself counts for that share and day.
  insert into public.share_dividends as d (symbol, ex_date, kind, nr, rupees, words)
    select n.symbol, n.ex_date, n.kind, n.nr, n.rupees, n.words from _nse_dividends n
     where not exists (select 1 from public.share_dividends h where h.symbol = n.symbol and h.ex_date = n.ex_date and h.by_hand)
  on conflict (symbol, ex_date, kind, nr) do update
     set rupees = excluded.rupees, words = excluded.words, gone_at = null,
         doubt = case when d.rupees is distinct from excluded.rupees then null else d.doubt end,
         told_at = case when d.rupees is distinct from excluded.rupees then null else d.told_at end
   where not d.by_hand and d.done_at is null
     and (d.rupees is distinct from excluded.rupees or d.words <> excluded.words or d.gone_at is not null);
  get diagnostics v_new = row_count;
  return jsonb_build_object('ok', true, 'rows', v_rows, 'changed', v_new, 'gone', v_gone);
end $$;

create or replace function public.admin_dividend_by_hand(p_symbol text, p_ex_date date, p_rupees numeric) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_sym text := upper(trim(p_symbol)); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform pg_advisory_xact_lock(hashtext('dividends'));
  if p_rupees is null or p_rupees < 0 or p_ex_date is null or coalesce(v_sym, '') = '' then
    return jsonb_build_object('ok', false, 'why', 'Symbol, day and rupees a share are needed.');
  end if;
  if p_ex_date < greatest((select day from public.dividend_start), v_today - 90) or p_ex_date > v_today + 60 then
    return jsonb_build_object('ok', false, 'why', 'Too early or too late.');
  end if;
  if exists (select 1 from public.dividend_payouts p where p.symbol = v_sym and p.ex_date = p_ex_date and p.status in ('paid', 'taken_back')) then
    return jsonb_build_object('ok', false, 'why', 'It is paid already.');
  end if;
  update public.share_dividends d set gone_at = coalesce(d.gone_at, now()) where d.symbol = v_sym and d.ex_date = p_ex_date;
  insert into public.share_dividends (symbol, ex_date, kind, nr, rupees, words, by_hand)
    values (v_sym, p_ex_date, 'dividend', 1, p_rupees, 'Entered by hand', true)
  on conflict (symbol, ex_date, kind, nr) do update
     set rupees = excluded.rupees, words = excluded.words, by_hand = true, gone_at = null, doubt = null, told_at = null, done_at = null;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_take_back_dividend(p_symbol text, p_ex_date date, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_cash bigint; v_n int := 0; v_short int := 0; v_sum numeric := 0;
begin
  perform pg_advisory_xact_lock(hashtext('dividends'));
  for r in select p.id, p.user_id, p.value_paise from public.dividend_payouts p
            where p.symbol = upper(trim(p_symbol)) and p.ex_date = p_ex_date and p.status = 'paid' order by p.user_id, p.id loop
    select f.cash_paise into v_cash from public.portfolios f where f.user_id = r.user_id for update;
    if v_cash is null or v_cash < r.value_paise then v_short := v_short + 1; continue; end if;
    if not p_dry then
      update public.portfolios f set cash_paise = f.cash_paise - r.value_paise, updated_at = now() where f.user_id = r.user_id;
      update public.dividend_payouts p set status = 'taken_back' where p.id = r.id;
    end if;
    v_n := v_n + 1; v_sum := v_sum + r.value_paise;
  end loop;
  return jsonb_build_object('ok', true, 'dry', p_dry, 'taken_back', v_n, 'paise', v_sum, 'short', v_short);
end $$;

drop function if exists public.admin_dividend_by_hand(jsonb);
drop function if exists public._dividend_correct(text, date, numeric, boolean);
drop function if exists public._dividend_held(text, date);
commit;
