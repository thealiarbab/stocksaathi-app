// =============================================================================
// js/coach/dossier.js — the coach's view of who it is talking to.
//
// WHY THIS EXISTS, AND WHY EVERY NUMBER IN IT IS PRE-COMPUTED
//
// docs/COACH_FIXES.md §3 is a CRITICAL defect: asked "what's my total portfolio
// value?", the coach answered
//
//   "Your total portfolio is worth Rs 38,100.00. You started with Rs 42,100.00
//    in cash, so you're currently down Rs 4,000.00."
//
// Every number invented. It had been handed a roster of `quantity @ AVERAGE
// BUY PRICE` and multiplied it as though it were market value. The fix at the
// time was prompt text: label the block as cost basis, and forbid arithmetic
// on it. That is a preference, not a guarantee — and a real user had already
// received Rs 1,04,230 of fabricated portfolio the same way.
//
// This module is the structural version of that fix. Market value sits on the
// same line as cost basis, ALREADY MULTIPLIED, so there is nothing left for
// the model to compute. It cannot get the arithmetic wrong if it never does
// any.
//
// It also closes a plain gap: js/pages/chat.js injected NO portfolio context
// at all, so on the /chat page the coach's only route to the user's own data
// was calling a tool. "It says it can't see my trade history" was literally
// true there.
//
// BUDGET
//
// ~500-900 tokens, every turn. That is affordable: api/chat.js records that
// shrinking the 5,046-token system prompt to 21 tokens bought only ~1s, while
// reasoning_effort moved TTFT from 3.85s to 0.15s. Input tokens are not the
// bottleneck at this scale — and this replaces a 2-4s tool round trip on the
// most common question class, so it is net faster.
//
// What does NOT belong here: anything a tool would fetch on under ~30% of
// turns. Full trade history is ~25 tokens a trade, so 200 trades would be
// 5,000 tokens on EVERY turn to answer a question asked occasionally. That
// stays a tool.
// =============================================================================

import { getState, getRealPricePaise, pricesOnWay } from "../state.js";
import { fitting } from "../data/splitDay.js";
import { computeTradeStats, returnSummary } from "../data/tradeStats.js";
import { getInstrument } from "../data/universe.js";
import { watchedSet } from "../data/watched.js";
import { getQuoteBatch, getCachedQuotes } from "../data/marketData.js";
import { sb } from "../db/supabase.js";
import { isRealityAccount, realityBrief } from "./realityBrief.js";

const MAX_POSITIONS_SHOWN = 12;
const navOf = (sym) => { const p = getRealPricePaise(sym); return p > 0 ? p : null; };

// Deadlines for the dossier's lookups. Context is worth a second or two, not
// the 10-18 s the old sequential version could cost before the model was
// even called.
const QUOTES_DEADLINE_MS = 3_500;
const DB_DEADLINE_MS = 2_500;

/** Resolve to the promise's value, or null after `ms`. Never rejects. */
function withDeadline(promise, ms) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => null),
    new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); }),
  ]).finally(() => clearTimeout(timer));
}

const inr = (paise) =>
  "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n) => (n >= 0 ? "+" : "") + n.toFixed(2) + "%";
const signed = (paise) => (paise >= 0 ? "+" : "−") + inr(Math.abs(paise));

/** India's date. toISOString() alone gives London's, a day early until 05:30 in the morning. */
const istDay = (ms) => new Date(Number(ms) + 19800000).toISOString().slice(0, 10);

/**
 * True when a holding row is corrupt rather than merely unusual.
 *
 * COACH_FIXES §6: rows with quantity in the billions and zero average cost
 * were narrated to users as free shares. They are audit artifacts. Flag them
 * so the model says "this looks wrong, report it" instead of explaining them.
 */
function isCorrupt(h) {
  return !Number.isFinite(h?.qty) || h.qty > 1e9 || !Number.isFinite(h?.avgCostPaise) || h.avgCostPaise <= 0;
}

