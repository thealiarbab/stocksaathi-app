// js/data/shareEvents.js: a split or bonus must not draw as a crash, and a
// real fall must stay a real fall.
import assert from "node:assert/strict";
import { adjustBars, adjustPrevClose } from "../js/data/shareEvents.js";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const T = (s) => Date.parse(s + "T10:00:00+05:30");
const bar = (d, c) => ({ t: T(d), o: c, h: c, l: c, c, v: 100 });
const worst = (b) => Math.max(...b.slice(1).map((k, i) => b[i].c / k.c));

// Bosch, half adjusted by the source (the 5, not the 4).
const half = [bar("2026-12-21", 1140000), bar("2026-12-22", 1130400), bar("2026-12-23", 289500), bar("2026-12-24", 292000)];
const a = adjustBars("BOSCHLTD", half);
ok(worst(a) < 1.1, "half-adjusted Bosch"); ok(a[1].c === 282600, "divided by 4"); ok(a[1].v === 400, "volume the other way");
ok(a[2] === half[2] && half[1].c === 1130400, "later bars and the input untouched");
// Not adjusted at all.
const raw = [bar("2026-12-22", 5704000), bar("2026-12-23", 306000)];
ok(adjustBars("BOSCHLTD", raw)[0].c === 285200, "raw Bosch divided by 20");
// Already right: nothing changes, and a second pass changes nothing.
ok(adjustBars("BOSCHLTD", a) === a, "second pass is a no-op");
// The source moved only the last days, before the ex-date.
const sb = [bar("2026-12-15", 121900), bar("2026-12-16", 39020), bar("2026-12-24", 39050)];
ok(worst(adjustBars("SBCL", sb)) < 1.15, "SBCL step before the ex-date");
// A real fall, on another date or another stock, stays.
const fall = [bar("2026-10-05", 100000), bar("2026-10-06", 50000)];
ok(adjustBars("BOSCHLTD", fall) === fall, "a fall on another date"); ok(adjustBars("TCS", half) === half, "a stock with no event");
const odd = [bar("2026-12-22", 300000), bar("2026-12-23", 195000)];
ok(adjustBars("BOSCHLTD", odd) === odd, "a 35% fall fits no part of 20");
ok(adjustBars("SBCL", []).length === 0 && adjustBars("SBCL", null) === null, "empty input");
// Yesterday's close, on the day only.
ok(Math.abs(adjustPrevClose("SBCL", 390.9, 1165.4, T("2026-12-24")) - 388.4667) < 0.001, "SBCL on the day");
ok(adjustPrevClose("SBCL", 390.9, 392.0, T("2026-12-24")) === 392.0, "already right");
ok(adjustPrevClose("BOSCHLTD", 2905, 3270, T("2026-12-24")) === 3270, "the day after");
ok(adjustPrevClose("TCS", 100, 300, T("2026-12-24")) === 300, "no event");
console.log(`test-share-events: ok (${n} checks)`);
