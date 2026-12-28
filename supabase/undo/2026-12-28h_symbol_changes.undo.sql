-- Gives every moved row its old name back, from the log.
begin;
select cron.unschedule('symbol-changes');
update public.holdings h set symbol = l.old_symbol from public.symbol_change_log l where l.kind = 'holding' and h.id::text = l.row_id and h.symbol = l.new_symbol;
update public.transactions t set symbol = l.old_symbol from public.symbol_change_log l where l.kind = 'trade' and t.id::text = l.row_id and t.symbol = l.new_symbol;
update public.limit_orders o set symbol = l.old_symbol from public.symbol_change_log l where l.kind = 'order' and o.id::text = l.row_id and o.symbol = l.new_symbol;
update public.holding_adjustments a set symbol = l.old_symbol from public.symbol_change_log l where l.kind = 'split' and a.id::text = l.row_id and a.symbol = l.new_symbol;
update public.watchlist w set symbol = l.old_symbol from public.symbol_change_log l where l.kind = 'watch' and w.user_id = l.user_id and w.symbol = l.new_symbol;
drop function if exists public.admin_ingest_symbol_changes(jsonb);
drop function if exists public.admin_apply_symbol_changes(boolean);
commit;
