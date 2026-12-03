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
- No gradient, no blur, no blurred shadow. Depth is a solid wall: `box-shadow: 0 var(--wall) 0 var(--up-wall)`, and the face moves down `var(--press)` when pressed. Only things that can be pressed get a wall.
- Layout widths: `min-width` of 600, 900 or 1280 px. Write the phone layout first.
- Names from `css/main.css` (`--bg`, `--surface`, `--text`, `--border` and the rest) keep their meaning. The new short names: `--raised`, `--line`, `--edge`, `--muted`, `--dim`; `--up`, `--down`, `--saathi`, each with `-wall` and `-tint`; `--amber`, `--gold`, `--plain-wall`; chart colours `--c1` to `--c5`; `--tap` (44 px, the smallest thing a finger taps).
- Green is up and buy. Red is down and sell. Blue-violet is Saathi and nothing else.

## The old look may only shrink

The guard counts, in the old stylesheets (`css/*.css` except `ui.css`) and in page code under `js/`: different colours, different text sizes, different corner sizes, gradients, and inline `style=""`. The allowed numbers are in `scripts/design-baseline.json`. A change that raises any of them fails `scripts\smoke.cmd` and CI, and the message says which number and how to fix it (reuse a value that is already there, or give the element a class).

After removing some, lower the allowed numbers: `node scripts/check-design-tokens.mjs --update`. It never raises them.

## Shared parts

- `js/components/icons.js`: `icon("search")`, `icon("bell", { size: 20 })`, `icon("close", { label: "Close" })`. 25 line icons, one stroke width (set on `.ic` in `ui.css`), the colour of the text around them. No emoji in new-look screens.
- `js/money.js::formatPrice(paise)`: a price with both decimals, always ("₹862.00"). Use it for share prices, limit prices and order totals. `formatRupees` stays for summary amounts. Vectors: `node scripts/test-money.mjs`.
- New-look script files are listed in `NEW_SCRIPTS` in the guard. They may not carry an inline style or a colour typed by hand. Add each new file to the list when you make it.
