# Achievements

Notes for coding agents. If this file and the code disagree, the code wins: fix this file.

Read before touching: `js/achievements/`, the `ach_*` and `_ach_*` SQL functions, `achievement_*` tables.

Status, checked against the database: `achievement_settings.rollout = 'all'` (commit 86348d82). Lines below that say "owners only" or "owner preview" describe the preview period; check `js/app.js` and `_ach_in_scope()` before relying on them.

## Achievements (pins and rules v2, more pins and festivals; live for everyone)

- **Tables:** `achievement_defs` (one row per tier: copy EN/Hinglish, `metric`
  + `threshold`, or `metric='season'` + `rule` {event_kind|event_id, pad,
  need}; `status` draft/active/retired/rejected; `source` core/ai),
  `user_achievements` (user, code, evidence = the user's own numbers,
  seen_at, backfilled, seeded), `market_events` (dated calendar),
  `achievement_settings` (rollout owner|all, auto_draft), `user_achievement_state`
  (ach_check throttle), `hist_daily_closes` + view `real_daily_closes`
  (bhavcopy, else the Yahoo daily bars copied from zz_bias_eval_bars).
  RLS: users SELECT their own `user_achievements`, nothing else, no writes.
- **Awarding (server only):** `_ach_facts(users[])` derives every metric
  from transactions (holding episodes, real closes, bias_flags), user_events,
  coach_messages and learn_events (trades and closes in today's shares after a
  split, what a holding cost by the moving average); `_ach_season` counts market events a user
  took part in; `_ach_eval` compares with active defs; `_ach_award` inserts,
  then writes `notifications` (category `achievements`; 3+ new at once = ONE
  summary row). pg_cron `achievements-sweep` (*/10) runs `ach_sweep()`:
  users active since the last run, plus a full pass after 02:30 IST over
  users active in 14 days, 400 per tick (cursor `achievement_settings.full_cursor`;
  one statement for all of them ran into the 2-minute limit). Clients call
  `ach_check()` (30 s throttle), `my_achievements()`, `ach_mark_seen()`.
  Scope = `_ach_in_scope()`: admin accounts while rollout = 'owner'.
- **Rules twin:** `js/achievements/core.js` (catalogue + `deriveFacts`, pure,
  no imports). Change a rule in BOTH places; `scripts/test-achievements.mjs`
  pins the JS side. Catalogue changes: `node scripts/achievements-seed.mjs`
  prints the upsert for a new migration (status is never overwritten).
  Never add an achievement that counts trades or asks for daily trading.
- **UI:** `js/achievements/ui.js` (toasts, list sheet, styles injected at
  runtime), started from `js/app.js` for owners only. The bell links to
  `/report-card#achievements`; ui.js opens the list from that hash. Since
  13 Nov the report card shows the latest six medals for owner accounts
  (reportCard.js imports ui.js lazily, only when isOwner()); everyone else
  still sees the 8 old badges. Telemetry: web_events kind `achievement`
  (shown/opened/dismissed, and `go` for a Next up button).
- **Pins (25 Nov 2026, the owner approved this exact style; keep it):**
  `js/achievements/pins.js` draws one enamel pin per family as SVG, no
  emoji anywhere. Each pin is `{ sil, art, plate }` on a 64-unit grid: the
  outline shapes drawn twice (once 3.2 units lower in the plating's dark
  colour = the side wall, once in the plating gradient), flat enamel cells
  with a thin metal line, and a tab that prints the tier's target. The
  subject always breaks out of the backplate. Backplate by group: milestone
  circle, habit shield, learning hexagon, coming back rounded square,
  calendar 12-point star. Tier = plating; platinum is the rainbow gradient.
  Not earned = the same pin at low opacity, mostly grey (`.is-locked`).
  A new family needs a drawing in `PIN` (else a plain plate with a sparkle
  shows). AI-drafted seasonal achievements get `eventPinSvg()`: a star in
  the event kind's colour, a centre picked from the rule's `need`, and the
  event date on a ribbon; nothing to draw per draft. The plating gradients
  (`pinDefs()`) are added to the page once by `ensureStyle()`.
- **The sheet:** header ("2 of 56 pins", and the tier count), "Next up"
  (`chooseNext`: one thing to finish today, the closest pin, a calendar pin
  that is open or opens within 7 days), "On the way" (`chooseWaiting`: pins
  that only need time, no button) and the board (one grid per group, plus
  "Limited editions"; a missed limited edition is not shown). `UNITS` in
  ui.js says what one step of each metric is in words and where its button
  goes; a metric not listed there is situational (a dip, a comeback) and
  never becomes a to-do. A step that needs a purchase ranks last and its
  button opens /stocks, never an order screen. A new metric needs a `UNITS`
  entry or it only shows on the board.
