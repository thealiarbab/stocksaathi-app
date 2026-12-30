-- Achievements after a split, and the percent of the first profit (28 December
-- 2026, NOT RUN YET). Rule twin: js/achievements/core.js.
--
-- 1. 10 bought, 1 to 10, 100 sold: the count went to -90, so the holding never
--    ended or the next one never began, the sale was a loss of 89.5%, and the
--    crash on the day took the dip pins away. Trades and closes are now counted in
--    today's shares (public.share_events). Also in _ach_season (held through).
-- 2. A buy after a part sale: the badge took the average of all buys, +5.0%, and
--    the Portfolio said -6.67%. The moving average, as there.
--
-- After 2026-12-24a and 2026-12-01b. Before or after the website. Written as a
-- text replace, like 2026-12-01b; it stops when the text is not the one expected.
-- Running it twice changes nothing. Pins that were given stay; a pin somebody
-- had missed comes with the next run of the job achievements-sweep.
-- Undo: supabase/undo/2027-01-02g_achievements_in_todays_shares.undo.sql
begin;
-- {shares held, their average cost}
create or replace function public._moving_avg_step(p numeric[], p_side text, p_qty numeric, p_px numeric) returns numeric[]
language sql immutable set search_path = public, pg_temp as $$
  select case when p_side = 'BUY' then array[p[1] + p_qty, (p[1] * p[2] + p_qty * p_px) / nullif(p[1] + p_qty, 0)]
              when p[1] - p_qty > 0.000001 then array[p[1] - p_qty, p[2]] else array[0, p[2]] end
$$;
create or replace function public._moving_avg_last(p numeric[]) returns numeric
language sql immutable set search_path = public, pg_temp as $$ select p[2] $$;
create or replace aggregate public._moving_avg(text, numeric, numeric)
  (sfunc = public._moving_avg_step, stype = numeric[], finalfunc = public._moving_avg_last, initcond = '{0,0}');
revoke execute on function public._moving_avg_step(numeric[], text, numeric, numeric), public._moving_avg_last(numeric[]),
  public._moving_avg(text, numeric, numeric) from public, anon, authenticated;
