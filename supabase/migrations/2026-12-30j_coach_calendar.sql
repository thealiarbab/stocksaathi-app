-- "What is coming up in the market?" for Saathi (30 Dec 2026).
--
-- Saathi knew the IPOs and the holidays, but no company's result date, no RBI
-- meeting, no Budget and no Fed meeting. Company meetings come each evening from
-- NSE's event calendar (scripts/market_extras.py); the Fed's dates are typed in
-- from federalreserve.gov. RBI, Budget and results season already stand in
-- market_events (that table starts email drafts, so nothing is added there).

create table if not exists public.company_meetings (
  symbol     text not null,
  day        date not null,
  company    text not null,
  purpose    text not null,
  detail     text,
  updated_at timestamptz not null default now(),
  primary key (symbol, day, purpose)
);
create index if not exists company_meetings_day on public.company_meetings (day);
alter table public.company_meetings enable row level security;
revoke all on public.company_meetings from public, anon, authenticated;

create table if not exists public.coach_dates (
  starts_on date not null,
  ends_on   date not null,
  name      text not null,
  note      text,
  source    text not null,
  primary key (starts_on, name)
);
alter table public.coach_dates enable row level security;
revoke all on public.coach_dates from public, anon, authenticated;

insert into public.coach_dates (starts_on, ends_on, name, note, source)
select d::date, e::date, 'US Fed meeting on interest rates',
       'The decision comes on the second day, late in the evening in India. Tentative until the meeting before it.', 'federalreserve.gov, read 30 Dec 2026'
from (values ('2027-01-26','2027-01-27'), ('2027-03-16','2027-03-17'), ('2027-04-27','2027-04-28'), ('2027-06-08','2027-06-09'),
             ('2027-07-27','2027-07-28'), ('2027-09-14','2027-09-15'), ('2027-10-26','2027-10-27'), ('2027-11-16','2027-11-17')) v(d, e)
on conflict (starts_on, name) do nothing;

-- The evening job may bring the meetings as well.
create or replace function public.admin_ingest_company_meetings(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int := 0;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) = 0 then
    return jsonb_build_object('ok', true, 'meetings', 0);
  end if;
  insert into company_meetings (symbol, day, company, purpose, detail, updated_at)
  select distinct on (upper(x->>'symbol'), (x->>'day')::date, left(x->>'purpose', 80))
         upper(x->>'symbol'), (x->>'day')::date, left(x->>'company', 120), left(x->>'purpose', 80), left(x->>'detail', 300), now()
  from jsonb_array_elements(p) x
  where x->>'day' ~ '^\d{4}-\d{2}-\d{2}$' and coalesce(x->>'symbol', '') <> ''
    and coalesce(x->>'company', '') <> '' and coalesce(x->>'purpose', '') <> ''
  on conflict (symbol, day, purpose) do update
    set company = excluded.company, detail = excluded.detail, updated_at = now();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'meetings', n);
end $$;
revoke all on function public.admin_ingest_company_meetings(jsonb) from public, anon, authenticated;
grant execute on function public.admin_ingest_company_meetings(jsonb) to service_role;

-- p_symbols: the companies asked about (or the student's own); null = the largest.
-- A meeting NSE no longer lists (moved to another day) is left out: every run
-- touches the ones that still stand.
create or replace function public.coach_calendar(p_days int default 30, p_symbols text[] default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'Asia/Kolkata')::date as d, least(greatest(coalesce(p_days, 30), 1), 120) as n),
  ev as (
    select starts_on a, ends_on b, name, note, 1 as o from coach_dates
    union all
    select starts_on, coalesce(ends_on, starts_on), 'RBI decision on the repo rate', 'Meeting: ' || coalesce(note, ''), 1 from market_events where kind = 'rbi_policy'
    union all
    select starts_on, coalesce(ends_on, starts_on), name, note, 1 from market_events where kind in ('budget', 'results_season', 'fy_start')
    union all
    select day, day, 'NSE closed: ' || name, 'Trading holiday', 1 from nse_holidays
  ),
  meet as (
    select m.*, f.market_cap from company_meetings m left join fundamentals_cache f on f.symbol = m.symbol, t
    where m.day between t.d and t.d + t.n
      and m.updated_at > (select max(updated_at) from company_meetings) - interval '20 hours'
      and (p_symbols is null or m.symbol = any (p_symbols[1:60]))
    order by (p_symbols is null) desc, f.market_cap desc nulls last limit 25
  )
  select jsonb_build_object(
    'ok', true,
    'today', (select to_char(d, 'Dy, DD Mon YYYY') from t),
    'covers', (select n || ' days from today' from t),
    'market_dates', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('what', name,
        'on', to_char(a, 'Dy, DD Mon YYYY'), 'until', case when b > a then to_char(b, 'Dy, DD Mon YYYY') end, 'note', note)) order by a)
      from ev, t where b >= t.d and a <= t.d + t.n), '[]'::jsonb),
    'last_rbi_decision', (select to_char(max(starts_on), 'Dy, DD Mon YYYY') from market_events, t where kind = 'rbi_policy' and starts_on <= t.d),
    'company_meetings', coalesce((select jsonb_agg(jsonb_build_object('company', company, 'symbol', symbol,
        'on', to_char(day, 'Dy, DD Mon YYYY'), 'for', purpose, 'detail', detail) order by day, market_cap desc nulls last) from meet), '[]'::jsonb),
    'splits_and_bonuses', coalesce((select jsonb_agg(jsonb_build_object('symbol', symbol, 'ex_date', to_char(ex_date, 'Dy, DD Mon YYYY'), 'what', subject) order by ex_date)
      from share_events, t where ex_date between t.d and t.d + t.n and (p_symbols is null or symbol = any (p_symbols[1:60]))), '[]'::jsonb),
    'ipos_opening', coalesce((select jsonb_agg(jsonb_build_object('company', company, 'board', board, 'opens_on', to_char(opens_on, 'Dy, DD Mon YYYY'),
        'closes_on', to_char(closes_on, 'Dy, DD Mon YYYY')) order by opens_on) from ipo_calendar, t
      where p_symbols is null and closes_on >= t.d and opens_on <= t.d + t.n), '[]'::jsonb),
    'note', 'Company meetings are board meetings announced to NSE; companies usually announce a result date only 5 to 15 days ahead, so a missing company has not announced one yet: say that, never guess a date. Budget and results season are the usual dates. Use every weekday as written. Sources: NSE, RBI, the US Federal Reserve.');
$$;
revoke all on function public.coach_calendar(int, text[]) from public;
grant execute on function public.coach_calendar(int, text[]) to anon, authenticated;
