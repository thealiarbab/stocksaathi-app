// =============================================================================
// DAY VALUE — what the whole portfolio was worth through the last session.
//
// The saved totals (portfolio_history) are one per trade and one a day, so the
// 1D chart was two or three points joined by a straight line. This works the
// day out from real prices: every share's own 5-minute prices, the cash, and
// today's buys and sells from the moment they happened.
//
// It walks BACK from now: a trade after a point in time is taken out again, so
// its shares are not there yet and its money still is.
//
// Never an invented price. A share that moved in the session but has no prices
// from inside the day makes the whole line impossible: null, and the page
// draws the saved totals as before. A share that did not trade keeps its last
// price, and so does a fund, which has one price a day.
//
// Pure. scripts/test-day-value.mjs runs it in Node.
// =============================================================================

const STEP_MS = 5 * 60_000;
const istDay = (ms) => new Date(ms + 19_800_000).toISOString().slice(0, 10);
const at = (day, hm) => Date.parse(`${day}T${hm}:00+05:30`);

/**
 * @param nowValuePaise the total the page shows
 * @param items  every share or fund held, and every one traded in the session:
 *   { sym, qty (held now, 0 when all sold), pxPaise (now), prevPaise (close of
 *     the session before, null when not known), fund, quoteTs, bars [{t, c}] }
 * @param trades { sym, side, qty, pricePaise, valuePaise, ts }
 * @param dividends { paise, ts } that came into the cash: one of this session is not
 *   there before its moment, as with a trade
 * @returns { pts: [{t, v}], fromMs, toMs } with the first point at the close of
 *   the session before, or null
 */
export function dayValueLine({ nowValuePaise, items = [], trades = [], dividends = [], now = Date.now() }) {
  if (!Number.isFinite(nowValuePaise)) return null;
  let last = 0;
  for (const it of items) if (!it.fund) for (const b of it.bars || []) if (b.t > last && b.t <= now) last = b.t;
  if (!last) return null;
  const day = istDay(last);
  let fromMs = at(day, "09:15"), toMs = at(day, "15:30");

  const book = [];
  for (const it of items) {
    const mine = trades.filter((t) => t.sym === it.sym);
    if (it.fund) {
      const px = it.pxPaise > 0 ? it.pxPaise : mine[mine.length - 1]?.pricePaise;
      if (!(px > 0)) return null;
      book.push({ it, bars: [], prev: px, mine });
      continue;
    }
    const bars = (it.bars || []).filter((b) => istDay(b.t) === day && b.c > 0).sort((a, b) => a.t - b.t);
    let prev = it.prevPaise;
    if (!bars.length) {
      const old = Number.isFinite(it.quoteTs) && istDay(it.quoteTs) < day;   // last traded on an earlier day
      if (!(it.pxPaise > 0) || !(old || Math.abs(it.pxPaise - prev) < 1)) return null;
      prev = it.pxPaise;
    }
    if (!(prev > 0)) return null;
    book.push({ it, bars, prev, mine });
  }
  // An evening session (Diwali) is not inside the usual hours.
  const first = Math.min(...book.flatMap(({ bars }) => bars.length ? [bars[0].t] : []));
  if (first >= toMs || last < fromMs) { fromMs = first; toMs = last + STEP_MS; }

  // Cash and what was set aside for orders, as one: queueing an order moves
  // money between the two and changes nothing here.
  const cashNow = nowValuePaise - book.reduce((n, { it }) => n + (it.qty > 0 ? it.qty * it.pxPaise : 0), 0);
  const came = dividends.filter((d) => d.ts > fromMs && d.ts <= Math.min(now, toMs));
  const valueAt = (t, priceOf) => {
    let v = cashNow;
    for (const d of came) if (d.ts > t) v -= d.paise;
    for (const b of book) {
      let qty = b.it.qty || 0;
      for (const x of b.mine) {
        if (x.ts <= t) continue;
        const paid = Number.isFinite(x.valuePaise) ? x.valuePaise : x.qty * x.pricePaise;
        if (x.side === "BUY") { qty -= x.qty; v += paid; } else { qty += x.qty; v -= paid; }
      }
      if (Math.abs(qty) > 1e-9) v += qty * priceOf(b);
    }
    return Math.round(v);
  };
  const priceAt = (t) => ({ bars, prev }) => {
    let p = prev;
    for (const b of bars) { if (b.t + STEP_MS > t) break; p = b.c; }   // a bar's close is known when the bar is over
    return p;
  };

  const end = Math.min(now, toMs);
  const pts = [{ t: fromMs, v: valueAt(fromMs - 1, (b) => b.prev) }];
  for (let t = fromMs + STEP_MS; t < end; t += STEP_MS) pts.push({ t, v: valueAt(t, priceAt(t)) });
  // The line ends on the number the page shows.
  pts.push({ t: Math.max(end, fromMs + 1), v: Math.round(nowValuePaise) });
  return { pts, fromMs, toMs };
}
