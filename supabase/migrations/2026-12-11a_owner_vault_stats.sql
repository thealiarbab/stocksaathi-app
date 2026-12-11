-- owner_vault_stats(): the numbers on the owner-only /vault page.
-- Gated in the database: is_admin() (owner ids pinned + admin_users row).
-- Anyone else, signed in or not, gets null, the same as "no such page", so a
-- caller cannot tell the function exists from its answer. anon cannot call it.
-- Counts are raw signups (profiles rows), the same base as
-- admin_signup_stats_light()'s totals.total.

create or replace function public.owner_vault_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when public.is_admin() then (
    select jsonb_build_object(
      'total', count(*),
      'today', count(*) filter (
        where (created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date),
      'last7d', count(*) filter (where created_at > now() - interval '7 days'),
      'lastAt', max(created_at),
      'asOf', now())
      from public.profiles)
  else null end;
$$;

revoke execute on function public.owner_vault_stats() from public, anon, authenticated;
grant execute on function public.owner_vault_stats() to authenticated;
