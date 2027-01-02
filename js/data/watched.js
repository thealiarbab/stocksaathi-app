// What stands in a watchlist today. A share can change its name or leave the
// exchange while somebody watches it, and a fund can leave the fund list. The
// name in the watchlist stays the old one until the database moves it.
//
// Every list of watched shares and every count of them goes by these rows, so
// the number beside "Watchlist" is the number of rows under it.
import { canonicalSymbol, getInstrument, leftTheList } from "./universeLoader.js";
import { newName } from "./newNames.js";

/** The symbol a watched share goes by today. */
export function watchedAs(symbol) {
  const s = canonicalSymbol(symbol);
  // Still on the list, or the list is here and does not know the new name yet.
  const next = s.startsWith("MF_") || (getInstrument(s) && !getInstrument(s)._stub && !leftTheList(s)) ? null : newName(s)?.symbol;
  return !next || (leftTheList(next) && getInstrument(next)._stub) ? s : next;
}

/** One row for each share or fund: { symbol, was, inst, gone }. was: its names
 *  in the watchlist. gone: no longer on the exchange or in the fund list, which
 *  nobody knows before the list has come. */
export function watchedRows(watchlist) {
  const rows = new Map();
  for (const old of watchlist || []) {
    const symbol = watchedAs(old), row = rows.get(symbol);
    if (row) { row.was.push(old); continue; }
    const gone = leftTheList(symbol), inst = getInstrument(symbol);
    rows.set(symbol, { symbol, was: [old], gone, inst: gone && inst._stub && symbol.startsWith("MF_") ? { ...inst, name: `Fund ${symbol.slice(3)}` } : inst });
  }
  return [...rows.values()];
}

export const watchedSet = (watchlist) => new Set((watchlist || []).map(watchedAs));

/** The names to take out of the watchlist for the star of this share. */
export const watchedNames = (watchlist, symbol) => { const now = watchedAs(symbol); return (watchlist || []).filter((s) => watchedAs(s) === now); };

/** For news: every name the watched shares have or had. */
export const watchedEver = (watchlist) => [...new Set([...(watchlist || []), ...watchedSet(watchlist)])];
