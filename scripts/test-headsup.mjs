// scripts/test-headsup.mjs — the instant before-trade line (js/coach/headsUp.js
// and headsUpCopy.js) that replaced the AI trade nudge on 1 Dec 2026.
//
// Checks the order facts (cash left, the 20% hold of an at-the-open buy, sells
// and their P/L), which line wins when several apply, that the warnings are
// exactly the behaviour detectors' (biasCore.js) at note strength, and that
// no line in either language ever reads as advice.
//
// Run:  node scripts/test-headsup.mjs
import * as core from "../js/coach/biasCore.js";
import { decisionFacts, pickHeadsUp, CASH_LOW_SHARE } from "../js/coach/headsUp.js";
import { headsUpText, hasHeadsUpCopy } from "../js/coach/headsUpCopy.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) pass++; else { fail++; console.log("FAIL", name, extra); } };
const ADVICE = /\b(should|recommend\w*|target price|must (buy|sell)|buy now|sell now|chahiye|zaroor (khareedo|becho))\b/i;
const clean = (name, s) => {
  ok(`${name}: has text`, typeof s === "string" && s.length > 10, JSON.stringify(s));
  ok(`${name}: no undefined/NaN`, !/undefined|NaN|null|Infinity/.test(s), s);
  ok(`${name}: no advice words`, !ADVICE.test(s), s);
};
const both = (name, pick, facts, opts = {}) => {
  const en = headsUpText(pick, facts, opts), hi = headsUpText(pick, facts, { ...opts, hi: true });
  clean(`${name} [en]`, en); clean(`${name} [hi]`, hi);
  return { en, hi };
};

const R = 100;                                   // paise per rupee
const pos = (qty, avgRs, pxRs = avgRs) => ({ qty, avgCostPaise: avgRs * R, pricePaise: pxRs * R });

// ---- A plain buy: the fact line ------------------------------------------------
{
  // ₹1,00,000 portfolio: ₹90,904 cash, 7 RELIANCE (₹1,332.50 avg) at ₹1,369.10; buys 1 more.
  const f = decisionFacts({
    side: "BUY", symbol: "RELIANCE", qty: 1, pricePaise: 136910,
    before: { qty: 7, avgCostPaise: 133250 },
    positionsAfter: { RELIANCE: pos(8, 1337.08, 1369.10), TCS: pos(1, 3000) },
    cashPaise: 9090400, tradeCount: 45,
  });
  const total = 8 * 136910 + 300000 + (9090400 - 136910);
  ok("buy: total is the same money as before the buy", f.totalPaise === total, `${f.totalPaise} vs ${total}`);
  ok("buy: free cash after", f.freeCashAfterPaise === 9090400 - 136910);
  ok("buy: position share", Math.abs(f.positionShare - (8 * 136910) / total) < 1e-9);
  const p = pickHeadsUp([], f, { hasCopy: hasHeadsUpCopy });
  ok("buy: neutral fact line", p?.key === "fact_buy" && p.severity === "neutral", JSON.stringify(p));
  const { en } = both("fact_buy", p, f, { name: "RELIANCE" });
  ok("fact_buy: names the stock and cash", en.includes("RELIANCE") && en.includes("cash left"), en);
  ok("fact_buy: money with 2 decimals", /₹[\d,]+\.\d{2}/.test(en), en);
}

// ---- At-the-open buy: the 20% hold counts as cash that is set aside -----------
{
  const f = decisionFacts({
    side: "BUY", symbol: "INFY", qty: 5, pricePaise: 160000, holdPaise: Math.round(5 * 160000 * 1.2),
    positionsAfter: { INFY: pos(5, 1600) }, cashPaise: 1000000, tradeCount: 3,
  });
  ok("amo: free cash = cash − the full hold", f.freeCashAfterPaise === 1000000 - 960000, String(f.freeCashAfterPaise));
  ok("amo: total still the student's money", f.totalPaise === 1000000, String(f.totalPaise));
  ok("amo: under 10% cash left", f.cashShare < CASH_LOW_SHARE);
  // No detector results: the cash note wins over the fact line.
  const p = pickHeadsUp([], f, { hasCopy: hasHeadsUpCopy });
  ok("amo: cash_low note", p?.key === "cash_low" && p.severity === "note", JSON.stringify(p));
  both("cash_low", p, f, { name: "INFY" });
}

