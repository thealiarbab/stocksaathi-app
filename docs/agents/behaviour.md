# Behaviour detectors and the after-trade note

Notes for coding agents. If this file and the code disagree, the code wins: fix this file.

Read before touching: `js/coach/bias*.js`, `js/components/tradeNote.js`.

## Behaviour detectors and the after-trade note (rewritten 24 Oct)

- `js/coach/biasCore.js`: the 9 detectors as PURE functions (no imports), so
  Node tests and replays run the exact app code. `js/coach/biasDetectors.js`
  builds their input from app state (real prices, else cost; real daily bars
  from `realCloses.js`, never the chart walk). `scripts/test-bias-core.mjs`.
- Thresholds scale with each stock's own volatility (stdev of 60 daily
  returns). A trade price >25% from the last close is a data mismatch (split
  adjusted history, bad quote): nothing price-based is judged. Bars count only
  once their session has ended, so an intraday sale is judged against
  yesterday's close.
- Measured on all 7,139 real trades (24 Oct): the old panic check would have
  paused 62 sells, mostly sales at a profit, 1-share trims and split
  artifacts; the new one notes 9. Overtrading/churning/concentration fire on
  the trade that crosses the line, not on every trade after it.
- UX (owner's option C): NO pause before the order. After it goes through
  (market, AMO or limit), `components/tradeNote.js` shows a quiet note from
  the coach button, with a "What is …?" explainer sheet (English/Hinglish,
  "in your case" chips, one question, Ask Saathi). Rationed per pattern in
  localStorage `ss.biasnote.v1`. Telemetry: web_events kind `bias_note`
  (shown/opened/dismissed/ask) via telemetry.js `logEvent` (until 13 Nov it
  went through `track()`, which drops kinds not in its list, so nothing was
  saved). The detector results themselves are stored on the trade
  (`transactions.bias_flags`). Copy: `js/coach/biasCopy.js` (reflection
  only, never advice). The owner floated "grey out the screen" with the
  note: NOT built, confirm with him first.

## Before-trade heads-up line (1 Dec 2026)

- Replaced the AI trade nudge in the Confirm box: it took ~4 s while
  students tap Confirm after ~1.8 s, so 85% (1,464 of 1,720 in 2 days) were
  paid for and never seen. Now one instant line, no AI, no server call.
- `previewDecision()` (biasDetectors.js) = `evaluateDecision()` plus plain
  facts from `decisionFacts()` (`js/coach/headsUp.js`, pure). `pickHeadsUp()`:
  a detector at `NOTE_THRESHOLD` (warning) > free cash under 10% after a buy
  > first trade ever > a fact line. cash_low / first_trade exist only here,
  never in `bias_flags`, so the report card is unchanged. Wording:
  `js/coach/headsUpCopy.js` ("would", not "you did"; English + Hinglish).
  Test: `scripts/test-headsup.mjs` (includes a no-advice-words check).
- Shown in the Confirm box for everyone, and under "Estimated cost" in the
  buy/sell panel (stocks and funds, every order type) for owner accounts
  first (`isOwner()`). Drawn with the panel on redraw, patched in place on
  quantity / limit price / fund amount input.
- An at-the-open buy holds 20% extra: that hold counts as cash set aside.
- No repeat: when an order goes in while a detector warning was showing,
  `markShown()` (tradeNote.js) stops the same after-trade note.
- Telemetry: web_events kind `trade_headsup` (shown / placed / cancelled,
  with key and where = panel | confirm).
