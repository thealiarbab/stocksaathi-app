// scripts/test-valuation.mjs: one portfolio total everywhere.
//
// 2 Dec 2026, 8:46 PM IST, market closed: the menu drawer showed PORTFOLIO
// Rs 98,040 while the portfolio page showed Rs 1,04,049.83 for the same
// account. The gap was the profit on paper: js/components/nav.js had its own
// computeHoldingsValue() that summed qty x average cost and never looked at a
// price, and the nav redrew only on state changes, which prices never cause.
//
// This checks, under plain Node:
//   1. js/data/valuation.js, the one rule for "the price a holding is valued
//      at", on that account's numbers (end-of-day and hours-old quotes count).
//   2. js/data/marketData.js keeps an old real price when a later fetch finds
//      nothing (it used to write the chart walk over it, so every total fell
//      back to cost), and tells listeners when a price lands.
//   3. The nav, state.js and the portfolio page all go through that rule
//      (source checks; those modules need a browser to import).
//
// Run: node scripts/test-valuation.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) pass++; else { fail++; console.log("FAIL", name, extra); } };

const V = await import("../js/data/valuation.js");

// ---- 1. The account from the report ------------------------------------------
// Cash Rs 1,151.00; two holdings. Cost Rs 96,889.09, worth Rs 1,02,898.83.
const HOURS = 3_600_000;
const now = Date.now();
const holdings = {
  AAA: { qty: 10, avgCostPaise: 400000 },   // bought at Rs 4,000.00
  BBB: { qty: 1, avgCostPaise: 5688909 },   // bought at Rs 56,889.09
};
const quotes = {
  // NSE end-of-day row, written after the close.
  AAA: { pricePaise: 430000, source: "nse_eod", stale: true, ts: now - 5 * HOURS },
  // The last intraday quote, hours old, reloaded from localStorage.
  BBB: { pricePaise: 5989883, source: "yahoo", stale: true, ts: now - 6 * HOURS },
};
const cashPaise = 115100;
const priceOf = (sym) => V.pickPricePaise([quotes[sym]], null);
const h = V.valueHoldings(holdings, priceOf);
const total = V.accountValuePaise({ cashPaise, holdingsPaise: h.valuePaise, reservedPaise: 0 });
ok("old and end-of-day quotes are real prices", h.unpriced === 0, JSON.stringify(h));
ok("total is the page's Rs 1,04,049.83", total === 10404983, String(total));
ok("on paper is the page's Rs 6,009.74", h.paperPaise === 600974, String(h.paperPaise));
// What the drawer used to compute: cash + qty x average cost.
let oldDrawer = cashPaise;
for (const x of Object.values(holdings)) oldDrawer += Math.round(x.qty * x.avgCostPaise);
ok("the old drawer figure was the cost figure (Rs 98,040.09)", oldDrawer === 9804009, String(oldDrawer));
ok("the shared rule does not give the cost figure", total !== oldDrawer);

