-- Takes 2027-01-09c back. Take the deploy back first: without the two functions
-- Settings says "We could not check" to an account made with Google, and the
-- login page no longer tells that such an account has no password.
begin;
set local lock_timeout = '5s';
drop function if exists public.my_password_set();
drop function if exists public.account_password_set(uuid);
commit;
notify pgrst, 'reload schema';
