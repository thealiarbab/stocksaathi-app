-- Dividends come into the virtual cash (28 December 2026, NOT RUN YET).
--
-- Who:   everybody who held the share at the end of the last session before the
--        ex-date, counted from his trades, in the share size of that day. Sold on
--        the ex-date: still paid. Bought on it: not.
-- What:  shares x rupees a share, from NSE's list (scripts/sync_dividends.py posts
--        it every day). Interim, final and special ones each on their own row.
-- When:  30 days after the ex-date (NSE's list has no day of payment). From the
--        ex-date on the row stands as "coming" and the site shows it.
-- Where: portfolios.cash_paise, one row in dividend_payouts for each student and
--        dividend with the cash before and after, one line in his inbox. The number
--        of shares and the average price stay as they are.
-- A line without a clear amount, or one above a fifth of the share's last close, is
-- not paid; the owner is told once when a student holds the share. He settles it
-- with admin_dividend_by_hand(symbol, ex-date, rupees a share).
-- Nothing is paid for an ex-date before the day this file is run for the first time
-- (dividend_start). Running the file or the job twice changes nothing.
--
-- After 2026-12-24b, 2026-12-28h and 2026-12-31g. BEFORE the website, which reads
-- dividend_payouts. Old pages see no change until the first payment, 30 days later.
-- Undo: supabase/undo/2027-01-02i_dividends.undo.sql
begin;
set local lock_timeout = '3s';

create table if not exists public.dividend_start (
  only_one boolean primary key default true check (only_one),
  day date not null default (now() at time zone 'Asia/Kolkata')::date
);
insert into public.dividend_start default values on conflict do nothing;

create table if not exists public.share_dividends (
  symbol   text not null,
  ex_date  date not null,
  kind     text not null check (kind in ('dividend', 'interim', 'final', 'special', 'unclear')),
  nr       smallint not null default 1,
  rupees   numeric(14,6) check (rupees >= 0),      -- null: NSE's words give no clear amount
  words    text not null,
  by_hand  boolean not null default false,
  gone_at  timestamptz,                            -- NSE's list does not name it any more
  doubt    text,                                   -- why it is not paid
  told_at  timestamptz,                            -- the owner was told
  done_at  timestamptz,                            -- everybody is paid
  added_at timestamptz not null default now(),
  primary key (symbol, ex_date, kind, nr)
);
create index if not exists share_dividends_open on public.share_dividends (ex_date) where done_at is null;

create table if not exists public.dividend_payouts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  symbol      text not null,
  ex_date     date not null,
  kind        text not null,
  nr          smallint not null default 1,
  qty         numeric(18,6) not null,              -- shares held before the ex-date
  rupees      numeric(14,6) not null,
  value_paise bigint not null check (value_paise > 0),
  pay_on      date not null,
  status      text not null default 'coming' check (status in ('coming', 'paid', 'void', 'taken_back')),
  paid_at     timestamptz,
  cash_before bigint,
  cash_after  bigint,
  added_at    timestamptz not null default now(),
  unique (user_id, symbol, ex_date, kind, nr)
);
create index if not exists dividend_payouts_coming on public.dividend_payouts (pay_on) where status = 'coming';

alter table public.dividend_start enable row level security;
alter table public.share_dividends enable row level security;
alter table public.dividend_payouts enable row level security;
revoke all on public.dividend_start, public.share_dividends, public.dividend_payouts from public, anon, authenticated;
grant select on public.dividend_payouts to authenticated;
drop policy if exists dividend_payouts_own_read on public.dividend_payouts;
create policy dividend_payouts_own_read on public.dividend_payouts for select to authenticated
  using ((select auth.uid()) = user_id);

-- p: {"from", "to", "rows": [[symbol, ex_date, kind, nr, rupees or null, words], ...]},
-- everything NSE names between the two days. Only an ex-date whose money is not due
-- yet is taken or changed, so a correction by NSE can never pay a second time.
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

