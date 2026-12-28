// The day of a portfolio, from real prices: the line of the last session and
// today's move in rupees. Home (pages/portfolio.js) and Saathi's day card
// (pages/chat/day2.js) read the same numbers from here.
import { getInstrument } from "./universe.js";
import { endTurn, endCame, endRange, seenOf } from "./dayEnd.js";
import { getQuoteBatch, getHistory, getCachedQuotes } from "./marketData.js";
import { marketStatus } from "./prices.js";
import { dayValueLine } from "./dayValue.js";
import { pickPricePaise, valueHolding } from "./valuation.js";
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
  return dayValueLine({ nowValuePaise: pfValue, items, trades });
}

// Today's move in rupees on what is held. null when any holding lacks a real
// day change (a partial number would read as the whole day).
export function dayChangePaise(holdings, transactions) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const boughtToday = {};
  for (const t of transactions || []) {
    if (t.side !== "BUY") continue;
    if (new Date(t.ts).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) !== today) continue;
    (boughtToday[t.symbol] ||= []).push(t);
  }
  let sum = 0;
  for (const h of holdings) {
    if (!h.priceReady || !Number.isFinite(h.dayChange)) return null;
    const prev = h.curPx / (1 + h.dayChange);
    let qty = h.h.qty;
    for (const t of boughtToday[h.sym] || []) {
      const q = Math.min(qty, Number(t.qty) || 0);
      sum += q * (h.curPx - t.pricePaise);
      qty -= q;
    }
    sum += qty * (h.curPx - prev);
  }
  return Math.round(sum);
}

/** What is held right now, each with its real price (null when there is none) and its move of the day. Largest first. */
export function heldNow(state) {
  const own = Object.entries(state.holdings || {}).filter(([, h]) => Number(h.qty) > 0);
  const cache = getCachedQuotes(own.map(([sym]) => sym));
  return own.map(([sym, h]) => {
    const inst = getInstrument(sym), fund = pfIsFund(sym);
    const nav = fund && !inst?._stub && inst?.nav > 0 ? Math.round(inst.nav * 100) : null;
    const quote = fitting(state, sym, [cache[sym], pfDay.quotes[sym]]).find((q) => q && q.source !== "synthetic");
    const curPx = pickPricePaise([quote], nav);
    return {
      sym, inst, h, fund, curPx, priceReady: curPx != null, value: valueHolding(h, curPx).valuePaise,
      dayChange: Number.isFinite(quote?.changePct) ? quote.changePct : null,
    };
  }).sort((a, b) => b.value - a.value);
}
