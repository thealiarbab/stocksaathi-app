// Share splits and bonus issues the price source has not worked into its
// history yet. Yahoo adjusts most of them by itself within a day; it misses a
// split and a bonus on one date (Bosch, 23 Dec 2026: 5 for the split, not the
// 4 for the bonus) and it is late on small companies. Without this the chart
// draws a crash that never happened.
//
// [ex-date, shares after for each share before], from NSE corporate actions.
// The holdings side is public.share_events in the database.
export const SHARE_EVENTS = {
  BOSCHLTD: [["2026-12-23", 20]],
  SBCL: [["2026-12-24", 3]],
};

const DAY = 86400000;
const istDay = (ms) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);

// The part of the event still missing: the whole-number divisor of the factor
// (or the factor itself) that explains the step. null when none does, so a
// real fall, or a history that is already right, is left alone.
function missingPart(step, factor) {
  const parts = [factor];
  for (let d = 2; d < factor; d++) if (Number.isInteger(factor) && factor % d === 0) parts.push(d);
  let best = null;
  for (const p of parts) {
    const off = Math.abs(Math.log(step / p));
    if (off < 0.22 && (!best || off < best.off)) best = { p, off };
  }
  return best && best.p;
}

/** Bars [{t,o,h,l,c,v}] with the prices before a known event brought down to
 *  the new share size. Returns the same array when there is nothing to do. */
export function adjustBars(symbol, bars, events = SHARE_EVENTS) {
  const list = events[symbol];
  if (!list || !Array.isArray(bars) || bars.length < 2) return bars;
  let out = bars;
  for (const [day, factor] of list) {
    const ex = Date.parse(day + "T09:15:00+05:30");
    let at = -1, step = 1.4;
    for (let i = 1; i < out.length; i++) {
      // Yahoo sometimes adjusts only the last few days, so the step can sit
      // up to two weeks before the event.
      if (out[i].t < ex - 14 * DAY || out[i].t > ex + 5 * DAY) continue;
      const r = out[i - 1].c / out[i].c;
      if (r > step) { step = r; at = i; }
    }
    if (at < 0) continue;
    const p = missingPart(step, factor);
    if (!p) continue;
    const cut = (x) => (typeof x === "number" ? Math.round(x / p) : x);
    out = out.map((k, i) => i >= at ? k
      : { ...k, o: cut(k.o), h: cut(k.h), l: cut(k.l), c: cut(k.c), v: typeof k.v === "number" ? k.v * p : k.v });
  }
  return out;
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