// ---- First trade ever ---------------------------------------------------------
{
  const f = decisionFacts({ side: "BUY", symbol: "ITC", qty: 10, pricePaise: 45000, positionsAfter: { ITC: pos(10, 450) }, cashPaise: 10000000, tradeCount: 0 });
  const p = pickHeadsUp([], f);
  ok("first trade: welcome note", p?.key === "first_trade", JSON.stringify(p));
  const { en } = both("first_trade", p, f, { name: "ITC" });
  ok("first trade: says first", /first trade/i.test(en), en);
}

// ---- Orders the panel refuses anyway: no line ---------------------------------
{
  const over = decisionFacts({ side: "BUY", symbol: "X", qty: 10, pricePaise: 100000, positionsAfter: { X: pos(10, 1000) }, cashPaise: 50000, tradeCount: 2 });
  ok("over cash: no line", over.overCash && pickHeadsUp([], over) === null);
  const oversell = decisionFacts({ side: "SELL", symbol: "X", qty: 5, pricePaise: 100000, before: { qty: 2, avgCostPaise: 90000 }, positionsAfter: {}, cashPaise: 0, tradeCount: 2 });
  ok("over sell: no line", oversell.overSell && pickHeadsUp([], oversell) === null);
  for (const [q, px] of [[0, 100], [1, 0], [-1, 100], [NaN, 100], [1, Infinity]]) {
    const f = decisionFacts({ side: "BUY", symbol: "X", qty: q, pricePaise: px, cashPaise: 1e9 });
    ok(`invalid qty=${q} px=${px}: no line`, f.invalid && pickHeadsUp([], f) === null);
  }
}

// ---- Sells: partial with P/L, and closing the position ------------------------
{
  const before = { qty: 7, avgCostPaise: 133250 };
  const part = decisionFacts({
    side: "SELL", symbol: "RELIANCE", qty: 3, pricePaise: 136910, before,
    positionsAfter: { RELIANCE: pos(4, 1332.50, 1369.10) }, cashPaise: 9000000, tradeCount: 45,
  });
  ok("sell: P/L vs average", part.plPaise === (136910 - 133250) * 3, String(part.plPaise));
  ok("sell: not closing", !part.closesPosition);
  const p = pickHeadsUp([], part);
  ok("sell: fact_sell", p?.key === "fact_sell", JSON.stringify(p));
  const { en } = both("fact_sell partial", p, part, { name: "RELIANCE" });
  ok("sell: 'Sells 3 of 7' and +₹109.80", en.includes("Sells 3 of 7") && en.includes("+₹109.80"), en);

  const all = decisionFacts({ side: "SELL", symbol: "RELIANCE", qty: 7, pricePaise: 120000, before, positionsAfter: {}, cashPaise: 9000000, tradeCount: 45 });
  ok("sell all: closes", all.closesPosition && all.plPaise < 0);
  const t = both("fact_sell all", pickHeadsUp([], all), all, { name: "RELIANCE" });
  ok("sell all: says closes and a loss", /Closes your RELIANCE/.test(t.en) && t.en.includes("−₹"), t.en);
}

// ---- Funds: units, baskets never get a one-stock warning ----------------------
{
  const f = decisionFacts({
    side: "BUY", kind: "MF", symbol: "MF_120716", qty: 98.0392, pricePaise: 5100,
    positionsAfter: { MF_120716: { qty: 98.0392, avgCostPaise: 5100, pricePaise: 5100 } }, cashPaise: 600000, tradeCount: 4,
  });
  // A detector run on a fund: concentration skips baskets.
  const results = core.evaluateTrade({
    trade: { symbol: "MF_120716", side: "BUY", qty: 98.0392, pricePaise: 5100, at: Date.now() },
    kind: "MF", sector: null, bars: null, indexBars: null, holdingBefore: null, history: [],
    portfolio: { cashPaise: 100000, positions: { MF_120716: { qty: 98.0392, avgCostPaise: 5100, pricePaise: 5100, kind: "MF" } } },
  });
  ok("fund: no concentration warning", !results.some((r) => r.bias === "concentration"), JSON.stringify(results));
  const p = pickHeadsUp(results, f);
  const { en } = both("fund fact", p, f, { name: "Parag Parikh Flexi Cap" });
  ok("fund: uses the fund's name", en.includes("Parag Parikh"), en);
}

