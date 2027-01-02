// Share splits and bonus issues, for the charts and for the profit on past
// trades. Yahoo works most of them into its history by itself within a day; it
// misses a split and a bonus on one date (Bosch, 23 Dec 2026: 5 for the split, not the
// 4 for the bonus) and it is late on small companies. Without this the chart
// draws a crash that never happened.
//
// [ex-date, shares after for each share before], from NSE corporate actions. A
// bonus of 1 for 3 is 4/3 with all its digits: 30 shares are 40 then.
// The holdings side is public.share_events in the database. The list is
// written every day by a script. An event the exchange moves or calls off goes out.
// <events> written by scripts/sync_share_events.py
export const SHARE_EVENTS = {
  "AASTHA": [["2026-09-28", 2]],
  "AHCL": [["2026-04-24", 10]],
  "AILIMITED": [["2026-08-24", 2]],
  "AISL": [["2026-10-09", 2]],
  "ANANDRATHI": [["2026-06-03", 2]],
  "ANLON": [["2026-11-02", 1.4]],
  "ARIHANTACA": [["2026-10-01", 2]],
  "AVROIND": [["2026-05-05", 10]],
  "AZADIND": [["2026-10-23", 5]],
  "BANSALWIRE": [["2026-10-16", 5]],
  "BLSE": [["2026-10-06", 2]],
  "BNAGROCHEM": [["2026-11-16", 10]],
  "BOSCHLTD": [["2026-12-23", 20]],
  "BRIGADE": [["2026-06-17", 1.3333333333333333]],
  "BUILDPRO": [["2026-10-08", 5]],
  "CHAVDA": [["2026-09-24", 2]],
  "CHOICEIN": [["2026-12-18", 2]],
  "CKKRETAIL": [["2026-12-08", 6]],
  "CONCORDBIO": [["2026-11-04", 2]],
  "CORDELIA": [["2026-08-25", 10]],
  "CUB": [["2026-06-12", 1.3333333333333333]],
  "DBEIL": [["2026-06-19", 10]],
  "DIVINEHIRA": [["2026-07-02", 3]],
  "E2E": [["2026-06-05", 10]],
  "GNRL": [["2026-11-05", 10]],
  "GOLDADD": [["2026-08-28", 10]],
  "GOLDIAM": [["2026-07-10", 1.3333333333333333]],
  "GOODLUCK": [["2026-08-21", 3]],
  "HARDWYN": [["2026-07-28", 1.4]],
  "HEALTHADD": [["2026-07-03", 10]],
  "IDEALTECHO": [["2026-09-11", 2]],
  "INDUSFINL": [["2026-12-01", 1.555556]],
  "INTERARCH": [["2026-11-30", 5]],
  "IVZINNIFTY": [["2026-07-31", 10]],
  "JLHL": [["2026-07-24", 5]],
  "JOJO": [["2026-12-11", 5]],
  "JSWDULUX": [["2026-10-22", 10]],
  "KAPSTON": [["2026-12-10", 5]],
  "KIRLPNU": [["2026-08-18", 2]],
  "KMEW": [["2026-11-06", 5]],
  "KOTYARK": [["2026-06-24", 11]],
  "KRISHANA": [["2026-07-03", 5]],
  "LEMERITE": [["2026-05-29", 5]],
  "LICI": [["2026-05-29", 2]],
  "MBAPL": [["2026-07-03", 5]],
  "MF_106929": [["2026-07-10", 10]],
  "MF_115284": [["2026-07-31", 10]],
  "MF_149403": [["2026-07-03", 10]],
  "MF_150523": [["2026-08-28", 10]],
  "MF_151737": [["2026-08-28", 10]],
  "MF_152306": [["2026-07-03", 10]],
  "MIDQ50ADD": [["2026-07-03", 10]],
  "MOLDTECH": [["2026-10-09", 2]],
  "MOLDTKPAC": [["2026-10-09", 2]],
  "MONARCH": [["2027-01-11", 5]],
  "MWL": [["2026-07-10", 10]],
  "NARMADA": [["2026-07-31", 2]],
  "OLIL": [["2026-10-15", 1.5]],
  "ORIANA": [["2026-09-18", 5]],
  "PASHUPATI": [["2026-11-13", 2.5]],
  "PGIL": [["2026-09-11", 2]],
  "POCL": [["2026-07-21", 2.5]],
  "PSRAJ": [["2026-07-24", 5]],
  "PSUBANK": [["2026-07-10", 10]],
  "SAHANA": [["2026-07-31", 1.2]],
  "SBCL": [["2026-12-24", 3]],
  "SCPL": [["2027-01-07", 2]],
  "SHETHJI": [["2026-12-14", 2]],
  "SILVERADD": [["2026-08-28", 10]],
  "SPAL": [["2026-12-10", 5]],
  "STYLAMIND": [["2027-01-08", 5]],
  "TAALTECH": [["2026-09-22", 5]],
  "TCC": [["2026-09-04", 5]],
  "TDPOWERSYS": [["2026-08-24", 2]],
  "TECHM": [["2026-11-30", 2]],
  "TEMBO": [["2026-08-05", 10]],
  "TRENT": [["2026-06-04", 1.5]],
  "USHAFIN": [["2026-12-11", 2]],
  "UTSSAV": [["2026-12-16", 2]],
  "VGL": [["2026-11-27", 2.5]],
  "VMARCIND": [["2026-07-07", 6]],
  "ZFCVINDIA": [["2026-06-24", 6]],
};
// </events>

