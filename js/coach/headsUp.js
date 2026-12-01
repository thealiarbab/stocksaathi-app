// =============================================================================
// HEADS-UP — the instant line shown BEFORE a trade, in the buy/sell panel and
// in the Confirm box (1 Dec 2026). It replaced the AI "trade nudge": that took
// ~4 s to write while students tap Confirm after ~1.8 s, so 85% of them were
// paid for and never seen (measured call by call over 2 days).
//
// Pure functions, no app state and no browser APIs, so Node tests run this
// exact code (scripts/test-headsup.mjs). The warnings are the behaviour
// detectors in biasCore.js, with their own limits (the same ones behind the
// after-trade note and the report card). Two lines exist only here and are
// never stored on the trade: cash running low, and a first-trade welcome.
// =============================================================================

import { NOTE_THRESHOLD } from "./biasCore.js";

/** Free cash after a buy below this share of all money gets a note. */
export const CASH_LOW_SHARE = 0.10;

const valueOf = (p) => Math.round((Number(p?.qty) || 0) * (Number(p?.pricePaise) || Number(p?.avgCostPaise) || 0));

/**
 * Plain numbers about one order the student is setting up.
 *  side, kind, symbol, qty, pricePaise
 *  holdPaise:     cash the order sets aside, when it is not qty x price
 *                 (an at-the-open buy holds 20% extra); defaults to the value
 *  before:        the position before ({ qty, avgCostPaise }) or null
 *  positionsAfter: { SYM: { qty, avgCostPaise, pricePaise|null } } after it
 *  cashPaise:     free cash now; reservedPaise: cash already held by other
 *                 open orders (part of the student's money, not spendable)
 *  tradeCount:    trades booked so far
 */
export function decisionFacts({ side, kind = "STOCK", symbol, qty, pricePaise, holdPaise = null,
  before = null, positionsAfter = {}, cashPaise = 0, reservedPaise = 0, tradeCount = 0 }) {
  const q = Number(qty), px = Number(pricePaise);
  if (!(q > 0) || !(px > 0) || !Number.isFinite(q * px) || (side !== "BUY" && side !== "SELL")) {
    return { invalid: true };
  }
  const value = Math.round(q * px);
  const held = before?.qty > 0 ? before.qty : 0;
  const setAside = side === "BUY" ? Math.max(value, Math.round(Number(holdPaise) || 0)) : 0;
  const cashNow = Math.max(0, Number(cashPaise) || 0);
  const freeCashAfter = side === "BUY" ? cashNow - setAside : cashNow + value;

  let holdingsAfter = 0;
  for (const p of Object.values(positionsAfter || {})) holdingsAfter += valueOf(p);
  // All money after the order: holdings + free cash + cash held for orders
  // (this order's extra hold included, it is still the student's money).
  const total = holdingsAfter + freeCashAfter + (Number(reservedPaise) || 0) + (side === "BUY" ? setAside - value : 0);
  const position = valueOf(positionsAfter?.[symbol]);

  const avg = before?.avgCostPaise > 0 ? before.avgCostPaise : null;
  const sold = side === "SELL" ? Math.min(q, held) : 0;
  return {
    invalid: false,
    side, kind, symbol, qty: q, pricePaise: px, valuePaise: value,
    overCash: side === "BUY" && setAside > cashNow,
    overSell: side === "SELL" && q > held + 1e-9,
    totalPaise: total,
    positionPaise: position,
    positionShare: total > 0 ? position / total : null,
    freeCashAfterPaise: freeCashAfter,
    cashShare: total > 0 ? freeCashAfter / total : null,
    isFirstTrade: !(Number(tradeCount) > 0),
    heldQty: held,
    closesPosition: side === "SELL" && held > 0 && q >= held - 1e-9,
    plPaise: side === "SELL" && avg ? Math.round((px - avg) * sold) : null,
    plPct: side === "SELL" && avg ? px / avg - 1 : null,
  };
}

/**
 * Which line to show, strongest first:
 *   1. a behaviour detector at note strength (the same results the
 *      after-trade note uses), as a warning;
 *   2. a buy that leaves under 10% of the money as free cash;
 *   3. the first trade ever;
 *   4. a plain fact line.
 * Returns null when there is nothing honest to say (bad input, an order the
 * panel will refuse anyway). `hasCopy(bias)` lets the caller skip a detector
 * with no before-trade wording.
 */
export function pickHeadsUp(results, facts, { hasCopy = () => true } = {}) {
  if (!facts || facts.invalid || facts.overCash || facts.overSell) return null;
  const top = (results || []).find((r) => r && r.severity >= NOTE_THRESHOLD && hasCopy(r.bias));
  if (top) return { key: `bias:${top.bias}`, severity: "warn", bias: top.bias, result: top };
  if (facts.side === "BUY" && facts.cashShare != null && facts.cashShare < CASH_LOW_SHARE) {
    return { key: "cash_low", severity: "note", bias: null, result: null };
  }
  if (facts.side === "BUY" && facts.isFirstTrade) return { key: "first_trade", severity: "note", bias: null, result: null };
  return { key: facts.side === "BUY" ? "fact_buy" : "fact_sell", severity: "neutral", bias: null, result: null };
}
