# Report card

Notes for coding agents. If this file and the code disagree, the code wins: fix this file.

Read before touching: `js/coach/reportCard*.js`, `js/pages/reportCard*.js`, `report_card_*` tables and RPCs, `handlers/card-og.py`.

## Report card (v2 13 Nov 2026, v3 same day: reads what users DO on the site)

- Score: `js/coach/reportCardCore.js`, pure with no imports (like biasCore).
  Six parts and weights:
  - Discipline 25: detector flags on the user's own trades, weighted by
    pattern, severity and a 45-day half-life, divided by how much they
    trade, pulled to the middle until the record is 28 days old; up to 8
    points back when notes per trade halved in the last 30 days.
  - Results 25: own profit (booked + paper) on the most ever invested at
    once, 50 + 50·tanh(r/8); a fall of the daily account value deeper than
    10% of invested money costs half the extra; young records pulled to 50.
  - Research 15: for each fresh BUY (no trade in that stock in the 14 days
    before) what the user did first: stock page on an earlier day, its
    chart, watchlist, asked Saathi (coach_open on its page or a chat naming
    it). One = half marks, two+ = full. None = impulse buy.
  - Diversification 15: biggest stock, biggest sector, effective number of
    positions (funds/ETFs count as 5), idle cash judged gently after 30 days.
  - Learning and activity 10: 8 steady weeks of showing up, crash replays,
    Saathi questions, explainers, /learn pages, news opened.
  - Against the Nifty 50 10: same rupees on the same days in the index,
    FIFO; hidden before 28 days and 10 trades.
  A part without enough data is locked and says what unlocks it; its weight
  goes to the others. No grade before 5 trades. The overall mark is
  STRETCHED before it is shown, saved or shared (28 Nov 2026, the owner's
  call: A+ at 75 read like a B1 next to school marks). `stretchMark()` maps
  the weighted mean so the old cuts 75 / 69 / 62 / 55 / 47 land on
  90 / 80 / 70 / 60 / 50 (`GRADES`); nobody's letter changed.
  `overall.score` = the stretched mark, `overall.raw` = the weighted mean.
  Part marks are not stretched (`rawGradeFor` gives a part's letter). The
  letter holds until 3 shown marks under its cut (`HOLD_MARKS`). Rows in
  `report_card_weeks` / `report_card_shares` hold stretched marks (the rows
  saved before this were converted in SQL on 28 Nov).
- **One mark for one week (27 Dec 2026).** The saved card and the page must
  agree, so the server scores like the page: `activeNow` (this week counts as
  opened; not in the admin view), Nifty closes from `fromFor()` in
  `js/data/indexCloses.js` (at most 700 days back, for both), every trade
  (`sbAdminAll`, 1,000 a page) and all saved weeks. A failed read saves
  nothing (`state: "score_failed"`); without the Nifty closes a card that has
  a Nifty mark is left as it is. Prices still move between the two: the saved
  row is made again at most every 30 minutes.
  `scripts/test-report-card-week.mjs` feeds one student to both.
- "Asked Saathi" needs the company's code as a whole word (migration
  `2026-12-31d`): "switch" and "kitchen" are not ITC.
- Real daily prices (`js/data/realCloses.js`) are dropped once a newer trading
  day has closed, so no note and no saved flag rests on old prices. The trade
  box loads them again at the next touch (`primeOnTouch`).
- Server inputs: `report_card_signals()` (migration `2026-11-13d`) returns
  learning weeks, per-buy research and the daily account value in one call;
  `js/features/learning.js` caches it.
- Inputs: `js/coach/biasLedger.js` (stored flags for taps since 24 Oct; for
  matcher fills and older trades it re-runs the ledger-only detectors:
  churning, averaging down, overtrading), `js/data/indexCloses.js` (real
  Nifty closes via `/api/ai?op=history&symbol=^NSEI`; `/api/history` cannot
  do indices, it appends `.NS`), `js/features/learning.js` + RPC
  `report_card_activity()` and table `learn_events` (explainer reads, logged
  from tradeNote.js and aiExplainer.js; migration `2026-11-13a`). Holdings at
  real prices only, else cost.
- Copy (English + Hinglish): `js/coach/reportCardCopy.js`. Page:
  `js/pages/reportCard.js`. Layout since 13 Nov is a school mark sheet,
  not a card grid: hero (grade, equal-width grade scale with the student's
  pin, the six parts as a hexagon), then one row per part (marks, its own
  grade, "counts for N%", the remark), then "Saathi's remarks". Colour
  follows the grade (A+/A green, B+ to C amber, D red). No all-caps
  labels, no ring. The AI card gets the scored card as text (`card` in the
  `report-card` op; effort unchanged).
- Tests: `scripts/test-report-card.mjs` (in perf-syntax.yml, with
  test-bias-core.mjs). v3 calibrated on 987 real graded users (5+ trades) on
  13 Nov: A+ 6%, A 17%, B+ 27%, B 23%, C 20%, D 7%; A/A+ 96-100% in profit,
  D 32%; rank correlation of the grade with return 0.40 (v2 without Results:
  0.05; v1 gave 69% B+ and no C/D because its bias counts were always 0). To re-measure,
  export trades/holdings/activity per user (anonymised), feed them through
  the same modules and look at the score percentiles before moving a cut
  point. Never make the cut points a live curve.
- Learning "reads" = explainers (`learn_events`, from 13 Nov), /learn pages
  and news articles opened (`news_click`, migration `2026-11-13c`).
