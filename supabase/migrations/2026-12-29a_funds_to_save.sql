-- Which funds need a saved copy of their past NAVs (mf_nav_history).
-- Read only. Called by handlers/admin-warm-funds.py, server only.
-- Wanted: funds held, waiting in an order, or opened in the last 100 days, that
-- have no copy from the last 7 days. No copy first, then in random order, so a
-- fund mfapi.in never answers for cannot block the others.
-- Undo: revert the handler; nothing else calls this.
create or replace function public.admin_funds_to_save(p_limit int default 4)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with wanted as (
    select substring(subject from '^MF_([0-9]{1,6})$') as code
      from public.user_events
     where kind = 'stock_view' and subject like 'MF\_%'
       and occurred_at > now() - interval '100 days'
    union
    select substring(symbol from '^MF_([0-9]{1,6})$') from public.holdings where symbol like 'MF\_%'
    union
    select substring(symbol from '^MF_([0-9]{1,6})$') from public.limit_orders
     where status = 'pending' and symbol like 'MF\_%'
  ), missing as (
    select w.code, h.saved_at
      from wanted w
      join public.mf_master f on f.amfi_code = w.code
      left join public.mf_nav_history h on h.amfi_code = w.code
     where h.saved_at is null or h.saved_at < now() - interval '7 days'
  ), pick as (
    select code from missing
     order by (saved_at is null) desc, random()
     limit least(greatest(p_limit, 1), 20)
  )
  select jsonb_build_object(
    'codes', coalesce((select jsonb_agg(code) from pick), '[]'::jsonb),
    'left', (select count(*) from missing));
$$;
revoke all on function public.admin_funds_to_save(int) from public, anon, authenticated;
grant execute on function public.admin_funds_to_save(int) to service_role;
