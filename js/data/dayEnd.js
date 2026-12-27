// =============================================================================
// THE LAST MINUTES OF THE DAY: one more load of the day's prices after the
// close, for a chart whose prices are from before it.
//
// While the market is open the charts ask again by themselves. A page that was
// in the background from 14:00 to the evening missed that, and one that stayed
// open got its last answer half a minute early: the last stretch of the line
// was drawn straight to the closing price.
//
// The load comes five to fifteen minutes after the close, at a moment every
// browser picks for itself, so that they do not all ask in the same second. A
// page that is looked at again later than that asks at once. When it worked it
// is not asked again; when it failed, two more times.
//
// Who uses it: pages/stockDetail.js, pages/stock/fullChart.js,
// data/portfolioDay.js, pages/chat/empty2.js. Test: scripts/test-day-end.mjs.
// =============================================================================
import { lastCloseMs } from "./prices.js";
import { serverNow } from "./serverTime.js";

const MIN = 60_000;
const FIRST = 5 * MIN;          // the last bars are in by then
const LATE = 20 * MIN;          // and here at the latest, from a source that runs behind
const SPREAD = 10 * MIN;
const PAUSE = [0, 1 * MIN, 5 * MIN];   // before the 1st, 2nd and 3rd try
const mine = Math.random() * SPREAD;
const istDay = (ms) => new Date(ms + 19_800_000).toISOString().slice(0, 10);

/** The time an answer is asked for, by the server's clock. */
export const askTime = () => +serverNow();

/** What a chart remembers of an answer of getHistory(). null: not the prices of a day. */
export const seenOf = (h) => (h?.gotAt > 0 && h.ohlc?.length ? { gotAt: h.gotAt, lastT: h.ohlc[h.ohlc.length - 1].t } : null);

/** Were these prices asked for too early to hold the end of the last session, and is it time to ask again? */
export function endMissing(seen, now = +serverNow(), { close = lastCloseMs(now), spread = mine } = {}) {
  if (!seen || !close || seen.gotAt >= close + LATE) return false;
  if (seen.gotAt < close + FIRST) return now >= close + FIRST + spread;
  // Asked after the close. A quiet share, or a source that runs behind: once more.
  return seen.lastT < close - 10 * MIN && now >= close + LATE + spread;
}

const tries = new Map();
/** true: ask now, and this counts as a try. `key`: the chart and the share. */
export function endTurn(key, seen, now = +serverNow(), opts = {}) {
  const close = opts.close ?? lastCloseMs(now);
  if (!endMissing(seen, now, { ...opts, close })) return false;
  // An answer that came starts the count again.
  let t = tries.get(key);
  if (!t || t.close !== close || t.gotAt !== seen.gotAt) t = { close, gotAt: seen.gotAt, n: 0, at: 0 };
  if (t.n >= PAUSE.length || now - t.at < PAUSE[t.n]) return false;
  tries.set(key, { ...t, n: t.n + 1, at: now });
  return true;
}

/** Take the new answer? Not the daily closes that stand in when a load fails, and not an older day. */
export const endCame = (h, seen) => {
  const got = h?.source === "yahoo" ? seenOf(h) : null;
  return !!got && got.gotAt > seen.gotAt && istDay(got.lastT) >= istDay(seen.lastT);
};

/** On a later day than the session, "1d" can come back empty: then five days hold it. */
export const endRange = (now = +serverNow()) => (istDay(lastCloseMs(now) || now) === istDay(now) ? "1d" : "5d");
/** The bars of the newest day only. */
export const newestDay = (bars) => { const day = bars.length ? istDay(bars[bars.length - 1].t) : ""; return bars.filter((b) => istDay(b.t) === day); };
