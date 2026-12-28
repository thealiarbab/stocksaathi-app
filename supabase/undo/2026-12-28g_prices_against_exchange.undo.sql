-- Takes 2026-12-28g back. Prices already corrected stay: they are the official ones.
begin;
select cron.unschedule('price-watch');
select cron.unschedule('official-closes');
drop function if exists public.price_watch();
drop function if exists public.official_closes(date);
commit;