/**
 * A short behavioural summary from user_events.
 *
 * This is the half of the dossier that is not derivable from the portfolio.
 * Joining what someone LOOKED AT against what they BOUGHT is what makes real
 * bias coaching possible — "you opened IDEA fourteen times in three days and
 * then bought at the top" — which the product already claims to do
 * (transactions.bias_flags exists) and previously had no data for.
 *
 * Kept to ~60-80 tokens and failure-tolerant: telemetry is a nice-to-have in
 * the prompt, and a slow or empty query must never delay or break a reply.
 */
async function activitySummary() {
  try {
    const client = await sb();
    if (!client) return null;
    const since = new Date(Date.now() - 14 * 86400000).toISOString();
    const { data, error } = await client
      .from("user_events")
      .select("kind,subject")
      .gte("occurred_at", since)
      .order("occurred_at", { ascending: false })
      .limit(400);
    if (error || !Array.isArray(data) || !data.length) return null;

    const byKind = {};
    const viewed = {};
    const searches = [];
    for (const e of data) {
      byKind[e.kind] = (byKind[e.kind] || 0) + 1;
      if (e.kind === "stock_view" && e.subject) viewed[e.subject] = (viewed[e.subject] || 0) + 1;
      if (e.kind === "search" && e.subject && searches.length < 3) searches.push(e.subject);
    }
    const top = Object.entries(viewed).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const bits = [];
    if (byKind.stock_view) {
      bits.push(`${byKind.stock_view} stock pages` +
        (top.length ? ` (${top.map(([sym, n]) => `${sym} x${n}`).join(", ")})` : ""));
    }
    if (byKind.news_click) bits.push(`${byKind.news_click} news clicks`);
    if (searches.length) bits.push(`searches: ${searches.map((q) => `"${q}"`).join(", ")}`);
    if (byKind.coach_open) bits.push(`opened the coach ${byKind.coach_open}x`);
    if (!bits.length) return null;
    return `Behaviour (14d): ${bits.join(", ")}.`;
  } catch {
    return null;
  }
}

/**
 * Pending limit/AMO orders, as dossier lines.
 *
 * Found in the 2026-09-27 chat audit: a user who had just placed a buy AMO
 * asked "I learn how to buy but I can't sell it", and the coach — whose
 * context said "NO HOLDINGS, say they have not bought anything yet" — told
 * them their portfolio was empty and to go buy something. The order existed;
 * the coach simply could not see it, because get_limit_orders only fires on
 * explicit order questions. An unfilled order is exactly what a beginner
 * mistakes for a purchase, so it belongs in the always-on context.
 *
 * Returns null on a lookup failure so the caller can say "could not check"
 * rather than "no orders" (same contract as listPendingOrders).
 */
