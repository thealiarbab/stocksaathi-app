-- The largest companies in the same line of business, for "why did X fall?".
-- 30 Dec 2026: BSE fell 6.3%, no report named a reason, and the answer stopped there.
-- Angel One, CDSL and MCX had fallen the same day: that is the part a student can learn from.
create or replace function public.coach_peers(p_symbol text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (select symbol, industry from fundamentals_cache where symbol = upper(left(p_symbol, 40)) and industry is not null limit 1),
  near as (
    select f.symbol, f.name, f.market_cap from fundamentals_cache f, me
    where f.industry = me.industry and f.symbol <> me.symbol and f.market_cap >= 1e10
    order by f.market_cap desc limit 8
  )
  select jsonb_build_object('industry', (select industry from me),
    'peers', coalesce((select jsonb_agg(jsonb_build_object('symbol', symbol, 'name', name) order by market_cap desc) from near), '[]'::jsonb));
$$;
revoke all on function public.coach_peers(text) from public;
grant execute on function public.coach_peers(text) to anon, authenticated;