// A split that students got and whose day the exchange moved after that:
// { symbol: { new day: [the days it stood for before] } }. Who had the share before one
// of those days has the new number already (splitDay.js).
// <given> written by scripts/sync_share_events.py
export const GIVEN_BEFORE = {
};
// </given>

const DAY = 86400000;
/** From two minutes before the open of its day an event counts (splitDay.js). */
export const TURN_MS = 2 * 60000;
const istDay = (ms) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);

/** Splits the server found this morning and the list above does not have yet, as
 *  /api/live-quote names them: { SYM: [[day, factor], ...] }. Until the list is written
 *  that evening the sums on this page need them too: 10 bought at 143.95 and sold as
 *  50 at 28.80 is no loss. One within 5 days of a known one is the same. True when
 *  there was a new one. */
export function learnEvents(found) {
  let any = false;
  for (const [symbol, rows] of Object.entries(found || {})) {
    for (const [day, factor] of Array.isArray(rows) ? rows : []) {
      const at = Date.parse(day), had = SHARE_EVENTS[symbol] || [];
      if (!(at > 0) || !(factor > 0) || factor === 1 || had.some(([d]) => Math.abs(Date.parse(d) - at) <= 5 * DAY)) continue;
      SHARE_EVENTS[symbol] = [...had, [day, factor]].sort((a, b) => (a[0] < b[0] ? -1 : 1));
      any = true;
    }
  }
  return any;
}

// The part of the event still missing: the whole-number divisor of the factor
// (or the factor itself) that explains the step best. "Nothing is missing" is
// one of the answers and the nearest wins: with a bonus of 1 for 5 a step of
// 1.00 is a close that is already divided, one of 1.18 is not. null when none
// explains it, so a real fall is left alone.
export function missingPart(step, factor) {
  const parts = [1, factor];
  for (let d = 2; d < factor; d++) if (Number.isInteger(factor) && factor % d === 0) parts.push(d);
  let best = null;
  for (const p of parts) {
    const off = Math.abs(Math.log(step / p));
    if (off < 0.22 && (!best || off < best.off)) best = { p, off };
  }
  return best && best.p !== 1 ? best.p : null;
}

// A bar of a week or a month carries the day it began on. This long it goes on; 0
// for bars of a day or less.
function lengthOf(bars) {
  const gaps = bars.slice(1).map((k, i) => k.t - bars[i].t).sort((a, b) => a - b), mid = gaps[gaps.length >> 1];
  return mid > 4 * DAY ? mid : 0;
}
// The first bar that ends on or after the day of the event.
function barOfDay(bars, day, long) {
  const from = Date.parse(day + "T00:00:00+05:30");
  return bars.findIndex((k) => (long ? k.t + long > from : k.t >= from));
}

const isIt = (step, factor) => step > 1 && Math.abs(Math.log(step / factor)) < 0.08;

