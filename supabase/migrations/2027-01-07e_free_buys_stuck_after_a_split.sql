-- Buys that are stuck since a split (1 January 2027, not needed: no order was stuck on 1 January 2027).
--
-- 1,000 at a limit of 12.36 held 12,360.00. After a split of 1 to 10 the order was
-- 10,000 at 1.24 and needed 12,400.00, so it was refused every minute. The limit goes
-- down to what the held cash pays: 1.23. Once, and only for orders a split changed.
-- New splits round the right way since 2027-01-04b.
--
-- COUNT FIRST, changes nothing:
--   select o.symbol, o.qty, o.limit_price_paise, o.reserved_cash,
--          round(o.qty * o.limit_price_paise) - o.reserved_cash as short_paise, o.created_at, o.expires_at
--     from public.limit_orders o
--    where o.status = 'pending' and o.side = 'BUY' and o.order_type = 'LIMIT' and o.reserved_cash > 0
--      and round(o.qty * o.limit_price_paise) > o.reserved_cash
--      and exists (select 1 from public.share_event_log g where g.kind = 'order' and g.row_id = o.id)
--    order by short_paise desc;
-- No row: this file is not needed, and running it changes nothing.
--
-- It CHANGES ROWS: limit_price_paise of those orders. No cash moves. The old limit is
-- kept in share_event_log (detail, limit_was_too_high). After 2027-01-04b, when that one
-- runs, so that no new ones come. Running it twice changes nothing.
-- Undo: supabase/undo/2027-01-07e_free_buys_stuck_after_a_split.undo.sql
begin;
set local lock_timeout = '3s';

with stuck as (
  select o.id, o.limit_price_paise as was, greatest(floor(o.reserved_cash / o.qty), 1)::bigint as now_at,
         (select g.id from public.share_event_log g where g.kind = 'order' and g.row_id = o.id order by g.ex_date desc limit 1) as log_id
    from public.limit_orders o
   where o.status = 'pending' and o.side = 'BUY' and o.order_type = 'LIMIT' and o.reserved_cash > 0
     and round(o.qty * o.limit_price_paise) > o.reserved_cash
   order by o.id for update
), changed as (
  update public.limit_orders o set limit_price_paise = s.now_at
    from stuck s where o.id = s.id and s.log_id is not null and s.now_at < s.was
  returning o.id
)
update public.share_event_log g set detail = g.detail || jsonb_build_object('limit_was_too_high', s.was)
  from stuck s join changed c on c.id = s.id where g.id = s.log_id;

commit;
