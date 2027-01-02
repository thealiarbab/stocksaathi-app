-- Dividends: nothing twice, nothing half, and a wrong one can be put right
-- (1 January 2027, NOT RUN YET). Best before 29 January 2027, the first payment.
--
-- 1. The notice about a line that is not clear names the clear lines of the same day
--    too: the owner's number stands for the whole day. Two lines of one kind on one
--    day (two dividends, or one that was corrected) are paid, and he is told.
-- 2. admin_dividend_by_hand(p jsonb), for the page Tools, Markets: it refuses a symbol
--    without a price, asks again above a fifth of the last close and below what the
--    clear lines say, and answers with the students and the sum. The function with
--    three values goes the same way.
-- 3. After the payment his number is the right one for the day: what is missing comes
--    into the cash, what was too much goes out, as far as there is cash. The student
--    gets a line in his inbox. Taking back works the same way, with 0.
-- 4. NSE moves the day of a dividend the owner entered (up to 5 days): it counts once.
--    A second dividend close by that NSE had named before stays one of its own.
-- 5. NSE writes the new name of a share that is not moved here yet: who still has the
--    old name keeps his dividend. The check against the last close finds the old name.
--
-- After 2027-01-02i. In any order with 2027-01-04b and 2027-01-04g. BEFORE the website.
-- No row changes by running it. Running it twice changes nothing. When 02i is run
-- again, run this one again.
-- Undo: supabase/undo/2027-01-08k_dividends_by_hand_and_moved.undo.sql
begin;
set local lock_timeout = '3s';

