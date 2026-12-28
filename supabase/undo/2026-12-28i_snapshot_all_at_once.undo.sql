-- Back to the version that went through the students one by one.
create or replace function public.admin_portfolio_snapshot_mtm(p_prices jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
DECLARE
  c_cap CONSTANT numeric := 9000000000000000000;
  n_users int := 0;
  n_written int := 0;
  n_refreshed int := 0;
  n_clamped int := 0;
  n_failed int := 0;
  u record;
  hv_num numeric;
  hv bigint;
  cv bigint;
  tv bigint;
  v_price numeric;
BEGIN
  FOR u IN
    SELECT p.user_id, p.cash_paise
      FROM public.portfolios p
     WHERE EXISTS (SELECT 1 FROM public.transactions t WHERE t.user_id = p.user_id)
  LOOP
    n_users := n_users + 1;
    BEGIN
      SELECT COALESCE(SUM(h.qty * COALESCE(
               /* Explicit caller-supplied price wins only when positive. */
               CASE WHEN COALESCE((p_prices ->> h.symbol)::numeric, 0) > 0
                    THEN (p_prices ->> h.symbol)::numeric END,
               /* MF NAV is stored in rupees; convert to paise. */
               CASE WHEN left(h.symbol, 3) = 'MF_' THEN (
                 SELECT round(m.nav * 100)::numeric
                   FROM public.mf_master m
                  WHERE m.symbol = h.symbol AND m.nav > 0
                  LIMIT 1
               ) END,
               /* Prefer a quote whose source timestamp is within 7 days. */
               CASE WHEN q.price_paise > 0
                      AND q.ts_ms >= (extract(epoch FROM (now() - interval '7 days')) * 1000)::bigint
                    THEN q.price_paise::numeric END,
               (SELECT n.close_paise::numeric
                  FROM public.nse_eod_prices n
                 WHERE n.symbol = h.symbol AND n.close_paise > 0
                 ORDER BY n.trade_date DESC LIMIT 1),
               (SELECT b.close_paise::numeric
                  FROM public.bse_eod_prices b
                 WHERE b.symbol = h.symbol AND b.close_paise > 0
                 ORDER BY b.trade_date DESC LIMIT 1),
               /* Last-resort fallback: cost basis, not zero. */
               h.avg_cost_paise::numeric
             )), 0)
        INTO hv_num
        FROM public.holdings h
        LEFT JOIN public.quote_cache q ON q.symbol = h.symbol
       WHERE h.user_id = u.user_id;

      IF hv_num > c_cap THEN
        hv_num := c_cap;
        n_clamped := n_clamped + 1;
      ELSIF hv_num < 0 THEN
        hv_num := 0;
      END IF;

      hv := round(hv_num)::bigint;
      cv := u.cash_paise + public._reserved_buy_cash(u.user_id);
      tv := LEAST(hv::numeric + cv::numeric, c_cap)::bigint;

      UPDATE public.portfolio_history
         SET total_value_paise = tv,
             cash_paise = cv,
             holdings_value_paise = hv
       WHERE user_id = u.user_id
         AND source = 'daily_snapshot'
         AND ts >= date_trunc('day', now());

      IF FOUND THEN
        n_refreshed := n_refreshed + 1;
      ELSE
        INSERT INTO public.portfolio_history
          (user_id, ts, total_value_paise, cash_paise, holdings_value_paise, source)
        VALUES
          (u.user_id, now(), tv, cv, hv, 'daily_snapshot');
        n_written := n_written + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      n_failed := n_failed + 1;
      RAISE WARNING 'snapshot failed for user %: % (%)', u.user_id, SQLERRM, SQLSTATE;
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', n_failed = 0,
    'traders', n_users,
    'snapshots_written', n_written,
    'snapshots_refreshed', n_refreshed,
    'users_value_clamped', n_clamped,
    'users_failed', n_failed,
    'price_map_size', (SELECT count(*) FROM jsonb_object_keys(COALESCE(p_prices, '{}'::jsonb))),
    'valuation', 'market_to_market_quote_then_eod_then_cost_basis_fallback_plus_reserved_cash',
    'ts', now()
  );
END;
$function$;
alter function public.admin_portfolio_snapshot_mtm(jsonb) reset statement_timeout;
