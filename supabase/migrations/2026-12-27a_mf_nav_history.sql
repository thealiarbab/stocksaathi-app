-- One saved copy of each fund's NAV history, the last good answer of api.mfapi.in.
-- handlers/mf-history.py writes it and serves it when mfapi.in is slow or down.
-- Public prices only, nothing about a student. Server only: no policies on purpose.
-- Undo: revert the handler; the table can stay, nothing else reads it.
create table if not exists public.mf_nav_history (
  amfi_code text primary key check (amfi_code ~ '^[0-9]{1,6}$'),
  body      jsonb not null,
  saved_at  timestamptz not null default now()
);
comment on table public.mf_nav_history is 'Last good mfapi.in answer per fund. Written and read by handlers/mf-history.py only.';
alter table public.mf_nav_history enable row level security;
revoke all on table public.mf_nav_history from public, anon, authenticated;
grant select, insert, update on table public.mf_nav_history to service_role;
