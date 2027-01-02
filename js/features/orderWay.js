// =============================================================================
// ORDERS ON THEIR WAY, and the keys of orders nobody has answered for.
//
// 1. Which orders are at the server right now. A reading of the account that
//    runs at the same time is not used (db/sync.js), and the page does not load
//    itself again (app.js, features/ui2.js).
// 2. Every order is written down with its key before it leaves, and crossed out
//    when its answer is clear. What is left is looked up until it is clear
//    (features/unclearOrders.js), also after the page was opened again or in
//    another tab. The same order sent again goes out with the same key, so the
//    server cannot place it twice.
//
// No imports: state.js, db/sync.js and app.js all use it.
// =============================================================================

// ---- 1. on their way ------------------------------------------------------------
let _open = 0, _changes = 0, _checking = false, _busyAt = 0;
const _after = new Set();

/** Run fn as an order that is on its way until it returns. */
export async function duringOrder(fn) {
  _open++; _changes++;
  try { return await fn(); }
  finally {
    _open--; _changes++; _busyAt = Date.now();
    if (!_open) for (const f of _after) { try { f(); } catch (e) { console.warn("[order] after:", e); } }
  }
}
export const ordersOnWay = () => _open > 0;
/** Goes up when an order leaves and when it is answered. */
export const orderChanges = () => _changes;
/** fn runs each time the last order on its way has ended. */
export const onOrdersDone = (fn) => { _after.add(fn); };

/** orderFlow.js: an order is being checked or sent, from the tap on. */
export function setOrderChecking(on) { if (_checking && !on) _busyAt = Date.now(); _checking = !!on; }

// What was said about it ("Bought 5 TCS") stays long enough to be read.
const READ_MS = 6000;
const ON_SCREEN = "#confirm-overlay, #choice-overlay, .o2[data-step='2']";
/** Is an order being checked, open in front of the student, on its way or just answered? */
export function orderBusy() {
  if (orderSending()) return true;
  // Up to 900 px the order form is a sheet over the page, above that it stands beside it.
  try { return !!document.querySelector(ON_SCREEN) || (innerWidth < 900 && !!document.querySelector(".s2.sheet-open")); } catch { return false; }
}

/** Is an order being checked, on its way or just answered? */
export const orderSending = () => _open > 0 || _checking || Date.now() - _busyAt < READ_MS;
/** Run fn once the page may load again. sendingOnly: a box he left open does not count. */
export function whenNoOrder(fn, { sendingOnly = false } = {}) {
  const look = () => { if ((sendingOnly ? orderSending : orderBusy)()) setTimeout(look, 1000); else fn(); };
  look();
}

// ---- 2. the keys ------------------------------------------------------------------
const KEY = "ss.orders.unclear.v1";        // about a person: js/auth/deviceData.js
const KEEP_MS = 12 * 3600_000;
let _mem = [], _memOnly = false;           // where the browser keeps nothing

function read() {
  let list = _mem;
  try { const raw = localStorage.getItem(KEY); if (raw) list = JSON.parse(raw); else if (!_memOnly) list = []; } catch {}
  return Array.isArray(list) ? list.filter((e) => e?.key && Date.now() - e.at < KEEP_MS) : [];
}
function write(list) {
  _mem = list;
  try { if (list.length) localStorage.setItem(KEY, JSON.stringify(list)); else localStorage.removeItem(KEY); _memOnly = false; }
  catch { _memOnly = true; }
}

/** The orders of this student nobody has answered for. */
export const keptOrders = (uid) => read().filter((e) => e.uid === uid);
/** { uid, key, kind: "trade" | "waiting", symbol, side, what, text }; at = when it was last sent. */
export const keepOrder = (e) => write([...read().filter((x) => x.key !== e.key), { ...e, at: Date.now() }]);
/** Its answer is clear. */
export const dropOrder = (key) => write(read().filter((e) => e.key !== key));
/** Not in, and he was told. Kept only so that the same order goes out with the same key. */
export const noteTold = (key) => write(read().map((e) => e.key === key ? { ...e, told: true } : e));
