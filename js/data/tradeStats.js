// =============================================================================
// TRADE STATS — one walk over the ledger that every win/loss number reads.
//
// The report card, the coach dossier, the trade-history tool and the
// disposition detector each had their own maths, and they disagreed:
//   - the report card counted EVERY SELL as a win or loss, so selling one
//     position in three parts was three wins;
//   - "average hold days" ran from the FIRST EVER buy of a symbol, never reset
//     when a position was closed and reopened;
//   - the disposition check called a sell a "winner" when the price had risen
//     AFTER the sale (current price vs sell price), not when the sale beat the
//     user's cost.
// Now: a running average cost per symbol (the same rounding the dossier and
// get_trade_history always used, so realised P&L is unchanged), and ROUND
// TRIPS: a position opens when its quantity goes from 0 to above 0 and closes
// when it returns to 0. A closed round trip is a win if its realised P&L is
// above zero, a loss if below.
//
// A round trip within 0.2% of what it cost is EVEN, neither a win nor a loss:
// selling at the price you paid is not a win, and a few paise of rounding
// must not decide the win rate (19 Oct). Relative only: ₹1 on a ₹10 share is
// a real 10% loss.
//
// Money in vs profit (capitalPaise / returnSummary): "since start" used to be
// value minus starting cash, so cash that did not come from a trade counted
// as profit. A user who received ₹2 lakh from two other accounts (transfers,
// since removed) showed +200%. Now profit = booked + on paper, from trades
// alone, and the return is that over the money actually put in: starting
// cash plus anything that arrived outside a trade.
//
// A split or a bonus between a buy and a sale: the trade before it is counted
// in the new share size (1 Bosch bought before 23 Dec 2026 is 20 after it), so
// the sale is not booked as a loss of the old price. What is reported about a
// sale stays in the size it was sold in.
//
// Dividends (js/data/dividends.js) came from the shares: they are profit, and the
// cash they brought is not money put in.
//
// Pure: takes transactions ({ts, symbol, side, qty, pricePaise, valuePaise,
// id}), returns numbers. scripts/test-coach-guards.mjs loads it in Node.
// =============================================================================

import { sharesSince } from "./shareEvents.js";

const DAY_MS = 86_400_000;
// The database keeps six decimals of a share. What is left below that is only
// rounding: 13.333333 sold out of 10 that a bonus made 13.3333333333. Holdings
// that got their bonus before the ratio was exact were a little short.
const EPS = 1e-6, EPS_SPLIT = 1e-4;
const none = (b) => b.qty <= (b.split ? EPS_SPLIT : EPS);

export function computeTradeStats(transactions = []) {
  const book = {};          // symbol -> { qty, avg, open: roundTrip|null }
  const sells = [];         // per SELL: { id, ts, symbol, qty, pricePaise, avgCostPaise, plPaise, winner }
  const roundTrips = [];    // closed: { symbol, openTs, closeTs, plPaise, holdDays }
  let realisedPaise = 0;
  let buyPaise = 0, sellPaise = 0;

  const oldestFirst = transactions.slice().sort((a, b) => a.ts - b.ts);
  for (const t of oldestFirst) {
    const f = sharesSince(t.symbol, t.ts);
    const qty = (Number(t.qty) || 0) * f;
    if (!t.symbol || qty <= 0) continue;
    // A fund's price is kept in whole paise, what it came to is exact.
    const fund = String(t.symbol).startsWith("MF_"), whole = fund ? (n) => n : Math.round;
    const px = fund && Number(t.valuePaise) > 0 ? Number(t.valuePaise) / qty : (Number(t.pricePaise) || 0) / f;
    const value = Number.isFinite(Number(t.valuePaise)) ? Number(t.valuePaise) : Math.round(qty * px);
    if (t.side === "BUY") buyPaise += value; else if (t.side === "SELL") sellPaise += value;
    const b = book[t.symbol] || (book[t.symbol] = { qty: 0, avg: 0, open: null, split: false });
    if (f !== 1) b.split = true;
    if (t.side === "BUY") {
      if (none(b)) b.open = { symbol: t.symbol, openTs: t.ts, plPaise: 0, costPaise: 0 };
      if (b.open) b.open.costPaise += Math.round(px * qty);
      const newQty = b.qty + qty;
      b.avg = newQty > 0 ? whole((b.avg * b.qty + px * qty) / newQty) : px;
      b.qty = newQty;
    } else if (t.side === "SELL") {
      if (none(b)) continue;          // nothing on the book to close
      const closing = Math.min(qty, b.qty);
      const pl = Math.round((px - b.avg) * closing);
      realisedPaise += pl;
      sells.push({ id: t.id, ts: t.ts, symbol: t.symbol, qty: closing / f, pricePaise: px * f, avgCostPaise: f === 1 ? b.avg : Math.round(b.avg * f), plPaise: pl, winner: pl > 0 });
      if (b.open) b.open.plPaise += pl;
      b.qty = b.qty - closing;
      if (none(b)) {
        b.qty = 0;
        if (b.open) {
          roundTrips.push({ ...b.open, closeTs: t.ts, holdDays: (t.ts - b.open.openTs) / DAY_MS });
          b.open = null;
        }
      }
    }
  }

  const even = (r) => Math.abs(r.plPaise) <= Math.max(1, (r.costPaise || 0) * 0.002);
  for (const r of roundTrips) r.result = even(r) ? "even" : r.plPaise > 0 ? "win" : "loss";
  const wins = roundTrips.filter((r) => r.result === "win");
  const losses = roundTrips.filter((r) => r.result === "loss");
  return {
    realisedPaise,
    buyPaise,
    sellPaise,
    evens: roundTrips.length - wins.length - losses.length,
    sells,
    roundTrips,
    wins: wins.length,
    losses: losses.length,
    winRate: wins.length + losses.length ? wins.length / (wins.length + losses.length) : 0,
    biggestWinPaise: wins.reduce((m, r) => Math.max(m, r.plPaise), 0),
    biggestLossPaise: losses.reduce((m, r) => Math.max(m, -r.plPaise), 0),
    avgHoldDays: roundTrips.length ? roundTrips.reduce((s, r) => s + r.holdDays, 0) / roundTrips.length : 0,
    // Open positions as the ledger sees them (avg cost per symbol).
    openPositions: Object.fromEntries(Object.entries(book).filter(([, b]) => !none(b)).map(([s, b]) => [s, { qty: b.qty, avgCostPaise: b.avg }])),
  };
}

