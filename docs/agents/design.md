# The new look and the design guard

Started 3 Dec 2026 (the UI revamp; the owner's bar is Groww on a phone). The plan, the research on 20 apps and the mockups are outside this repo, in `G:\StockSaathi\groww-endgame\` (`three-directions.html`, `research/rules.md`).

## The switch

- The new look is off for everyone unless `<html data-ui="2">` is set.
- A small inline script at the top of `index.html` sets it before the first paint, from `localStorage["ss.ui2"] === "1"`. The same script sets `data-theme` from the saved theme (`ss.settings.v1`) or the phone's setting, so a dark-mode visitor no longer sees the light page first. It follows the same rule as `resolvedTheme()` in `js/state.js`; change both together.
- The way in on the site: seven quick taps on the logo (`watchLogoTaps` in `js/features/ui2.js`), and the same to go back. The choice belongs to the phone or computer; signing in or out does not change it.
- `?ui2=1` and `?ui2=0` work only on a local copy. `build/bundle.mjs` takes them out of the deployed pages. To check the live site, set `localStorage["ss.ui2"]`.
- In code, ask `isUi2()` from `js/features/ui2.js`. It reads the attribute, so the stylesheet and the code agree inside one page load.
- Rolling the new look out to visitors who are not owners is the owner's call. Ask first. The release is one line: `NEW_LOOK_FOR_ALL` in `build/bundle.mjs`. True: the deploy rewrites the inline script in every page so the new look is on unless the browser chose the old one (`"0"`). Undo: set it to false and push. No page is regenerated either way.
- The way back: the Beta tag beside the logo (`aboutNewLook` in `js/components/nav.js`), the account menu and the drawer call `chooseLook()`. The old look shows "Try the new look" only in a browser that came back from the new one (`canSwitchLook`).
- Saathi's empty page has drawn posters (`js/pages/chat/posters2.js`, the owner's pick of 24 Dec 2026). Not built yet: the kite poster and the "Your holdings today" card, which need a real price line on that page.
- Test: `python scripts/test-boot.py <repo_root>` (in a real browser: the theme on three kinds of page, the switch on and off, the seven taps).
- The script is part of the template, so every ready-made page carries a copy. After changing it, run `python scripts/prerender.py` and commit the pages with the change.

## `css/ui.css`

Loaded on every page (in the deploy build it is part of the one page stylesheet). The rules, all checked by `scripts/check-design-tokens.mjs`:

- Every selector starts with `html[data-ui="2"]`. Animation names start with `u2-`.
- Raw colours live only in the two value blocks at the top (light, then the dark changes). Everywhere else use a named value.
- Text sizes: `var(--fs-11 | 12 | 13 | 15 | 17 | 20 | 24 | 32)`. Corners: `var(--rad-s | m | l | full)`. Layers: `var(--z-raised | sticky | nav | sheet | dialog | toast)`.
- The layer numbers sit inside the old ones on purpose: sheet 60, dialog 100 (the old `.modal-overlay`), toast 200. A new-look sheet numbered above 100 hides the old Confirm box behind it; that happened once and the tap test now checks it.
- **Back closes what is on top.** Everything that covers the page (a sheet, a box, a drawer, a chart on the whole screen; both looks) goes through `js/layers.js`: `const gone = openLayer(close)` when it opens, `gone()` whenever it closes, or `layerSwitch()` for something that only knows whether it is open. `openSheet`, `openPickSheet` and `askChoice` do it by themselves. Never add a history entry for a sheet yourself, and never call `history.back()` to close one. `hold` keeps a box that must not be left half way. `scripts/test-layers.mjs` fails on a new overlay without it; the browser parts are `back_rules`, `back_boxes`, `back_old_look`, `back_new_look`, `back_pins`, `back_chat` and `back_holds` in `scripts/test-stock-taps.py`. The one exception is `heardPopup.js`: it has to be answered.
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
- "Top gainers today" ranks by `/api/ai?op=day-moves`: every share with a price of today in `quote_cache`, never by the rows on screen (`js/data/dayMoves.js`). With fewer than 200 of them, or when the market is closed, the list says "last session".
- Large, mid and small come from AMFI's list, twice a year, and the market value for newer shares (`scripts/company-sizes.mjs`, called by `universe-size.mjs`). Ask `sizeOf()` in `js/data/companySize.js`, never the Nifty bits. Defence shares are the exchange's own list (`js/data/defence.js`, written by `build-universe.mjs`).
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

Owner preview only, like the rest of the new look. Our own files since 4 Dec 2026; nothing is asked of Brandfetch or any other logo service.

