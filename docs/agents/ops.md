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
  No counted repeat at all in 14 days of watching is held too: "quiet long
  enough" asks for ten of the old gaps, which for something seen every few
  days is longer than the 21 days a change is watched, and the issue stayed
  `fix_live` for good, where a comeback is not noticed.
- **A slow database is not blamed on a build.** The rollback reflex
  (`reflex.js` `consider`, tell-only) stays silent and says why when the
  watcher's own check found the database slow or silent in 3 of the 10
  minutes before the issue; the two build alarms carry that count as
  `database_slow_or_silent_minutes` (`senses.js` `dbBadMinutes`). Read it
  before rolling a build back.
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
- **The three "is not answering" alarms** (`pulse|site_down`, `api_down`,
  `db_down`) are not rates. Parked, one is back on its first report
  (`rules.js` `DOWN`), so parking a false alarm is safe. Do not leave one at
  `needs_owner`: that status stops the judge from starting the agent for the
  next outage. A 530 answer is Cloudflare's own and counts as an outage only
  after `EDGE_MISSES` minutes in a row (`pulse.js`); until then it also does
  not count against a fix or a build being watched.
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
- **A streamed reply is counted when its body ends.** `withOps` counts a
  request when the handler returns, which for a stream is the first byte
  (status 200, about 0.2 s). A streaming handler calls `opsDefer(req)`
  (`api/_ops.js`) first; `withOps` then skips its own count and the returned
  `finish(res, err)`, called once at the end with the reply the plain path
  would have sent, counts it with its real status and full duration.
  `/api/ai` mood and digest use it. `/api/chat`'s stream goes through
  `opsWatchStream(req, body)`, which counts at the body's end: read to the
  end = ok; an error while reading (the model's error event, a stream cut
  before `message_stop`, a dropped connection) = failed and reported with
  its message; the browser leaving first = ok. Test:
  `node scripts/test-chat-stream-count.mjs`. The usage log writes one
  `llm_usage` row for each of those endings too: `stream_error` for a break,
  `client_left` (ok) when the reader cancelled first (`atBodyEnd` in
  `api/_usage.js`). Before 6 Dec 2026 a model error event or a dropped
  connection left no row, so older `llm_usage` data undercounts broken
  chats. **On Vercel a browser that leaves mid-reply does not cancel the
  stream** (measured 6 Dec 2026: left at 2 s, the row says `ok`, 6.1 s,
  1173 output tokens): the reply is generated and paid for in full and
  counted as a normal chat, so leaving early hides nothing from the abuse
  watcher. `client_left` shows only in the test and on a runtime that
  passes the cancel on.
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
- pg_cron `ai-watch` -> `ops_ai_watch()`. **Its schedule in the database is
  `0 */3 * * *` (every 3 h), not every minute as first built; changed by hand
  before 16 Nov, not in git.** Score 0-100 vs the
  28-day peak (`ai_watch_baseline`, refreshed nightly by `ai-watch-daily`);
  60 at 2x peak. "attack" (also clustered / cookieless) sets a 30-min AI
  lockdown: saved answers served, no new model calls, chat 503 busy.
  Per-caller blocks at 2x the worst real single-caller hour (IP blocks shadow
  until 7 days of data). End a lockdown: `update ai_guard_state set lockdown_until = now();`
- **Never run `ops_ai_watch()` by hand on live data:** it acts (locks, blocks,
  mails). A test run on 1 Dec locked the AI and blocked a school for 2 min.
- Counts tokens sent as well as written (migration `2026-12-01c`): input =
  input + cache writes + cache reads / 10, with its own per-browser, per-IP and
  volume thresholds (`ai_watch_baseline.in_*`). `/api/chat` refuses prompts
  over ~100K estimated tokens (`promptTokenEstimate`), under the model's
  100K-token price step.
- **Real shared networks are never IP-blocked** (`2026-12-01e`): 4+ browsers
  with 3+ calls each on one IP in the hour (a school, an office, a mobile
  carrier) are left out of the per-IP rules and the clustering signal; each
  browser is still judged alone. A DPS Varanasi class (26 browsers) tripped
  both on 1 Dec. Since `2026-12-01f` such a network also needs 3+ signed-in
  accounts on it (once any row in the hour carries an account).
- **Signed-in accounts** (`2026-12-01f`): the app sets cookie `ss_at` (the
  access token, Path=/api) in `js/db/supabase.js`; `_guard.js` verifies it and
  tags rows with `acct_hash` (HMAC of the user id, FIXED key, so a block
  follows the account across days; cleared after 48 h). Per-account blocks
  use the per-browser lines (kind 'dev', reason "account ..."). **A lockdown
  covers logged-out callers only** (`lockedOutBy`): one abuser must not take
  the AI away from every signed-in student.
- A blocked caller that comes back has its real IP saved in `ai_block_ips`
  (`noteBlockedIp`) for the Vercel firewall; `ai_watch_daily()` blanks it 7
  days after it was last seen. No one else's IP is written by the app
  (Supabase Auth still keeps sign-in session IPs in `auth.sessions`).
- `user_geo_days`: city / state / country per signed-in account per IST day,
  from Vercel's location headers in `op=ev` (`user_geo_seen`). No IP.
- During a lockdown the browser may pass Cloudflare Turnstile
  (`js/features/humanCheck.js`, site key in the file, secret = Vercel env
  `TURNSTILE_SECRET`) for a one-hour IP-bound pass (`op=human-check`).
  Never on a normal day; never on sign-up (owner: captcha hurts sign-ups).
- Every `ops_alert` notification is also e-mailed to ali@aliarbab2009.com
  (`_ops_alert_mail` -> `/api/ai?op=ops-mail`) and skips the night push hold.
- ops_health_check also has `signup_spike` (alert only).
- Vercel Firewall: no config existed and the API refused to create one;
  the owner must open the Firewall tab once before rules can be added.
