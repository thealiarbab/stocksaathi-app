-- Takes 2027-01-09b back.
begin;
set local lock_timeout = '5s';
create or replace function public._signed_pct(p numeric)
returns text language sql immutable as $$
  select case when p < 0 then '−' else '+' end || to_char(abs(p), 'FM9990.00') || '%';
$$;
commit;
