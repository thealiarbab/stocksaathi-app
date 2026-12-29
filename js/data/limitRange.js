// =============================================================================
// HOW FAR A LIMIT MAY LIE FROM THE LAST CLOSE, AND IN WHICH STEPS.
//
// NSE sets both for each share: 2, 5, 10 or 20 percent, and from 0.01 to 5.00
// rupees a step. The database has the numbers (public.trade_rules, written each
// evening by scripts/sync_trade_rules.py) and decides when the order arrives
// (_place_limit_order_core). This page asks for them when the student chooses
// Limit, only to say the range and the rounded price before he sends it.
// Nothing ever waits for the answer: without it the page goes by 20% of the
// last price, and the database rounds and checks all the same.
//
// Test: scripts/test-limit-range.mjs
// =============================================================================
import { sb, sbSignedIn } from "../db/supabase.js";

const ASK_AGAIN_MS = 5 * 60_000, USE_MS = 30 * 60_000;
const kept = new Map();      // symbol -> { at: last asked, got: when the range came, range }
const asking = new Map();    // symbol -> promise

/** What is known now, or null. */
export function limitRange(symbol) {
  const k = kept.get(symbol);
  return k?.range && Date.now() - k.got < USE_MS ? k.range : null;
}

/** Is it time to ask (again)? What is known stays in use until the answer. */
export function limitRangeOld(symbol) {
  const k = kept.get(symbol);
  return !k || Date.now() - k.at >= ASK_AGAIN_MS;
}

/** Asks for the numbers of one share. Resolves to them or null, never throws. */
export function loadLimitRange(symbol) {
  if (!limitRangeOld(symbol)) return Promise.resolve(limitRange(symbol));
  if (!asking.has(symbol)) {
    asking.set(symbol, ask(symbol).catch(() => null).then((range) => {
      const at = Date.now();      // no answer is noted too: one question, not one for each tap
      kept.set(symbol, range ? { at, got: at, range } : { ...kept.get(symbol), at });
      asking.delete(symbol);
      return limitRange(symbol);
    }));
  }
  return asking.get(symbol);
}

async function ask(symbol) {
  if (!await sbSignedIn()) return null;
  const { data } = await (await sb()).rpc("limit_range", { p_symbol: symbol });
  return data && data.low > 0 && data.high >= data.low && data.step > 0 ? data : null;
}

/** The lowest and highest limit in paise, or null without a price. */
export function limitBounds(range, lastPaise) {
  if (range?.of_close) return { low: range.low, high: range.high, step: range.step, pct: Number(range.pct), of: "last close" };
  if (!(lastPaise > 0)) return null;
  const step = range?.step || 1;
  return { low: Math.max(step, Math.ceil(Math.round(lastPaise * 80) / 100 / step) * step), high: Math.floor(Math.round(lastPaise * 120) / 100 / step) * step, step, pct: 20, of: "last price" };
}

/** A price the exchange takes: a buy never above, a sale never below the typed one. */
export function toStep(side, paise, step) {
  if (!(step > 1)) return paise;
  return Math.max(step, (side === "BUY" ? Math.floor(paise / step) : Math.ceil(paise / step)) * step);
}
