// =============================================================================
// VALUE LINE: the saved totals of a portfolio, made ready to draw (new look).
//
// The totals are saved once each trading day at 16:00 and after every trade.
// Placed by the clock, every weekend is a long slanted piece and three trades
// in one afternoon are a spike. So: one point per day once there are enough
// days, and days stand side by side as on a share's chart. A real gap (weeks
// without a saved total) still takes more room than a night does.
//
// Pure. scripts/test-value-line.mjs runs it in Node.
// =============================================================================
const DAY = 86_400_000;
const istDay = (ms) => Math.floor((ms + 19_800_000) / DAY);

/** The last total of each day, once there are `min` days. The first point stays. */
export function dailyPoints(pts, min = 8) {
  const days = new Set(pts.map((p) => istDay(p.t)));
  if (days.size < min) return pts.slice();
  return pts.filter((p, i) => i === 0 || i === pts.length - 1 || istDay(pts[i + 1].t) !== istDay(p.t));
}

/** Where each point stands, 0 (left) to 1 (right). span: { fromMs, toMs } places them by the clock (1D).
 *  even: side by side, one place each (a share's bars, which leave out nights and holidays). */
export function placePoints(pts, span = null, even = false) {
  if (!pts.length) return [];
  if (span && span.toMs > span.fromMs) return pts.map((p) => Math.max(0, Math.min(1, (p.t - span.fromMs) / (span.toMs - span.fromMs))));
  if (pts.length === 1) return [1];
  if (even) return pts.map((_, i) => i / (pts.length - 1));
  const at = [0];
  for (let i = 1; i < pts.length; i++) {
    const gap = (pts[i].t - pts[i - 1].t) / DAY;
    at.push(at[i - 1] + (gap <= 4 ? 1 : Math.min(8, gap / 1.4)));
  }
  return at.map((v) => v / at[at.length - 1]);
}

/**
 * The band the line is drawn in. Never thinner than a small share of the total,
 * so a move of a few rupees does not fill the chart like a crash.
 */
export function valueBand(values, { day = false } = {}) {
  let lo = Math.min(...values), hi = Math.max(...values);
  const least = Math.max(Math.abs(values[values.length - 1]) * (day ? 0.002 : 0.01), day ? 2000 : 10000);
  if (hi - lo < least) { const mid = (hi + lo) / 2; lo = mid - least / 2; hi = mid + least / 2; }
  const pad = (hi - lo) * 0.05;
  return { lo: lo - pad, hi: hi + pad };
}

/** The band for a share: its own lowest and highest, and 3% of room. */
export function priceBand(values, share = 0.03) {
  const lo = Math.min(...values), hi = Math.max(...values), pad = (hi - lo) * share || Math.max(1, Math.abs(hi) * 0.002);
  return { lo: lo - pad, hi: hi + pad };
}

/** First, highest, lowest and last point of a range. */
export function rangeFacts(pts) {
  let hi = pts[0], lo = pts[0];
  for (const p of pts) { if (p.v > hi.v) hi = p; if (p.v < lo.v) lo = p; }
  return { first: pts[0], hi, lo, last: pts[pts.length - 1] };
}
