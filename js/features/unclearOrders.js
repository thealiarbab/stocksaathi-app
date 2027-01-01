// =============================================================================
// AN ORDER WITHOUT AN ANSWER: look it up by its key until it is clear what
// became of it, read the account again, and tell the student. The keys are kept
// by ./orderWay.js. The server gives back the first order when a key comes
// twice (apply_trade, place_limit_order_v2), so nothing here can place one.
// =============================================================================
import { sbSignedIn } from "../db/supabase.js";
import { formatPrice } from "../money.js";
import { keptOrders, keepOrder, dropOrder, noteTold, ordersOnWay } from "./orderWay.js";

// The last copy of a request is given up after about 65 s. Before that "not
// there" can still change.
const LANDS_MS = 90_000;
const PAUSES = [3_000, 5_000, 10_000, 15_000, 30_000];

/** The row with this key, false when it is not there, null when nobody can say. */
async function lookUp(e) {
  let timer;
  const ask = async () => {
    const client = await sbSignedIn();
    if (!client) return null;              // without a sign-in every list is empty
    const { data, error } = await client.from(e.kind === "trade" ? "transactions" : "limit_orders")
      .select("*").eq("idempotency_key", e.key).limit(1);
    return error || !Array.isArray(data) ? null : data[0] || false;
  };
  try { return await Promise.race([ask(), new Promise((r) => { timer = setTimeout(() => r(null), 6_000); })]); }
  catch { return null; }
  finally { clearTimeout(timer); }
}

function wentIn(e, row) {
  const px = Number(row.price_paise || row.filled_price_paise);
  return px > 0 ? `${e.side === "BUY" ? "bought" : "sold"} ${e.text} at ${formatPrice(px)}` : `${e.side === "BUY" ? "buy" : "sell"} ${e.text}, now waiting`;
}
const gone = (row) => row.status === "cancelled" || row.status === "expired";
const readAccount = () => import("../db/sync.js").then((m) => m.loadAllFromDb({ fresh: true })).catch(() => {});
async function tell(kind, message) {
  const { toast } = await import("../components/toast.js");
  toast({ kind, message, duration: 10_000 });
}
// The order box may still show the order as not placed: it starts again.
const settled = (e) => { try { window.dispatchEvent(new CustomEvent("ss:order-settled", { detail: { symbol: e.symbol, side: e.side } })); } catch {} };

// The orders of this page without a clear answer. Another tab may find one in
// and cross it out of the shared list: he has not read that here, so here it
// still counts as open.
const _mine = new Map(), _clear = new Set();
function openOrders(uid) {
  const kept = keptOrders(uid);
  return [...kept, ...[..._mine.values()].filter((e) => e.uid === uid && !kept.some((x) => x.key === e.key))];
}
/** It leaves now (again): written down, whatever was known about its key before. */
export function orderLeaves(e) { _clear.delete(e.key); _mine.set(e.key, { ...e, at: Date.now() }); keepOrder(e); }
/** The order with this key got a clear answer. */
export function orderClear(key) { _clear.add(key); _mine.delete(key); dropOrder(key); }
/** It is not in, and he was told: only the same order still goes out with its key. */
export function orderTold(key) { _mine.delete(key); noteTold(key); }

const _following = new Set();
/** Look until it is clear. stillMe(): the same student is signed in. */
export async function followUp(key, uid, stillMe) {
  if (_following.has(key)) return;
  _following.add(key);
  try {
    let e = openOrders(uid).find((x) => x.key === key);
    for (let i = 0; e; i++) {
      await pauseOrOnline(PAUSES[i] ?? 60_000);
      if (!stillMe()) return;
      const now = openOrders(uid).find((x) => x.key === key);
      if (_clear.has(key) || (now?.told && !_mine.has(key))) return;
      if (now) e = now;                    // another tab may have crossed it out; this page has not read it yet
      if (ordersOnWay()) continue;         // sent again: that answer comes first
      const row = await lookUp(e);
      if (row === null || _clear.has(key) || !stillMe()) continue;
      if (row) {
        orderClear(key);
        settled(e);
        await readAccount();
        if (!gone(row)) tell("success", `Your order went in: ${wentIn(e, row)}.`);
        return;
      }
      if (Date.now() - e.at < LANDS_MS) continue;
      orderTold(key);
      await readAccount();
      tell("info", `Your order did not go in: ${e.side === "BUY" ? "buy" : "sell"} ${e.text}. You can place it again.`);
      return;
    }
  } finally { _following.delete(key); }
}

function pauseOrOnline(ms) {
  return new Promise((done) => {
    const go = () => { clearTimeout(timer); window.removeEventListener("online", go); done(); };
    const timer = setTimeout(go, ms);
    window.addEventListener("online", go);
  });
}

/** After the page was opened: what an earlier page or another tab left open. */
export function followKept(uid, stillMe) {
  for (const e of openOrders(uid)) if (!e.told) followUp(e.key, uid, stillMe);
}

/**
 * Before an order leaves. The same order without an answer: what was written
 * down about it, to send it with its key again. Another one of the same share
 * and side without an answer: look first, and stop this one unless it is clear
 * that the first did not go in.
 */
export async function keyFromBefore({ uid, kind, symbol, side, what }) {
  const open = openOrders(uid).filter((e) => e.symbol === symbol && e.side === side);
  const same = open.find((e) => e.kind === kind && e.what === what);
  if (same) return same;
  for (const e of open) {
    if (e.told) continue;
    const row = await lookUp(e);
    if (row && !gone(row)) {
      orderClear(e.key);
      readAccount();
      throw new Error(`Your order from before went in: ${wentIn(e, row)}. This one was not placed. Place it if you still want it.`);
    }
    if (row) { orderClear(e.key); continue; }
    if (row === null || Date.now() - e.at < LANDS_MS) {
      throw new Error(`We are still checking your last order: ${side === "BUY" ? "buy" : "sell"} ${e.text}. This one was not placed. Try again in a minute.`);
    }
    orderTold(e.key);
  }
  return null;
}
