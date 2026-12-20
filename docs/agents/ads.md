# AdSense

Read before changing `js/ga.js` (its AdSense block), `js/ads.js`, the `.ss-ad` and `adsbygoogle` rules in `css/main.css`, or `js/components/morph.js`.

## The switch

`ADS_MODE` in `js/ga.js`, one place for the whole site:

- `"off"`: no AdSense script, no slots.
- `"auto"` (shipped): the script loads on ad pages and Google's auto ads (set in the AdSense dashboard) place themselves. No fixed slots.
- `"manual"`: the same script, plus the fixed slots `js/ads.js` places.

Turning on fixed slots after AdSense approves the site: create one display ad unit per slot in the dashboard (responsive), paste each ID into `SLOT_IDS` in `js/ads.js`, set `ADS_MODE = "manual"`. A slot with an empty ID is never placed, so the IDs can go in one at a time. Auto ads keep running in `"manual"` unless they are switched off in the dashboard.

## Which pages

`ssAdsAllowed(path)` in `js/ga.js`: `EXACT`, `PREFIX` (`/stocks/X` stock pages left out until AdSense approves the site; the `/stocks` list page is in `EXACT`), `SIGNED_IN_ONLY` (`/portfolio` is a login form to a visitor who is signed out), `NO_ADS` (the Buffett page, also a full page load in `navigation.js` `FULL_LOAD`). Anything else, `/a/` included, never fetches the script.

A screen whose `#main` holds only an `.empty-state` ("not found", the error card) has no content of ours: the script is not fetched for it, and `css/main.css` hides any ad on it (`html:has(#main > .empty-state)`).

The script is fetched once per page load, on the first ad page reached: the landing page or a later in-app move.

## How a slot works (`js/ads.js`)

- On each `ss:navigate` (and the first page): remove every slot, wait `SETTLE_MS` (a newer move cancels), wait until the page's spots exist and `#main`'s own children have been still for `STILL_MS`, then place.
- A slot is first an empty `div.ss-ad[data-ss-ad]` with no height and no margin. When it is within 300 px of the screen, the `<ins>` is created inside it and `adsbygoogle.push({})` runs once. `push({})` fills the first `<ins>` on the page that AdSense has not handled, so the `<ins>` must not exist before its push. Never put several `<ins>` in early and push them later.
- `data-ad-status="filled"` gives the slot its margin (`.is-filled`). `"unfilled"` removes the slot. An ad blocker or an unapproved site leaves the slot at zero size: no empty box, ever.
- Spots per page type are in `PLACES`, each slot with candidates in order. `spotIsClear` refuses a spot within 120 px (24 px beside) of a short Buy, Sell, Confirm, Invest or Trade button, a form, the order box or the coach, within 16 px of any other control, or within 400 px of another slot in the same column. Fixed and sticky bars are ignored (the page keeps room for them). List rows (`.stock-card`, `.u-row`) are not controls: in-feed slots sit between rows.
- A slot inside a box that clips its sides gets `data-full-width-responsive="false"`, so a phone never shows a cut-off ad.

## Traps

- **Pages that redraw in place.** The stock page and the portfolio morph `#main` on every price tick. `morphHtml` skips `[data-ss-ad]` nodes. A page that replaces `#main` by itself within 5 s of placing, before the visitor touches anything, gets its slots back once. A redraw the visitor caused (filter, sort, "Show more") never brings new ads: new ads only on a real page move, never on a timer.
- On a phone most pages fit one slot: the second spot is often under 400 px from the first and is left out.
- The router's loading shell and `staticPage.js`'s fetch spinner are also `#main > .empty-state`. Slots wait them out (up to 20 s); `ga.js` looks again three times, 1.5 s apart.
- Until `adsbygoogle.js` loads, `window.adsbygoogle` is a plain array. A page move takes this page's still-queued `push({})` back out, or the script would use it to fill the next page's first `<ins>` before that slot is on screen.

## Tests

- `node scripts/test-ads.mjs`: `ssAdsAllowed`, the script load, and the slot life cycle across page moves with a stand-in DOM. In CI.
- `scripts/test-ads-browser.py`: the real pages, phone and desktop, both looks, with `"manual"` and test IDs swapped in at request time and a stand-in `adsbygoogle.js`. About 5 minutes; run it after changing spots or the spot check. Usage in its header.