// Where the history changes from the old share size to the new: the first bar
// in the new size and the step to it, or null when nothing is missing.
function stepOf(bars, day, factor) {
  const ex = Date.parse(day + "T09:15:00+05:30");
  const by = (i) => bars[i - 1].c / bars[i].c, long = lengthOf(bars);
  const newYear = (i) => istDay(bars[i].t + long - DAY).slice(0, 4) !== istDay(bars[i - 1].t + long - DAY).slice(0, 4);
  // The step of a small bonus is no bigger than a bad day. At the day itself
  // the nearer of the two wins. A week or a month falls that far more often, so
  // there the step has to be the whole bonus.
  if (factor < 2) {
    const i = barOfDay(bars, day, long);
    if (i > 0 && (long ? isIt(by(i), factor) : missingPart(by(i), factor))) return [i, by(i)];
  }
  // Yahoo often divides only the last four to nine trading days before the event (OLIL,
  // SAHANA), and once only the calendar year (TRENT: a step of 1.49 on 1 January
  // for the bonus of June). So long before the event only the whole factor counts.
  // A month can really lose a third, so in long bars only the turn of the year does.
  // A bonus of 1 for 10 is a fall of 9%: many shares have one of those in two weeks.
  let near = null, far = null;
  for (let i = 1; i < bars.length; i++) {
    const age = ex - bars[i].t;
    if (age < -5 * DAY || age > 400 * DAY) continue;
    const r = by(i);
    // A month that began before the two weeks can hold the days too.
    if (age - (factor < 2 ? 0 : long) <= 14 * DAY) { if (!near || r > near[1]) near = [i, r]; }
    else if (factor >= 1.45 && isIt(r, factor) && (!long || newYear(i)) && (!far || r > far[1])) far = [i, r];
  }
  return near && (near[1] > 1.4 || (factor >= 1.15 && isIt(near[1], factor))) ? near : far;
}

/** Bars [{t,o,h,l,c,v}] with the prices before a known event brought down to
 *  the new share size. Returns the same array when there is nothing to do. */
export function adjustBars(symbol, bars, events = SHARE_EVENTS) {
  const list = events[symbol];
  if (!list || !Array.isArray(bars) || bars.length < 2) return bars;
  let out = bars;
  for (const [day, factor] of list) {
    const [at, step] = stepOf(out, day, factor) || [];
    if (!at) continue;
    const p = missingPart(step, factor);
    if (!p) continue;
    // A NAV has two decimals of a paisa.
    const whole = symbol.startsWith("MF_") ? (n) => Math.round(n * 100) / 100 : Math.round;
    const cut = (x) => (typeof x === "number" ? whole(x / p) : x);
    out = out.map((k, i) => i >= at ? k
      : { ...k, o: cut(k.o), h: cut(k.h), l: cut(k.l), c: cut(k.c), v: typeof k.v === "number" ? k.v * p : k.v });
  }
  return out;
}

/** How many shares one share of a moment (ms) has become since. An event counts
 *  from two minutes before the market open of its day, as the prices do. */
export function sharesSince(symbol, ts, now = Date.now(), events = SHARE_EVENTS) {
  let f = 1;
  for (const [day, factor] of events[symbol] || []) {
    const ex = Date.parse(day + "T09:15:00+05:30");
    if (ts < ex && ex - TURN_MS <= now) f *= factor;
  }
  return f;
}

/** A trade counted in today's shares: 1 bought at 1,800 before a 1:2 split is
 *  2 at 900. The money stays the same. Trades without a split come back as they are. */
export function inTodaysShares(t, now = Date.now(), events = SHARE_EVENTS) {
  const f = t?.symbol ? sharesSince(t.symbol, t.ts, now, events) : 1;
  return f === 1 ? t : { ...t, qty: t.qty * f, pricePaise: t.pricePaise / f };
}

/** Yesterday's close at today's share size, on the day of the event only. */
export function adjustPrevClose(symbol, price, prevClose, now = Date.now(), events = SHARE_EVENTS) {
  const list = events[symbol];
  if (!list || !(price > 0) || !(prevClose > 0)) return prevClose;
  for (const [day, factor] of list) {
    if (day !== istDay(now)) continue;
    const p = missingPart(prevClose / price, factor);
    if (p) return prevClose / p;
  }
  return prevClose;
}