do $mig$
declare v_def text; v_old text; v_new text; v_f text; i int;
  v_rows text[] := array[
    ['_ach_facts', $t$tx as (
  select t.user_id, t.symbol, t.side, t.qty::numeric as qty, t.price_paise::numeric as px, t.created_at, t.id, t.bias_flags,
         sum(case when t.side = 'BUY' then t.qty else -t.qty end) over w as pos_after
    from public.transactions t join u using (user_id)
$t$, $t$-- splits and bonus issues that have happened; everything below is in today's shares
sh as materialized (
  select s.symbol, s.factor::float8 as x, public._share_event_open(s.ex_date) as at from public.share_events s
   where public._share_event_open(s.ex_date) - interval '2 minutes' <= now()
),
tx as (
  select t.user_id, t.symbol, t.side, t.qty * f.x as qty, t.price_paise / f.x as px, t.created_at, t.id, t.bias_flags,
         sum(case when t.side = 'BUY' then t.qty * f.x else -t.qty * f.x end) over w as pos_after
    from public.transactions t join u using (user_id)
    cross join lateral (select coalesce(round(exp(sum(ln(sh.x)))::numeric, 6), 1) as x
                          from sh where sh.symbol = t.symbol and t.created_at < sh.at) f
$t$],
    ['_ach_facts', $t$         sum(case when side = 'BUY' then qty * px else 0 end) over w2 as buy_val_run,
         sum(case when side = 'BUY' then qty else 0 end) over w2 as buy_qty_run,
$t$, $t$         -- what the shares held cost on average, as on the Portfolio page: a sale does not change it
         public._moving_avg(side, qty, px) over w2 as avg_run,
$t$],
    ['_ach_facts', $t$round((px / (buy_val_run / buy_qty_run) - 1) * 100, 1) as pct
    from tx4 where side = 'SELL' and buy_qty_run > 0 and px > buy_val_run / buy_qty_run
$t$, $t$round((px / avg_run - 1) * 100, 1) as pct
    from tx4 where side = 'SELL' and avg_run > 0 and px > avg_run
$t$],
    ['_ach_facts', $t$  select e.user_id, e.symbol, e.ep, e.avg_buy, e.first_px, e.d0, e.d_end, r.close_paise as ref
    from ep2 e
    cross join lateral (
      select c.close_paise from public.real_daily_closes c
$t$, $t$  select e.user_id, e.symbol, e.ep, e.avg_buy, e.first_px, e.d0, e.d_end, r.close_paise / f.x as ref,
         exists (select 1 from sh where sh.symbol = e.symbol) as split
    from ep2 e
    cross join lateral (
      select c.close_paise, c.d, c.source from public.real_daily_closes c
$t$],
    ['_ach_facts', $t$       order by c.d desc limit 1) r
   where e.avg_buy > 0
$t$, $t$       order by c.d desc limit 1) r
    -- the closes copied on 24 October 2026 (yahoo_daily) were in that day's share size
    cross join lateral (select coalesce(round(exp(sum(ln(sh.x)))::numeric, 6), 1) as x from sh where sh.symbol = e.symbol
      and sh.at > case when r.source = 'nse_eod' then r.d else greatest(r.d, date '2026-10-24') end + interval '1 day') f
   where e.avg_buy > 0
$t$],
    ['_ach_facts', $t$  select o.user_id, o.symbol, o.ep, o.avg_buy, c.d, c.close_paise::numeric as c,
         lag(c.close_paise) over (partition by o.user_id, o.symbol, o.ep order by c.d) as pc
$t$, $t$  select o.user_id, o.symbol, o.ep, o.avg_buy, c.d, c.close_paise as c,
         lag(c.close_paise) over (partition by o.user_id, o.symbol, o.ep order by c.d) as pc
$t$],
    ['_ach_facts', $t$      select c.d, c.close_paise from public.real_daily_closes c
       where c.symbol = o.symbol and c.d > o.d0$t$, $t$      select c.d, c.close_paise / case when o.split then (
               select coalesce(round(exp(sum(ln(sh.x)))::numeric, 6), 1) from sh where sh.symbol = o.symbol
                and sh.at > case when c.source = 'nse_eod' then c.d else greatest(c.d, date '2026-10-24') end + interval '1 day')
             else 1.0 end as close_paise from public.real_daily_closes c
       where c.symbol = o.symbol and c.d > o.d0$t$],
    ['_ach_season', $t$  select t.user_id, t.symbol, t.side, t.qty, t.created_at, t.id,
         sum(case when t.side = 'BUY' then t.qty else -t.qty end) over (partition by t.user_id, t.symbol order by t.created_at, t.id) as pos_after
    from public.transactions t join u using (user_id) where t.side in ('BUY', 'SELL')
$t$, $t$  select t.user_id, t.symbol, t.side, t.qty * f.x as qty, t.created_at, t.id,
         sum(case when t.side = 'BUY' then t.qty * f.x else -t.qty * f.x end) over (partition by t.user_id, t.symbol order by t.created_at, t.id) as pos_after
    from public.transactions t join u using (user_id)
    -- in today's shares: 100 sold after a 1 to 10 split close a holding of 10
    cross join lateral (select coalesce(round(exp(sum(ln(s.factor::float8)))::numeric, 6), 1) as x from public.share_events s
      where s.symbol = t.symbol and t.created_at < public._share_event_open(s.ex_date)
        and public._share_event_open(s.ex_date) - interval '2 minutes' <= now()) f
   where t.side in ('BUY', 'SELL')
$t$]
  ];
begin
  for i in 1 .. array_length(v_rows, 1) loop
    -- All parts of one function together: Postgres checks the text each time it is put in, half done it is refused.
    if v_f is distinct from v_rows[i][1] then
      v_f := v_rows[i][1]; v_def := replace(pg_get_functiondef(format('public.%I(uuid[])', v_f)::regprocedure), E'\r', '');
    end if;
    v_old := replace(v_rows[i][2], E'\r', ''); v_new := replace(v_rows[i][3], E'\r', '');
    if not (position(v_new in v_def) > 0 and position(v_old in replace(v_def, v_new, '')) = 0) then   -- else done already
      if (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) then
        raise exception 'STOP: the text of %, part %, is not the one expected. Nothing was changed.', v_f, i;
      end if;
      v_def := replace(v_def, v_old, v_new);
    end if;
    if i = array_length(v_rows, 1) or v_rows[i + 1][1] <> v_f then execute v_def; end if;
  end loop;
end $mig$;
commit;
