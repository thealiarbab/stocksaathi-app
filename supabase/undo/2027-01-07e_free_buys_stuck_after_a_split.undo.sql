-- Takes back 2027-01-07e_free_buys_stuck_after_a_split.sql: the orders that still wait get their old limit again, and are stuck again.
begin;
set local lock_timeout = '3s';

update public.limit_orders o set limit_price_paise = (g.detail->>'limit_was_too_high')::bigint
  from public.share_event_log g
 where g.kind = 'order' and g.row_id = o.id and g.detail ? 'limit_was_too_high' and o.status = 'pending';
update public.share_event_log set detail = detail - 'limit_was_too_high' where detail ? 'limit_was_too_high';

commit;
