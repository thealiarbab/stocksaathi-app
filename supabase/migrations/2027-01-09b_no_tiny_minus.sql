-- "0.00%" has no sign (2 January 2027, NOT RUN YET).
--
-- The evening note said "Your stocks today: −₹0.40 (−0.00%)". A share of a percent
-- that rounds to nothing is now "0.00%". The rupees before it keep their sign.
--
-- Used by the evening note and, when it runs, by the phone alerts of 2026-12-30f.
-- Order: any. Running it twice changes nothing. No row is changed.
-- Undo: supabase/undo/2027-01-09b_no_tiny_minus.undo.sql
begin;
set local lock_timeout = '5s';
create or replace function public._signed_pct(p numeric)
returns text language sql immutable as $$
  select case when round(p, 2) = 0 then '' when p < 0 then '−' else '+' end || to_char(abs(p), 'FM9990.00') || '%';
$$;
commit;
