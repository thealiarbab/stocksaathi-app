-- Undo of 2027-01-02d. Only as long as nothing was moved: afterwards the row is
-- the note of what happened (public.symbol_change_log has each moved line).
delete from public.symbol_changes
 where old_symbol = 'SETFNIFBK' and new_symbol = 'SBIBANKNIF' and applied_at is null;
