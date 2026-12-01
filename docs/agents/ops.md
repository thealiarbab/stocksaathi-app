# Ops watcher and AI abuse watcher

Notes for coding agents. If this file and the code disagree, the code wins: fix this file.

Read before touching: `edge/ops-watch/`, the `ops_*` SQL functions, `api/_ops.js`, `api/_guard.js`, `js/features/loadWatch.js`.

## Ops watcher and its fixing agent (repaired 29 Nov 2026)

- **Where:** the collector is the Cloudflare worker in `edge/ops-watch`
  (own D1 database; `npm test` there runs it against SQLite). **The owner
  deploys it by hand** (`npx wrangler deploy` in that folder); a push does
  not. The agent's memory and safety loop are the `ops_*` functions in
  Supabase (migrations `2026-11-12b` onwards, repair `2026-11-29a` / `b`).
  Their test is `supabase/tests/2026-11-29_ops_repair.test.sql`: one block
  that ends by raising `OPS_REPAIR_TEST_OK`, so nothing it wrote is kept.
- **A fix is judged by rate, never on one repeat** (`rules.js` `fixVerdict`):
  held = quiet since the last counted repeat for long enough; no effect =
  after the wait (1 h for what servers report, 24 h for browsers and vital
  signs) at least two counted repeats and at least half the old rate; in
  between it keeps watching, 14 days at most. Reports in a vital sign's
  first three hours are not counted (its check looks back that far).
- **Browser reports name their build.** `telemetry.js` adds `props.b` =
  `__SS_BUILD__`, which `build/bundle.mjs` sets to the first seven characters
  of the commit (the same value `api/_ops.js` `deploy()` sends). Reports from
  a build first seen before the fix, or from a tab that names none, do not
  count for a verdict or as a comeback (D1 table `sig_build`). If you change
  how the build id is made, change both places.
- **"Not a bug" is `ops_park`, not `ops_mute`.** A park has no end date,
  keeps the cause on the issue and the daily rate it was parked at, and the
  collector reopens it only when a day goes well above that (`wellAbove`:
  three times it, counted in different people for browser reports). A mute
  has an end date and comes back as open when it ends: only for something
  that should be looked at again. A mute never reopens on new reports.
- **The plan limit is never estimated.** `gate.js` `usageNow` gives the last
  reading as read; it is not "fresh" once the owner has worked in Claude
  after it, or after its own reset.
- **A start that never ran** (accepted, nothing picked it up in 15 minutes)
  holds every further start until a newer reading or the reset, is mailed
  once, and is not booked as a run. Three starts per opening is the limit.
- **One row per start:** the start message carries `run: w…`; the agent
  passes it back as `run_ref` in `ops_episode_add`.
- **Every open issue has a row with the judge** (`gate`); a sweep every ten
  minutes adopts any that lost theirs.
- **One endpoint, one name:** anything that names an endpoint in the
  collector goes through `signature.js` `routeLabel()`.
- **A stylesheet that fails to load is an error only if the page did not
  recover** (`js/features/loadWatch.js`; rules in
  `scripts/test-load-watch.mjs`, the real page in
  `scripts/test-load-watch-browser.py`). Recovery by retry is the browser's
  `load` event on `document`: a failed `<link>` still has a `sheet` in
  Chrome, and element `load` events never reach `window` listeners.

## AI abuse watcher (31 Oct; chat stays open to logged-out users)

- `api/_guard.js`: every /api/chat and /api/ai LLM call is tagged with a
  day-keyed HMAC of the IP and of the browser id (cookie `ss_vid`, Path=/api)
  -> `llm_usage.ip_hash/dev_hash` (cleared after 48 h). Blocklist
  `ai_blocks` and lockdown flag `ai_guard_state` are read every 30 s; fails open.
- pg_cron `ai-watch` (every min) -> `ops_ai_watch()`: score 0-100 vs the
  28-day peak (`ai_watch_baseline`, refreshed nightly by `ai-watch-daily`);
  60 at 2x peak. "attack" (also clustered / cookieless) sets a 30-min AI
  lockdown: saved answers served, no new model calls, chat 503 busy.
  Per-caller blocks at 2x the worst real single-caller hour (IP blocks shadow
  until 7 days of data). End a lockdown: `update ai_guard_state set lockdown_until = now();`
- During a lockdown the browser may pass Cloudflare Turnstile
  (`js/features/humanCheck.js`, site key in the file, secret = Vercel env
  `TURNSTILE_SECRET`) for a one-hour IP-bound pass (`op=human-check`).
  Never on a normal day; never on sign-up (owner: captcha hurts sign-ups).
- Every `ops_alert` notification is also e-mailed to ali@aliarbab2009.com
  (`_ops_alert_mail` -> `/api/ai?op=ops-mail`) and skips the night push hold.
- ops_health_check also has `signup_spike` (alert only).
- Vercel Firewall: no config existed and the API refused to create one;
  the owner must open the Firewall tab once before rules can be added.
