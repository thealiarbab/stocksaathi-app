# Background: the story and the measurements

Frozen copy of three AGENTS.md sections as they stood before the file was cut down. The live rules are in `AGENTS.md`; this file keeps the history, dates and measurements behind them. Do not update rules here.

## Old resume note (paused 19 Oct 2026, continuing the next week)

Handoff notes were kept OUTSIDE git (docs/HANDOFF_claude-session-jolly-ptolemy_chat-notifications-portfolio_2026-10-19.md, gitignored, not in the repo; the owner has a copy). Summary: owner's standing rules, his UX
decisions, the pending queue IN HIS ORDER, what shipped, root causes, and
tooling traps. Done since: #6 Settings redesign (24 Oct), #1 bias detectors
+ after-trade note (24 Oct), #2 report card v2 (13 Nov, see below), #3
achievements (13 Nov, owner accounts only, see "Achievements"). Commit 27b1c155
still needs his approval for a history rewrite.

## Stack (with history)
- **Frontend:** vanilla JS modules (no framework). Source runs unbuilt in local
  dev; at deploy Vercel runs `build/bundle.mjs` (esbuild): core bundle + lazy
  page chunks + one CSS file under `/assets/<name>.<hash>`, served immutable,
  and every HTML page is rewritten to the hashed names. SW-cached,
  History-API router with clean URLs (`js/router.js` + `js/navigation.js`;
  legacy `#/x` links are upgraded in place). `vercel.json` has `cleanUrls`.
- **Pre-rendered HTML (SEO):** every public URL is a committed static file
  generated from `index.html` + real data. After changing copy, data shape or
  the template, run `python scripts/build_landing.py` (home body + FAQ JSON-LD,
  source `partials/landing.html`) then `python scripts/prerender.py` (every
  other page, `sitemap.xml`, `robots.txt`, `js/pageTitles.js`; content pages
  from `partials/pages/`). `scripts/smoke.cmd` fails if either is stale.
  Claims in any public copy must be in `docs/seo-plan.md` §2.
- **Pre-push gate:** `scripts\smoke.cmd` (local server that mirrors
  `vercel.json` + `.vercelignore`, headless Chromium). Run it ONCE per batch
  of commits, right before the push, not after every commit (owner's call,
  1 Dec 2026: 272 runs cost 5.4 h in Nov). Commit fixes as you go, push the
  batch when a piece of work is done; a fix users are hurt by goes alone.
  If smoke fails, `git bisect` or re-run on each commit. Docs-only pushes
  skip it. Anchor `.vercelignore`
  directories with a leading `/`: an unanchored `db/` once removed `js/db/`
  from production.
- **Backend:** Vercel Python serverless functions in `api/*.py` — pinned to `bom1` (Mumbai) via `vercel.json` `regions`, next to the Supabase DB (`ap-south-1`). They defaulted to `iad1` (US East) until 2026-10-19, which put two ocean crossings on every quote.
- **Database:** Supabase Postgres, RLS-enforced, RPCs for cross-user reads
- **Data:** Yahoo Finance free tier (rate-limited for Vercel IPs) with a Supabase
  `quote_cache` TTL layer. **Yahoo is the ONLY source.** `fetch_dhan_ltp` exists
  in `handlers/live-quote.py` but has never served a single quote:
  `DHAN_ACCESS_TOKEN` is unset and all 3,655 `quote_cache` rows across five
  months are `source='yahoo'` (verified 2026-09-14). There is no second
  INTRADAY source behind Yahoo - treat its rate limit as a hard ceiling.
  **Second, end-of-day source since 2026-09-27:** NSE's official bhavcopy,
  fetched nightly on a GitHub runner (`.github/workflows/nse-eod.yml`; NSE
  blocks Vercel, not runners) → `/api/admin-ingest-eod` → `nse_eod_prices` +
  `apply_nse_eod()`, which fills `quote_cache` for stocks Yahoo lacks (new SME
  listings), replaces prices older than that trading day, and warns on any
  stock where Yahoo is >15% off the exchange close. Rows have `source='nse_eod'`.
- **Yahoo trap:** for some NSE SME stocks Yahoo's `meta.regularMarketPrice` is
  frozen at 2024-07-23 while the bars keep trading. Always read prices via
  `handlers/_yahoo_price.py::pick_price`, never the meta field directly. Yahoo's
  right name for NSE SME shares is `SYMBOL-SM.NS`; `live-quote.py` and
  `_order_lookback.py` ask it when `SYMBOL.NS` is missing or marked MUTUALFUND.
