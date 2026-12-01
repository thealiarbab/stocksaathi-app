-- 1 Dec 2026: _ach_facts read ALL price history (~405k rows of
-- real_daily_closes = nse_eod_prices + hist_daily_closes) on every call, for
-- the dip-held / comeback pins, even when the user had nothing to check.
-- That was ~90% of the 0.33-0.4 s each ach_check cost, and helped overload the
-- Micro database at the 1 Dec market open.
--
-- Fix: read closes per holding (lateral, with "offset 0" so the planner cannot
-- merge it back into one full scan). One user: 328 ms -> 83 ms.
-- Checked on the 40 users with the most trades: every badge number (m) and
-- every detail (ev) identical, except balanced_level's top_pct, which uses
-- live prices and moves between runs on its own.
--
-- Written as an in-place text replace so the rest of the 24k-character
-- function stays exactly as it is; fails loudly if the text is not found.
do $mig$
declare def text; old_win text; new_win text;
begin
  def := pg_get_functiondef('public._ach_facts(uuid[])'::regprocedure);
  old_win := $w$    from ok o join public.real_daily_closes c
      on c.symbol = o.symbol and c.d > o.d0 and (o.d_end is null or c.d < o.d_end)
     and c.d <= (now() at time zone 'Asia/Kolkata')::date
),$w$;
  new_win := $w$    from ok o cross join lateral (
      -- per holding, so only that stock's closes are read; "offset 0" keeps
      -- the planner from merging this back into one scan of all price history
      select c.d, c.close_paise from public.real_daily_closes c
       where c.symbol = o.symbol and c.d > o.d0 and (o.d_end is null or c.d < o.d_end)
         and c.d <= (now() at time zone 'Asia/Kolkata')::date
      offset 0) c
),$w$;
  if position(old_win in def) = 0 then
    raise exception '_ach_facts: win CTE text not found, not changed';
  end if;
  execute replace(def, old_win, new_win);
end $mig$;

drop function if exists public._ach_facts_v2(uuid[]);
