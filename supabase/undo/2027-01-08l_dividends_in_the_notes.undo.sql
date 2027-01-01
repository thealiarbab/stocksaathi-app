-- Undo of 2027-01-08l: the three functions as they were. Before or after the website.
begin;
set local lock_timeout = '3s';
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
      if v_jobs[i][1] <> v_fn or position(v_jobs[i][3] in v_def) = 0 then continue; end if;   -- another one, or undone already
      v_from := replace(v_jobs[i][5], E'\r', '');
      if (length(v_def) - length(replace(v_def, v_from, ''))) <> length(v_from) * v_jobs[i][2]::int then
        raise exception 'STOP: the text of % is not the one expected (%). Nothing was changed.', v_fn, i;
      end if;
      v_new := replace(v_new, v_from, replace(v_jobs[i][4], E'\r', ''));
    end loop;
    if v_new <> v_def then execute v_new; end if;
  end loop;
end $mig$;
drop function if exists public._recap_dividend_words(uuid, date);
commit;