async function pendingOrderLines() {
  try {
    const { listPendingOrders } = await import("../features/limitOrders.js");
    const orders = await listPendingOrders();
    if (orders === null) return null;
    if (!orders.length) return [];
    const lines = [`PENDING ORDERS (${orders.length}) — placed but NOT filled, so NOT holdings yet:`];
    for (const o of orders.slice(0, 6)) {
      const placed = new Date(o.created_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
      lines.push(`  ${o.side} ${Number(o.qty)} ${o.symbol} limit ${inr(o.limit_price_paise)} (placed ${placed})`);
    }
    if (orders.length > 6) lines.push(`  …and ${orders.length - 6} more — call get_limit_orders for all of them.`);
    lines.push(`Our server checks pending orders every minute in market hours (09:15-15:30 IST, Mon-Fri) and fills one as soon as the price reaches its limit; the app does not need to be open. If the user says they bought something they cannot see or sell, it is almost certainly one of these orders — tell them so.`);
    return lines;
  } catch {
    return null;
  }
}

// A quote older than this is a thinly traded stock's last trade, not a live
// price. Saying so stops the model narrating an old price as a move.
const OLD_PRICE_MS = 3 * 86400000;
const priceAge = (q) => {
  const ts = Number(q?.ts);
  if (!Number.isFinite(ts) || Date.now() - ts < OLD_PRICE_MS) return "";
  return ` (LAST TRADED ${istDay(ts)} — thinly traded, this price is old)`;
};

/**
 * Build the dossier block. Returns "" when signed out — the coach works
 * signed-out and must not claim to know a user it cannot see.
 */
export async function buildDossier() {
  const s = getState();
  if (!s?.isAuthed) return "";

  const holdings = s.holdings || {};
  const symbols = Object.keys(holdings);
  const txns = Array.isArray(s.transactions) ? s.transactions : [];

  // The three network lookups below run IN PARALLEL, each with a short
  // deadline, because every chat message awaits this function before the
  // model is called at all. They used to run one after another with no
  // overall cap: quotes (MF holdings fall through three endpoints), then
  // pending orders (a 10 s Supabase timeout, hit whenever the auth lock was
  // busy), then activity. Measured 2026-10-12: messages sat 10-18 s before
  // /api/chat was even requested, which users reported as "chat stuck".
  // A slow lookup now degrades one line of context, never the reply.
  const quotesP = symbols.length
    ? withDeadline(getQuoteBatch(symbols).catch(() => null), QUOTES_DEADLINE_MS)
    : Promise.resolve({});
  // A fund's price is its NAV, in the fund list, which loads on demand: without it the
  // first question of a visit was answered with "I couldn't get the price of your fund".
  const fundsP = symbols.some((x) => x.startsWith("MF_"))
    ? withDeadline(import("../data/universeLoader.js").then((m) => m.ensureMfUniverseLoaded()).catch(() => null), QUOTES_DEADLINE_MS)
    : null;
  const pendingP = withDeadline(pendingOrderLines(), DB_DEADLINE_MS);
  const activityP = withDeadline(activitySummary(), DB_DEADLINE_MS);

  // Batched, not a getQuote loop: the single-symbol path goes to /api/quote,
  // the only quote endpoint with no Supabase cache layer. On a timeout, fall
  // back to whatever this tab already has cached (the Portfolio page and the
  // ticker keep it warm), so positions keep a price instead of "NO PRICE".
  let quotes = (await quotesP) || {};
  await fundsP;
  if (symbols.length) {
    const cached = getCachedQuotes(symbols.filter((sym) => !quotes[sym]));
    quotes = { ...cached, ...quotes };
  }

  const cash = s.portfolio?.cashPaise ?? 0;
  const started = s.portfolio?.startingCashPaise ?? 0;
  const reserved = s.portfolio?.reservedCashPaise ?? 0;

  const rows = [];
  const corrupt = [];
  let holdingsValue = 0;
  let costBasisTotal = 0;
  let unpriced = 0;

  for (const sym of symbols) {
    const h = holdings[sym];
    if (isCorrupt(h)) { corrupt.push(sym); continue; }
    const q = fitting(s, sym, [quotes[sym]])[0];
    // A "synthetic" quote is a chart walk, not a price — treat it as missing.
    const last = q && q.source !== "synthetic" && Number.isFinite(q.pricePaise) ? q.pricePaise : sym.startsWith("MF_") ? navOf(sym) : null;
    const cost = Math.round(h.avgCostPaise * h.qty);
    costBasisTotal += cost;
    // No real price: counted at cost in the total (as the portfolio page does).
    if (last == null) { unpriced++; holdingsValue += cost; rows.push({ sym, h, last: null, mkt: null, pl: null, plPct: null }); continue; }
    const mkt = Math.round(last * h.qty);
    holdingsValue += mkt;
    rows.push({ sym, h, last, mkt, pl: mkt - cost, plPct: cost > 0 ? ((mkt - cost) / cost) * 100 : 0 });
  }

  const total = cash + holdingsValue + reserved;
  const priced = rows.filter((r) => r.mkt != null).sort((a, b) => b.mkt - a.mkt);
  const unrealised = priced.reduce((n, r) => n + r.pl, 0);
  const unrealisedPct = costBasisTotal > 0 ? (unrealised / costBasisTotal) * 100 : 0;
  const realised = computeTradeStats(txns).realisedPaise;   // the trades page's own sum, splits and bonuses included
  // Profit since the start = booked + on paper, over the money put in;
  // cash that arrived outside a trade is not profit (data/tradeStats.js).
  const ret = returnSummary({ cashPaise: cash, reservedPaise: reserved, startingCashPaise: started,
    stats: computeTradeStats(txns), paperPaise: unrealised, dividendPaise: (s.dividends || []).reduce((n, d) => n + (d.paid ? d.valuePaise : 0), 0) });
  const vsStart = started > 0 ? ret.plPaise : null;
  const vsStartPct = started > 0 ? ret.pct * 100 : null;

  const best = priced.length ? priced.reduce((a, b) => (b.plPct > a.plPct ? b : a)) : null;
  const worst = priced.length ? priced.reduce((a, b) => (b.plPct < a.plPct ? b : a)) : null;
  const biggest = priced[0] || null;

  const now = new Date().toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false,
  });

  const L = [];
  L.push(`# USER DOSSIER — authoritative, computed at ${now} IST.`);
  L.push(`# Every figure below is ALREADY CORRECT. Never recompute, multiply, total,`);
  L.push(`# subtract or re-derive anything here. State the numbers as given.`);

  const p = s.profile || {};
  const who = [
    s.username || s.displayName || null,
    Number.isFinite(p.age) ? `${p.age}` : null,
    p.riskProfile ? `risk profile: ${p.riskProfile}` : null,
  ].filter(Boolean).join(", ");
  if (who) L.push(who);

  // An account an admin started on a different amount: tell Saathi what
  // Reality Mode is and how to talk to this student (coach/realityBrief.js).
  // Every other account's dossier is unchanged.
  if (isRealityAccount(s)) L.push(realityBrief({ startedPaise: started, cashPaise: cash, reservedPaise: reserved, totalPaise: total, entered: s.portfolio?.realityMode === true }));

  // null on a timeout, which renders as "COULD NOT CHECK" below — the same
  // contract as a failed lookup, never "no orders".
  const pending = await pendingP;

  if (!symbols.length) {
    L.push(`Cash ${inr(cash)}${reserved > 0 ? ` (${inr(reserved)} reserved by pending orders)` : ""}. NO HOLDINGS — no order has filled yet.`);
    L.push(pending && pending.length
      ? `Do not invent positions. They HAVE placed the pending orders listed below; those are not holdings until filled.`
      : `Do not invent positions. If asked what they own, say they have not bought anything yet.`);
  } else {
    const onWay = pricesOnWay(s);
    if (onWay.length) L.push(`Cash ${inr(cash)}. TOTAL AND PROFIT NOT KNOWN YET: the number of shares of ${onWay.join(", ")} has changed and the first new price is on its way. Say that the total comes with it. Never give a total, a profit or a share of the portfolio now.`);
    else L.push(`Cash ${inr(cash)}${reserved > 0 ? ` (${inr(reserved)} reserved by pending orders)` : ""} · Holdings ${inr(holdingsValue)} · TOTAL ${inr(total)}`);
    if (vsStart != null && !onWay.length) L.push(`Profit since the start (booked + on paper${ret.dividendPaise ? " + dividends" : ""}): ${signed(vsStart)} (${pct(vsStartPct)} on ${inr(ret.capitalPaise)} put in` +
      (ret.outsidePaise > 100 ? `: the ${inr(started)} start plus ${inr(ret.outsidePaise)} received outside trades, which is NOT profit)` : `)`));
    if (!onWay.length) L.push(`Unrealised ${signed(unrealised)} (${pct(unrealisedPct)}) · Realised to date ${signed(realised)}`);

    L.push(`Positions (${priced.length + unpriced}) — qty · avg cost · LAST PRICE · market value · P&L:`);
    for (const r of priced.slice(0, MAX_POSITIONS_SHOWN)) {
      const name = getInstrument(r.sym)?.name || r.sym;
      L.push(`  ${r.sym} ${r.h.qty} · ${inr(r.h.avgCostPaise)} · ${inr(r.last)}${priceAge(quotes[r.sym])} · ${inr(r.mkt)} · ${signed(r.pl)} (${pct(r.plPct)})  [${name}]`);
    }
    if (priced.length > MAX_POSITIONS_SHOWN) {
      const restVal = priced.slice(MAX_POSITIONS_SHOWN).reduce((n, r) => n + r.mkt, 0);
      L.push(`  …and ${priced.length - MAX_POSITIONS_SHOWN} smaller positions worth ${inr(restVal)} in total — call get_user_portfolio for the full list.`);
    }
    for (const r of rows.filter((x) => x.mkt == null).slice(0, 4)) {
      L.push(`  ${r.sym} ${r.h.qty} · avg ${inr(r.h.avgCostPaise)} · NO PRICE AVAILABLE — say the price could not be fetched, do not estimate it.`);
    }
    if (biggest && total > 0 && !onWay.length) {
      L.push(`Biggest position ${biggest.sym} ${((biggest.mkt / total) * 100).toFixed(1)}% of portfolio.` +
        (best ? ` Best ${best.sym} ${pct(best.plPct)}.` : "") +
        (worst && worst !== best ? ` Worst ${worst.sym} ${pct(worst.plPct)}.` : ""));
    }
  }

  const divsComing = (s.dividends || []).filter((d) => !d.paid).sort((a, b) => a.ts - b.ts);
  if (ret.dividendPaise || divsComing.length) {
    L.push(`Dividends received so far ${inr(ret.dividendPaise)}, in the cash already and counted in the profit since the start, not in the P&L of a share.` +
      (divsComing.length ? ` ${divsComing.length} on the way, not in any total yet: ` + divsComing.slice(0, 8).map((d) => `${d.symbol} ${inr(d.valuePaise)} (₹${d.rupees} on ${d.qty} shares, ex-date ${d.exDate}, comes ${d.payOn})`).join("; ") + `.` : ""));
  }

  if (pending === null) {
    L.push(`Pending orders: COULD NOT CHECK right now. If asked, say you could not load them — never say there are none.`);
  } else if (pending.length) {
    L.push(...pending);
  }

  if (corrupt.length) {
    L.push(`DATA WARNING: ${corrupt.join(", ")} ${corrupt.length === 1 ? "has an impossible quantity or zero cost. That row is" : "have impossible quantities or zero cost. Those rows are"} CORRUPT, not free shares. Tell the user it looks like a bug on our side and to report it.`);
  }

  // Activity — cheap, and it is what makes "have I traded recently" answerable
  // without a tool call.
  if (txns.length) {
    const now30 = Date.now() - 30 * 86400000;
    const recent = txns.filter((t) => t.ts >= now30).length;
    const last = txns.slice().sort((a, b) => b.ts - a.ts)[0];
    L.push(`Trades ${txns.length} total, ${recent} in the last 30 days. Last: ${last.side} ${last.symbol} on ${istDay(last.ts)}.`);
  } else {
    L.push(`Trades 0 — this user has NEVER placed a trade. Say exactly that if asked; do not invent one.`);
  }

  const activity = await activityP;
  if (activity) L.push(activity);

  const wl = Array.isArray(s.watchlist) ? watchedSet(s.watchlist).size : 0;
  const bits = [];
  if (wl) bits.push(`Watchlist ${wl}`);
  if (bits.length) L.push(bits.join(" · ") + ".");

  return L.join("\n");
}
