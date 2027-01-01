-- Dividends in the evening note, in the weekly email and when a buy is reversed
-- (1 January 2027, NOT RUN YET).
--
-- 1. "Your stocks today" called the fall on the ex-date a loss and said nothing of the
--    money on its way. Now one sentence more on that evening: "TCS is without its
--    dividend since today. ₹1,000.00 comes on 29 January."
-- 2. Weekly email: a dividend that came after the last nightly value (Saturday, Sunday)
--    was missing in "Portfolio now" and turned up a week later. Both days count what had
--    come by then, so it is counted once.
-- 3. admin_reverse_trade: a buy whose dividend is paid is not reversed, as with a split.
--    The student would keep the dividend of shares he never had.
--
-- Each text changes where it stands and is put in once. It stops when it does not find
-- the piece. Running it twice changes nothing, no row changes.
-- After 2026-12-28s, 2027-01-02i and 2027-01-06k (run again after 06k, when that one is
-- run again). In any order with 2027-01-03d. Before or after the website.
-- Undo: supabase/undo/2027-01-08l_dividends_in_the_notes.undo.sql
begin;
set local lock_timeout = '3s';

create or replace function public._recap_dividend_words(p_user uuid, p_day date) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select case when count(distinct p.symbol) = 1 then ' ' || min(p.symbol) || ' is without its dividend since today. ₹'
                else ' ' || count(distinct p.symbol) || ' of your stocks are without their dividend since today. ₹' end
           || to_char(sum(p.value_paise) / 100.0, 'FM99,99,99,99,990.00') || ' comes on ' || to_char(min(p.pay_on), 'FMDD FMMonth') || '.'
      from public.dividend_payouts p where p.user_id = p_user and p.ex_date = p_day and p.status = 'coming'
    having count(*) > 0), '')
$$;
revoke execute on function public._recap_dividend_words(uuid, date) from public, anon, authenticated;

do $mig$
declare
  v_jobs constant text[][] := array[
    array['public.send_daily_recap(boolean)', '2', '_recap_dividend_words(',
      'public._recap_fund_words(r.user_id)',
      'public._recap_fund_words(r.user_id) || public._recap_dividend_words(r.user_id, d)'],
    array['public.weekly_report_due(integer)', '1', 'dividend_payouts',
      'select u.id, n.total_value_paise v_now,',
      'select u.id, n.total_value_paise + coalesce((select sum(dp.value_paise) from public.dividend_payouts dp
           where dp.user_id = u.id and dp.status = ''paid'' and dp.paid_at > n.ts), 0)::bigint v_now,   -- came after the last night'],
    array['public.weekly_report_due(integer)', '1', 'dividend_payouts',
      'and r.bought_at <= o.ts and r.taken_at > o.ts and r.taken_at <= n.ts), 0)::bigint,',
      'and r.bought_at <= o.ts and r.taken_at > o.ts and r.taken_at <= n.ts), 0)::bigint
        + coalesce((select sum(dp.value_paise) from public.dividend_payouts dp
           where dp.user_id = u.id and dp.status = ''paid'' and dp.paid_at > o.ts and dp.paid_at <= now() - interval ''7 days''), 0)::bigint,'],
    array['public.admin_reverse_trade(uuid)', '1', 'dividend_paid',
      '    v_no := ''price_refund'';
',
      '    v_no := ''price_refund'';
  elsif t.side = ''BUY'' and exists (select 1 from public.dividend_payouts d where d.user_id = t.user_id and d.symbol = t.symbol
                 and d.status = ''paid'' and public._share_event_open(d.ex_date) > t.created_at) then
    v_no := ''dividend_paid'';
'],
    array['public.admin_reverse_trade(uuid)', '1', 'dividend_paid',
      '      when ''count_differs'' then',
      '      when ''dividend_paid'' then ''A dividend was paid on these shares since, so the buy cannot be reversed.''
      when ''count_differs'' then']];
  v_def text; v_new text; v_fn text; v_from text; i int;
begin
  foreach v_fn in array array['public.send_daily_recap(boolean)', 'public.weekly_report_due(integer)', 'public.admin_reverse_trade(uuid)'] loop
    v_def := replace(pg_get_functiondef(v_fn::regprocedure), E'\r', ''); v_new := v_def;
    for i in 1..array_length(v_jobs, 1) loop
      if v_jobs[i][1] <> v_fn or position(v_jobs[i][3] in v_def) > 0 then continue; end if;   -- another one, or done already
      v_from := replace(v_jobs[i][4], E'\r', '');
      if (length(v_def) - length(replace(v_def, v_from, ''))) <> length(v_from) * v_jobs[i][2]::int then
        raise exception 'STOP: the text of % is not the one expected (%). Nothing was changed.', v_fn, i;
      end if;
      v_new := replace(v_new, v_from, replace(v_jobs[i][5], E'\r', ''));
    end loop;
    if v_new <> v_def then execute v_new; end if;
  end loop;
end $mig$;
commit;
