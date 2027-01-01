// The day of a portfolio, from real prices: the line of the last session and
// today's move in rupees. Home (pages/portfolio.js) and Saathi's day card
// (pages/chat/day2.js) read the same numbers from here.
import { getInstrument, ensureMfUniverseLoaded } from "./universe.js";
import { endTurn, endCame, endRange, seenOf } from "./dayEnd.js";
import { getQuote, getQuoteBatch, getHistory, getMfHistory, getCachedQuotes } from "./marketData.js";
import { marketStatus } from "./prices.js";
import { dayValueLine } from "./dayValue.js";
import { navToPaise, pickPricePaise, valueHolding } from "./valuation.js";
import { isNseTradingDay, lastNseCloseMs } from "./nseCalendar.js";
import { serverNow } from "./serverTime.js";
import { sharesSince } from "./shareEvents.js";
import { barsNow, fitting, sharesBehindBy } from "./splitDay.js";

// 1D: the day worked out from every share's own prices (data/dayValue.js). The
// prices are fetched once 1D is opened, and again while the market is open.
// Until they are in, and when the day cannot be worked out, the page draws what
// it has: `shown` is the range that was on screen before the tap.
// After the close they are fetched once more when they are from before it (dayEnd.js).
export let pfDay = { key: "", bars: null, seen: {}, quotes: {}, ts: 0, busy: false, tried: false };
const PF_DAY_FRESH_MS = 2 * 60_000;

/** Shares bought or sold in the last days: 1D needs the prices of those sold as well. */
export function pfRecentTrades(state) {
  const since = Date.now() - 6 * 86400000;
  return (state.transactions || []).filter((t) => t.ts >= since && t.symbol)
    .map((t) => ({ sym: t.symbol, side: t.side, qty: Number(t.qty) || 0, pricePaise: Number(t.pricePaise), valuePaise: t.valuePaise == null ? NaN : Number(t.valuePaise), ts: Number(t.ts) }));
}
const pfIsFund = (sym) => String(sym).startsWith("MF_") || getInstrument(sym)?.kind === "MF";
export function pfDaySyms(state) {
  return [...new Set([...Object.keys(state.holdings || {}), ...pfRecentTrades(state).map((t) => t.sym)])].filter((s) => !pfIsFund(s)).sort();
}

export async function loadPfDay(state, done) {
  const syms = pfDaySyms(state), key = syms.join();
  const again = pfDay.key === key && pfDay.bars;
  if (pfDay.busy) return;
  const was = pfDay, have = was.key === key && was.tried, open = marketStatus().open;
  if (have && open && Date.now() - was.ts < PF_DAY_FRESH_MS) return;
  // After the close: only the shares whose last minutes are missing.
  const late = have && !open ? syms.filter((s) => endTurn(`day|${s}`, was.seen[s])) : null;
  if (late && !late.length) return;
  pfDay = again ? { ...was, busy: true } : { key, bars: null, seen: {}, quotes: {}, ts: 0, busy: true, tried: false };
  const bars = late ? { ...was.bars } : {}, seen = late ? { ...was.seen } : {}, left = late || syms.slice();
  let quotes = {};
  const one = async () => {
    for (let sym; (sym = left.shift());) {
      try {
        const h = late ? await getHistory(sym, endRange(), "5m", { dayEnd: true }) : await getHistory(sym, "1d", "5m", { noCache: !!again });
        if (late && !endCame(h, seen[sym])) continue;
        // Daily closes (nse_eod) are not prices from inside the day.
        if (h?.source === "yahoo") { bars[sym] = h.ohlc.map((k) => ({ t: k.t, c: k.c })); seen[sym] = seenOf(h); }
      } catch { /* no prices: dayValueLine decides */ }
    }
  };
  try {
    const [q] = await Promise.all([getQuoteBatch(syms).catch(() => ({})), one(), one(), one(), one(), one()]);
    quotes = q || {};
  } finally {
    pfDay = { key, bars, seen, quotes, ts: Date.now(), busy: false, tried: true };
    done();
  }
}

/** The day's prices of a share, in the size of the shares this page has. */
function dayBars(state, sym) {
  const bars = barsNow(sym, pfDay.bars[sym] || [], getCachedQuotes([sym])[sym] || pfDay.quotes[sym]), f = sharesBehindBy(state, sym);
  return f === 1 ? bars : bars.map((b) => ({ ...b, c: b.c * f }));
}