- `pin(inst, symbol, o)` draws the letters and an `<img class="u-logo">` over them. `js/features/logos.js` shows the picture when it loads (`.has-logo`: a circle, no wall, letters out of sight) and removes it when it fails. A pin is the same size either way, so nothing moves.
- The files are in `/logos/`: `<SYMBOL>.webp` for a stock (`M&M` is `M_M.webp`), `amc/<house>.webp` for a fund house, shown on every fund and ETF of that house. 128 x 128 WebP with the background baked in and the logo fitted inside the circle. `vercel.json` serves them to be kept for a year, so `LOGO_SET` in `js/data/logoList.js` is in every address: a new set of files is a new address.
- `js/data/logoList.js` is written by `scripts/logos/publish.py`, never by hand. It holds the set number, the stocks with no file (`NO_LOGO`: they ask for nothing), the fund house names and the ETF list. `scripts/check-logos.mjs` (smoke.cmd and CI) fails when a stock has neither a file nor a place on `NO_LOGO`. The daily universe refresh runs `scripts/logos/sync-list.mjs`, which puts each new listing on `NO_LOGO` until the logo build ships its file.
- The build is `scripts/logos/`, run from a work folder outside the repo: `sites_bse.py`, `sites_yahoo.py`, `sites_screener.py` (each company's website address), `collect.mjs` (pictures named in the page's markup), `shots.py` (the logo as the page shows it, top left), `hand.mjs` (a picture picked by hand), `make.py` (chooses and makes the file), `sheet.py` and `verdict.py` (every logo is looked at beside the company's name and passed or refused), `publish.py`. `scripts/logos/manifest.json` records where each file came from.
- The source is the company's own website. Never copy a file from Groww, Tickertape, TradingView, Brandfetch or another product. A site that turns an automated browser away is left alone; do not switch browsers to get past it. Pick that company's picture by hand from what its site serves to a plain request, or leave the letters.
- Nothing ships unseen: `publish.py` copies a file only when `verdicts.json` says ok (or alt, the second choice) for the very picture that is in the folder. The automatic choice is wrong often enough to matter: a campaign logo ("Bima Sakhi" on LIC's page), a product (Westside on Trent's), a site's own icon cropped at "Infc".
- A new listing has no file until the build is run again. It asks once, gets "not found", and keeps its letters.
- New listings get a logo without a person: `scripts/logos/auto.py`, run by `.github/workflows/logo-auto.yml`. It runs the same steps for up to 40 companies on `NO_LOGO` and replaces the eye check with the site's judge, `/api/ai?op=logo-judge` (cron secret only), which says for each of make.py's two pictures whether it is the company's own mark and whether it still reads at 40 px, then picks one or neither. Only a pass with confidence 0.8 or more is published; the rest are tried again after 30 days (`scripts/logos/tried.json`). A company a person refused in the eye check is in `tried.json` with `"by": "person"` and is never retried: the judge does not overrule a person. It writes `NO_LOGO` and `manifest.json` (entries carry `"judge": "ai"`) and leaves `LOGO_SET` alone: a stock on `NO_LOGO` was never asked for, so no browser holds an old copy. `auto.py --eval=<folder>` scores the judge against a person's verdicts. On 21 Dec 2026, 200 eye-checked cases: at 0.8 it published no picture the person had refused, found 30 of 120 good logos, and 5 times chose the other crop of the company's own mark. The first version, which asked only whose mark it was, published 34 wrong of 95; the 40 px rule is what fixed it. Runs daily.
- Load: a file is about 2 KB. Cards and the stock page ask at once; rows and holdings use `loading="lazy"`; a row still waiting off screen carries no picture at all.
- A redraw must leave the picture alone. The stock page and Home redraw through `morphHtml`, so the template has to write what the page already has: it adds `has-logo` itself once `logoShown(symbol)` is true. Explore redraws a card with `morphHtml` for the same reason. Do not go back to `innerHTML` there.
- Tests do not depend on which files exist: `scripts/ui_stub.py` answers `/logos/` with a small blue square, and `no_logo=` makes chosen addresses fail.
- Groww shows logos in a rounded square; ours are circles because the owner asked for no square behind a round logo.

## Shared parts

- In `ui.css`, for any screen: `.u-num` (figures), `.u-tap`, `.u-pin` with `.k2` to `.k6` (a stock's mark; always drawn with `pin(inst, symbol)` from `js/pages/stock/view2.js`, which adds the logo when the stock has one), `.u-pb` (`.buy .sell .ask .plain .line .off`, the big pressable button), `.u-seg`, `.u-grid2`, `.u-tag` (`.up .down .flat`, today's move), `.u-row` (pin, name over a quiet line, amount), `.u-chip` (`.on`, `.pick` opens a pick sheet), `.u-more`.
- Saathi's mark is `icon("saathi")` and `icon("saathi-face")`. It is a stand-in the owner has turned down; it is left only where a button has no words (the Coach tab, the desktop Ask pill and round button) until he picks. Turned down on 4 Dec 2026, never offer again: a four-point star or sparkle, a speech bubble, a face, a whistle, a letter, a compass, any animal or character.

- `js/components/icons.js`: `icon("search")`, `icon("bell", { size: 20 })`, `icon("close", { label: "Close" })`. 32 line icons, one stroke width (set on `.ic` in `ui.css`), the colour of the text around them. No emoji in new-look screens.
- `js/money.js::formatPrice(paise)`: a price with both decimals, always ("₹862.00"). Use it for share prices, limit prices and order totals. `formatRupees` stays for summary amounts. Vectors: `node scripts/test-money.mjs`.
- New-look script files are listed in `NEW_SCRIPTS` in the guard. They may not carry an inline style or a colour typed by hand. Add each new file to the list when you make it.