// ---- Detector warnings: exactly the after-trade note's results ----------------
{
  // 45% in one stock after this buy (crosses 40%).
  const ctx = {
    trade: { symbol: "TATAMOTORS", side: "BUY", qty: 50, pricePaise: 90000, at: Date.now() },
    kind: "STOCK", sector: "Auto", bars: null, indexBars: null, holdingBefore: null, history: [],
    portfolio: { cashPaise: 5500000, positions: { TATAMOTORS: { qty: 50, avgCostPaise: 90000, pricePaise: 90000, sector: "Auto", kind: "STOCK" } } },
  };
  const results = core.evaluateTrade(ctx);
  const f = decisionFacts({ side: "BUY", symbol: "TATAMOTORS", qty: 50, pricePaise: 90000, positionsAfter: ctx.portfolio.positions, cashPaise: 10000000, tradeCount: 12 });
  const p = pickHeadsUp(results, f, { hasCopy: hasHeadsUpCopy });
  ok("concentration: warning wins", p?.key === "bias:concentration" && p.severity === "warn", JSON.stringify(p));
  const { en } = both("concentration", p, f, { name: "TATAMOTORS" });
  ok("concentration: real share in text", en.includes("45%") && en.includes("4.5%"), en);

  // Below note strength: ignored, as the after-trade note ignores it.
  const weak = [{ bias: "concentration", severity: core.NOTE_THRESHOLD - 0.01, evidence: { symbol: "X", concentration_pct: 41 } }];
  ok("weak result ignored", pickHeadsUp(weak, f).key === "fact_buy");
  // A detector with no before-trade wording is skipped, never shown blank.
  const unknown = [{ bias: "brand_new_bias", severity: 0.9, evidence: {} }];
  ok("no copy: skipped", pickHeadsUp(unknown, f, { hasCopy: hasHeadsUpCopy }).key === "fact_buy");
  // Warning beats cash_low and first_trade.
  const poor = { ...f, cashShare: 0.02, isFirstTrade: true };
  ok("priority: warn > cash_low > first_trade", pickHeadsUp(results, poor, { hasCopy: hasHeadsUpCopy }).severity === "warn"
    && pickHeadsUp([], poor).key === "cash_low" && pickHeadsUp([], { ...poor, cashShare: 0.5 }).key === "first_trade");
}

// ---- Every detector has before-trade wording, in both languages ---------------
{
  const evidence = {
    panic_sell: { symbol: "S", drop_pct: -7.2, drop_sessions: 2, typical_day_pct: 1.1, times_typical: 3.3, pl_pct: -6.4, sold_pct: 100, holding_age_days: 4, nifty_pct: -0.5 },
    fomo: { symbol: "S", run_up_pct: 31.5, sessions: 10, typical_day_pct: 1.4 },
    pump_chase: { symbol: "S", intraday_gain_pct: 8.4, typical_day_pct: 1.9 },
    anchoring: { symbol: "S", anchor: "buy_price", below_cost_pct: -12.6, earlier_adds_below_cost: 1 },
    concentration: { symbol: "S", concentration_pct: 52.3 },
    sector_concentration: { top_sector: "Banking", sector_pct: 68.1, stocks_in_sector: 3 },
    disposition: { winners_sold: 4, losers_sold: 1, losers_held: 2, worst_loser: "PAYTM", worst_loser_pct: -18.4, ratio: 4 },
    churning: { symbol: "S", round_trips_30d: 3 },
    overtrading: { trades_today: 10, trades_24h: 10 },
  };
  const detectorBiases = ["panic_sell", "fomo", "pump_chase", "anchoring", "concentration", "sector_concentration", "disposition", "churning", "overtrading"];
  ok("all 9 detectors have copy", detectorBiases.every(hasHeadsUpCopy));
  const f = decisionFacts({ side: "BUY", symbol: "S", qty: 1, pricePaise: 10000, positionsAfter: { S: pos(1, 100) }, cashPaise: 1e7, tradeCount: 5 });
  for (const bias of detectorBiases) {
    both(`copy ${bias}`, { key: `bias:${bias}`, severity: "warn", bias, result: { bias, severity: 0.8, evidence: evidence[bias] } }, f, { name: "SBIN" });
  }
  const t = headsUpText({ key: "bias:churning", severity: "warn", bias: "churning", result: { evidence: { round_trips_30d: 3 } } }, f, { name: "X" });
  ok("ordinal 3rd", t.includes("3rd"), t);
}

console.log(`\nheads-up: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