- Admin user view (/a, section 11): `adminReportCardV2()` in api/ai.js
  scores the same card server-side with the same modules (prices from
  quote_cache / mf_master, real Nifty via opHistory).
- **The card page (28 Nov 2026; for everyone since 86348d82, together with
  achievements: `achievement_settings.rollout = 'all'`).** `reportCard.js`
  hands over to `js/pages/reportCardV4.js` (`?rc_old=1` shows the old mark
  sheet). The page is one object, the card
  (`js/coach/reportCardArt.js`: `cardSvg`, `miniSvg`, `sealSvg`, `shareSvg`),
  built like an achievement pin (side wall, plating, flat enamel), and
  around it: What changed this week, Your card week by week, Six parts
  (a pin per part), The road, then Saathi's remarks and the achievements
  card. "Play this week's story" is five flat screens built from the card's
  own facts; "Send my card" makes a 1080x1920 PNG in the browser (the SVG
  carries Inter as a data: URL; no rupee amounts, no stock names). Design
  rules the owner set: a gradient only where there is metal, every other
  surface one flat colour, depth from the solid side wall (no blur, glow or
  drop shadow), no boxes around sections; `test-report-card.mjs` checks the
  art for them. The page never rebuilds on a state change: `morphHtml` and
  ONE click listener on `<main>` (`data-rc="pillar:research"`, `story`,
  `send`, `how`). Styles are injected by the page (`rc4-` classes).
- **Send my card (popup + public link, 28 Nov 2026).** `openSend` in
  reportCardV4.js: the card on a flat indigo stage, a row of places to send
  it drawn like pins (WhatsApp, X, Telegram with their real logos from
  Simple Icons; Email; Copy picture; Save picture; More = the device's own
  share popup where the browser can share a file), and a link box. WhatsApp,
  X and Telegram only take text and a link, so the link is the feature:
  `/api/ai?op=report-card-share` (`action: "on" | "off"`) copies this week's
  row from `report_card_weeks` into `report_card_shares` (migration
  2026-11-28b; service role only, no policies) under a 12-letter token, made
  only when the student taps something that needs it. A link switched off
  stays dead, sharing again makes a new one. Every write checks that the row is
  still as it was read (two tabs at once), and a tab asks for its kept link
  again after ten minutes. `/c/<token>`
  (vercel.json rewrite to `op=card-page`) is a public page with the name,
  grade and marks only, `noindex`, and a "Get my own card" button.
  Its preview picture: `op=card-og-svg` draws `ogSvg()` (1200 x 630) and
  `handlers/card-og.py` (`/api/card-og?t=`) turns it into a PNG with
  `resvg-py` and the static Inter cuts in `handlers/fonts/` (the renderer
  cannot read the variable woff2). The server draws it from the saved row,
  so a preview cannot be faked from the browser. A tab for WhatsApp/X/
  Telegram is opened inside the tap and pointed at the link afterwards,
  or the browser blocks it. Tests: `design-compare/src/test_share_op.mjs`
  (17), `shoot_send.py` (taps at 1280, 360, 320).
- **Week rules (`js/coach/reportCardWeek.js`, pure, tested in Node):**
  - Plating per part: `PLATING_CUTS` holds each part's own cut points
    (silver, gold, platinum), set from the marks of the 1,372 accounts with
    5+ trades so each part splits near a third bronze, a third silver, a
    quarter gold, under a tenth platinum. One rule for all six misled
    (Discipline read A+ for 82%, Learning D for 70%). Discipline at 100
    needs 20 trades for platinum (41% sit on 100). Fixed numbers, like the
    grade cut points.
  - The letter holds (`stickyGrade`): it goes up at the cut point and comes
    down only 3 marks under it, against the letter on the last saved card.
    Measured: 34% of students saw more than one letter inside 5 days.
  - Results is scored on the middle of the last five days' profit
    (`smoothedPl`, passed as `profit.scorePlPaise`; the sentence still
    quotes the live profit). This one applies to everyone, mark sheet too.
- **Saved weeks:** table `report_card_weeks` (migration `2026-11-28a`; one
  row per user per IST week; users read their own, only the server writes).
  The page shows the last four; "Show all N weeks" opens a sheet with all.
  Beside a whole mark stands the exact difference to the week before, "same"
  only for 0. The rule of 3 marks (`MOVE_MARKS`) is for the single parts.
  The card page calls `/api/ai?op=report-card-week` with the user's token:
  the server scores that user with `scoreCardFor` (the same modules; also
  behind the admin view), saves this week's row (again at most every 30
  minutes) and returns the weeks. A past week keeps the last card saved in
  it. Rows exist only for users who opened the card page, so history starts
  at rollout. A "grade went up" pin can read this table (not built).
- **Research is timed from when the order was PLACED** (same migration):
  `_report_card_signals` used the fill time, so the visit on which an
  after-hours or limit order was placed counted as "looked into it
  earlier" (99% of matcher-filled buys, 65% of taps). Now
  `limit_orders.created_at` via `filled_txn_id`: 37% and 65%, one rule for
  both. The overall spread has NOT been re-measured since; do that before
  moving a grade cut point.
- By design: panic/chase/disposition are not judged on orders the matcher
  filled (the decision was made when the order was placed, not at the fill)
  nor on taps before 24 Oct (the old detectors were measured wrong; churning,
  averaging down and overtrading are re-run on those from the ledger).