/** The 1D line in the shape of pfWindow, or null when it cannot be worked out. */
export function pfDayWindow(state, holdings, pfValue, allPriced) {
  if (!allPriced || !pfDay.bars || pfDay.key !== pfDaySyms(state).join()) return null;
  // A trade from before a split in the size of the shares this page has, as the prices are.
  const trades = pfRecentTrades(state).map((t) => {
    const f = sharesSince(t.sym, t.ts) / sharesBehindBy(state, t.sym);
    return f === 1 ? t : { ...t, qty: t.qty * f, pricePaise: t.pricePaise / f };
  });
  const held = new Map(holdings.map((h) => [h.sym, h]));
  const items = [...new Set([...held.keys(), ...trades.map((t) => t.sym)])].map((sym) => {
    const h = held.get(sym), q = fitting(state, sym, [pfDay.quotes[sym]])[0];
    const real = q && q.source !== "synthetic" ? q : null;
    const px = h ? h.curPx : real?.pricePaise ?? null;
    const change = h && h.dayChange != null ? h.dayChange : real?.changePct;
    return {
      sym, fund: pfIsFund(sym), qty: h ? Number(h.h.qty) : 0, pxPaise: px,
      prevPaise: real?.prevClosePaise > 0 ? real.prevClosePaise : Number.isFinite(change) && change > -1 && px > 0 ? px / (1 + change) : null,
      quoteTs: real?.ts ? Number(real.ts) || Date.parse(real.ts) : NaN,
      bars: dayBars(state, sym),
    };
  });
  const dividends = (state.dividends || []).filter((d) => d.paid).map((d) => ({ paise: d.valuePaise, ts: d.ts }));
  return dayValueLine({ nowValuePaise: pfValue, items, trades, dividends });
}

const istDay = (ms) => new Date(ms + 19_800_000).toISOString().slice(0, 10);
const dayStart = (day) => Date.parse(`${day}T00:00:00+05:30`);

/** The trading day whose prices the pages show: today from 09:15 on a trading
 *  day, else the last one. On Saturday it is Friday, on Monday at 09:00 too. */
export function sessionDay(now = +serverNow()) {
  const today = istDay(now), weekday = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(now + 19_800_000).getUTCDay()];
  return now >= Date.parse(`${today}T09:15:00+05:30`) && isNseTradingDay(today, weekday) ? today : istDay(lastNseCloseMs(now) ?? now);
}
/** False at the weekend, on a holiday and before 09:15: the prices are of an earlier day. */
export const sessionIsToday = (now = +serverNow()) => sessionDay(now) === istDay(now);
const dayOfPrice = (ts) => { const at = Number(ts) || Date.parse(ts); return at > 0 ? istDay(at) : ""; };
/** "28 Dec" for a price that is not from today, else "". */
export const priceDay = (ts, now = +serverNow()) => { const d = dayOfPrice(ts); return d && d !== istDay(now) ? navDay(d) : ""; };
/** "28 Dec" for a price from before the last session: its move is that day's too. */
export const beforeSession = (ts, now = +serverNow()) => { const d = dayOfPrice(ts); return d && d < sessionDay(now) ? navDay(d) : ""; };
/** Shares sold since that day began of which nothing is left: their prices are asked for too. */
export function soldOut(state, now = +serverNow()) {
  const from = dayStart(sessionDay(now));
  return [...new Set((state.transactions || []).filter((t) => t.ts >= from && t.side === "SELL" && !pfIsFund(t.symbol) && !(Number(state.holdings?.[t.symbol]?.qty) > 0)).map((t) => t.symbol))];
}

/**
 * The move of that day in rupees, as the evening note counts it
 * (daily_recap_rows): what was held at the close before moves from that close,
 * what was bought in the day from its own price, what was sold up to its own
 * price. Funds count only when the last NAV of each is of that very day; before
 * that they have not moved yet (a liquid fund also has one for Sunday, and that
 * is not the session's either), and `funds` says so.
 * { paise, basePaise, sold, funds: "" | "in" | "out" }, or null when a share has
 * no real move yet (a part of it would read as the whole day).
 * holdings: heldNow(), or the same fields from the portfolio page.
 */
