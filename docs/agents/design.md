# The new look and the design guard

Started 3 Dec 2026 (the UI revamp; the owner's bar is Groww on a phone). The plan, the research on 20 apps and the mockups are outside this repo, in `G:\StockSaathi\groww-endgame\` (`three-directions.html`, `research/rules.md`).

## The switch

- The new look is off for everyone unless `<html data-ui="2">` is set.
- A small inline script at the top of `index.html` sets it before the first paint, from `localStorage["ss.ui2"] === "1"`. The same script sets `data-theme` from the saved theme (`ss.settings.v1`) or the phone's setting, so a dark-mode visitor no longer sees the light page first. It follows the same rule as `resolvedTheme()` in `js/state.js`; change both together.
- `?ui2=1` turns it on in that browser. `?ui2=0` turns it off and keeps it off.
- Owner accounts get it on by default from their next page load (`adoptOwner` in `js/features/ui2.js`, called from `js/app.js`).
- In code, ask `isUi2()` from `js/features/ui2.js`. It reads the attribute, so the stylesheet and the code agree inside one page load.
- Rolling the new look out to visitors who are not owners is the owner's call. Ask first.
- Test: `python scripts/test-boot.py <repo_root>` (30 checks in a real browser with the app script blocked: the theme on three kinds of page, the switch on and off, owner accounts).
- The script is part of the template, so every ready-made page carries a copy. After changing it, run `python scripts/prerender.py` and commit the pages with the change.

## `css/ui.css`

Loaded on every page (in the deploy build it is part of the one page stylesheet). The rules, all checked by `scripts/check-design-tokens.mjs`:

- Every selector starts with `html[data-ui="2"]`. Animation names start with `u2-`.
- Raw colours live only in the two value blocks at the top (light, then the dark changes). Everywhere else use a named value.
- Text sizes: `var(--fs-11 | 12 | 13 | 15 | 17 | 20 | 24 | 32)`. Corners: `var(--rad-s | m | l | full)`. Layers: `var(--z-raised | sticky | nav | sheet | dialog | toast)`.
- The layer numbers sit inside the old ones on purpose: sheet 60, dialog 100 (the old `.modal-overlay`), toast 200. A new-look sheet numbered above 100 hides the old Confirm box behind it; that happened once and the tap test now checks it.
- A text box a phone types into uses `--fs-17`. iOS zooms the page for anything under 16 px.
- No gradient, no blur, no blurred shadow. Depth is a solid wall: `box-shadow: 0 var(--wall) 0 var(--up-wall)`, and the face moves down `var(--press)` when pressed. Only things that can be pressed get a wall.
- Layout widths: `min-width` of 600, 900 or 1280 px. Write the phone layout first.
- Names from `css/main.css` (`--bg`, `--surface`, `--text`, `--border` and the rest) keep their meaning. The new short names: `--raised`, `--line`, `--edge`, `--muted`, `--dim`; `--up`, `--down`, `--saathi`, each with `-wall` and `-tint`; `--amber`, `--gold`, `--plain-wall`; chart colours `--c1` to `--c5`; `--tap` (44 px, the smallest thing a finger taps).
- Green is up and buy. Red is down and sell. Blue-violet is Saathi and nothing else.

## The old look may only shrink

The guard counts, in the old stylesheets (`css/*.css` except `ui.css`) and in page code under `js/`: different colours, different text sizes, different corner sizes, gradients, and inline `style=""`. The allowed numbers are in `scripts/design-baseline.json`. A change that raises any of them fails `scripts\smoke.cmd` and CI, and the message says which number and how to fix it (reuse a value that is already there, or give the element a class).

After removing some, lower the allowed numbers: `node scripts/check-design-tokens.mjs --update`. It never raises them.

## A screen in the new look

Three screens are done: the stock page with its order sheet, Home (the portfolio), and Markets (Explore and the list). Each works the same way:

- The page file (`js/pages/stockDetail.js`, `portfolio.js`, `stocks.js`) still works out every number and owns every listener. At the point where it builds the HTML it asks `isUi2()` and, if on, hands one plain object to a draw-only file: `js/pages/stock/view2.js`, `js/pages/portfolio/view2.js`, `js/pages/stocks/view2.js`. Old and new share the data and the order code.
- The new template keeps the ids, classes and `data-` names the listeners look for. Each view file lists them in its top comment. Rename one and a button stops working without an error.
- Anything a tap changes lives in the page's own state (`ui.sheet`, `actView`, `filter`), so it is still there after the next price-poll redraw.
- While a new-look page is open, `<html>` carries `data-u2page="stock" | "portfolio" | "markets"`. `ui.css` uses it for that page's padding and, on the phone stock page, to hide the site's top bar and tabs. The page removes it when it is left.
- Markets is not redrawn through `morphHtml`. Rows are stubs that get their body when they near the screen, and a price poll patches `.stock-price`, `.stock-change` and `.stock-sparkline` in place. Every row is 64 px, priced or not; keep it so, or the list jumps as prices land.
- Markets opens on Explore, not on the list: the Stocks tab with nothing typed (`exploreOn()` in `stocks.js`). In order: Big names (the 6 biggest companies), sector chips, Top movers (picked from the 60 biggest, whose quotes the page already fetches when it opens), the mood note, the watchlist, then `All N stocks`.
  - `marketsBody2()` draws either Explore or the list into `#m2-body`. `render({ bodyOnly: true })` swaps that part alone, so the search box above it is never rebuilt under the keyboard. Anything outside `#m2-body` is wired only on a full draw.
  - Opening the list (`openList()`: `All stocks`, a sector, `See all`) pushes one history entry on the same URL (`ssM2List`). The phone's Back button, the Back line and a second tap on the Stocks tab all return to Explore; `closeList()` clears the sector and the sort. Back from a stock lands on that entry, so the list it was opened from shows again.
  - A price poll calls `refreshExplore()`. A card keeps its link and gets a new inside only when its `data-fp` changed; a section is redrawn only when the companies in it changed. A price on a card is a live quote or the last exchange close from the snapshot, nothing else.
  - While Explore is up the page polls the symbols on its cards every tick and the 60-company pool once a minute (`symbolsToPoll`). Do not poll the pool every tick: Yahoo's limit is a hard ceiling.
- Trap: a page's root class and a small helper class must not share a name. The portfolio root is `.p2`, and a pin colour was once `.p2` too, so one stock's pin took the whole page's layout. Pin colours are `k1` to `k6` now.
- Tests: `python scripts/test-stock-taps.py <repo_root>` parts 7 to 9 (`new_look`, `new_look_portfolio`, `new_look_markets`). They fail on a rupee amount without two decimals, on an emoji, on a row that changes height, on a price poll that rebuilds the list or a card, on axis text in a page chart, on a range that is cut off, when fewer than 3 holdings fit the first screen, when typing in Markets rebuilds the search box, and when Back from the list does not return to Explore. One part alone: add its name, `... <repo_root> new_look_markets`.

Still in the old look inside the new frame: the fund invest box in the order sheet, the pick sheet, the coach, news, settings, the landing page and sign-up.

## The finish: check it beside Groww

The owner's order: put every new screen next to the matching Groww screenshot at the same phone size (`G:\StockSaathi\Groww Recon-*.zip`, 360 px wide after scaling) before calling it done. The first build copied Groww's layout and missed its restraint. What that check settled:

- A chart on a page is one bare line: `stockChart(data, { bare: true, barePad })` draws no price or date text, no grid, no flag and no fill, and a phone passes its page margin as `barePad`. Numbers come from touching the chart. Full screen (`_chartFs`) keeps the text. The small label "Paper trading, virtual money" under the line stays: it marks a shared screenshot as a simulator.
- A stock opens as a line; candles are one tap away.
- Weights: names 400, numbers 500, headings 600. One number per page may be large. On a phone the stock price is 24 px; Home's total is 32 px bold, because Home is the student's scoreboard.
- Ranges: the 8 that fit a phone. `YTD` and `Custom` carry class `x` and show full screen and from 900 px. A range button is 36 px tall to tap; the outline on the chosen one is 26 px (`::before`).
- Facts are rows: name left, number right, two to a line. A rupee fact goes through `factRupees` in `stockDetail.js` (2 decimals, Indian commas).
- Low and high are a bar with a mark (`span()` in `js/pages/stock/view2.js`). The mark is an SVG rect, since a view file may not carry an inline style.
- Home is the old top in the new finish. In order on a phone: the total, `Invest` and `Report card` (`.p2-acts`), the Cash and In-stocks boxes, anything queued, the holdings, then the chart. Two or three holdings fit on a 360 x 668 phone; anything new above them has to pay for its height.
- Every box on Home is a link (`tile()` in `js/pages/portfolio/view2.js`): a path, or `#id` plus `data-scroll-to` for a part of the page. Students tap boxes; a box that does nothing is a dead tap.
- A holding row is one link to the stock. It shows the price now and today's move, and `Trade` is drawn inside it (`.p2-tb`, tracked as `p2_trade`), since a button inside a link cannot be its own control. Nothing in a row is cut short: a long line wraps.
- Before a redesign removes or moves a control, count its taps on the old page: `web_events`, `kind = 'click'`, grouped by `target`, distinct `vid`. The first new Home dropped `+ Invest` (40% of phone browsers a week), `Trade` and `Report card`, and the owner rated the old page higher. Groww is the bar for finish, not for what to delete. Check the shape of real accounts too: the median student holds 1 stock.
- Markets matches Groww's Explore screen (sections and cards), not one of its list screens; the first build compared against a list screen and came out as a list. The owner picked it as option B, Guided. The old page's taps agree (phones and tablets, 7 days to 4 Dec 2026, 1,342 browsers): Reliance 31%, the search box 30%, a sector 21%, sort 17%, HDFC Bank 16%. A few big names, search and sectors take most taps, so they are the first screen and the 4,471-row list is one tap away. The sector chips are the eight opened most (`EXPLORE_SECTORS`). Still missing beside Groww: the Nifty and Sensex strip (no live index price in the app) and a recently-viewed row. Logos: see Company logos below.
- Saathi follows what Groww does with its own helper: words name it, and it sits in the content. On the stock page it is one named row under the chart (`.s2-ask`), not an icon in the top bar. Never a character, a coloured tile or a floating button on a phone.

## Company logos

Owner preview only, like the rest of the new look. Built 4 Dec 2026.

- `pin(inst, symbol, o)` draws the letters and, for a stock on the checked list, an `<img class="u-logo">` over them. `js/features/logos.js` shows the picture when it loads (`.has-logo`: a circle, no wall, letters out of sight) and removes it when it fails. A pin is the same size either way, so nothing moves.
- The pictures come from Brandfetch's logo address, straight to the visitor's browser. Their free plan does not allow a copy on our server: no proxy, no download at build time, no service-worker cache. The id in the address is public by their docs. An API key or connector token for the same account is a secret and never goes in the repo.
- The list is `js/data/logoList.js`: 304 stocks asked for by ISIN and 9 by the company's own site. A stock that is not on it keeps its letters. Every entry was looked at beside the company name, because the service is wrong about 1 time in 30: Union Bank, Indian Bank and Central Bank all came back with one other bank's logo (their sites all end in `bank.in`, which the service reads as one site), Physicswallah came back as a photo of its founder, Bharti Hexacom as a menu icon, and a guessed site address for a small company returned a betting site. Never switch to "ask for every stock".
- To add a stock: open `https://cdn.brandfetch.io/isin/<ISIN>/w/128/h/128/theme/dark/fallback/404/icon?c=<the id in logos.js>` in a normal browser, look at it beside the company's name, then add `SYMBOL:ISIN`. If the ISIN gives nothing or a weak picture, try `domain/<the company's own site>` and add it to `LOGO_SITE` instead. A share split can change an ISIN; the logo then falls back to letters until the entry is updated.
- Coverage on 4 Dec 2026: the 100 most-viewed stocks, 92 found by ISIN; the 60 biggest, 56; companies ranked 1,000 to 1,100 by size, 66; ranked 3,000 to 3,100, 35, and many of those are a small wordmark that cannot be read at 40 px.
- Load: a picture is 128 x 128 WebP, 1.9 KB on average (5.3 KB at most), kept by the browser for one day. The ten on the Markets first screen are 17.6 KB. Cards and the stock page ask at once; rows and holdings use `loading="lazy"`; a row still waiting off screen carries no picture at all.
- A redraw must leave the picture alone. The stock page and Home redraw through `morphHtml`, so the template has to write what the page already has: it adds `has-logo` itself once `logoShown(symbol)` is true. Explore redraws a card with `morphHtml` for the same reason. Do not go back to `innerHTML` there.
- The service refuses a browser that calls itself headless, so a desktop-size Playwright run shows letters unless it sends a normal browser name. Tests never reach the service: `scripts/ui_stub.py` answers that host with a small blue square, and `no_logo=` makes chosen ISINs fail.
- Groww does it differently in two ways. It keeps its own logo files on its own server (256 x 256 WebP, 1 to 7 KB, one per NSE symbol), as do Upstox, Dhan, Tickertape and INDmoney. And it shows them in a rounded square; ours are circles because the owner asked for no square behind a round logo.
- Before this reaches students: count a month of picture requests against the service's free limit, name the service in `privacy.html`, and ask the owner.
- Tests: part `new_look_logos` of `scripts/test-stock-taps.py`. The last check opens the old look and fails if a single picture is asked for.

## Shared parts

- In `ui.css`, for any screen: `.u-num` (figures), `.u-tap`, `.u-pin` with `.k2` to `.k6` (a stock's mark; always drawn with `pin(inst, symbol)` from `js/pages/stock/view2.js`, which adds the logo when the stock has one), `.u-pb` (`.buy .sell .ask .plain .line .off`, the big pressable button), `.u-seg`, `.u-grid2`, `.u-tag` (`.up .down .flat`, today's move), `.u-row` (pin, name over a quiet line, amount), `.u-chip` (`.on`, `.pick` opens a pick sheet), `.u-more`.
- Saathi's mark is `icon("saathi")` and `icon("saathi-face")`. It is a stand-in the owner has turned down; it is left only where a button has no words (the Coach tab, the desktop Ask pill and round button) until he picks. Turned down on 4 Dec 2026, never offer again: a four-point star or sparkle, a speech bubble, a face, a whistle, a letter, a compass, any animal or character.

- `js/components/icons.js`: `icon("search")`, `icon("bell", { size: 20 })`, `icon("close", { label: "Close" })`. 32 line icons, one stroke width (set on `.ic` in `ui.css`), the colour of the text around them. No emoji in new-look screens.
- `js/money.js::formatPrice(paise)`: a price with both decimals, always ("₹862.00"). Use it for share prices, limit prices and order totals. `formatRupees` stays for summary amounts. Vectors: `node scripts/test-money.mjs`.
- New-look script files are listed in `NEW_SCRIPTS` in the guard. They may not carry an inline style or a colour typed by hand. Add each new file to the list when you make it.
