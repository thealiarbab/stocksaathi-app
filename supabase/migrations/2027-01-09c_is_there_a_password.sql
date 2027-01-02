-- Has an account a password? (2 January 2027, NOT RUN YET).
--
-- An account made with Google keeps only "google" in its list of ways to sign
-- in, also after a password was set (127 accounts on 2 January 2027). Settings
-- then offered to set one and did not ask for the current one, and a mistyped
-- password at login was answered with "it has no password". Supabase gives the
-- saved password to nobody, so the database says yes or no, and nothing else.
--
--   my_password_set()           a signed-in student about himself only
--   account_password_set(uuid)  the server's own key only, for the login page
--
-- Both give null when there is no such account.
-- Order: before the deploy. The pages on the site now do not use it.
-- Running it twice changes nothing. No row is changed.
-- Undo: supabase/undo/2027-01-09c_is_there_a_password.undo.sql
begin;
set local lock_timeout = '5s';

create or replace function public.my_password_set()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(u.encrypted_password, '') <> '' from auth.users u where u.id = (select auth.uid());
$$;
revoke all on function public.my_password_set() from public, anon, authenticated, service_role;
grant execute on function public.my_password_set() to authenticated;

create or replace function public.account_password_set(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(u.encrypted_password, '') <> '' from auth.users u where u.id = p_user;
$$;
revoke all on function public.account_password_set(uuid) from public, anon, authenticated, service_role;
grant execute on function public.account_password_set(uuid) to service_role;

commit;
-- The address of a new function is known to the site after this.
notify pgrst, 'reload schema';