- **Never show or trade an invented price.** `marketData.js`'s synthetic walk is
  for charts only; `place_limit_order` refuses symbols the server cannot price.
- **LLM (live since 20 Oct 2026):** `api/_messages.js` puts a Messages-API
  model (`MESSAGES_MODEL`, default `claude-haiku-5-5`) at the head of EVERY
  chain in `api/chat.js` and `api/ai.js`, translating to/from the OpenAI shape
  the callers use. Route: `VERTEX_MESSAGES=1` = through Vertex (project
  `gen-lang-client-0129344832`, billed on GCP; auth `VERTEX_SA_KEY`, else
  `GEMINI_API_KEY`); any other value with `MESSAGES_API_KEY` set = the vendor's
  own API. **Live route since 1 Dec 2026: the vendor API** (`VERTEX_MESSAGES=0`,
  `MESSAGES_API_KEY` = key `stocksaathi-coach` in the Console org linked to
  the owner's Max plan, which carries $100/month of credits; Evaluation tier,
  Haiku 5.5 80K output tokens/min, a 429 falls to Gemini). Vercel project is
  `stocksaathi`, not the stale `.vercel` link `stock-saathi-jtmn`.
  Effort per lane/op lives in `_messages.js` and on each `callLlm`
  call. Tool turns carry an opaque `upstream_blocks` field the client must
  echo (reasoning blocks). privacy.html's processor list must name whichever
  route is live.
- **Fallbacks:** Vertex Gemini lanes (`chat`/`fast` -> `gemini-3-flash-preview`,
  `reasoning` -> `gemini-3.1-pro-preview`, `json` -> `gemini-3.1-flash-lite`);
  `api/_models.js` maps retired Gemini IDs to their successors. OpenAI and
  Cerebras sit in the chains but their keys were unset when last checked
  (2026-09-14), and no November call reached them.
  **Groq/Llama is deliberately excluded** (owner's order): never add it back,
  on the server or in the browser. The browser never calls a model vendor
  itself; the old own-key path was removed 1 Dec 2026.

## Order execution — SERVER-SIDE. Never make this client-driven again.

Limit orders and AMOs are matched by `/api/match-orders` (`handlers/match-orders.py`)
on a schedule. The user does **not** need the app open.

- **PRIMARY tick:** Supabase `pg_cron` job `order-matcher` (`* 3-10 * * 1-5`, every minute since 2026-10-14)
  → `pg_net` POST to `/api/match-orders`, bearer from Vault secret `cron_secret`
  (migration `2026-09-26b`). Responses: `net._http_response`; runs:
  `cron.job_run_details`. Same pattern ticks `portfolio-snapshot`.
- **Splits of BSE-only shares:** `bse-splits`, `bse-splits-open` and `bse-splits-day` (migration `2027-01-06a`)
  call `split_watch()`, which posts to `/api/admin-split-watch` only when a share has to be
  asked about. Taken only when Yahoo names it and our own prices show the same ratio, for the
  opening price too, on the day Yahoo names or the first one with a trade after it. It counts from
  the day of that first price. A fall
  alone or on another day is never a split; what is not clear is told to the owner. Until the
  site's list is written that evening `/api/live-quote` names it to the pages (`splits`,
  `learnEvents()`). Wrong one: `admin_undo_share_event()`.
- **Backstop tick:** `.github/workflows/order-matcher.yml`. It *says* every 5 min
  but GitHub drops most `*/5` runs: measured 2026-09-21..25 it ran **2x/day**,
  ~08:00 UTC and after 13:00 UTC (market closed → skip), and every workflow
  here fires ~5h late. Median order-to-fill was 2,384 min. Double ticks are
  safe (fill core locks the row; "already filled" is treated as a lost race).
- **Aspirational tick:** Cloudflare front-door Worker cron, `* * * * *` (see
  `edge/front-door/wrangler.toml` + its `scheduled()` export). **NOT DEPLOYED** -
  `wrangler.toml` still carries the literal placeholder
  `id = "REPLACE_WITH_KV_ID_AFTER_wrangler_kv_namespace_create"`, and production
  returns `Server: Vercel` with no `cf-ray` header (verified 2026-09-14). This
  file previously described it as the primary tick, which is how at least one
  later plan came to be designed around a scheduler that does not run.
  Evidence it is GitHub Actions doing the work: of 130 filled orders across 73
  distinct fill times, 56 have non-zero seconds - irregular, HTTP-triggered
  runs, not a per-minute cron.