-- The daily run: who gets what of every dividend whose ex-date has come, and the
-- money of those whose 30 days are over. The shares are counted again on every run
-- until the money is paid.
create or replace function public.admin_run_dividends() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_tell text; v_coming int; v_void int; v_paid int := 0; v_students int := 0; v_sum numeric := 0; v_failed int := 0;
  r record; v_cash bigint; v_add bigint; v_n int; v_what text;
begin
  perform pg_advisory_xact_lock(hashtext('dividends'));

  update public.share_dividends d set doubt = format('%s a share is more than a fifth of the last close, %s', trim_scale(d.rupees), to_char(c.close_paise / 100.0, 'FM999999990.00'))
    from (select s.symbol, s.ex_date, s.kind, s.nr, e.close_paise from public.share_dividends s
           cross join lateral (select n.close_paise from public.nse_eod_prices n
                                where n.symbol = s.symbol and n.trade_date < s.ex_date and n.close_paise > 0
                                order by n.trade_date desc limit 1) e
           where s.done_at is null and s.ex_date <= v_today) c
   where (c.symbol, c.ex_date, c.kind, c.nr) = (d.symbol, d.ex_date, d.kind, d.nr)
     and d.done_at is null and d.gone_at is null and not d.by_hand and d.doubt is null and d.rupees * 100 > c.close_paise * 0.2;

  create temp table if not exists _dividend_shares
    (symbol text, ex_date date, kind text, nr smallint, user_id uuid, qty numeric, rupees numeric, value_paise numeric) on commit drop;
  truncate _dividend_shares;
  with due as (
    select d.symbol, d.ex_date, d.kind, d.nr, d.rupees, public._share_event_open(d.ex_date) as open_at
      from public.share_dividends d
     where d.done_at is null and d.gone_at is null and public._share_event_open(d.ex_date) <= now()
       and d.ex_date >= (select day from public.dividend_start)
  ), days as (select distinct symbol, ex_date, open_at from due),
  -- An evening fill belongs to its session, also when it is booked the next day.
  moves as (
    select y.symbol, y.ex_date, y.open_at, t.user_id, case t.side when 'BUY' then t.qty else -t.qty end as qty,
           coalesce((select ((f->>'session')::date + time '15:30') at time zone 'Asia/Kolkata'
                       from jsonb_array_elements(case when jsonb_typeof(t.bias_flags) = 'array' then t.bias_flags else '[]'::jsonb end) f
                      where f->>'via' = 'eod_sweep' and f->>'session' is not null limit 1), t.created_at) as at
      from days y join public.transactions t on t.symbol = y.symbol
  ), held as (
    -- Splits up to the day before. One on the ex-date itself comes after it: the
    -- dividend is for the old share.
    select m.symbol, m.ex_date, m.user_id, round(sum(m.qty * coalesce(
             (select round(exp(sum(ln(e.factor)))::numeric, 6) from public.share_events e
               where e.symbol = m.symbol and e.ex_date < m.ex_date and public._share_event_open(e.ex_date) > m.at), 1)), 6) as qty
      from moves m where m.at < m.open_at
     group by 1, 2, 3
  )
  insert into _dividend_shares
    select d.symbol, d.ex_date, d.kind, d.nr, h.user_id, h.qty, d.rupees, round(h.qty * d.rupees * 100)
      from due d join held h on h.symbol = d.symbol and h.ex_date = d.ex_date
     where h.qty > 0;

  -- Held, and no clear amount: a person has to look. Once for each.
  with open_ones as (
    update public.share_dividends d set told_at = now()
     where d.told_at is null and d.done_at is null and d.gone_at is null and (d.rupees is null or d.doubt is not null)
       and exists (select 1 from _dividend_shares s where s.symbol = d.symbol and s.ex_date = d.ex_date)
    returning d.symbol, d.ex_date, coalesce(d.doubt, d.words) as why
  ) select string_agg(symbol || ' ' || ex_date || ': ' || why, '; ' order by ex_date, symbol) into v_tell from open_ones;
  if v_tell is not null then
    perform public._ops_notify('dividend-unclear', interval '0 seconds', 'A dividend waits for its amount', v_tell);
  end if;

  delete from _dividend_shares s using public.share_dividends d
   where (d.symbol, d.ex_date, d.kind, d.nr) = (s.symbol, s.ex_date, s.kind, s.nr)
     and (d.rupees is null or d.doubt is not null or s.value_paise < 1 or s.value_paise > 1000000000000000);

  insert into public.dividend_payouts as p (user_id, symbol, ex_date, kind, nr, qty, rupees, value_paise, pay_on)
    select s.user_id, s.symbol, s.ex_date, s.kind, s.nr, s.qty, s.rupees, s.value_paise::bigint, s.ex_date + 30
      from _dividend_shares s join auth.users u on u.id = s.user_id
  on conflict (user_id, symbol, ex_date, kind, nr) do update
     set qty = excluded.qty, rupees = excluded.rupees, value_paise = excluded.value_paise, status = 'coming'
   where p.status in ('coming', 'void')
     and (p.status, p.qty, p.rupees, p.value_paise) is distinct from ('coming', excluded.qty, excluded.rupees, excluded.value_paise);
  get diagnostics v_coming = row_count;
  update public.dividend_payouts p set status = 'void'
   where p.status = 'coming'
     and not exists (select 1 from _dividend_shares s
                      where (s.user_id, s.symbol, s.ex_date, s.kind, s.nr) = (p.user_id, p.symbol, p.ex_date, p.kind, p.nr));
  get diagnostics v_void = row_count;

  for r in select distinct p.user_id from public.dividend_payouts p where p.status = 'coming' and p.pay_on <= v_today order by 1 loop
    begin
      -- The lock every trade takes first.
      select f.cash_paise into v_cash from public.portfolios f where f.user_id = r.user_id for update;
      if not found then continue; end if;
      with now_paid as (
        update public.dividend_payouts p set status = 'paid', paid_at = now(), cash_before = v_cash + x.before, cash_after = v_cash + x.before + p.value_paise
          from (select q.id, coalesce(sum(q.value_paise) over (order by q.ex_date, q.symbol, q.kind, q.nr rows between unbounded preceding and 1 preceding), 0)::bigint as before
                  from public.dividend_payouts q where q.user_id = r.user_id and q.status = 'coming' and q.pay_on <= v_today) x
         where p.id = x.id and p.status = 'coming'
        returning p.symbol, p.qty, p.rupees, p.value_paise
      )
      select sum(value_paise)::bigint, count(*),
             case when count(*) = 1 then min(format('%s: ₹%s a share. You held %s.', symbol,
                    case when scale(trim_scale(rupees)) > 2 then trim_scale(rupees)::text else to_char(rupees, 'FM99,99,99,990.00') end, trim_scale(qty)))
                  else string_agg(symbol || ' ₹' || to_char(value_paise / 100.0, 'FM99,99,99,99,990.00'), ', ' order by symbol) || '.' end
        into v_add, v_n, v_what from now_paid;
      update public.portfolios f set cash_paise = v_cash + v_add, updated_at = now() where f.user_id = r.user_id;
      insert into public.notifications (user_id, kind, category, title, body, url, payload)
        values (r.user_id, 'dividend', 'account', 'Dividend: ₹' || to_char(v_add / 100.0, 'FM99,99,99,99,990.00') || ' is in your cash',
                left(v_what, 300), '/portfolio?view=trades', jsonb_build_object('total_paise', v_add));
      v_students := v_students + 1; v_paid := v_paid + v_n; v_sum := v_sum + v_add;
    exception when others then
      v_failed := v_failed + 1;
      raise warning 'dividends of %: %', r.user_id, sqlerrm;
    end;
  end loop;
  if v_failed > 0 then
    perform public._ops_notify('dividend-failed', interval '20 hours', 'Dividends were not paid', format('%s students. The next run tries again.', v_failed));
  end if;

  update public.share_dividends d set done_at = now()
   where d.done_at is null and d.ex_date + 30 <= v_today
     and not (d.gone_at is null and (d.rupees is null or d.doubt is not null) and d.ex_date + 90 > v_today)   -- waits for the owner
     and not exists (select 1 from public.dividend_payouts p
                      where p.status = 'coming' and (p.symbol, p.ex_date, p.kind, p.nr) = (d.symbol, d.ex_date, d.kind, d.nr));
  return jsonb_build_object('ok', true, 'coming_changed', v_coming, 'void', v_void, 'paid', v_paid, 'students', v_students,
                            'paid_paise', v_sum, 'failed', v_failed, 'unclear', v_tell);