// ---- A fund's NAV has four decimals --------------------------------------------
{
  // 11.2349 to 11.2451 is +0.09%. From 11.23 and 11.25 it read +0.18%.
  const N = V.navToPaise;
  ok("a NAV keeps its decimals", N(11.2349) === 1123.49 && N(1006) === 100600 && N(0.0123) === 1.23, String(N(11.2349)));
  ok("no NAV is no price", [null, undefined, 0, -1, NaN, "12"].every((x) => N(x) === null));
  ok("1,000 units at 11.2349 are 11,234.90", V.valueHolding({ qty: 1000, avgCostPaise: 1000 }, N(11.2349)).valuePaise === 1123490);

  const { computeTradeStats, withExactFundAverages } = await import("../js/data/tradeStats.js");
  // 10,000.00 at 11.2349: 890.0835 units. The database keeps 11.23 as the average.
  const buy = { id: 1, ts: 1, symbol: "MF_1", side: "BUY", qty: 890.0835, pricePaise: 1123, valuePaise: 1000000 };
  const held = { MF_1: { qty: 890.0835, avgCostPaise: 1123 }, TCS: { qty: 1, avgCostPaise: 5 } };
  const exact = withExactFundAverages(held, [buy]);
  ok("bought a minute ago: no profit yet", Math.abs(V.valueHolding(exact.MF_1, N(11.2349)).plPaise) <= 1 && exact.MF_1.avgCostPaise === 1123.49, JSON.stringify(exact));
  ok("shares are left alone, and so is the object that came in", exact.TCS === held.TCS && held.MF_1.avgCostPaise === 1123);
  ok("units the trades do not explain: the average as sent", withExactFundAverages({ MF_1: { qty: 900, avgCostPaise: 1123 } }, [buy]).MF_1.avgCostPaise === 1123);
  ok("an average far from the trades: as sent", withExactFundAverages({ MF_1: { qty: 890.0835, avgCostPaise: 1200 } }, [buy]).MF_1.avgCostPaise === 1200);
  const sold = computeTradeStats([buy, { id: 2, ts: 2, symbol: "MF_1", side: "SELL", qty: 890.0835, pricePaise: 1125, valuePaise: 1000908 }]);
  ok("sold at 11.2451: 9.08 booked, not 17.80", sold.realisedPaise === 908, String(sold.realisedPaise));
  const { exactFundTrade } = await import("../js/data/tradeStats.js");
  ok("since you bought: from 11.2349, not from 11.23", exactFundTrade(buy).pricePaise === 1123.49, String(exactFundTrade(buy).pricePaise));
  ok("a trade booked at the cut NAV keeps it", exactFundTrade({ ...buy, qty: 890.4719 }).pricePaise === 1123);
  ok("a tiny amount never moves the price past its rounding", exactFundTrade({ ...buy, qty: 0.0009, valuePaise: 1 }).pricePaise === 1122.5);
  const tcs = { ...buy, symbol: "TCS" };
  ok("a share's trade is left alone", exactFundTrade(tcs) === tcs);
  const share = computeTradeStats([{ ...buy, symbol: "TCS", qty: 3, pricePaise: 100, valuePaise: 301 }]).openPositions.TCS;
  ok("a share's average stays in whole paise", share.avgCostPaise === 100, JSON.stringify(share));

  // The move of the last NAV, told by its day and not by its price.
  const L = await import("../js/data/universeLoader.js"), M = await import("../js/data/marketData.js");
  const day = (d, nav) => ({ t: Date.parse(d), c: Math.round(nav * 10000) / 100 });
  const funds = {
    MF_101: [11.2451, day("2026-12-22", 11.2), day("2026-12-23", 11.2349), day("2026-12-24", 11.2451)],
    MF_102: [10.0146, day("2026-12-22", 10.0112), day("2026-12-23", 10.0129)],
    MF_103: [10.0146, day("2026-12-23", 10.0129), day("2026-12-24", 10.0146), day("2026-12-28", 10.0163)],
    MF_104: [11.2451, day("2026-11-02", 9), day("2026-11-03", 9.1)],
  };
  const asked = globalThis.fetch, hadWindow = globalThis.window;
  globalThis.window ??= { dispatchEvent() {}, addEventListener() {} };
  globalThis.fetch = async (url) => ({ ok: true, json: async () => {
    const code = /code=(\d+)/.exec(url);
    if (code) return { ok: true, ohlc: funds[`MF_${code[1]}`].slice(1) };
    return /meta/.test(url) ? {} : Object.entries(funds).map(([symbol, [nav]]) => ({ symbol, name: "A liquid fund", amc: "A house", category: "Liquid Fund", nav, nav_date: "2026-12-24" }));
  } });
  await L.ensureMfUniverseLoaded();
  const moveOf = async (symbol) => { await M.getMfHistory(symbol, "1M"); return M.getQuote(symbol); };
  let q = await moveOf("MF_101");
  ok("RB 15: +0.09%, not +0.18%", (q.changePct * 100).toFixed(2) === "0.09" && q.changeOn === "2026-12-24", JSON.stringify(q));
  ok("the list has the exact price too", L.getInstrument("MF_101").price === 1124.51);
  q = await moveOf("MF_102");
  ok("a liquid fund moves, also when its history ends a day before", (q.changePct * 100).toFixed(2) === "0.02" && q.changeOn === "2026-12-24", JSON.stringify(q));
  q = await moveOf("MF_103");
  ok("a history that is ahead of the list", Math.abs(q.prevClosePaise - 1001.29) < 1e-9 && q.changeOn === "2026-12-24", JSON.stringify(q));
  q = await moveOf("MF_104");
  ok("an old copy of the history tells no move", q.changeOn === null && q.changePct === 0, JSON.stringify(q));
  if (!hadWindow) delete globalThis.window;
  globalThis.fetch = asked;
}

// ---- Rule edges ----------------------------------------------------------------
const synth = { pricePaise: 999900, source: "synthetic", stale: true };
ok("synthetic is never a price", V.pickPricePaise([synth], null) === null);
ok("synthetic skipped for the next real quote", V.pickPricePaise([synth, quotes.AAA], null) === 430000);
ok("first real quote wins", V.pickPricePaise([quotes.BBB, quotes.AAA], null) === 5989883);
ok("fund NAV when no quote", V.pickPricePaise([undefined, null], 123456) === 123456);
ok("no price at all is null", V.pickPricePaise([undefined], null) === null);
ok("zero or NaN price is not a price", V.pickPricePaise([{ pricePaise: 0, source: "yahoo" }, { pricePaise: NaN, source: "yahoo" }], null) === null);
const unp = V.valueHolding({ qty: 3, avgCostPaise: 10050 }, null);
ok("unpriced holding counts at cost", unp.valuePaise === 30150 && unp.plPaise === null && !unp.priced, JSON.stringify(unp));
const mixed = V.valueHoldings({ A: { qty: 2, avgCostPaise: 1000 }, B: { qty: 1, avgCostPaise: 5000 } }, (s) => (s === "A" ? 1500 : null));
ok("mixed: value has B at cost, paper only from A", mixed.valuePaise === 3000 + 5000 && mixed.paperPaise === 1000 && mixed.unpriced === 1, JSON.stringify(mixed));
ok("reserved cash is in the total", V.accountValuePaise({ cashPaise: 100, holdingsPaise: 200, reservedPaise: 50 }) === 350);

