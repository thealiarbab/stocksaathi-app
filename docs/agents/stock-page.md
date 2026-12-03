# Stock page and order box

Read before changing `js/pages/stockDetail.js`, `js/components/quantitySelector.js` or `js/components/morph.js`.

## The page redraws itself all the time

`render()` rebuilds the whole page HTML and morphs it in on every 12 s price poll and on every state change. Anything a tap or a request sets on a node by hand (`disabled`, a busy label, typed text) is gone at the next redraw unless the template draws the same thing.

- **Busy state lives in a module variable, and the template reads it.** `_tradeBusy` (order button) and `_refresh` (Refresh price) in `stockDetail.js`. Set them through `setTradeBusy()` or by assigning `_refresh` and calling `render()`. Never set `btn.disabled` or `btn.textContent` alone.
- **A widget that draws itself is marked `data-keep`.** `morphHtml` leaves a node alone, children included, when both the page and the new HTML carry `data-keep`. The quantity box is one: the template holds only `<div id="qty-container" data-keep></div>`, and `render()` calls `qtySelectorHandle.update(opts)` with the new price, cash and side. It mounts a new box only when the container is new and empty.
- **The quantity box is built once and patched.** `setQty` changes values in place. Do not go back to rebuilding its HTML on a change: the button under the finger gets replaced and taps are lost.
- **An async handler checks `_cancelToken.cancelled` before it calls `render()`**, or it draws the stock page over wherever the student went next.

## Feedback rules

- A tap is answered in the control that was tapped, within the same frame. No "Processing…" toast: it fired on every tap, vanished after 1.5 s while the button still looked idle, and people tapped the toast.
- Refresh price is not drawn while the market is closed or for a fund's once-a-day NAV. Its answer shows beside the price for 5 s.
- Quick-fill buttons with nothing to pick (no cash for one share, nothing held) are disabled and the box says why.
- A toast closes on tap.

## Test

`python scripts/test-stock-taps.py <repo_root>` (the Playwright runtime `scripts\smoke.cmd` uses). It signs in a made-up student (`scripts/ui_stub.py`, nothing is written to production), taps the real controls at 360x668 and sits through a price-poll redraw mid-request. `scripts/ui_shots.py` takes phone screenshots with the same student.

## Why (week to 3 Dec 2026, rage clicks: 3 taps in 1 s on one spot)

Refresh price 931, Max 173, 25% / 50% / 75% 186, the "Processing…" toast 118. Portfolio and stock pages together ran at 73 to 89 rage clicks per 1,000 views.