/**
 * The average a fund was bought at, with the decimals its price has. The
 * database keeps it in whole paise: 10,000.00 put in at a NAV of 11.2349 would
 * stand at a profit of 4.36 at once. Only the rounding is made good: when the
 * trades do not give the units held, the average stays as it was sent.
 */
export function withExactFundAverages(holdings, transactions) {
  const funds = Object.keys(holdings || {}).filter((s) => s.startsWith("MF_"));
  if (!funds.length) return holdings;
  const own = computeTradeStats((transactions || []).filter((t) => holdings[t.symbol] && String(t.symbol).startsWith("MF_"))).openPositions;
  const out = { ...holdings };
  for (const s of funds) {
    const h = holdings[s], b = own[s];
    if (b && Math.abs(b.qty - h.qty) < 1e-6 && Math.abs(b.avgCostPaise - h.avgCostPaise) <= 2) out[s] = { ...h, avgCostPaise: Math.round(b.avgCostPaise * 100) / 100 };
  }
  return out;
}

/**
 * A fund's trade with the price its units really had. price_paise is that price in
 * whole paise, what it came to is exact: 10,000.00 for 890.0835 units is 11.2349, not
 * 11.23. Compared with today's NAV the rounded one is a gain of 4.36 nobody made.
 * A share's trade comes back as it is.
 */
export function exactFundTrade(t) {
  const px = Number(t?.pricePaise), own = Number(t?.valuePaise) / Number(t?.qty);
  if (!String(t?.symbol).startsWith("MF_") || !(px > 0) || !(own > 0)) return t;
  // A few units for a few rupees say less than the price does: never past its rounding.
  return { ...t, pricePaise: Math.round(Math.min(Math.max(own, px - 0.5), px + 0.5) * 100) / 100 };
}

/**
 * The money put in: starting cash plus any cash that arrived outside a trade.
 * Cash now = put in − bought + sold − reserved for pending buys, so
 * put in = cash + reserved + bought − sold − dividends paid. Without a ledger it
 * falls back to the starting cash.
 */
export function capitalPaise({ cashPaise = 0, reservedPaise = 0, startingCashPaise = 0, stats = null, dividendPaise = 0 }) {
  if (!stats || !(stats.buyPaise || stats.sellPaise)) return Math.max(startingCashPaise, cashPaise + reservedPaise - dividendPaise);
  const c = cashPaise + reservedPaise + stats.buyPaise - stats.sellPaise - dividendPaise;
  return c > 0 ? c : startingCashPaise;
}

/**
 * Profit and return since the start. `paperPaise` is the on-paper P&L of what
 * is held (real prices only; a holding with no price counts at cost, so 0),
 * `dividendPaise` the dividends paid so far. `tradePlPaise` is the profit without
 * them, for a comparison with an index that has none in it either.
 */
export function returnSummary({ cashPaise = 0, reservedPaise = 0, startingCashPaise = 0, stats, paperPaise = 0, dividendPaise = 0 }) {
  const capital = capitalPaise({ cashPaise, reservedPaise, startingCashPaise, stats, dividendPaise });
  const trade = (stats?.realisedPaise || 0) + paperPaise, pl = trade + dividendPaise;
  return { capitalPaise: capital, plPaise: pl, tradePlPaise: trade, dividendPaise, pct: capital > 0 ? pl / capital : 0, outsidePaise: capital - startingCashPaise };
}