end $$;

-- The owner's word on one share and day, also for a share NSE does not list: all of
-- it, in rupees a share. 0: no dividend. It takes the place of NSE's lines.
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

-- Takes a paid dividend back, for one that was wrong. A student who has less cash
-- than that keeps it and is counted under "short". It is not paid again.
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

-- A share with a new name keeps its dividends.
create or replace function public._dividends_new_name() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.share_dividends d set symbol = new.new_symbol where d.symbol = new.old_symbol
     and not exists (select 1 from public.share_dividends x where (x.symbol, x.ex_date, x.kind, x.nr) = (new.new_symbol, d.ex_date, d.kind, d.nr));
  update public.share_dividends d set gone_at = now() where d.symbol = new.old_symbol and d.gone_at is null;
  update public.dividend_payouts p set symbol = new.new_symbol where p.symbol = new.old_symbol
     and not exists (select 1 from public.dividend_payouts x where (x.user_id, x.symbol, x.ex_date, x.kind, x.nr) = (p.user_id, new.new_symbol, p.ex_date, p.kind, p.nr));
  return null;
end $$;
create or replace trigger trg_dividends_new_name after update of applied_at on public.symbol_changes
  for each row when (old.applied_at is null and new.applied_at is not null) execute function public._dividends_new_name();