create or replace function public.admin_ingest_dividends(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_from date := greatest((p->>'from')::date, v_today - 29, (select day from public.dividend_start));
  v_to date := least((p->>'to')::date, v_today + 60);
  v_rows int; v_gone int; v_known int; v_new int; own record;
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
  -- NSE writes the new name already, and here the share is not moved yet: the line counts
  -- for the old name too, as long as nobody else trades under it.
  insert into _nse_dividends
    select distinct on (1, 2, 3, 4) s.old_symbol, n.ex_date, n.kind, n.nr, n.rupees, n.words
      from _nse_dividends n join public.symbol_changes s on s.new_symbol = n.symbol and s.applied_at is null and s.changed_on > n.ex_date - 90
     where not exists (select 1 from public.nse_eod_prices e where e.symbol = s.old_symbol and e.trade_date >= s.changed_on)
       and not exists (select 1 from _nse_dividends o where o.symbol = s.old_symbol and o.ex_date = n.ex_date)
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
  -- The owner had entered one, and NSE names it for another day close by: the same
  -- dividend. Paid already: his stays. Else NSE's day takes its place, with his amount
  -- when NSE's words are still not clear.
  for own in
    select distinct on (h.symbol, h.ex_date) h.symbol, h.ex_date, h.rupees, n.ex_date as nse_day,
           h.done_at is not null or exists (select 1 from public.dividend_payouts q where q.symbol = h.symbol and q.ex_date = h.ex_date and q.status in ('paid', 'taken_back')) as used,
           exists (select 1 from _nse_dividends u where u.symbol = h.symbol and u.ex_date = n.ex_date and u.rupees is null) as unclear
      from public.share_dividends h join _nse_dividends n on n.symbol = h.symbol and abs(n.ex_date - h.ex_date) between 1 and 5
     where h.by_hand and h.gone_at is null
       and not exists (select 1 from _nse_dividends o where o.symbol = h.symbol and o.ex_date = h.ex_date)
       and not exists (select 1 from public.share_dividends o where o.symbol = h.symbol and o.ex_date = n.ex_date and o.by_hand and o.gone_at is null)
       -- His day too old by now to stand in the list, and the other one known before: two dividends, not one moved.
       and (h.ex_date between v_from and v_to
            or not exists (select 1 from public.share_dividends o where o.symbol = h.symbol and o.ex_date = n.ex_date and o.gone_at is null))
     order by h.symbol, h.ex_date, abs(n.ex_date - h.ex_date)
  loop
    if not exists (select 1 from _nse_dividends n where n.symbol = own.symbol and n.ex_date = own.nse_day) then continue; end if;   -- it was another one of his
    if own.used then
      delete from _nse_dividends n where n.symbol = own.symbol and n.ex_date = own.nse_day;
      continue;
    end if;
    update public.share_dividends d set gone_at = now() where d.symbol = own.symbol and d.ex_date = own.ex_date and d.by_hand;
    if own.unclear then
      update public.share_dividends d set gone_at = coalesce(d.gone_at, now()) where d.symbol = own.symbol and d.ex_date = own.nse_day;
      insert into public.share_dividends (symbol, ex_date, kind, nr, rupees, words, by_hand)
        values (own.symbol, own.nse_day, 'dividend', 1, own.rupees, 'Entered by hand', true)
      on conflict (symbol, ex_date, kind, nr) do update
         set rupees = excluded.rupees, words = excluded.words, by_hand = true, gone_at = null, doubt = null, told_at = null, done_at = null;
    end if;
  end loop;

  -- Also NSE's line beside one of his: the two can meet when a share gets its new name.
  update public.share_dividends d set gone_at = now()
   where d.ex_date between v_from and v_to and not d.by_hand and d.gone_at is null
     and (not exists (select 1 from _nse_dividends n where (n.symbol, n.ex_date, n.kind, n.nr) = (d.symbol, d.ex_date, d.kind, d.nr))
       or exists (select 1 from public.share_dividends h where h.symbol = d.symbol and h.ex_date = d.ex_date and h.by_hand and h.gone_at is null));

  -- What the owner entered himself counts for that share and day.
  insert into public.share_dividends as d (symbol, ex_date, kind, nr, rupees, words)
    select n.symbol, n.ex_date, n.kind, n.nr, n.rupees, n.words from _nse_dividends n
     where not exists (select 1 from public.share_dividends h where h.symbol = n.symbol and h.ex_date = n.ex_date and h.by_hand and h.gone_at is null)
  on conflict (symbol, ex_date, kind, nr) do update
     set rupees = excluded.rupees, words = excluded.words, gone_at = null, by_hand = false,
         doubt = case when d.rupees is distinct from excluded.rupees then null else d.doubt end,
         told_at = case when d.rupees is distinct from excluded.rupees then null else d.told_at end
   where (not d.by_hand or d.gone_at is not null) and d.done_at is null
     and (d.rupees is distinct from excluded.rupees or d.words <> excluded.words or d.gone_at is not null);
  get diagnostics v_new = row_count;
  return jsonb_build_object('ok', true, 'rows', v_rows, 'changed', v_new, 'gone', v_gone);
end $$;

do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_run_dividends()'::regprocedure), E'\r', '');
  v_new text; v_from text[]; v_to text[]; i int;
begin
  if position('v_twice' in v_def) > 0 then return; end if;   -- done already
  v_from := array[
    replace($t$  v_tell text; v_coming int;$t$, E'\r', ''),
    replace($t$                                where n.symbol = s.symbol and n.trade_date < s.ex_date and n.close_paise > 0
$t$, E'\r', ''),
    replace($t$    returning d.symbol, d.ex_date, coalesce(d.doubt, d.words) as why
  ) select string_agg(symbol || ' ' || ex_date || ': ' || why, '; ' order by ex_date, symbol) into v_tell from open_ones;
  if v_tell is not null then
    perform public._ops_notify('dividend-unclear', interval '0 seconds', 'A dividend waits for its amount', v_tell);
  end if;
$t$, E'\r', '')];
  v_to := array[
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

-- Who held a share at the end of the last session before a day, or holds it now when
-- the day is still to come. Counted as in admin_run_dividends(); only for the numbers
-- the owner reads before he says yes.
create or replace function public._dividend_held(p_symbol text, p_ex_date date) returns table (user_id uuid, qty numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.user_id, round(sum(m.qty * coalesce(
           (select round(exp(sum(ln(e.factor)))::numeric, 12) from public.share_events e
             where e.symbol = p_symbol and e.ex_date < p_ex_date and public._share_event_open(e.ex_date) > m.at), 1)), 6)
    from (select t.user_id, case t.side when 'BUY' then t.qty else -t.qty end as qty,
                 coalesce((select ((f->>'session')::date + time '15:30') at time zone 'Asia/Kolkata'
                             from jsonb_array_elements(case when jsonb_typeof(t.bias_flags) = 'array' then t.bias_flags else '[]'::jsonb end) f
                            where f->>'via' = 'eod_sweep' and f->>'session' is not null limit 1), t.created_at) as at
            from public.transactions t where t.symbol = p_symbol) m
   where m.at < public._share_event_open(p_ex_date)
   group by 1 having round(sum(m.qty), 6) > 0
$$;

-- Brings a day that was paid to the right amount a share, 0 for none. Every student
-- once: what is missing comes in, what was too much goes out, never more than his cash.
-- The old rows stay as "taken_back" when it gets less, so it can be read what was paid.
-- So does the row of a student who was not paid yet because his account could not be
-- written: the next run leaves it alone, and a later correction still finds him.
create or replace function public._dividend_correct(p_symbol text, p_ex_date date, p_rupees numeric, p_dry boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_cash bigint; v_go bigint; v_kept bigint; v_in numeric := 0; v_out numeric := 0; v_n int := 0; v_short int := 0;
  rs constant text := 'FM99,99,99,99,990.00';
begin
  for r in select p.user_id, max(p.qty) as qty, coalesce(sum(p.value_paise) filter (where p.status = 'paid'), 0)::bigint as paid,
                  coalesce(sum(p.rupees) filter (where p.status = 'paid'), 0) as rate, max(p.pay_on) as pay_on,
                  min(p.paid_at) filter (where p.status = 'paid') as paid_at,
                  coalesce(min(p.kind) filter (where p.status = 'paid'), 'dividend') as kind
             from public.dividend_payouts p
            where p.symbol = p_symbol and p.ex_date = p_ex_date and p.status in ('paid', 'taken_back', 'coming')
            group by 1 order by 1 loop
    select f.cash_paise into v_cash from public.portfolios f where f.user_id = r.user_id for update;
    if not found then continue; end if;
    v_go := round(r.qty * p_rupees * 100)::bigint - r.paid;
    if v_go < 0 and v_cash + v_go < 0 then v_go := -greatest(v_cash, 0); v_short := v_short + 1; end if;
    if not p_dry then
      update public.dividend_payouts p set status = 'taken_back' where p.user_id = r.user_id and p.symbol = p_symbol and p.ex_date = p_ex_date and p.status = 'coming';
    end if;
    if v_go = 0 then continue; end if;
    v_n := v_n + 1; v_in := v_in + greatest(v_go, 0); v_out := v_out + greatest(-v_go, 0);
    if p_dry then continue; end if;
    v_kept := r.paid + v_go;
    if v_go < 0 then
      update public.dividend_payouts p set status = 'taken_back'
       where p.user_id = r.user_id and p.symbol = p_symbol and p.ex_date = p_ex_date and p.status = 'paid';
    end if;
    if v_kept > 0 then
      insert into public.dividend_payouts (user_id, symbol, ex_date, kind, nr, qty, rupees, value_paise, pay_on, status, paid_at, cash_before, cash_after)
        select r.user_id, p_symbol, p_ex_date, case when v_go < 0 then r.kind else 'dividend' end, coalesce(max(p.nr), 0) + 1, r.qty,
               case when v_go > 0 and p_rupees > r.rate then p_rupees - r.rate
                    when v_go < 0 and v_kept = round(r.qty * p_rupees * 100) then p_rupees
                    else greatest(round((case when v_go > 0 then v_go else v_kept end) / 100.0 / r.qty, 2), 0.01) end,
               case when v_go > 0 then v_go else v_kept end, r.pay_on, 'paid', case when v_go > 0 then now() else coalesce(r.paid_at, now()) end, v_cash, v_cash + v_go
          from public.dividend_payouts p
         where p.user_id = r.user_id and p.symbol = p_symbol and p.ex_date = p_ex_date and p.kind = case when v_go < 0 then r.kind else 'dividend' end;
    end if;
    update public.portfolios f set cash_paise = f.cash_paise + v_go, updated_at = now() where f.user_id = r.user_id;
    insert into public.notifications (user_id, kind, category, title, body, url, payload)
      values (r.user_id, 'dividend', 'account',
              case when v_go > 0 then 'Dividend: ₹' || to_char(v_go / 100.0, rs) || ' more is in your cash'
                   else 'Dividend corrected: ₹' || to_char(-v_go / 100.0, rs) || ' went out of your cash' end,
              case when p_rupees = 0 then p_symbol || ' paid no dividend on that day.'
                   else format('%s paid ₹%s a share. You held %s, so ₹%s is right.', p_symbol,
                          case when scale(trim_scale(p_rupees)) > 2 then trim_scale(p_rupees)::text else to_char(p_rupees, 'FM99,99,99,990.00') end,
                          trim_scale(r.qty), to_char(round(r.qty * p_rupees * 100) / 100.0, rs)) end,
              '/portfolio?view=trades', jsonb_build_object('total_paise', v_go));
  end loop;
  return jsonb_build_object('students', v_n, 'in_paise', v_in, 'out_paise', v_out, 'short', v_short);
end $$;

-- p null: the list only. {symbol, day, rupees}: the owner's word on one share and day,
-- all of it, in rupees a share; 0 is no dividend. It takes the place of NSE's lines.
--   dry:    only say what would happen
--   sure:   yes, also above a fifth of the close, or below the clear lines of that day
--   remove: take his own entry out again, as long as nothing is paid
create or replace function public.admin_dividend_by_hand(p jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today constant date := (now() at time zone 'Asia/Kolkata')::date;
  v_sym text := upper(trim(coalesce(p->>'symbol', ''))); v_day date; v_rs numeric; v_why text; v_ask text; v_res jsonb := '{}'::jsonb;
  v_paid boolean; v_close bigint; v_clear numeric; v_open boolean; v_near record;
  v_dry constant boolean := coalesce((p->>'dry')::boolean, false); v_sure constant boolean := coalesce((p->>'sure')::boolean, false);
begin
  if p is not null then
    perform pg_advisory_xact_lock(hashtext('dividends'));
    begin
      v_day := (p->>'day')::date; v_rs := round((p->>'rupees')::numeric, 6);
    exception when others then v_why := 'The day or the amount cannot be read.';
    end;
    v_paid := exists (select 1 from public.dividend_payouts x where x.symbol = v_sym and x.ex_date = v_day and x.status in ('paid', 'taken_back'));
    if v_why is null and (v_sym = '' or v_day is null) then v_why := 'Symbol, day and rupees a share are needed.'; end if;

    if v_why is null and coalesce((p->>'remove')::boolean, false) then
      if v_paid then v_why := 'It is paid already. Enter the right amount, or 0 for no dividend.';
      elsif v_day <= v_today - 29 then v_why := 'NSE''s list is not read again for that day. Enter the right amount, or 0 for no dividend.';
      else
        update public.share_dividends d set gone_at = now() where d.symbol = v_sym and d.ex_date = v_day and d.by_hand and d.gone_at is null;
        if not found then v_why := 'It is not one of yours.';
        else update public.dividend_payouts x set status = 'void' where x.symbol = v_sym and x.ex_date = v_day and x.status = 'coming'; end if;
      end if;
    elsif v_why is null then
      if v_rs is null or v_rs < 0 or v_rs >= 1000000 then
        v_why := 'Symbol, day and rupees a share are needed.';
      elsif v_day < greatest((select day from public.dividend_start), v_today - 90) or v_day > v_today + 60 then
        v_why := 'Too early or too late.';
      elsif not exists (select 1 from public.nse_eod_prices n where n.symbol = v_sym and n.trade_date > v_today - 90)
        and not exists (select 1 from public.bse_eod_prices b where b.symbol = v_sym and b.trade_date > v_today - 90)
        and not exists (select 1 from public.mf_master m where m.symbol = v_sym) then
        v_why := format('No price of %s in the last 90 days. Is the symbol right?', v_sym);
      elsif not exists (select 1 from public.share_dividends d where d.symbol = v_sym and d.ex_date = v_day and (d.gone_at is null or v_paid)) then
        select d.ex_date, d.by_hand into v_near from public.share_dividends d
         where d.symbol = v_sym and d.gone_at is null and abs(d.ex_date - v_day) <= 5 order by abs(d.ex_date - v_day) limit 1;
        if found then
          v_why := format(case when v_near.by_hand then 'You entered one for %s on %s. Take that one out first.' else 'NSE names one for %s on %s. Enter the amount for that day.' end,
                          v_sym, to_char(v_near.ex_date, 'FMDD Mon YYYY'));
        end if;
      end if;
    end if;

    if v_why is null and not coalesce((p->>'remove')::boolean, false) then
      select c.close_paise into v_close from (
          select n.trade_date, n.close_paise from public.nse_eod_prices n
           where n.symbol = any (array(select v_sym union all select g.old_symbol from public.symbol_changes g where g.new_symbol = v_sym)) and n.trade_date < v_day and n.close_paise > 0
          union all select b.trade_date, b.close_paise from public.bse_eod_prices b where b.symbol = v_sym and b.trade_date < v_day and b.close_paise > 0) c
       order by c.trade_date desc limit 1;
      select sum(d.rupees) filter (where d.rupees is not null and d.doubt is null), bool_or(d.rupees is null or d.doubt is not null) into v_clear, v_open
        from public.share_dividends d where d.symbol = v_sym and d.ex_date = v_day and d.gone_at is null and not d.by_hand;
      if v_rs * 100 > v_close * 0.2 then
        v_ask := format('%s a share is more than a fifth of the last close, %s.', to_char(v_rs, 'FM999999990.009999'), to_char(v_close / 100.0, 'FM999999990.00'));
      elsif v_open and v_rs < v_clear then
        v_ask := format('The clear lines of that day are %s a share already. Your number stands for the whole day.', to_char(v_clear, 'FM999999990.009999'));
      end if;
      if v_paid then
        v_res := public._dividend_correct(v_sym, v_day, v_rs, v_dry or (v_ask is not null and not v_sure));
      else
        select jsonb_build_object('students', count(*), 'in_paise', coalesce(sum(round(h.qty * v_rs * 100)), 0), 'pay_on', greatest(v_day + 30, v_today)) into v_res
          from public._dividend_held(v_sym, v_day) h join public.portfolios f on f.user_id = h.user_id where round(h.qty * v_rs * 100) >= 1;
      end if;
      v_res := v_res || jsonb_build_object('paid_before', v_paid, 'symbol', v_sym, 'day', v_day, 'rupees', v_rs);
      if v_dry then v_res := v_res || jsonb_build_object('dry', true, 'ask', v_ask);
      elsif v_ask is not null and not v_sure then v_why := v_ask || ' Nothing was entered. Say "sure" when it is right.';
      else
        update public.share_dividends d set gone_at = coalesce(d.gone_at, now()) where d.symbol = v_sym and d.ex_date = v_day;
        insert into public.share_dividends (symbol, ex_date, kind, nr, rupees, words, by_hand, done_at)
          values (v_sym, v_day, 'dividend', 1, v_rs, 'Entered by hand', true, case when v_paid then now() end)
        on conflict (symbol, ex_date, kind, nr) do update
           set rupees = excluded.rupees, words = excluded.words, by_hand = true, gone_at = null, doubt = null, told_at = null, done_at = excluded.done_at;
      end if;
    end if;
  end if;
  -- What is open or was paid in the last 60 days and concerns a student, or was entered by hand.
  return v_res || jsonb_build_object('ok', v_why is null, 'why', v_why, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('symbol', l.symbol, 'day', l.ex_date, 'kind', l.kind, 'rupees', l.rupees, 'words', l.words, 'doubt', l.doubt, 'by_hand', l.by_hand,
                       'pay_on', l.ex_date + 30, 'done', l.done_at is not null, 'students', l.students, 'paise', l.paise)
                     order by (l.rupees is null or l.doubt is not null) desc, l.ex_date, l.symbol, l.kind, l.nr)
      from (select d.*, x.students, x.paise from public.share_dividends d
              left join lateral (select count(distinct q.user_id) as students, coalesce(sum(q.value_paise), 0) as paise from public.dividend_payouts q
                                  where q.symbol = d.symbol and q.ex_date = d.ex_date and q.status in ('coming', 'paid')
                                    and (d.by_hand or (q.kind, q.nr) = (d.kind, d.nr))) x on true
             where d.gone_at is null and (d.done_at is null or d.ex_date > v_today - 90)
               and (x.students > 0 or d.by_hand or (d.told_at is not null and d.done_at is null))
             order by d.ex_date desc limit 400) l), '[]'::jsonb));
end $$;

create or replace function public.admin_dividend_by_hand(p_symbol text, p_ex_date date, p_rupees numeric) returns jsonb
language sql security definer set search_path = public, pg_temp as $$
  select public.admin_dividend_by_hand(jsonb_build_object('symbol', p_symbol, 'day', p_ex_date, 'rupees', p_rupees)) - 'rows'
$$;

-- Takes a paid dividend back, for one that was wrong. Who has less cash than that
-- gives what he has and is counted under "short".
create or replace function public.admin_take_back_dividend(p_symbol text, p_ex_date date, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('dividends'));
  if not exists (select 1 from public.dividend_payouts x where x.symbol = upper(trim(p_symbol)) and x.ex_date = p_ex_date and x.status = 'paid') then
    return jsonb_build_object('ok', true, 'dry', p_dry, 'taken_back', 0, 'paise', 0, 'short', 0);   -- nothing is paid yet
  end if;
  v := public._dividend_correct(upper(trim(p_symbol)), p_ex_date, 0, p_dry);
  return jsonb_build_object('ok', true, 'dry', p_dry, 'taken_back', v->'students', 'paise', v->'out_paise', 'short', v->'short');
end $$;

revoke execute on function public.admin_ingest_dividends(jsonb), public._dividend_held(text, date), public._dividend_correct(text, date, numeric, boolean),
  public.admin_dividend_by_hand(jsonb), public.admin_dividend_by_hand(text, date, numeric), public.admin_take_back_dividend(text, date, boolean) from public, anon, authenticated;
grant execute on function public.admin_ingest_dividends(jsonb), public.admin_dividend_by_hand(jsonb), public.admin_dividend_by_hand(text, date, numeric),
  public.admin_take_back_dividend(text, date, boolean) to service_role;
commit;