export function dayMove(state, holdings, now = +serverNow()) {
  const day = sessionDay(now), from = dayStart(day), done = {};
  for (const t of state.transactions || []) {
    if (!(t.ts >= from) || !t.symbol) continue;
    const d = (done[t.symbol] ||= { bought: 0, sold: 0, paid: 0, got: 0 });
    // A trade from before a split in the size of the shares this page has.
    const qty = (Number(t.qty) || 0) * sharesSince(t.symbol, t.ts) / sharesBehindBy(state, t.symbol);
    const value = Number(t.valuePaise) > 0 ? Number(t.valuePaise) : qty * Number(t.pricePaise);
    if (t.side === "SELL") { d.sold += qty; d.got += value; } else { d.bought += qty; d.paid += value; }
  }
  const funds = holdings.filter((h) => h.fund ?? h.isMf ?? pfIsFund(h.sym)), fundsIn = funds.length > 0 && funds.every((h) => h.priceReady && h.moveOn === day);
  let sum = 0, base = 0, counted = 0, sold = false;
  const add = (qty, px, prev, d) => {
    let before = qty - (d?.bought || 0) + (d?.sold || 0);
    if (Math.abs(before) < 1e-6) before = 0;
    if (before && !(prev > 0)) return false;
    sum += qty * px - before * (prev || 0) - (d?.paid || 0) + (d?.got || 0);
    base += before * (prev || 0) + (d?.paid || 0);
    counted++;
    return true;
  };
  for (const h of holdings) {
    const fund = funds.includes(h), d = done[h.sym];
    if (fund && !fundsIn) continue;
    if (!h.priceReady || !add(Number(h.h.qty), h.curPx, Number.isFinite(h.dayChange) && h.dayChange > -1 ? h.curPx / (1 + h.dayChange) : null, d)) return null;
    if (d?.sold) sold = true;
  }
  for (const sym of soldOut(state, now)) {
    const q = fitting(state, sym, [getCachedQuotes([sym])[sym], pfDay.quotes[sym]])
      .find((x) => x && x.source !== "synthetic" && x.prevClosePaise > 0 && istDay(Number(x.ts) || Date.parse(x.ts)) >= day);
    if (!q || !add(0, 0, q.prevClosePaise, done[sym])) return null;
    sold = true;
  }
  if (!counted) return null;
  return { paise: Math.round(sum), basePaise: Math.round(base), sold, funds: !funds.length ? "" : fundsIn ? "in" : "out" };
}
/** What the number covers, for behind it: "on what you hold and sold, without your funds". */
export const dayMoveWords = (m) => `on what you hold${m.sold ? " and sold" : ""}${m.funds === "out" ? ", without your funds" : m.funds === "in" ? ", funds included" : ""}`;

/** "24 Dec", the day of a NAV. */
export const navDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** The NAV before the last one of each fund held, so that its move is known. Asked
 *  once an hour at most. done(quotes) once they are in. */
let fundsAsked = { key: "", ts: 0 };
export async function loadFundMoves(state, done) {
  const funds = Object.keys(state.holdings || {}).filter((s) => pfIsFund(s) && Number(state.holdings[s].qty) > 0).sort(), key = funds.join();
  if (!funds.length || (fundsAsked.key === key && Date.now() - fundsAsked.ts < 3_600_000)) return;
  fundsAsked = { key, ts: Date.now() };
  const left = funds.slice(), one = async () => { for (let s; (s = left.shift());) await getMfHistory(s, "1M").catch(() => null); };
  await Promise.all([ensureMfUniverseLoaded().catch(() => null), one(), one(), one()]);
  // A fund's quote is worked out here on the page; the kept one is from before the history came.
  const quotes = {};
  for (const s of funds) { const q = await getQuote(s, { bustCache: true }).catch(() => null); if (q) quotes[s] = q; }
  done?.(quotes);
}

/** The day's move a quote carries, or null. A fund's belongs to the day of its
 *  NAV; without the NAV before it the quote says 0, and that is no fact. */
export const moveOf = (quote, fund) => (Number.isFinite(quote?.changePct) && !(fund && !quote.changeOn) ? quote.changePct : null);

/** What is held right now, each with its real price (null when there is none) and its move of the day. Largest first. */
export function heldNow(state) {
  const own = Object.entries(state.holdings || {}).filter(([, h]) => Number(h.qty) > 0);
  const cache = getCachedQuotes(own.map(([sym]) => sym));
  return own.map(([sym, h]) => {
    const inst = getInstrument(sym), fund = pfIsFund(sym);
    const nav = fund && !inst?._stub ? navToPaise(inst?.nav) : null;
    const quote = fitting(state, sym, [cache[sym], pfDay.quotes[sym]]).find((q) => q && q.source !== "synthetic");
    const curPx = pickPricePaise([quote], nav);
    return {
      sym, inst, h, fund, curPx, priceReady: curPx != null, value: valueHolding(h, curPx).valuePaise,
      dayChange: moveOf(quote, fund), moveOn: quote?.changeOn || "",
    };
  }).sort((a, b) => b.value - a.value);
}
