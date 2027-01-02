// js/data/shareEvents.js: a split or bonus must not draw as a crash, and a
// real fall must stay a real fall.
import assert from "node:assert/strict";
import { SHARE_EVENTS, adjustBars, adjustPrevClose, inTodaysShares, learnEvents, missingPart, sharesSince } from "../js/data/shareEvents.js";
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

// Small bonus issues: the nearer of "nothing missing" and "all of it missing" wins.
ok(missingPart(1, 1.2) === null && missingPart(1.2, 1.2) === 1.2 && missingPart(1.09, 1.2) === null && missingPart(1.1, 1.2) === 1.2, "1.2: the middle is 1.095");
ok(adjustPrevClose("SAHANA", 1000, 1005, T("2026-07-31")) === 1005, "SAHANA, already right: +0.5%, not +19%");
ok(Math.abs(adjustPrevClose("SAHANA", 1000, 1200, T("2026-07-31")) - 1000) < 1e-6, "SAHANA, not yet divided");
ok(Math.abs(adjustPrevClose("CUB", 200, 264, T("2026-06-12")) - 198) < 0.001, "4 for 3, not yet divided: +1.01%, not -24%");
const four3 = adjustBars("CUB", [bar("2026-06-10", 26000), bar("2026-06-11", 26400), bar("2026-06-12", 20000), bar("2026-06-15", 20100)]);
ok(four3[1].c === 19800 && four3[0].c === 19500 && four3[2].c === 20000, "4 for 3 in the chart");
ok(adjustBars("CUB", four3) === four3, "4 for 3, a second pass");
const up = adjustBars("TRENT", [bar("2026-06-03", 450000), bar("2026-06-04", 330000)]);
ok(up[0].c === 300000, "3 for 2 on a day it rose by 10%: the step is only 1.36");
// Closes as Yahoo sent them on 28 December: SAHANA divided from eight days before
// the bonus on, TRENT from 1 January on (bonus on 4 June).
const sah = [bar("2026-07-21", 100000), bar("2026-07-22", 81600), bar("2026-07-30", 80000), bar("2026-07-31", 80500)];
ok(adjustBars("SAHANA", sah)[0].c === 83333, "SAHANA, divided only from 22 July on");
const tr = [bar("2025-12-31", 427900), bar("2026-01-01", 286493), bar("2026-06-03", 283840), bar("2026-06-04", 283760)];
ok(adjustBars("TRENT", tr)[0].c === 285267 && adjustBars("TRENT", tr)[1].c === 286493, "TRENT, divided only from 1 January on");
for (const [s, d0, d1] of [["SAHANA", "2026-07-22", "2026-07-23"], ["TRENT", "2026-02-10", "2026-02-11"]]) {
  const drop = [bar(d0, 100000), bar(d1, 92000), bar("2026-07-31", 92500)];
  ok(adjustBars(s, drop) === drop, `${s}: a fall of 8% stays one`);
}
const W = [bar("2026-05-25", 25000), bar("2026-06-01", 26400), bar("2026-06-08", 19900), bar("2026-06-15", 20100)];
ok(adjustBars("CUB", W)[1].c === 19800 && adjustBars("CUB", W)[2].c === 19900, "bars of a week: the week with the day ends in the new size");
ok(adjustBars("CUB", W.slice(0, 2)).length === 2 && adjustBars("CUB", W.slice(0, 2))[1].c === 26400, "no bar after the day");

// Bars of a month. BANSALWIRE (1 to 5 on 16 October) as Yahoo sent it: the month
// began more than two weeks before the day, and rose by 9%.
const M = [bar("2026-08-01", 160000), bar("2026-09-01", 150000), bar("2026-10-01", 32700), bar("2026-11-01", 33000), bar("2026-12-01", 32000)];
ok(adjustBars("BANSALWIRE", M)[1].c === 30000, "bars of a month: the event in the middle of one");
const calm = [bar("2026-05-01", 10000), bar("2026-06-01", 9900), bar("2026-07-01", 8600), bar("2026-08-01", 8700), bar("2026-09-01", 8800)];
ok(adjustBars("SAHANA", calm, { SAHANA: [["2026-07-31", 1.333333]] }) === calm, "a month with a fall of 13% is no bonus of 1 for 3");
const third = [bar("2025-11-01", 10000), bar("2025-12-01", 6700), bar("2026-01-01", 6800), bar("2026-02-01", 6900), bar("2026-03-01", 7000), bar("2026-06-01", 7100)];
ok(adjustBars("TRENT", third) === third, "a month that really lost a third stays one, half a year before a bonus of 1 for 2");
const ten = [bar("2026-09-01", 10000), bar("2026-09-02", 9300), bar("2026-09-10", 9350), bar("2026-09-11", 9400), bar("2026-09-14", 9380)];
ok(adjustBars("X", ten, { X: [["2026-09-11", 1.1]] }) === ten, "a fall of 7% nine days before a bonus of 1 for 10 stays one");

