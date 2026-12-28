// js/data/shareEvents.js: a split or bonus must not draw as a crash, and a
// real fall must stay a real fall.
import assert from "node:assert/strict";
import { SHARE_EVENTS, adjustBars, adjustPrevClose, inTodaysShares, sharesSince } from "../js/data/shareEvents.js";
import { computeTradeStats } from "../js/data/tradeStats.js";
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

// The daily list: every entry is a real date and a ratio, none for a fund.
for (const [s, list] of Object.entries(SHARE_EVENTS)) for (const [d, f] of list)
  assert.ok(!s.startsWith("MF_") && /^20\d\d-\d\d-\d\d$/.test(d) && f > 0 && f <= 100 && f !== 1, `${s} ${d} ${f}`);
ok(SHARE_EVENTS.BOSCHLTD[0][1] === 20 && SHARE_EVENTS.TECHM[0][1] === 2, "Bosch and Tech Mahindra are on the list");
// Shares since: before the open of the day, from the open on, and a day not come yet.
const at = (s) => Date.parse(s + "+05:30"), now = at("2026-12-24T12:00:00");
ok(sharesSince("BOSCHLTD", at("2026-12-22T15:00:00"), now) === 20, "bought the day before");
ok(sharesSince("BOSCHLTD", at("2026-12-23T09:15:00"), now) === 1, "bought at the open of the day");
ok(sharesSince("BOSCHLTD", at("2026-12-22T15:00:00"), at("2026-12-23T09:12:59")) === 1 && sharesSince("BOSCHLTD", at("2026-12-22T15:00:00"), at("2026-12-23T09:13:00")) === 20, "a past trade turns at 09:13, with the price");
ok(sharesSince("STYLAMIND", at("2026-12-01T10:00:00"), now) === 1, "an event still to come");
ok(sharesSince("PASHUPATI", at("2026-05-01T10:00:00"), now) === 2.5, "one of two events since");
// Profit on a sale after a bonus: 10 bought at 1,800, 10 of the 20 sold at 910.
const buy = { id: 1, ts: at("2026-11-20T10:00:00"), symbol: "TECHM", side: "BUY", qty: 10, pricePaise: 180000, valuePaise: 1800000 };
const sell = { id: 2, ts: at("2026-12-02T10:00:00"), symbol: "TECHM", side: "SELL", qty: 10, pricePaise: 91000, valuePaise: 910000 };
const st = computeTradeStats([buy, sell]);
ok(st.realisedPaise === 10000, "booked +100, not -8,900"); ok(st.openPositions.TECHM.qty === 10 && st.openPositions.TECHM.avgCostPaise === 90000, "ten left at 900");
ok(st.sells[0].qty === 10 && st.sells[0].pricePaise === 91000 && st.sells[0].avgCostPaise === 90000 && st.buyPaise === 1800000, "the sale as it was made");
// Bought and sold before the event: the same profit as ever, in the old size.
const old = computeTradeStats([buy, { ...sell, ts: at("2026-11-25T10:00:00"), pricePaise: 185000, valuePaise: 1850000 }]);
ok(old.realisedPaise === 50000 && old.sells[0].qty === 10 && old.sells[0].pricePaise === 185000 && old.sells[0].avgCostPaise === 180000 && old.wins === 1, "a closed trade is unchanged");
// A trade in today's shares, for Saathi's tax sum and trade notes: the money stays the same.
const now2 = inTodaysShares(buy, now);
ok(now2.qty === 20 && now2.pricePaise === 90000 && buy.qty === 10, "10 at 1,800 are 20 at 900, the trade itself untouched"); ok(inTodaysShares(sell, now) === sell, "a trade after the split comes back as it is");
console.log(`test-share-events: ok (${n} checks)`);
