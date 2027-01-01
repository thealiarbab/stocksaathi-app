// =============================================================================
// THE MORNING OF A SPLIT OR BONUS: a number of shares and a price only belong
// together when both are from the same side of the event.
//
// From 09:13 on the day of the event until its first trade the price is the
// last close divided by the factor, as the exchange's adjusted base price is.
// The server sends it like that and says so (sizeDay: the day whose share size
// the price is in, handlers/_prev_close.py). A price this page already had is
// divided here. One whose size nobody can tell is not used; only then, with no
// close known at all, the pages say that the price is on its way.
//
// The server changes the holdings at 09:14, and a page left open keeps the old
// number of shares until it reads them again. Until then the price is counted
// back to the old share, so the worth stays the same on both sides:
// 10 at 1,000.00 and 50 at 200.00.
//
// Tests: scripts/test-split-day.mjs, scripts/test-split-day-page.py.
// =============================================================================
import { GIVEN_BEFORE, SHARE_EVENTS, TURN_MS, adjustBars, missingPart, sharesSince } from "./shareEvents.js";
import { serverNow } from "./serverTime.js";

export const PRICE_ON_ITS_WAY = "Price on its way";

const DAY = 86400000;
const at = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+05:30`);
const istDay = (ms) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);
const realNow = () => +serverNow();
const isNav = (q) => q?.source === "mf-static";
const isReal = (q) => !!q && q.source !== "synthetic" && q.pricePaise > 0;
const timeOf = (q) => Number(q.ts) || Date.parse(q.ts);
const opens = (day) => at(day, "09:15");
// The holdings change at 09:14; a minute earlier for clocks that differ.
const turnOf = (day) => opens(day) - TURN_MS;
// Whole paise, as the server and the database round.
const paise = (v) => Math.floor(v + 0.5 + 1e-9);

/** Is this number of shares from after the event? readAt: when the holdings were
 *  read from the server. updatedAt: when the server last changed this one. */
function sharesAfter(symbol, day, h, readAt, now) {
  const turn = turnOf(day);
  if (now < turn) return false;
  // Got it on the old day, before the exchange moved it: the server does not change his
  // shares again. Who sold all and bought anew since gets it today, like everybody else.
  if (h?.firstBoughtAt > 0 && (GIVEN_BEFORE[symbol]?.[day] || []).some((old) => h.firstBoughtAt < opens(old))) return true;
  if (h?.updatedAt >= turn) return true;      // changed or traded since, even if the page asked before
  if ((readAt ?? now) < turn) return false;
  // The change can come a little late, or be waiting for a person to look at it.
  return !(istDay(now) === day && h?.updatedAt > 0 && h.updatedAt < turn);
}

/** Is this price from after the event? null: nobody can tell. After the turn an
 *  old price arrives in the old size from one source and in the new from another. */
function priceAfter(day, q) {
  if (q.sizeDay) return q.sizeDay >= day;
  const ts = timeOf(q), got = q.gotAt ?? ts;
  if (ts >= opens(day)) return true;
  if (ts < at(day, "09:00") && got < turnOf(day)) return false;
  return istDay(got) > day ? true : null;      // no trade since: the sources have it right by the next day
}

function times(q, f) {
  // A NAV has four decimals, so two of a paisa.
  const cut = (v) => (!(v > 0) ? v : isNav(q) ? Math.round(v * f * 100) / 100 : paise(v * f));
  return { ...q, pricePaise: cut(q.pricePaise), prevClosePaise: cut(q.prevClosePaise), high: cut(q.high), low: cut(q.low), volume: q.volume > 0 ? Math.round(q.volume / f) : q.volume };
}

/** The quote in the share size of now. The same object when nothing changes,
 *  null when its size cannot be told. */
export function quoteNow(symbol, q, now = realNow(), events = SHARE_EVENTS) {
  if (!events[symbol] || !isReal(q)) return q;
  let f = 1, size = "", old = false;
  for (const [day, factor] of events[symbol]) {
    if (now < at(day, "09:00")) continue;
    const is = priceAfter(day, q), want = now >= turnOf(day);
    if (is === null) return null;
    if (want) size = day;
    if (is === want) continue;
    if (want) { f /= factor; old = true; } else f *= factor;
  }
  if (f === 1) return q;
  const out = { ...times(q, f), sizeDay: size || "0" };
  // The day of the event has not moved before its first trade. The move of a fund
  // belongs to the day of its NAV and stays.
  return old && !isNav(q) ? { ...out, prevClosePaise: out.pricePaise, changePct: 0 } : out;
}

/** The NAV of a row of the fund list in units of now, and the day whose size that
 *  is ("" for a fund without an event). An ETF in the fund list has unit splits:
 *  until the evening of the day its newest NAV is of the old unit. */
export function navToday(row, now = realNow(), events = SHARE_EVENTS) {
  if (!events[row.symbol] || !(row.nav > 0) || !row.nav_date) return { nav: row.nav, sizeDay: "" };
  const day = String(row.nav_date).slice(0, 10), f = sharesSince(row.symbol, at(day, "12:00"), now, events);
  return { nav: f === 1 ? row.nav : Math.round(row.nav / f * 10000) / 10000, sizeDay: f === 1 ? day : istDay(now) };
}

/** The NAV before that of navDate out of a fund's history ([{ t, c }]), in the size
 *  of sizeDay. The history can end a day before the list or be a day ahead of it.
 *  null: none in the ten days before, an old copy or a fund that is hardly ever priced. */
export function navBefore(symbol, ohlc, navDate, sizeDay = "", events = SHARE_EVENTS) {
  const day = Date.parse(navDate), bars = events[symbol] ? adjustBars(symbol, ohlc, events) : ohlc;
  const prev = (bars || []).filter((k) => k.t < day).pop();
  if (!prev || !(prev.c > 0) || day - prev.t > 10 * DAY) return null;
  const last = events[symbol] && sizeDay ? istDay(bars[bars.length - 1].t) : sizeDay;
  return (events[symbol] || []).reduce((c, [d, f]) => (d > last && d <= sizeDay ? c / f : d <= last && d > sizeDay ? c * f : c), prev.c);
}

/** All quotes of a page's own copy in the size of now. Same object when none changes. */
export function quotesNow(quotes, now = realNow(), events = SHARE_EVENTS) {
  let out = quotes;
  for (const symbol of Object.keys(events)) {
    const q = quotes?.[symbol];
    const next = q && quoteNow(symbol, q, now, events);
    if (next && next !== q) out = { ...out, [symbol]: next };
  }
  return out;
}

/** A new answer beside the price this page already has. One whose size nobody can
 *  tell, or one from before the event after a trade of the day, does not replace it. */
export function betterQuote(symbol, q, was, now = realNow(), events = SHARE_EVENTS) {
  if (!events[symbol] || !isReal(q)) return q;
  const next = quoteNow(symbol, q, now, events), kept = isReal(was) ? quoteNow(symbol, was, now, events) : null;
  if (!next) return kept || q;
  const traded = kept && events[symbol].some(([day]) => now >= turnOf(day) && timeOf(next) < opens(day) && timeOf(kept) >= opens(day));
  return traded ? kept : next;
}

/** How many shares of now one share on this page is: 1, or the factor of an
 *  event the page has not read the new number of shares for yet. */
export function sharesBehindBy(state, symbol, now = realNow(), events = SHARE_EVENTS) {
  let f = 1;
  for (const [day, factor] of events[symbol] || [])
    if (now >= turnOf(day) && !sharesAfter(symbol, day, state.holdings?.[symbol], state.holdingsAt, now)) f *= factor;
  return f;
}

/** What this page has of a share, in the size of now: what a trade is added to. */
export function heldToday(state, symbol, now = realNow(), events = SHARE_EVENTS) {
  const h = state.holdings?.[symbol], f = h ? sharesBehindBy(state, symbol, now, events) : 1;
  return f === 1 ? h : { ...h, qty: h.qty * f, avgCostPaise: Math.round(h.avgCostPaise / f) };
}

/** The quotes that may be used with what the student holds of `symbol`, each in
 *  the size of the shares this page has. */
export function fitting(state, symbol, quotes, now = realNow(), events = SHARE_EVENTS) {
  if (!events[symbol]) return quotes;
  const f = sharesBehindBy(state, symbol, now, events);
  return quotes.map((q) => {
    const next = isReal(q) ? quoteNow(symbol, q, now, events) : q;
    return next && f !== 1 && isReal(next) ? { ...times(next, f), sizeDay: "0" } : next;
  }).filter((q, i) => q || !isReal(quotes[i]));
}

/** Held, and there is no close at all that its value can be told from. */
export function priceOnWay(state, symbol, quotes, now = realNow(), events = SHARE_EVENTS) {
  if (!events[symbol] || !(Number(state.holdings?.[symbol]?.qty) > 0)) return false;
  const real = quotes.filter(isReal);
  if (fitting(state, symbol, real, now, events).length) return false;
  // Nothing asked for yet is loading, as on every other day.
  return real.length > 0 || (quotes.some(Boolean) && events[symbol].some(([day]) => istDay(now) === day && now >= turnOf(day)));
}

/** The held shares whose number on this page is from before an event that has happened. */
export function sharesBehind(state, now = realNow(), events = SHARE_EVENTS) {
  return Object.entries(state.holdings || {}).filter(([symbol, h]) => Number(h.qty) > 0
    && sharesBehindBy(state, symbol, now, events) !== 1).map(([symbol]) => symbol);
}
export const sharesToReadAgain = (state, now, events) => sharesBehind(state, now, events).length > 0;

/** Past prices up to an event, in the size of now. q: the newest quote, which has
 *  the close they end on. Partly divided ones are shareEvents.js' adjustBars' work. */
const sized = new WeakMap();
export function barsNow(symbol, bars, q, now = realNow(), events = SHARE_EVENTS) {
  if (!events[symbol] || !bars?.length) return bars;
  const last = bars[bars.length - 1], quote = isReal(q) ? quoteNow(symbol, q, now, events) : null;
  let p = 1;
  for (const [day, factor] of events[symbol]) {
    if (now < turnOf(day) || now > opens(day) + 14 * DAY || !quote) continue;
    const traded = timeOf(quote) >= opens(day);
    if (traded && last.t >= opens(day)) continue;
    const close = traded ? quote.prevClosePaise : quote.pricePaise;
    if (!(close > 0)) continue;
    const step = last.c / p / close, part = missingPart(step, factor);
    if (part && Math.abs(Math.log(step / part)) < Math.abs(Math.log(step))) p *= part;
  }
  if (p === 1) return bars;
  const had = sized.get(bars);
  if (had?.p === p) return had.out;
  const cut = (v) => (typeof v !== "number" ? v : isNav(quote) ? Math.round(v / p * 100) / 100 : paise(v / p));
  const out = bars.map((k) => ({ ...k, o: cut(k.o), h: cut(k.h), l: cut(k.l), c: cut(k.c), v: typeof k.v === "number" ? k.v * p : k.v }));
  sized.set(bars, { p, out });
  return out;
}

/** The figures for one share that a source sends (52 weeks, averages, profit per
 *  share) in the size of the price: it can be days late with them after an event.
 *  f: as /api/fundamentals has it, in rupees. The same object when nothing changes. */
export function perShareNow(symbol, f, pricePaise, now = realNow(), events = SHARE_EVENTS) {
  const price = pricePaise / 100;
  if (!f || !events[symbol] || !(price > 0)) return f;
  let out = f;
  for (const [day, factor] of events[symbol]) {
    if (now < turnOf(day) || now > opens(day) + 14 * DAY) continue;
    const off = (by) => Math.max(Math.log(out.fifty_two_week_low / by / price), Math.log(price * by / out.fifty_two_week_high), 0);
    const near = (v, by) => Math.abs(Math.log(v / by / price));
    const cut = (key) => { if (out[key] > 0) out = { ...out, [key]: Math.round(out[key] / factor * 100) / 100 }; };
    // Both fit: on the day itself the figures are from the night before.
    if (off(factor) < off(1) || (off(factor) === off(1) && istDay(now) === day))
      ["fifty_two_week_low", "fifty_two_week_high", "fifty_day_average", "two_hundred_day_average"].forEach(cut);
    const profit = out.eps * out.pe_ratio;      // P/E times the profit of a share is its price
    if (profit > 0 && near(profit, factor) < near(profit, 1)) cut("eps");
  }
  return out;
}

/** Can the past prices of this share end before an event that has happened? */
export const barsMayBeOld = (symbol, bars, now = realNow(), events = SHARE_EVENTS) => !!bars?.length && (events[symbol] || []).some(([day]) =>
  now >= turnOf(day) && now < opens(day) + 14 * DAY && (istDay(now) === day || bars[bars.length - 1].t < opens(day)));

/** Why an order for this share cannot go in this moment, or "". At 09:14 the server
 *  changes every waiting order to the new size: one placed in the new size before
 *  that would be changed as well. madeAt: when the student was shown the numbers. */
export function orderStop(state, symbol, q, madeAt = null, now = realNow(), events = SHARE_EVENTS) {
  for (const [day] of events[symbol] || []) {
    if (istDay(now) !== day || now < turnOf(day)) continue;
    const held = Number(state.holdings?.[symbol]?.qty) > 0;
    if (now < opens(day) && (!q?.splitDone || (held && !sharesAfter(symbol, day, state.holdings[symbol], state.holdingsAt, now))))
      return `The number of shares of ${symbol} is changing right now. Try again in a minute.`;
    if (madeAt != null && madeAt < turnOf(day)) return `${symbol} had a split or bonus this morning. Check the number and the price again.`;
  }
  return "";
}

/** Does the share have such an event today, from 09:13 on? */
export const splitToday = (symbol, now = realNow(), events = SHARE_EVENTS) => (events[symbol] || []).some(([day]) => istDay(now) === day && now >= turnOf(day));

/** For under the words "Price on its way". */
export const onWayWords = (names) => `${names.join(", ")}: the number of shares has changed. Your total comes with ${names.length === 1 ? "its" : "their"} first new price.`;