// The daily list: every entry is a real date and a ratio. A fund is only there
// as the twin of an ETF (GOLDADD is MF_151737 in the fund list).
for (const [s, list] of Object.entries(SHARE_EVENTS)) for (const [d, f] of list)
  assert.ok((!s.startsWith("MF_") || Object.entries(SHARE_EVENTS).some(([e, l]) => !e.startsWith("MF_") && l.some((x) => x[0] === d && x[1] === f))) && /^20\d\d-\d\d-\d\d$/.test(d) && f > 0 && f <= 100 && f !== 1, `${s} ${d} ${f}`);
for (const [etf, fund, day] of [["PSUBANK", "MF_106929", "2026-07-10"], ["HEALTHADD", "MF_152306", "2026-07-03"], ["MIDQ50ADD", "MF_149403", "2026-07-03"],
  ["IVZINNIFTY", "MF_115284", "2026-07-31"], ["GOLDADD", "MF_151737", "2026-08-28"], ["SILVERADD", "MF_150523", "2026-08-28"]])
  ok([etf, fund].every((x) => SHARE_EVENTS[x]?.[0][0] === day && SHARE_EVENTS[x][0][1] === 10), `${etf}: 1 unit became 10, in both lists`);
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
// A split found this morning that the file does not have yet comes with the prices (2027-01-06a).
// Bought 10 at 143.95, split 1 to 5, all 50 sold at 28.80 on the same day: +0.50, not -1,151.50.
const day = new Date(Date.now() + 19800000).toISOString().slice(0, 10), dayMs = Date.parse(day + "T00:00:00+05:30");
const jo = [{ id: "a", ts: dayMs - 3 * 86400000, symbol: "FOUNDNOW", side: "BUY", qty: 10, pricePaise: 14395, valuePaise: 143950 },
  { id: "b", ts: dayMs + 60000, symbol: "FOUNDNOW", side: "SELL", qty: 50, pricePaise: 2880, valuePaise: 144000 }];
ok(learnEvents(null) === false && learnEvents({}) === false && learnEvents({ X: "no", Y: [["soon", 5]], Z: [[day, 0]] }) === false && !SHARE_EVENTS.Y, "nothing to learn");
const yesterday = new Date(dayMs - 86400000 + 19800000).toISOString().slice(0, 10);
ok(learnEvents({ FOUNDNOW: [[yesterday, 5]], BOSCHLTD: [["2026-12-22", 20]] }) === true && SHARE_EVENTS.BOSCHLTD.length === 1, "a new one; one the file has for a day close by counts once");
ok(computeTradeStats(jo).realisedPaise === 50, "sold on the morning of the split: +0.50");
ok(learnEvents({ FOUNDNOW: [[yesterday, 5]] }) === false && SHARE_EVENTS.FOUNDNOW.length === 1, "named again: once");
// The morning of the split on the page: the server has divided the close before (size_day) and
// the next page knows every split the last answer named, not one that was taken back.
const kept = new Map(); globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k), key: () => null, length: 0 };
let answer = { PAGEA: [[day, 1.25]], PAGEB: [[day, 5]] };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, splits: answer, quotes: {
  PAGEA: { symbol: "PAGEA", price: 92.13, prev_close: 115.16, change_pct: -0.2, ts_ms: Date.now(), size_day: day, source: "yahoo" } } }) });
const { getQuoteBatch } = await import("../js/data/marketData.js");
const q1 = (await getQuoteBatch(["PAGEA"])).PAGEA;
ok(q1.prevClosePaise === 11516 && q1.changePct === -0.2, "a fall of 20% on the day of a bonus is -20%, not 0%");
const names = () => Object.keys(JSON.parse(kept.get("ss.splits.v1") || '{"found":{}}').found).sort().join();
ok(names() === "PAGEA,PAGEB", "both are kept for the next page");
answer = { PAGEA: [[day, 1.25]] }; await getQuoteBatch(["OTHERONE"]);
ok(names() === "PAGEA", "PAGEB was taken back: the next page does not begin with it");
answer = {}; await getQuoteBatch(["OTHERTWO"]);
ok(names() === "", "all in the site's own list: nothing kept");
// A bonus of 1 for 3 (BRIGADE, 17 June 2026): 30 are 40 whole shares, and sold they are a finished trade.
{
  const b = { id: 1, ts: at("2026-06-01T10:00:00"), symbol: "BRIGADE", side: "BUY", qty: 30, pricePaise: 80000, valuePaise: 2400000 };
  const s = (id, qty, px) => ({ id, ts: at("2026-07-01T10:00:00") + id, symbol: "BRIGADE", side: "SELL", qty, pricePaise: px, valuePaise: qty * px });
  const told = (...t) => { const r = computeTradeStats(t); return [r.wins, r.losses, Object.keys(r.openPositions).length].join(); };
  ok(inTodaysShares(b, now).qty === 40, "30 are 40"); ok(told(b, s(2, 40, 70000)) === "1,0,0", "all sold at 700: won, nothing left");
  ok(told(b, s(2, 39, 70000), s(3, 0.99999, 70000)) === "1,0,0", "a holding from before the exact ratio, sold in two parts");
  ok(told({ ...b, qty: 10 }, s(2, 13.333333, 70000)) === "1,0,0", "10 are 13.333333, as the database keeps them"); ok(told(b, s(2, 39, 70000)) === "0,0,1", "one left is not finished");
}
console.log(`test-share-events: ok (${n} checks)`);