-- The owner's list of accounts: a ninth number, dividends paid. Without it they
-- would count there as money put in from outside.
do $mig$
declare v_def text := replace(pg_get_functiondef('public.admin_returns()'::regprocedure), E'\r', '');
  v_old1 constant text := 'coalesce(t.bought, 0), coalesce(t.sold, 0)))';
  v_new1 constant text := 'coalesce(t.bought, 0), coalesce(t.sold, 0), coalesce(dv.v, 0)))';
  v_old2 constant text := 'left join trades t on t.user_id = p.user_id;';
  v_new2 constant text := 'left join trades t on t.user_id = p.user_id
    left join (select user_id, sum(value_paise) v from public.dividend_payouts where status = ''paid'' group by 1) dv on dv.user_id = p.user_id;';
begin
  if position('dividend_payouts' in v_def) > 0 then return; end if;   -- done already
  if position(v_old1 in v_def) = 0 or position(v_old2 in v_def) = 0 then
    raise exception 'STOP: the text of admin_returns is not the one expected. Nothing was changed.';
  end if;
  execute replace(replace(v_def, v_old1, v_new1), v_old2, replace(v_new2, E'\r', ''));
end $mig$;

revoke execute on function public.admin_ingest_dividends(jsonb), public.admin_run_dividends(), public.admin_dividend_by_hand(text, date, numeric),
  public.admin_take_back_dividend(text, date, boolean), public._dividends_new_name() from public, anon, authenticated;
grant execute on function public.admin_ingest_dividends(jsonb), public.admin_run_dividends(), public.admin_dividend_by_hand(text, date, numeric),
  public.admin_take_back_dividend(text, date, boolean) to service_role;

-- 09:16 in India on every day: the ex-date begins at 09:15, and the day a student
-- was told can be a Sunday.
select cron.schedule('dividends', '46 3 * * *', $c$set statement_timeout = '120s'; select public.admin_run_dividends()$c$);
commit;
