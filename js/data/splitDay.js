// =============================================================================
// THE MORNING OF A SPLIT OR BONUS: a number of shares and a price only belong
// together when both are from the same side of the event.
//
// The server changes the holdings a minute before the market opens on that day.
// Until the first trade the newest price is still yesterday's, for the old
// share; and a page left open keeps yesterday's number of shares. Multiplied
// across, a total was ten times too high or ten times too low. Such a price is
// not used (data/valuation.js then has none), and the page says that the price
// is on its way instead of a total.
//
// Tests: scripts/test-split-day.mjs, scripts/test-split-day-page.py.
// =============================================================================
import { SHARE_EVENTS } from "./shareEvents.js";
import { serverNow } from "./serverTime.js";

export const PRICE_ON_ITS_WAY = "Price on its way";

const at = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+05:30`);
const istDay = (ms) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);
const realNow = () => +serverNow();
const isReal = (q) => !!q && q.source !== "synthetic" && q.pricePaise > 0;
// The holdings change at 09:14; a minute earlier for clocks that differ.
const turnOf = (day) => at(day, "09:13");

/** Is this number of shares from after the event? readAt: when the holdings were
 *  read from the server. updatedAt: when the server last changed this one. */
function sharesAfter(day, h, readAt, now) {
  const turn = turnOf(day);
  if (now < turn || (readAt ?? now) < turn) return false;
  // The change can come a little late, or be waiting for a person to look at it.
  return !(istDay(now) === day && h?.updatedAt > 0 && h.updatedAt < turn);
}

/** Is this price from after the event? null: nobody can tell. After the turn an
 *  old price arrives in the old size from one source and in the new from another. */
function priceAfter(day, q) {
  const ts = Number(q.ts) || Date.parse(q.ts), got = q.gotAt ?? ts;
  if (ts >= at(day, "09:15")) return true;
  if (ts < at(day, "09:00") && got < turnOf(day)) return false;
  return istDay(got) > day ? true : null;      // no trade since: the sources have it right by the next day
}

/** May this price be used with this number of shares? */
export function sizeFits(symbol, h, readAt, q, now = realNow(), events = SHARE_EVENTS) {
  for (const [day] of events[symbol] || []) {
    if (now < at(day, "09:00")) continue;
    if (priceAfter(day, q) !== sharesAfter(day, h, readAt, now)) return false;
  }
  return true;
}

/** The quotes that may be used with what the student holds of `symbol`. */
export function fitting(state, symbol, quotes, now = realNow(), events = SHARE_EVENTS) {
  if (!events[symbol]) return quotes;
  return quotes.filter((q) => !isReal(q) || sizeFits(symbol, state.holdings?.[symbol], state.holdingsAt, q, now, events));
}

/** Held, and its value cannot be known until the first new price is here. */
export function priceOnWay(state, symbol, quotes, now = realNow(), events = SHARE_EVENTS) {
  if (!events[symbol] || !(Number(state.holdings?.[symbol]?.qty) > 0)) return false;
  const real = quotes.filter(isReal);
  if (fitting(state, symbol, real, now, events).length) return false;
  return real.length > 0 || events[symbol].some(([day]) => istDay(now) === day && now >= turnOf(day));
}

/** The number of shares on this page is from before an event that has happened. */
export function sharesToReadAgain(state, now = realNow(), events = SHARE_EVENTS) {
  return Object.entries(state.holdings || {}).some(([symbol, h]) => Number(h.qty) > 0
    && (events[symbol] || []).some(([day]) => now >= turnOf(day) && !sharesAfter(day, h, state.holdingsAt, now)));
}

/** For under the words "Price on its way". */
export const onWayWords = (names) => `${names.join(", ")}: the number of shares has changed. Your total comes with ${names.length === 1 ? "its" : "their"} first new price.`;
