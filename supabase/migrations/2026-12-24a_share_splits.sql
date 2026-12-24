-- Share splits and bonus issues: a holding gets the new share count and the
-- matching average price, so the total paid stays the same. Ratios and dates
-- come from NSE corporate actions, never from the price move.
create table if not exists public.share_events (
  symbol   text not null,
  ex_date  date not null,
  factor   numeric(14,6) not null check (factor > 0 and factor <= 100),
  subject  text not null,
  added_at timestamptz not null default now(),
  primary key (symbol, ex_date)
);
create table if not exists public.holding_adjustments (
  id               uuid primary key default gen_random_uuid(),
  holding_id       uuid not null,
  user_id          uuid not null references auth.users(id) on delete cascade,
  symbol           text not null,
  ex_date          date not null,
  factor           numeric(14,6) not null,
  qty_before       numeric(18,6) not null,
  qty_after        numeric(18,6) not null,
  avg_before_paise bigint not null,
  avg_after_paise  bigint not null,
  applied_at       timestamptz not null default now(),
  unique (user_id, symbol, ex_date)
);
alter table public.share_events enable row level security;
alter table public.holding_adjustments enable row level security;
revoke all on public.share_events, public.holding_adjustments from anon, authenticated;

-- Applies every event whose ex-date has come. Skips a holding that was already
-- adjusted, first bought after the event, or traded since it (that one needs a
-- person to look). p_dry = true changes nothing and returns the plan.
create or replace function public.admin_apply_share_events(p_dry boolean default true)
returns table (symbol text, ex_date date, factor numeric, qty_before numeric, qty_after numeric,
               avg_before_paise bigint, avg_after_paise bigint, status text)
language plpgsql security definer set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  r record;
  v_qty numeric; v_avg bigint; v_open timestamptz; v_new_qty numeric; v_new_avg bigint; v_status text;
begin
  for r in
    select e.symbol, e.ex_date, e.factor, h.id, h.user_id
      from public.share_events e
      join public.holdings h on h.symbol = e.symbol and h.qty > 0
     where e.ex_date <= (now() at time zone 'Asia/Kolkata')::date
       and h.first_bought_at < (e.ex_date + time '09:15') at time zone 'Asia/Kolkata'
       and not exists (select 1 from public.holding_adjustments a
                        where a.user_id = h.user_id and a.symbol = h.symbol and a.ex_date = e.ex_date)
     order by e.symbol, e.ex_date, h.user_id
  loop
    v_open := (r.ex_date + time '09:15') at time zone 'Asia/Kolkata';
    if not p_dry then
      -- same lock order as apply_trade, so a trade cannot run in between
      perform 1 from public.portfolios p where p.user_id = r.user_id for update;
    end if;
    select h.qty, h.avg_cost_paise into v_qty, v_avg from public.holdings h where h.id = r.id;
    if v_qty is null then continue; end if;
    v_new_qty := round(v_qty * r.factor, 6);
    v_new_avg := round(v_avg / r.factor)::bigint;
    if exists (select 1 from public.transactions t
                where t.user_id = r.user_id and t.symbol = r.symbol and t.created_at >= v_open) then
      v_status := 'skipped: traded since';
    elsif v_new_qty >= 1000000000 or v_avg <= 0 then
      v_status := 'skipped: odd holding';
    elsif p_dry then
      v_status := 'would apply';
    else
      insert into public.holding_adjustments
        (holding_id, user_id, symbol, ex_date, factor, qty_before, qty_after, avg_before_paise, avg_after_paise)
        values (r.id, r.user_id, r.symbol, r.ex_date, r.factor, v_qty, v_new_qty, v_avg, v_new_avg);
      update public.holdings h set qty = v_new_qty, avg_cost_paise = v_new_avg, updated_at = now() where h.id = r.id;
      v_status := 'applied';
    end if;
    symbol := r.symbol; ex_date := r.ex_date; factor := r.factor; qty_before := v_qty;
    qty_after := v_new_qty; avg_before_paise := v_avg; avg_after_paise := v_new_avg; status := v_status;
    return next;
  end loop;
end $$;
revoke execute on function public.admin_apply_share_events(boolean) from public, anon, authenticated;
grant execute on function public.admin_apply_share_events(boolean) to service_role;

insert into public.share_events (symbol, ex_date, factor, subject) values
  ('TECHM',      '2026-11-30', 2,   'Bonus 1:1'),
  ('BOSCHLTD',   '2026-12-23', 20,  'Face value split Rs 10 to Rs 2, and Bonus 3:1'),
  ('PASHUPATI',  '2026-11-13', 2.5, 'Bonus 3:2'),
  ('KAPSTON',    '2026-12-10', 5,   'Face value split Rs 5 to Re 1'),
  ('SBCL',       '2026-12-24', 3,   'Bonus 2:1'),
  ('CONCORDBIO', '2026-11-04', 2,   'Bonus 1:1'),
  ('UTSSAV',     '2026-12-16', 2,   'Bonus 1:1')
on conflict (symbol, ex_date) do nothing;
