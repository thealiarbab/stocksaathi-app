# Stock page and order box

Read before changing `js/pages/stockDetail.js`, `js/pages/stock/`, `js/components/quantitySelector.js` or `js/components/morph.js`.

## Where the code is

The order code was lifted out of `stockDetail.js` on 3 Dec 2026, word for word, so the new stock page (the UI revamp) can run the same copy.

- `js/pages/stockDetail.js`: the page itself. Drawing, the chart, the listeners.
- `js/pages/stock/orderFlow.js`: placing an order. The checks before it, the Confirm box, the database call, what the student is told. `_tradeBusy` and `setTradeBusy` live here.
- `js/pages/stock/headsUp.js`: the one-line heads-up before a trade.
- `js/pages/stock/store.js`: the buy/sell form (`ui`) and the quantity box handle, shared by the files above. Other files read them by name; only `store.js` can replace one, so a page calls `setUi()` and `setQtySelectorHandle()`.
- `js/pages/stock/html.js`: `escapeHtml`, `escapeAttr`.

A page that hosts the order code calls `setOrderRedraw(render)` once, so the order code can redraw it, and `clearTradeBusy()` and `resetHeadsUp(symbol)` when a stock page opens.

## The page redraws itself all the time

`render()` rebuilds the whole page HTML and morphs it in on every 12 s price poll and on every state change. Anything a tap or a request sets on a node by hand (`disabled`, a busy label, typed text) is gone at the next redraw unless the template draws the same thing.

- **Busy state lives in a module variable, and the template reads it.** `_tradeBusy` (order button, in `stock/orderFlow.js`) and `_refresh` (Refresh price, in `stockDetail.js`). Set them through `setTradeBusy()` or by assigning `_refresh` and calling `render()`. Never set `btn.disabled` or `btn.textContent` alone.
- **A widget that draws itself is marked `data-keep`.** `morphHtml` leaves a node alone, children included, when both the page and the new HTML carry `data-keep`. The quantity box is one: the template holds only `<div id="qty-container" data-keep></div>`, and `render()` calls `qtySelectorHandle.update(opts)` with the new price, cash and side. It mounts a new box only when the container is new and empty.
- **Ad slots (`[data-ss-ad]`, `js/ads.js`) are not part of the template.** `morphHtml` skips them: never matched, changed or removed. Without that, a redraw deleted the ad or turned it into page content. Details: `docs/agents/ads.md`.
- **The quantity box is built once and patched.** `setQty` changes values in place. Do not go back to rebuilding its HTML on a change: the button under the finger gets replaced and taps are lost.
- **An async handler checks `_cancelToken.cancelled` before it calls `render()`**, or it draws the stock page over wherever the student went next.

## The new-look stock page (owner preview)

With the new look on (`docs/agents/design.md`), `render()` hands its numbers to `js/pages/stock/view2.js` instead of the old template. Same order code, same listeners.