- **Placing an order is ONE Supabase RPC, nothing in front of it.** Until
  2026-10-19 `placeLimitOrder` first awaited `/api/live-quote` so
  `place_limit_order` would find a `quote_cache` row. On a user's phone
  (Jio, Agra) that hop took 23.7 s while Vercel ran it in <0.5 s and Supabase
  saw nothing until the insert. Orders hit the 25 s timeout as "Supabase may
  be unreachable". The RPC now takes its reference price from `quote_cache`,
  else `nse_eod_prices`, else `bse_eod_prices` (migration `2026-10-19a`). The
  panic-sell history is primed when the stock page opens, not on the tap.
- **Fill path:** `admin_fill_limit_order` / `admin_pending_orders` (service_role
  only). Both wrap `_fill_limit_order_core`, which takes the owner from the
  order row instead of `auth.uid()` and is revoked from `anon`/`authenticated`.
- The client loop in `js/features/limitOrders.js` is a **latency optimisation
  only**. If it never ran again every order would still execute.
- **Order types** (`limit_orders.order_type`, 2026-10-14): `LIMIT` (price or
  better), `AMO_MARKET` (after hours: the opening price of the day; BUY holds
  20% headroom), `MF` (fund: allots at the NAV for `nav_from_date` or later,
  the cut-offs are in the section on funds in `stock-page.md`; BUY is a rupee amount). Live fills need a
  live quote (`_quote_not_live_reason`): never an `nse_eod` row, never a quote
  from before today's open. `apply_nse_eod` then runs `admin_eod_sweep`, filling
  waiting LIMIT orders at the opening price or the limit, whichever is better for
  the student; orders placed from 09:10 on only on minute prices after the order
  (`limit_order_touches`, `2026-12-25d`), without such prices they wait for the
  next session.
- **Orders at the open** (`2026-12-31e`): an order from before 09:10 IST takes the
  opening price of the day, not the price of the minute the matcher runs in.
  The opening price is `indicators.quote[0].open` of Yahoo's daily bar (the same
  as NSE's own for 82 of 82 checked shares), sent to `admin_fill_order_at_open`,
  which refuses one that is more than twice or less than half the live price. The
  saved quotes (`quote_cache`) have no opening price, so the matcher asks the
  source for the shares it needs. No opening price: `AMO_MARKET` waits, and
  `admin_eod_sweep` books it in the evening at the exchange's opening price. A
  buy that costs more than its 20% headroom and the free cash is closed at the
  first try (`cancel_reason = 'opened_too_high'`). A share that only BSE has gets
  its evening check when BSE's file comes in (`ingest_bse`).
- **Price band and steps** (`2026-12-31f`): NSE's band of each share (2, 5, 10,
  20, 40%, from `sec_list.csv`) counts from the last close; the step comes from
  the close of the last trading day of the month before (0.01 under 250, 0.05 to
  1,000, 0.10 to 5,000, 0.50 to 10,000, 1.00 to 20,000, then 5.00; ETFs 0.01, SME
  0.05 at most). A buy limit is rounded down, a sale up. NSE sets no band for
  shares with futures: they keep 20% of the last price, against typing slips.
  Shares that only BSE has are not in the list. Rows older than 10 days are not
  used. Never wait for `limit_range` in front of an order.
- **Expiry:** orders are valid 30 days (`expires_at`). pg_cron `order-expiry`
  (`admin_expire_orders`, 02:00 IST) warns 3 days ahead and then cancels with a
  refund; both steps write a `user_notices` row. A SELL for shares no longer
  held is closed by the fill core with a notice (that is not a missing price).

**History (2026-09-13):** execution used to run ONLY inside the user's browser
tab, gated on `marketStatus().open`. For teenagers that window is the school
day, so orders rotted: 75 pending, 42 already past their fill condition, oldest
128 days, cash reserved throughout. Users were told in the coach to "contact
your broker" — there is no broker. 74 orders were backfilled at their frozen
limit price and 24 users got an apology notice.

Guarded by `api-backup/tests/test_order_execution_guards.py` (runs in CI via
backup-deploy.yml). Do not delete those tests to make a change pass.

**Never auto-cancel an order the matcher cannot price.** The old client
cancelled after ~2 min of missing quotes; `getQuoteBatch` has no mutual-fund
coverage, so every MF order was guaranteed to be destroyed. A missing price is
our problem — retry next tick. MF pricing: `mf_master`, falling back to
`js/data/mfFull.json` (the same file the browser uses).