// ---- 2. The quote cache ----------------------------------------------------------
let serve = true;            // false: every endpoint finds nothing
const calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  if (calls.length > 200) throw new Error("request cap hit");
  const u = new URL(String(url), "https://x.test");
  const json = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
  if (u.pathname === "/api/live-quote" || u.pathname === "/api/quotes") {
    const quotesOut = {};
    if (serve) for (const w of (u.searchParams.get("symbols") || "").split(",")) {
      if (w.replace(/\.(NS|BO)$/, "") === "RELIANCE") quotesOut[w] = { price: 1234.56, prev_close: 1200, ts_ms: Date.now() - 6 * HOURS, source: "nse_eod" };
    }
    return json({ ok: true, quotes: quotesOut });
  }
  if (u.pathname === "/api/quote") return json({ ok: false, error: "no data" });
  return { ok: false, status: 404, json: async () => null, text: async () => "" };
};
const md = await import("../js/data/marketData.js");

let heard = 0;
ok("marketData exports onQuotesUpdated", typeof md.onQuotesUpdated === "function");
const off = typeof md.onQuotesUpdated === "function" ? md.onQuotesUpdated(() => { heard++; }) : () => {};
await md.getQuoteBatch(["RELIANCE"]);
await Promise.resolve(); await Promise.resolve();
ok("a landed price notifies listeners", heard >= 1, String(heard));
ok("end-of-day row cached as a real price", V.pickPricePaise([md.getCachedQuotes(["RELIANCE"]).RELIANCE], null) === 123456);

// Later every endpoint fails (network blip, upstream gap). Past the 8 s TTL.
serve = false;
const realNow = Date.now;
Date.now = () => realNow() + 30_000;
const q = await md.getQuote("RELIANCE");
ok("a failed refetch returns the old real price, not the walk", q && q.source !== "synthetic" && q.pricePaise === 123456, JSON.stringify(q && { p: q.pricePaise, s: q.source }));
ok("the old real price stays in the cache", V.pickPricePaise([md.getCachedQuotes(["RELIANCE"]).RELIANCE], null) === 123456);
ok("and is marked stale", md.getCachedQuotes(["RELIANCE"]).RELIANCE.stale === true);
const b = await md.getQuoteBatch(["RELIANCE"]);
ok("batch inside the no-price window still answers the real price", b.RELIANCE?.pricePaise === 123456);
Date.now = realNow;
heard = 0;
off();
serve = true;
Date.now = () => realNow() + 200_000;
await md.getQuoteBatch(["RELIANCE"]);
await Promise.resolve(); await Promise.resolve();
ok("unsubscribed listener is not called", heard === 0);
Date.now = realNow;

// ---- 3. Every total goes through the rule ----------------------------------------
const NAV = src("js/components/nav.js");
ok("nav: no qty x average-cost valuation of its own", !/qty\s*\*\s*h\.avgCostPaise/.test(NAV) && !/computeHoldingsValue/.test(NAV));
ok("nav: figure comes from getPortfolioValue", /pfValue = state\.isAuthed \? getPortfolioValue\(state\)/.test(NAV));
ok("nav: pill and drawer both patchable", (NAV.match(/data-pf-value/g) || []).length >= 3);
ok("nav: listens for prices", /onQuotesUpdated\(patchPortfolioValue\)/.test(NAV));
const keyStart = NAV.indexOf("function navStateKey");
const keyFn = keyStart < 0 ? "" : NAV.slice(keyStart, NAV.indexOf("\n}\n", keyStart));
ok("nav: a price or trade does not redraw the bar (value not in the redraw key)", keyFn.length > 0 && !/cashPaise|Holdings|Value\(/.test(keyFn));

const STATE = src("js/state.js");
ok("state: getRealPricePaise uses pickPricePaise", /export function getRealPricePaise[\s\S]{0,120}pickPricePaise\(/.test(STATE));
ok("state: getHoldingsValue uses valueHoldings", /export function getHoldingsValue[\s\S]{0,160}valueHoldings\(/.test(STATE));
ok("state: getReturnSummary paper uses valueHoldings", /export function getReturnSummary[\s\S]{0,400}valueHoldings\(/.test(STATE));

const PAGE = src("js/pages/portfolio.js");
ok("page: holdings priced with pickPricePaise", /const known = \[getCachedQuotes\(\[sym\]\)\[sym\], quote\];\s+const curPx = pickPricePaise\(fitting\(state, sym, known\), navPaise\)/.test(PAGE));
ok("page: holdings valued with valueHolding", /valueHolding\(h, curPx\)/.test(PAGE));

console.log(`valuation: ${pass}/${pass + fail} passing`);
process.exit(fail ? 1 : 0);
