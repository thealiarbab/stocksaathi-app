// =============================================================================
// ORDER CALL: one waiting order, sent so that it can never be placed twice.
//
// Every order gets a key before it leaves (newOrderKey). When the server does
// not answer, the same order is asked for again WITH THE SAME KEY: the server
// gives back the order it already placed instead of placing a second one
// (place_limit_order_v2, migration 2026-12-30a). db/sync.js dbApplyTrade does
// the same for market orders.
//
// It matters even without a second tap: db/supabase.js sends a request that
// died with "Failed to fetch" once more through our own domain, and the first
// one may have arrived.
//
// Every waiting order of both looks goes through here (limitOrders.js
// placeLimitOrder): shares, orders for the open, funds.
//
// No imports, so scripts/test-order-key.mjs can run it as it is.
// =============================================================================

// Together they stay under the 30 s limit of orderFlow.js, also when the first
// call says after 11 s that there is no new call and the old one goes out.
export const ORDER_WAITS_MS = [11_000, 11_000];
const OLD_CALL_WAIT_MS = 18_000;

export const ORDER_NO_ANSWER = "The server didn't answer in time, so we couldn't confirm this order. Check pending orders on your Portfolio before placing it again.";

/** A new key for a new order. Never make one for a repeat. */
export function newOrderKey() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return `web_${c.randomUUID()}`;
  return `web_${Date.now()}_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

/** What place_limit_order_v2 is sent. A fund buy goes by amount, a fund "everything" by sellAll, the rest by qty. */
export function orderArgs({ symbol, side, qty, limitPricePaise, orderType = "LIMIT", amountPaise = null, sellAll = false }, key) {
  const fund = String(symbol).startsWith("MF_");
  return {
    p_symbol: symbol,
    p_side: side,
    p_idempotency_key: key,
    p_qty: qty,
    p_limit_price_paise: Math.round(limitPricePaise),
    p_order_type: orderType,
    p_amount_paise: fund && side === "BUY" && amountPaise > 0 ? Math.round(amountPaise) : null,
    p_sell_all: !!(fund && side === "SELL" && sellAll),
  };
}

// The server does not have the new call: not put live yet, or undone.
const missingCall = (e) => e?.code === "PGRST202" || e?.code === "42501";
// Nobody knows whether the order is in. Seen with supabase-js 2.45.4: a broken
// or cut-off connection comes back with status 0 (an aborted one with code
// "20"), and a gateway in between (502, 504, 52x) with its own page and no
// code. A real refusal always has the database's code.
const BROKEN = /^(AbortError|TypeError)\b|failed to fetch|networkerror|load failed/i;
export const noAnswer = (res) => {
  const e = res?.error;
  if (!e) return false;
  if (res.status === 0 || res.status === 408 || BROKEN.test(e.message || "")) return true;
  if (res.status >= 500 && !e.code) return true;
  return res.status === undefined && !e.code;   // rpc itself threw
};
// After a try without an answer, a "no" to the second one counts only when it
// comes from the order function itself: it looked for the key first. A sign-in
// that ran out or a database that is busy says nothing about the first try.
export const saysNothing = (e) => !!e && (e.code !== "P0001" || /not logged in/i.test(e.message || ""));

/**
 * rpc(name, args) is client.rpc. Resolves to {data, error} like client.rpc.
 * Throws an error with isTimeout when nobody knows whether the order is in.
 * Then look for err.key in limit_orders (limitOrders.js orderByKey).
 */
export async function sendWaitingOrder(rpc, order, { key = newOrderKey(), waits = ORDER_WAITS_MS, oldWait = OLD_CALL_WAIT_MS } = {}) {
  const args = orderArgs(order, key);
  let unclear = false;
  for (const ms of waits) {
    const res = await within(ms, () => rpc("place_limit_order_v2", args));
    if (unclear && saysNothing(res?.error)) break;
    if (res && missingCall(res.error)) {
      // Nothing can be in yet. After an unclear first try the line above has
      // ended it: the old call knows no key and could place a second order.
      return sendOldWay(rpc, args, oldWait);
    }
    if (res && !noAnswer(res)) return res;
    unclear = true;
  }
  throw noAnswerError(key);
}

/** The answer, or null when it takes longer than ms. */
async function within(ms, ask) {
  let timer;
  const res = await Promise.race([
    Promise.resolve().then(ask).catch((error) => ({ data: null, error })),
    new Promise((r) => { timer = setTimeout(() => r(null), ms); }),
  ]);
  clearTimeout(timer);
  return res;
}

// The call of before 30 Dec 2026. It knows no key, so it goes out once.
async function sendOldWay(rpc, a, ms) {
  const res = await within(ms, () => rpc("place_limit_order", {
    p_symbol: a.p_symbol, p_side: a.p_side, p_qty: a.p_qty,
    p_limit_price_paise: a.p_limit_price_paise, p_order_type: a.p_order_type,
  }));
  if (!res || noAnswer(res)) throw noAnswerError();
  return res;
}

/** err.key: the key the order went out with. Without one only the list of waiting orders can tell. */
function noAnswerError(key) {
  const err = new Error(ORDER_NO_ANSWER);
  err.isTimeout = true;
  if (key) err.key = key;
  return err;
}
