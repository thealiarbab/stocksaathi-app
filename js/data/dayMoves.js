// =============================================================================
// TODAY'S MOVES of all shares the server has a price of today for
// (/api/ai?op=day-moves). "Top gainers today" ranks by them: only the rows on
// screen get live prices, and last night's file has the move of the last
// session. Asked for by a ranked list only, again after two minutes.
//
// When there are too few prices of today (the first minutes, no answer), the
// list ranks by the last session and says so.
// =============================================================================

import { marketStatus } from "./prices.js";
import { adjustPrevClose } from "./shareEvents.js";

const MIN_KNOWN = 200;          // with fewer it would be a list of a few shares
const AGAIN_MS = 120_000;

let _day = "", _moves = new Map(), _version = 0, _askedAt = 0, _asking = null;
const _listeners = new Set();

/** d: { day: "2026-12-28", rows: [[symbol, price, close before], ...] } in paise. */
export function takeDayMoves(d) {
  const moves = new Map();
  const at = Date.parse(`${d?.day}T12:00:00+05:30`);
  for (const [sym, price, before] of d?.rows || []) {
    const prev = adjustPrevClose(sym, price, before, at);
    if (price > 0 && prev > 0) moves.set(sym, { p: price / 100, d: (price / prev - 1) * 100 });
  }
  // Nothing of a new day yet: the last session is still the one that is known.
  if (!moves.size) return;
  _day = d.day; _moves = moves; _version++;
  for (const fn of _listeners) { try { fn(); } catch {} }
}

export function loadDayMoves() {
  if (_asking || (_askedAt && Date.now() - _askedAt < AGAIN_MS)) return _asking || Promise.resolve();
  // Closed, and the prices of that session are here already.
  if (_askedAt && _moves.size && marketStatus().state !== "open" && Date.now() - _askedAt < 15 * AGAIN_MS) return Promise.resolve();
  _askedAt = Date.now();
  _asking = fetch("/api/ai?op=day-moves")
    .then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) takeDayMoves(d); })
    .catch(() => {}).finally(() => { _asking = null; });
  return _asking;
}
export function onDayMoves(fn) { _listeners.add(fn); return () => _listeners.delete(fn); }
export function dayMovesVersion() { return _version; }

/**
 * How to rank by the move of the day. asOf: the day of last night's file.
 *   word     "today", or "last session"
 *   of(sym, live, last)  the move in percent, or null when it is not known.
 *            live: of the row's own quote; last: of last night's file.
 *   quote(sym)  { p, d } of today, when the list goes by today's prices
 */
export function dayRule(asOf, isOpen = marketStatus().state === "open") {
  const num = (x) => (Number.isFinite(x) ? x : null);
  if (_moves.size >= MIN_KNOWN && (!asOf || _day > asOf)) {
    return {
      word: isOpen ? "today" : "last session",
      of: (sym, live) => num(live) ?? _moves.get(sym)?.d ?? null,
      quote: (sym) => _moves.get(sym) || null,
    };
  }
  // One day for all: a live move beside moves of the day before is no order.
  return { word: "last session", of: (sym, live, last) => num(last) ?? (isOpen ? null : num(live)), quote: () => null };
}
/** "Top gainers today", "Top gainers, last session". */
export const ofDay = (text, word) => (word === "today" ? `${text} today` : `${text}, ${word}`);