- **No celebration on top of a trade:** the toast has no confetti and no
  sound, and a trade no longer triggers a check. The server is asked on the
  next page the user opens (or the 10-minute sweep finds it).
- **Owner preview of other users:** `/report-card?ach_debug=new#achievements`
  and `?ach_debug=typical` draw the sheet for a user with 0 or 2 pins
  (owner accounts only; nothing is saved or marked seen). Measured 25 Nov:
  the typical active user holds 2 pins, 29% hold none, so judge the sheet
  in those two states, in dark mode (62% of users) and at 360px.
- **Rules v2 (migration `2026-11-25a`):** days held, a dip held and a
  comeback count only while the user was active in the last 14 days
  (`ACTIVE_DAYS`): about 9 in 10 of those awards were going to accounts
  that had left. First Profit is a sale on a later day than the buy. An
  older account's first awards are saved with no bell row and no push
  (`backfilled`); the app shows one summary. The nightly pass covers users
  active in the last 14 days, not every profile. The app calls
  `ach_unseen()` on page load (reads unseen rows only) and
  `my_achievements()` when the sheet opens; that one also returns
  `facts.ev`, `calendar` (next window per calendar code) and, for an
  AI-drafted def, `event_kind`, `event_on`, `need`, `win_from`, `win_to`.
  The rules cost about 30 ms per user; the `authenticated` role's
  statement limit is 8 s.
- **More pins (27 Nov 2026, migration `2026-11-27a`): 56 families, 131 tiers.**
  Five milestones: Day One (`onboarded`), One Week In (`max_hold_days` 7,
  the same clock as Long Termer), First Mark Sheet (`graded_views`: the
  report card opened after the 5th trade), Looked Around (`areas_tried`
  3/5/8 of the 8 parts of the site; `ev.areas_tried.left` lists what is
  still untried, easiest first) and In the Green (`green_days` 7/14/21:
  the best run of saved daily account values, `portfolio_history`, above
  the starting money; counted only while active, like days held). Both
  ladders were set from a count on every account, not guessed.
  **Festivals:** `market_events.tag` (the kind CHECK cannot be widened
  without a DROP). A festival is a kind `other` row with a tag, and its
  pin names it with `rule.event_tag` (new_year, republic_day, eid, holi,
  independence_day, ganesh_chaturthi, dussehra, dhanteras, christmas): one
  tier each, earned in any year, never a trade or a holding. Lunar dates
  for 2027 are the expected ones; fix a row on /a if one moves.
  **Two calendar pins follow the user, not the table:** IPO Watcher
  (`ipo_looks`: a stock in `ipo_calendar` looked up within 6 days of its
  listing) and Market Birthday (`trade_birthdays`: a visit in the week of
  the first trade's anniversary). `my_achievements()` puts their next
  window in `calendar` like a dated pin (the IPO one with `name` and
  `symbol`, which gives the row a "Look it up" button); in core.js they
  carry `calNeed` for the words.
  In ui.js a `UNITS` entry may be `{ pick(facts) }` when the step depends
  on the user (Looked Around picks the next untried part; First Mark Sheet
  is a to-do only from 5 trades). "On the way" shows one row per clock.
  An AI-drafted limited edition for a festival takes the festival's
  colour (`event_tag`). The sheet is ONE element from the first frame: the
  loading state is drawn inside it and the data swapped in. An opening
  story is kept in view by `follow()` (one measurement a frame for the
  length of the slide); do not go back to scrollIntoView on a timer, the
  story is not full height yet when it fires.
- **Approval queue:** /a → Achievements. `op=ach-draft` (callLlm, op
  `ach-draft`, recorded in llm_usage) drafts 3-4 seasonal concepts for ONE
  event; `admin_ach_draft_insert` re-checks them (metric whitelist, no trade
  counts) and files them as `draft`. Nothing is live until approved there.
  pg_cron `achievements-drafts` (09:10 IST) asks for the next event within
  21 days when `auto_draft` is on (off until the API op is deployed).
- **Add a season's dates:** insert into `market_events` (kind
  results_season / budget / rbi_policy / diwali / month_end / quarter_end /
  fy_start / other, name, starts_on, ends_on, and `tag` for a festival),
  or /a → Achievements → Market calendar → Add a date (pick "festival:
  holi" and the tag is set). Seasonal achievements match by kind, and a
  festival pin by tag, so nothing else changes. Festival dates are in up
  to New Year 2028 and Diwali 2027 (expected date); Budget 2028 is not.
- **Rollout:** /a switch sets rollout = 'all' (server awards everyone on the
  next nightly pass, one summary each), AND lift the `isAdmin`/`isOwner()`
  check in `js/app.js` (and wire the card into the report card if wanted). Preview samples for
  the owners are `seeded = true`; a real award replaces a sample.
