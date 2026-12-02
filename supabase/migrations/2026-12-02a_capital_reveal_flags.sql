-- Per-user starting capital: the one-time "Reality Mode" reveal.
--
-- The amount an account starts with is already per user:
-- portfolios.starting_cash_paise (default 1,00,00,000 paise = Rs 1,00,000).
-- Signup (handle_new_user) inserts the row with that default, reset reads it,
-- and the return maths, recaps, achievements and the coach all read it. So
-- there is no second "starting capital" column here: one fact, one column.
--
-- What is new is two flags for the account whose capital an admin changes
-- (set_starting_capital, migration 2026-12-02b):
--   capital_reveal_pending   the app plays the reveal once on /portfolio
--   capital_reveal_seen_at   when it was seen; the page shows a small
--                            "Reality Mode" badge from then on
--
-- Who may write what:
--   The browser never writes this table. anon and authenticated hold SELECT
--   only (2026-09-13e); cash moves through SECURITY DEFINER functions. The
--   revoke below states that again, so it holds even if a later migration
--   re-grants by mistake. supabase/tests/2026-12-02_starting_capital.test.sql
--   proves an account cannot change its own starting cash, cash or flags.
--   The one thing an account may do is mark its own pending reveal as seen,
--   through mark_capital_reveal_seen().

-- Give up rather than queue behind a long statement on this busy table.
set local lock_timeout = '5s';

alter table public.portfolios
  add column if not exists capital_reveal_pending boolean not null default false,
  add column if not exists capital_reveal_seen_at timestamptz;

comment on column public.portfolios.starting_cash_paise is
  'What the account started with, in paise. Default 1,00,00,000 (Rs 1,00,000). Changed only by set_starting_capital().';
comment on column public.portfolios.capital_reveal_pending is
  'true: the app plays the starting-capital reveal once on /portfolio, then calls mark_capital_reveal_seen().';
comment on column public.portfolios.capital_reveal_seen_at is
  'When the account saw the reveal. Not null = the portfolio page shows the Reality Mode badge.';

revoke insert, update on public.portfolios from anon, authenticated;

-- The account marks its OWN pending reveal as seen. Nothing happens for an
-- account with no pending reveal, so nobody can give themselves the badge.
create or replace function public.mark_capital_reveal_seen()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  n     integer;
begin
  if v_uid is null then raise exception 'not_logged_in'; end if;
  update public.portfolios
     set capital_reveal_pending = false,
         capital_reveal_seen_at = now()
   where user_id = v_uid
     and capital_reveal_pending;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'marked', n > 0);
end;
$$;

revoke all on function public.mark_capital_reveal_seen() from public, anon;
grant execute on function public.mark_capital_reveal_seen() to authenticated;
