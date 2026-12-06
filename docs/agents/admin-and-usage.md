# LLM usage ledger, admin analytics, uptime alerts

Notes for coding agents. If this file and the code disagree, the code wins: fix this file.

Read before touching: `api/_usage.js`, any new LLM call, the `/a` admin tabs, `ops_health_check()`.

## LLM usage ledger (since 2026-10-23)

Every model call and AI-cache hit writes a row to `public.llm_usage` (tokens,
cache reads/writes, effort, model, latency, status; never prompt text or user
ids) via `api/_usage.js`, from `api/chat.js` (all lanes, stream and not) and
`api/ai.js` `callLlm` (tagged with the op) + `cacheGet`. The browser names the
caller with an `X-Saathi-Feature` header. Cost is priced at read time from
`llm_prices` (+ `llm_settings.usd_inr`) by `admin_llm_usage()`; /a → "AI cost"
tab. Any new LLM call site must record a row the same way.
A streamed chat writes its row when the body ends, however it ends
(`atBodyEnd`): `ok`, `stream_error` (model error, cut stream, dropped
connection) or `client_left` (the reader cancelled first; ok, tokens seen
so far). Never write a streamed row from a TransformStream's `flush()`
alone: it runs only for a normal end. Before 6 Dec 2026 a model error event
or a dropped connection left no row. A browser that leaves does not cancel
the stream on Vercel: that chat runs to its end and is logged `ok` with its
full tokens (see ops.md).
`MESSAGES_EFFORT_FORCE` (Vercel env, low..max) overrides every lane and caller
effort for A/B runs; unset to restore the per-op settings.

## AI cost audit (1 Dec 2026)

- Week to 1 Dec, priced at the vendor rate card: $19.50. Digest 7.94, coach
  2.77, trade-nudge 2.40 (removed), market-mood 2.28, stock-why 1.67
  (removed), news-tldr 1.61, report-card 0.78. The ledger matched the Console
  within 3% (no unlogged callers). No retries, no max_tokens cut-offs, no
  abusive devices; the coach is 73% cache reads.
- Leaks fixed: digest (15-min reuse, session-day key, server cache bucket
  `digest` keyed by a full hash of the coarse portfolio, unpriced holdings kept
  at cost instead of dropped: `features/digestRules.js`); market-mood (v3 key
  = session + 30-min slot, no client numbers); report-card (server cache
  `report_card` by prompt hash; AI asked when inputs settle, 20 s fallback);
  news takes no longer aborted on scroll-out; stock-why / trade-nudge ops 410.
- Re-check with `llm_usage`: calls per feature per day, and repeats per
  `dev_hash` within N minutes (window `lag(ts)`); the browser side is
  `web_events` kind `api` with `props.st` ("left page" = answer never seen).

## Admin analytics + uptime alerts (2026-10-24)

- /a tabs: **Growth** (`admin_growth()`: D1/D7/D30 per sign-up week, time to
  first trade, day-one actions of retained vs churned, feature adoption),
  **Coach** (`admin_coach_quality()`: regenerate/edit taps = web_events kind
  `coach`, thumbs, Haiku vs Gemini answers, failures, first-token time),
  **AI cost** (llm_usage). All service_role RPCs behind `op=admin-*`.
  Aggregate `user_events` (has every signed-in page view), never `web_events`
  per request: it is too large (an admin_growth draft over it timed out).
- `user_events.kind` has a CHECK whitelist; adding a kind needs DROP
  CONSTRAINT, which the connector cannot run. New product events go through
  `telemetry.js` `logEvent()` + `EV_KINDS` in api/ai.js instead.
- **Uptime alerts:** pg_cron `ops-health` (*/5) runs `ops_health_check()`:
  quotes_stale, matcher_stalled (market hours only, no NSE holiday list),
  matcher_http (pg_net failures), chat_failing, chat_fallback. A failing check
  inserts `notifications` (kind `ops_alert`) for the owner accounts -> bell +
  push; cooldown 2 h per check (`ops_alerts`).