- On a phone, Sell and Buy sit in a bar fixed to the bottom, and the order form is a sheet over the page. From 900 px the form is open in a right-hand column and the bar is not drawn.
- The sheet is open while `ui.sheet` is true, so it outlives a redraw. The phone's Back button closes it and stays on the page (`js/layers.js`); Escape closes it too. While an order is being sent nothing closes it, for half a minute at most.
- A placed order closes the sheet: `toast()` in `orderFlow.js` sends the window event `ss:order-placed` on success. A refusal leaves the sheet open with the form as typed.
- The order form is two steps, `js/pages/stock/orderSteps.js` (the owner's pick, 21 Dec 2026). Step 1: how many, on a number pad with 25% / 50% / 75% / Max and the price choice. Step 2: the bill, Saathi's line (the heads-up if one fits, else the share of money after a buy or the profit on a sale), and a slider whose track is a price line. Let go before 90% and the knob springs back with nothing sent. The template draws only `<div id="o2" data-keep>`; `render()` calls `_steps.update(ctx)` and the steps patch text, so a price poll never rebuilds the pad or the slider. Funds keep the old box.
- The steps use the same checks and sending as the old look. `checkOrder()` in `orderFlow.js` runs every check and returns a plan (`amo`, `limit` or `market`) or null; `sendOrder(plan, { quiet })` sends it. The old look shows the Confirm box for every plan, then sends (`scripts/test-order-asks.mjs`). The box takes no tap in its first 350 ms (double taps) and sends nothing if the market opened or closed while it was open. The steps call `checkForSteps` and `sendFromSteps`: quiet mode, so the slider shows "Bought 5 at ₹X" and the success toast (which closes the sheet) comes after it.
- Sell with nothing held is not a dead button: it shows one line saying why (`[data-sell-why]`).
- The fund invest box inside the sheet is still the old markup.
- Under the chart: the range row, then the Ask Saathi row (`[data-s2-saathi]`, signed-in only), then the sections. The finish rules (bare chart, facts as rows, low and high as bars) are in `docs/agents/design.md`.

## The portfolio page has the same rule

`js/pages/portfolio.js` redraws through `morphHtml` on every state change and price tick. Its one in-flight control is Cancel on a queued order: the ids being cancelled live in `pfCancelling`, and the template draws `disabled data-busy` and "Cancelling…" from it. Before 3 Dec 2026 the handler set them on the node, and the next redraw put "Cancel" back while the request was still running.

## A fund's past prices

`/api/mf-history` asks mfapi.in, which has slow hours. Each good answer is kept in `public.mf_nav_history` (server only) and served with `stale: true` when mfapi.in takes over 2 s. `fund-history.yml` calls `/api/admin-warm-funds` every 4 hours to save funds that students hold or opened in the last 100 days, because mfapi.in can need 17 to 31 s for a fund nobody asked for lately. Never fetch mfapi.in through pg_net: one slow answer holds back sign-up mails and order matching. A stale copy that ends before the NAV's own day shows no day move: it could be several days' move under one day's name. A fund with no prices says so (`fundNote` in `stockDetail.js`). Test: `fund_chart_missing` in `scripts/test-stock-taps.py`.

## A fund's rules

- **Cut-off** (`fundCutoff` in `js/data/funds.js`, `_mf_nav_from_date` in the database, held together by `api-backup/tests/test_fund_orders.py`): buying 13:30 IST for liquid and overnight funds, 15:00 for all others; redeeming 15:00, overnight funds 19:00. An order gets the first NAV on or after its day, also when it is filled later.
- **No new NAV for more than 10 days** (`fundQuietSince`, `_fund_quiet_since`): no new money; a holder can redeem.
- **Benchmark:** AMFI's own list by category (`fundBenchFor`, the same table in `handlers/admin-sync-mf.py`), or no row. **Risk:** no level is shown for a fund, only the fund house names it. For shares and ETFs it is "Our own risk guess".
- **The list in an open page:** `refreshFundList` in `universeLoader.js` asks for a new one once its day is over, at most once an hour.
- Test: `fund_rules` in `scripts/test-stock-taps.py`.

## Feedback rules

- A tap is answered in the control that was tapped, within the same frame. No "Processing…" toast: it fired on every tap, vanished after 1.5 s while the button still looked idle, and people tapped the toast.
- Refresh price is not drawn while the market is closed or for a fund's once-a-day NAV. Its answer shows beside the price for 5 s.
- Quick-fill buttons with nothing to pick (no cash for one share, nothing held) are disabled and the box says why.
- A toast closes on tap.

## Test

`python scripts/test-stock-taps.py <repo_root>` (the Playwright runtime `scripts\smoke.cmd` uses). It signs in a made-up student (`scripts/ui_stub.py`, nothing is written to production), taps the real controls at 360x668 and sits through a price-poll redraw mid-request. The `cancel_button` part does the same for the portfolio page's Cancel. `scripts/ui_shots.py` takes phone screenshots with the same student.

The `order_paths` part places an order every way there is (market order through the Confirm box, limit order, mutual fund, signed out). The database call is held and then refused, so nothing is placed. Each way runs different functions in `orderFlow.js`, so run it after any change there: `python scripts/test-stock-taps.py <repo_root> order_paths`.

## An order without an answer

- `js/features/orderWay.js` writes every order down with its key before it leaves and crosses it out when the answer is clear. What is left is looked up by `js/features/unclearOrders.js` until it is clear, also after the page was opened again. The same order sent again goes out with the same key. Never make a new key for a repeat.
- Every call that places or cancels an order runs inside `duringOrder()`. A reading of the account that overlaps it does not touch cash, holdings and trades (`js/db/sync.js`), and a new build or another look waits (`whenNoOrder()`).
- Cash, the cash set aside, holdings and trades are taken from one reading together or not at all. Tested by `scripts/test-slow-orders.mjs` and `scripts/test-order-reload.mjs`.

## Why (week to 3 Dec 2026, rage clicks: 3 taps in 1 s on one spot)

Refresh price 931, Max 173, 25% / 50% / 75% 186, the "Processing…" toast 118. Portfolio and stock pages together ran at 73 to 89 rage clicks per 1,000 views.
