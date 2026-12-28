-- The evening note says that funds are not in it (28 December 2026, NOT RUN YET).
--
-- "Your stocks today" counts shares only, sales of the day included. A fund has
-- no price of the day yet at that hour. The Portfolio page counts the same way
-- now, and both say so. Whoever holds a fund reads one more sentence:
-- "Your funds are not in this. Their price comes at night."
--
-- A share that was sold completely today had no weight in the note. Without a
-- fresh price its part was missing and nothing said so, and a student who sold
-- all he had got no note. Now a sale weighs what it brought.
--
-- Only the two texts of send_daily_recap and the weight in daily_recap_rows
-- change, where they stand. It stops when it does not find each of them once.
-- Run twice it changes nothing.
--
-- Order: before or after the website, both work.
-- Undo: supabase/undo/2026-12-28s_day_note_names_funds.undo.sql

begin;
set local lock_timeout = '3s';

create or replace function public._recap_fund_words(p_user uuid)
returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case when exists (select 1 from public.holdings h
                            where h.user_id = p_user and h.qty > 0 and left(h.symbol, 3) = 'MF_')
              then ' Your funds are not in this. Their price comes at night.' else '' end;
$$;
revoke all on function public._recap_fund_words(uuid) from public, anon, authenticated;

do $do$
declare
  d text := pg_get_functiondef('public.send_daily_recap(boolean)'::regprocedure);
  a constant text := '''Tap to see how each one did.''';
  b constant text := '''. Tap to see the rest.''';
  w constant text := ' || public._recap_fund_words(r.user_id)';
begin
  if position('_recap_fund_words(' in d) > 0 then
    raise notice 'funds in the evening note: already in place, nothing changed';
    return;
  end if;
  if (length(d) - length(replace(d, a, ''))) <> length(a) or (length(d) - length(replace(d, b, ''))) <> length(b)
     or d !~* 'daily_recap_rows\(d\) r\M' or position('r.top_symbol' in d) = 0 then
    raise exception 'STOP: send_daily_recap is not the version this was written for. Nothing was changed.';
  end if;
  execute replace(replace(d, a, a || w), b, b || w);
end
$do$;

do $do$
declare
  d text := pg_get_functiondef('public.daily_recap_rows(date)'::regprocedure);
begin
  if position('p.bv, p.sv) w' in d) > 0 then
    raise notice 'sales in the evening note: already in place, nothing changed';
    return;
  end if;
  if (length(d) - length(replace(d, 'p.bv) w', ''))) <> length('p.bv) w') then
    raise exception 'STOP: daily_recap_rows is not the version this was written for. Nothing was changed.';
  end if;
  execute replace(d, 'p.bv) w', 'p.bv, p.sv) w');
end
$do$;

commit;
