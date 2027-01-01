// =============================================================================
// Trade history, new look: a page of its own (/portfolio?view=trades).
//
// Every buy and sell with what the price did afterwards. On top the two sums
// and one bar for each trade, then filters, then the list under its months. A
// tap on a trade opens it as a sheet (tradeSheet.js).
//
// The page is drawn once. After that only the parts whose text changed are
// patched, and all taps are read on the page element, so a price tick never
// swaps a button under a finger. Drawn after the app's own page
// (handover/home.md 4.3).
// =============================================================================

import { getState, subscribe } from "../../state.js";
import { tradesRead, loadAllFromDb } from "../../db/sync.js";
import { getInstrument } from "../../data/universe.js";
import { ensureUniverseLoaded, ensureMfUniverseLoaded } from "../../data/universeLoader.js";
import { getCachedQuotes, getQuoteBatch, getHistory, getMfHistory, historyNow, subscribeToQuotes } from "../../data/marketData.js";
import { primeRealCloses } from "../../data/realCloses.js";
import { computeTradeStats, exactFundTrade } from "../../data/tradeStats.js";
import { inTodaysShares } from "../../data/shareEvents.js";
import { quoteNow } from "../../data/splitDay.js";
import { coming, received, kindWords, rateWords, sharesWords, sumPaise, dayWords as divDay } from "../../data/dividends.js";
import { fundRowName } from "../../data/funds.js";
import { formatPrice, formatPct, formatQty, deltaClass } from "../../money.js";
import { biasCopy } from "../../coach/biasCopy.js";
import { icon } from "../../components/icons.js";
import { morphHtml } from "../../components/morph.js";
import { openPickSheet } from "../../components/pickSheet.js";
import { go } from "../../navigation.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";
import { pin, shortName } from "../stock/view2.js";
import { openTradeSheet } from "./tradeSheet.js";

const PAGE = 30;
const BARS = 30;
const slots = (n) => Math.max(12, n);   // a few trades do not become a few huge blocks
const DAY = 86_400_000;
const IST_MS = 19_800_000;
const POLL_MS = 15_000;

export const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
export const daysSince = (ms) => Math.round((Date.parse(istDay(Date.now())) - Date.parse(istDay(ms))) / DAY);
export const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const inIst = (ms, o) => new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", ...o });
export const dayWords = (ms) => {
  const year = istDay(ms).slice(0, 4) === istDay(Date.now()).slice(0, 4) ? {} : { year: "numeric" };
  return inIst(ms, { day: "numeric", month: "short", ...year });
};
export const clockWords = (ms) => inIst(ms, { hour: "2-digit", minute: "2-digit" });
export const whenWords = (ms) => {
  const d = daysSince(ms);
  return `${d === 0 ? "Today" : d === 1 ? "Yesterday" : dayWords(ms)}, ${clockWords(ms)}`;
};
const monthKey = (ms) => istDay(ms).slice(0, 7);
const monthName = (key) => new Date(`${key}-15T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

export const isFund = (sym) => String(sym).startsWith("MF_");
export function tradeName(sym) {
  const inst = getInstrument(sym);
  return isFund(sym) && inst ? fundRowName(inst) : shortName(inst, sym);
}
export const amountWords = (qty, sym) => {
  const n = formatQty(qty, getInstrument(sym)?.kind || (isFund(sym) ? "MF" : undefined));
  return `${n} ${isFund(sym) ? (Number(qty) === 1 ? "unit" : "units") : Number(qty) === 1 ? "share" : "shares"}`;
};

// ---- Prices ------------------------------------------------------------------
let quotes = {};
export function quoteOf(sym) {
  const q = quoteNow(sym, quotes[sym]);
  // A trade is counted in today's shares, and so is the price.
  return q && q.source !== "synthetic" && q.pricePaise > 0 ? q.pricePaise : null;
}
export function takeQuotes(more) { quotes = { ...quotes, ...(more || {}) }; }

/** What the price did after a trade, counted in today's shares so a split is
 *  not read as a fall. way: 1 when it went the student's way (up after a buy,
 *  down after a sale), -1 against, 0 about the same. null without a price. */
export function after(t) {
  const now = quoteOf(t.symbol);
  const own = inTodaysShares(exactFundTrade(t));
  if (now == null || !(own.pricePaise > 0)) return null;
  const buy = t.side === "BUY";
  const move = (now - own.pricePaise) / own.pricePaise;
  const flat = Math.abs(move) < 0.0005;
  const way = flat ? 0 : move > 0 === buy ? 1 : -1;
  const diff = Math.round((now - own.pricePaise) * Number(own.qty || 0));
  const d = daysSince(t.ts);
  return {
    now, move, way, diff,
    tone: ["down", "flat", "up"][way + 1],
    what: flat ? "About the same" : `${move > 0 ? "Up" : "Down"} ${formatPct(Math.abs(move))}`,
    money: flat ? "" : buy ? formatPrice(diff, { sign: true }) : diff > 0 ? `${formatPrice(diff)} more if kept` : `you got ${formatPrice(-diff)} more`,
    ago: d <= 0 ? "today" : d === 1 ? "yesterday" : d < 60 ? `${d} days ago` : `${Math.round(d / 30.4)} months ago`,
  };
}

/** The behaviour pattern Saathi noted on a trade, or null. */
export const patternOf = (t) => (Array.isArray(t.biasFlags) ? t.biasFlags : []).find((b) => b?.bias && biasCopy(b)) || null;

// ---- The price since each trade, for the small lines ---------------------------
const series = new Map();   // "sym|near" -> bars, or null when there are none
const waiting = new Map();
export const isNear = (t) => !isFund(t.symbol) && daysSince(t.ts) < 4;
const seriesKey = (sym, near) => `${sym}|${near ? "near" : "year"}`;
export const seriesOf = (sym, near) => { const bars = series.get(seriesKey(sym, near)); return bars ? historyNow(sym, { ohlc: bars }).ohlc : bars; };

/** Real prices only. Resolves to [{t, c}] oldest first, or null. */
/** A share whose prices did not load is asked again when the list is opened again. */
const forgetFailed = () => { for (const [k, bars] of series) if (!bars) series.delete(k); };
export function loadSeries(sym, near) {
  const key = seriesKey(sym, near);
  if (series.has(key)) return Promise.resolve(series.get(key));
  if (waiting.has(key)) return waiting.get(key);
  const p = (async () => {
    let bars = null;
    try {
      if (isFund(sym)) bars = (await getMfHistory(sym, "1Y"))?.ohlc;
      else if (near) { const h = await getHistory(sym, "5d", "5m"); bars = h && h.source !== "synthetic" ? h.ohlc : null; }
      else bars = await primeRealCloses(sym);
    } catch { bars = null; }
    bars = Array.isArray(bars) && bars.length > 1 ? bars.filter((b) => b.c > 0) : null;
    series.set(key, bars);
    waiting.delete(key);
    return bars;
  })();
  waiting.set(key, p);
  return p;
}

const LINE_W = 60;
const LINE_H = 24;
function sinceLine(t) {
  const bars = seriesOf(t.symbol, isNear(t));
  const a = after(t);
  if (!bars || !a || daysSince(t.ts) > 360) return "";
  let p = [inTodaysShares(t).pricePaise, ...bars.filter((b) => b.t > t.ts).map((b) => b.c), a.now];
  if (p.length < 3) return "";
  if (p.length > 30) p = Array.from({ length: 30 }, (_, i) => p[Math.round((i * (p.length - 1)) / 29)]);
  const lo = Math.min(...p);
  const span = Math.max(...p) - lo || 1;
  const d = p.map((v, i) => `${i ? "L" : "M"}${(1 + (i / (p.length - 1)) * (LINE_W - 2)).toFixed(1)} ${(LINE_H - 2 - ((v - lo) / span) * (LINE_H - 4)).toFixed(1)}`).join("");
  return `<svg class="t2-line ${a.tone}" width="${LINE_W}" height="${LINE_H}" viewBox="0 0 ${LINE_W} ${LINE_H}" aria-hidden="true"><path d="${d}"/></svg>`;
}

// ---- What is chosen -----------------------------------------------------------
const SORT = [
  ["new", "Newest first", "Newest"], ["old", "Oldest first", "Oldest"], ["big", "Largest amount", "Largest"],
  ["way", "Went your way most", "Your way"], ["against", "Went against you most", "Against you"],
];
const mem = { side: "all", stock: "", month: "", sort: "new", find: "", finding: false, shown: PAGE };
const clearFilters = () => Object.assign(mem, { side: "all", stock: "", month: "", sort: "new", find: "", shown: PAGE });
const filtered = () => mem.side !== "all" || !!mem.stock || !!mem.month || !!mem.find.trim();
/** The months of the picker: every one with a trade or with a dividend that came, the newest first. */
export function monthsOf(trades, dividends) {
  const paid = received(dividends), at = (list, m) => list.filter((x) => monthKey(x.ts) === m).length;
  return [...new Set([...trades, ...paid].map((x) => monthKey(x.ts)))].sort().reverse()
    .map((m) => ({ value: m, label: monthName(m), meta: [at(trades, m) && plural(at(trades, m), "trade"), at(paid, m) && plural(at(paid, m), "dividend")].filter(Boolean).join(", ") }));
}
/** Which chip is on. "Dividends" is only there for someone who has one. */
const side = () => (mem.side === "divs" && !(getState().dividends || []).length ? "all" : mem.side);
const SIDES = { divs: () => false, all: () => true, buys: (t) => t.side === "BUY", sells: (t) => t.side === "SELL", notes: (t) => !!patternOf(t) };

export const allTrades = () => getState().transactions.slice().sort((a, b) => b.ts - a.ts);

// Every filter but the first row of chips, so those can say how many each shows.
function inScope(all) {
  const w = mem.find.trim().toLowerCase();
  return all.filter((t) => (!mem.stock || t.symbol === mem.stock) && (!mem.month || monthKey(t.ts) === mem.month)
    && (!w || `${getInstrument(t.symbol)?.name || ""} ${isFund(t.symbol) ? "" : t.symbol}`.toLowerCase().includes(w)));
}
const matching = (all) => inScope(all).filter(SIDES[side()]);
function sorted(list) {
  if (mem.sort === "new") return list;
  if (mem.sort === "old") return list.slice().reverse();
  if (mem.sort === "big") return list.slice().sort((a, b) => b.valuePaise - a.valuePaise);
  const way = (t) => { const a = after(t); return a ? a.way * Math.abs(a.move) : 0; };
  return list.slice().sort((a, b) => (mem.sort === "way" ? way(b) - way(a) : way(a) - way(b)));
}

// ---- Dividends ----------------------------------------------------------------
/** The ones to show now: what is on its way first, then what came. */
function dividendsShown() {
  if (side() !== "divs" && (side() !== "all" || (mem.sort !== "new" && mem.sort !== "old"))) return [];
  const own = getState().dividends || [];
  const list = [...coming(own), ...received(own)];
  return mem.sort === "old" ? inScope(list).reverse() : inScope(list);
}
/** Trades and dividends in one list. On top (at the end with the oldest first): on its way. */
function together(list, divs) {
  if (!divs.length) return list;
  if (mem.sort === "old") return [...[...list, ...divs.filter((d) => d.paid)].sort((a, b) => a.ts - b.ts), ...divs.filter((d) => !d.paid)];
  return [...divs.filter((d) => !d.paid), ...[...list, ...divs.filter((d) => d.paid)].sort((a, b) => b.ts - a.ts)];
}
const countWords = (list) => {
  const d = list.filter((x) => x.exDate).length, t = list.length - d;
  return [t && plural(t, "trade"), d && plural(d, "dividend")].filter(Boolean).join(", ");
};
const dividendHtml = (d) => `
    <a class="t2-row" data-track="t2_dividend" data-dividend="${escapeAttr(d.id)}" href="/stocks/${encodeURIComponent(d.symbol)}">
      ${pin(getInstrument(d.symbol) || { name: d.symbol }, d.symbol)}
      <span class="t2-b">
        <span class="t2-top"><span class="t2-n"><b class="${d.paid ? "up" : "wait"}">${kindWords(d)}</b> ${escapeHtml(tradeName(d.symbol))}</span><b class="t2-v u-num ${d.paid ? "up" : ""}">${formatPrice(d.valuePaise, { sign: d.paid })}</b></span>
        <span class="t2-top t2-s u-num"><span>${d.paid ? whenWords(d.ts) : `Ex-date ${divDay(d.exDate)}`}, ${sharesWords(d.qty)} <i>at ${rateWords(d.rupees)}</i></span><span class="t2-w">${d.paid ? "to cash" : `on ${divDay(d.payOn)}`}</span></span>
      </span>
    </a>`;

// ---- Drawing ------------------------------------------------------------------
function wayWords(bars, all) {
  const priced = bars.map(after).filter(Boolean);
  if (!priced.length) return "Waiting for prices.";
  const n = priced.filter((a) => a.way > 0).length;
  const why = !bars.some((t) => t.side === "SELL") ? "up after you bought" : !bars.some((t) => t.side === "BUY") ? "down after you sold" : "up after a buy, down after a sale";
  return `<b>${n} of ${all > bars.length ? "the last " : ""}${priced.length}</b> went your way since: ${why}. ${bars.length > 1 ? "Oldest first. " : ""}Touch a bar to find ${bars.length > 1 ? "it" : "its trade"}.`;
}

function cardHtml(list, stats) {
  const buys = list.filter((t) => t.side === "BUY");
  const sells = list.filter((t) => t.side === "SELL");
  const priced = sells.map((t) => stats.get(t.id)).filter(Boolean);
  const booked = priced.reduce((s, x) => s + (x.plPaise || 0), 0);
  const won = priced.filter((x) => x.plPaise > 0).length;
  const bars = list.slice(0, BARS).reverse();
  const moves = bars.map(after);
  const most = Math.max(0.05, ...moves.map((a) => (a ? Math.abs(a.move) : 0)));
  const part = (a) => Math.max(0.06, a ? Math.abs(a.move) / most : 0) * 26;
  const bar = (t, i) => {
    const a = moves[i];
    const h = part(a);
    const y = !a || a.way === 0 ? 26.5 : a.way > 0 ? 28 - h : 28;
    return `<rect class="${a ? a.tone : "flat"}" data-bar="${escapeAttr(String(t.id))}" x="${((i * 100) / slots(bars.length)).toFixed(2)}%" y="${y.toFixed(1)}" width="${(82 / slots(bars.length)).toFixed(2)}%" height="${(!a || a.way === 0 ? 3 : h).toFixed(1)}" rx="2"/>`;
  };
  return `
    <div class="t2-sums">
      ${buys.length ? `<div><span>${plural(buys.length, "buy")}</span><b class="u-num">${formatPrice(buys.reduce((s, t) => s + (t.valuePaise || 0), 0))}</b><span>put in</span></div>` : ""}
      ${sells.length || mem.side !== "buys" ? `<div><span>${plural(sells.length, "sell")}</span><b class="u-num ${sells.length ? deltaClass(booked) : ""}">${sells.length ? formatPrice(booked, { sign: true }) : formatPrice(0)}</b><span>${sells.length ? `booked, ${won || "none"} at a profit` : "nothing sold"}</span></div>` : ""}
    </div>
    <div class="t2-way" data-way tabindex="0" role="slider" aria-label="What came after each trade, oldest first" aria-valuemin="1" aria-valuemax="${bars.length}" aria-valuenow="${bars.length}" aria-valuetext="${plural(bars.length, "trade")}">
      <svg width="100%" height="56" aria-hidden="true"><line x1="0" x2="100%" y1="28" y2="28"/>${bars.map(bar).join("")}</svg>
    </div>
    <p class="t2-say u-num" data-say>${wayWords(bars, list.length)}</p>`;
}

function rowHtml(t, stats) {
  const buy = t.side === "BUY";
  const inst = getInstrument(t.symbol);
  const sale = buy ? null : stats.get(t.id);
  const a = after(t);
  const note = patternOf(t);
  const value = sale ? formatPrice(sale.plPaise, { sign: true }) : formatPrice(t.valuePaise);
  const label = sale ? (sale.plPaise > 0 ? "profit" : sale.plPaise < 0 ? "loss" : "no gain") : buy ? "invested" : "to cash";
  const near = isNear(t);
  const has = seriesOf(t.symbol, near);
  return `
    <button type="button" class="t2-row" data-track="t2_trade" data-trade="${escapeAttr(String(t.id))}"${has === undefined ? ` data-line="${escapeAttr(t.symbol)}|${near ? 1 : 0}"` : ""}>
      ${pin(inst || { name: t.symbol }, t.symbol)}
      <span class="t2-b">
        <span class="t2-top"><span class="t2-n"><b class="${buy ? "up" : "down"}">${buy ? "Buy" : "Sell"}</b> ${escapeHtml(tradeName(t.symbol))}</span><b class="t2-v u-num ${sale ? deltaClass(sale.plPaise) : ""}">${value}</b></span>
        <span class="t2-top t2-s u-num"><span>${whenWords(t.ts)}, ${amountWords(t.qty, t.symbol)} <i>at ${formatPrice(t.pricePaise)}</i></span><span class="t2-w">${label}</span></span>
        <span class="t2-x u-num"><span class="${a ? a.tone : "wait"}">${a ? `${a.what} since${a.money ? `, ${a.money.replace(/\S*₹\S+/, "<i>$&</i>")}` : ""}` : "Waiting for a price"}</span>${sinceLine(t)}</span>
        ${note ? `<span class="t2-note">${icon("saathi", { size: 16 })}${escapeHtml(biasCopy(note).term)}</span>` : ""}
      </span>
    </button>`;
}

function listHtml(all, stats) {
  const list = together(sorted(matching(all)), dividendsShown());
  if (!list.length) {
    return `<div class="t2-none" role="status"><p><b>No trades match.</b></p><p>You have ${plural(all.length, "trade")} in all.</p><button type="button" class="u-pb line" data-clear>Clear all filters</button></div>`;
  }
  const clear = filtered() ? `<button type="button" class="u-chip" data-clear aria-label="Clear all filters">Clear</button>` : "";
  const head = (name, rows, extra) => `<div class="t2-month"><h2>${escapeHtml(name)}</h2><span>${countWords(rows)}</span>${extra}</div>`;
  const dated = mem.sort === "new" || mem.sort === "old" || side() === "divs";
  const group = (x) => (x.exDate && !x.paid ? "way" : monthKey(x.ts));
  let out = dated ? "" : head(SORT.find((s) => s[0] === mem.sort)[1], list, clear);
  let month = "";
  for (const t of list.slice(0, mem.shown)) {
    const m = group(t);
    if (dated && m !== month) {
      const rows = list.filter((x) => group(x) === m);
      out += head(m === "way" ? `On the way, ${formatPrice(sumPaise(rows))}` : monthName(m), rows, month ? "" : clear);
      month = m;
    }
    out += t.exDate ? dividendHtml(t) : rowHtml(t, stats);
  }
  const left = list.length - mem.shown;
  return out + (left > 0 ? `<button type="button" class="u-more" data-more data-track="t2_more">Show ${Math.min(PAGE, left)} more</button>` : "");
}

function sidesHtml(all) {
  const scope = inScope(all), divs = getState().dividends || [], on = side();
  return [["all", "All"], ["buys", "Buys"], ["sells", "Sells"], ["notes", "Notes"], ...(divs.length ? [["divs", "Dividends"]] : [])].map(([key, label]) =>
    `<button type="button" class="u-chip${on === key ? " on" : ""}" data-sidepick="${key}" aria-pressed="${on === key}">${label} ${key === "divs" ? inScope(divs).length : scope.filter(SIDES[key]).length + (key === "all" && (mem.sort === "new" || mem.sort === "old") ? inScope(divs).length : 0)}</button>`).join("");
}

function picksHtml() {
  const chip = (key, what, name, on) => `<button type="button" class="u-chip pick t2-pick${on ? " set" : ""}" data-pick="${key}" aria-haspopup="dialog" aria-label="${escapeAttr(`${what}: ${name}`)}"><span>${escapeHtml(name)}</span>${icon("next", { size: 16 })}</button>`;
  return chip("stock", "Show trades for", mem.stock ? tradeName(mem.stock) : "All stocks", !!mem.stock)
    + chip("month", "Month", mem.month ? monthName(mem.month) : "Any month", !!mem.month)
    + chip("sort", "Sort by", SORT.find((s) => s[0] === mem.sort)[2], mem.sort !== "new");
}

const topHtml = (search) => `
  <header class="t2-bar">
    <a class="u-tap" href="/portfolio" data-back aria-label="Back">${icon("back")}</a>
    <h1>Trade history</h1>
    ${search ? `<button type="button" class="u-tap" data-find aria-label="Search your trades" aria-expanded="${mem.finding}">${icon("search")}</button>` : ""}
  </header>`;
const midHtml = (title, text, button) => `<div class="t2-mid" role="status"><p><b>${title}</b></p><p>${text}</p>${button}</div>`;
const SKELETON = `<div class="t2-wait" role="status" aria-label="Loading your trades"><span class="skeleton"></span>${`<i class="skeleton"></i>`.repeat(5)}</div>`;

export function renderTrades(main) {
  let gone = false;
  let mode = "";
  forgetFailed();
  const params = new URLSearchParams(location.search);
  if (!history.state?.t2) {
    clearFilters();
    mem.finding = false;
    const sym = params.get("stock") || "";
    if (sym && getState().transactions.some((t) => t.symbol === sym)) mem.stock = sym;
    if (params.get("show") === "dividends") mem.side = "divs";
    try { history.replaceState({ ...(history.state || {}), t2: 1 }, ""); } catch { /* only the filters start fresh next time */ }
  }
  document.documentElement.setAttribute("data-u2page", "trades");
  main.innerHTML = `<div class="t2"></div>`;
  const page = main.firstElementChild;
  const q = (s) => page.querySelector(s);
  const patch = (el, html) => { if (el && el.__html !== html) { if (el.__html == null) el.innerHTML = html; else morphHtml(el, html); el.__html = html; } };

  // The names come with the two lists; without them a row shows its code.
  const syms = () => [...new Set(getState().transactions.map((t) => t.symbol))];
  if (syms().some((s) => !isFund(s))) ensureUniverseLoaded().then(() => draw()).catch(() => {});
  if (syms().some(isFund)) ensureMfUniverseLoaded().then(() => draw()).catch(() => {});
  takeQuotes(getCachedQuotes(syms()));

  // ---- the small lines: asked for when their row comes near ----
  const near = typeof IntersectionObserver === "function" ? new IntersectionObserver((seen) => {
    for (const s of seen) {
      if (!s.isIntersecting) continue;
      near.unobserve(s.target);
      const [sym, close] = (s.target.dataset.line || "").split("|");
      if (sym) queue(sym, close === "1");
    }
  }, { rootMargin: "200px" }) : null;
  const line = [];
  let running = 0;
  function queue(sym, close) { line.push([sym, close]); next(); }
  function next() {
    while (!gone && running < 3 && line.length) {
      const [sym, close] = line.shift();
      running++;
      loadSeries(sym, close).then(() => { running--; if (!gone) { draw(); next(); } });
    }
  }

  let queued = false;
  function draw() {
    if (gone || queued) return;
    queued = true;
    setTimeout(() => { queued = false; if (!gone) drawNow(); }, 0);
  }

  function drawNow() {
    const all = allTrades();
    const read = tradesRead();
    const want = all.length ? "list" : read === null ? "wait" : read ? "none" : "failed";
    if (want !== mode) {
      mode = want;
      page.innerHTML = topHtml(want === "list") + (want === "wait" ? SKELETON
        : want === "none" ? midHtml("No trades yet", "Every buy and sell is listed here, with what the price did afterwards.", `<a class="u-pb buy" href="/stocks">Browse the markets</a>`)
        : want === "failed" ? midHtml("Your trades could not be loaded", "Nothing has changed in your account. Your trades are safe.", `<button type="button" class="u-pb line" data-again>Try again</button>`)
        : `<div class="t2-in">
             <div class="t2-side">
               <div class="t2-find" data-findbox${mem.finding ? "" : " hidden"}><input type="search" class="t2-input" placeholder="Search your trades by name" aria-label="Search your trades by name" autocomplete="off" enterkeyhint="search" value="${escapeAttr(mem.find)}"></div>
               <div class="t2-card" data-card></div>
               <div class="t2-chips" data-sides role="group" aria-label="Which trades"></div>
               <div class="t2-chips t2-picks" data-picks></div>
             </div>
             <div class="t2-list" data-list></div>
           </div>`);
    }
    if (want !== "list") return;
    const stats = new Map(computeTradeStats(all).sells.map((x) => [x.id, x]));
    const list = matching(all);
    const card = q("[data-card]");
    card.hidden = !list.length;
    if (list.length && at < 0) patch(card, cardHtml(list, stats));
    patch(q("[data-sides]"), sidesHtml(all));
    patch(q("[data-picks]"), picksHtml());
    patch(q("[data-list]"), listHtml(all, stats));
    if (near) page.querySelectorAll("[data-line]").forEach((el) => near.observe(el));
    askPrices();
  }

  // Prices once for every trade the page counts, then every 15 s.
  const asked = new Set();
  function askPrices() {
    const need = syms().filter((s) => !asked.has(s));
    if (!need.length) return;
    need.forEach((s) => asked.add(s));
    getQuoteBatch(need).then((got) => { takeQuotes(got); draw(); }).catch(() => need.forEach((s) => asked.delete(s)));
  }
  const offPoll = subscribeToQuotes(syms, (got) => { takeQuotes(got); draw(); }, POLL_MS);
  const offState = subscribe(draw);

  // ---- the bars: a finger that slides along them reads each trade; letting
  // go opens the list at that trade ----
  let at = -1;
  let held = false;
  const bars = () => [...page.querySelectorAll("[data-bar]")];
  const byId = (id) => getState().transactions.find((t) => String(t.id) === String(id));
  function read(i) {
    const list = bars();
    const way = q("[data-way]");
    const say = q("[data-say]");
    if (!way || !say) return;
    at = i;
    way.classList.toggle("on", i >= 0);
    list.forEach((b, k) => b.classList.toggle("at", k === i));
    if (i < 0) { q("[data-card]").__html = null; draw(); return; }
    const t = byId(list[i].dataset.bar);
    const a = t && after(t);
    if (!t) return;
    say.innerHTML = `<b>${t.side === "BUY" ? "Buy" : "Sell"} ${escapeHtml(tradeName(t.symbol))}</b>, ${dayWords(t.ts)}. ${a ? `<span class="${a.tone}">${a.what}</span> since.` : "Waiting for a price."}`;
    way.setAttribute("aria-valuenow", i + 1);
    way.setAttribute("aria-valuetext", say.textContent);
  }
  const nearest = (e) => {
    const r = q("[data-way]").getBoundingClientRect();
    const n = bars().length;
    return Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * slots(n))));
  };
  function jump() {
    const id = at >= 0 && bars()[at]?.dataset.bar;
    if (!id) return;
    const i = together(sorted(matching(allTrades())), dividendsShown()).findIndex((t) => String(t.id) === id);
    if (i >= mem.shown) { mem.shown = i + 5; drawNow(); }
    const row = [...page.querySelectorAll("[data-trade]")].find((r) => r.dataset.trade === id);
    if (!row) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: Math.max(0, window.scrollY + row.getBoundingClientRect().top - 112), behavior: calm ? "auto" : "smooth" });
    row.classList.remove("lit");
    void row.offsetWidth;
    row.classList.add("lit");
  }
  page.addEventListener("pointerdown", (e) => {
    const way = e.target.closest("[data-way]");
    if (!way) return;
    held = true;
    read(nearest(e));
    try { way.setPointerCapture(e.pointerId); } catch { /* a made-up tap has no pointer to hold */ }
  });
  page.addEventListener("pointermove", (e) => { if (held) read(nearest(e)); });
  page.addEventListener("pointerup", () => { if (held) { held = false; jump(); } });
  page.addEventListener("pointercancel", () => { if (held) { held = false; read(-1); } });
  page.addEventListener("focusout", (e) => { if (!held && at >= 0 && e.target.closest("[data-way]")) read(-1); });
  page.addEventListener("keydown", (e) => {
    if (!e.target.closest("[data-way]")) return;
    const n = bars().length;
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) { e.preventDefault(); read(Math.max(0, Math.min(n - 1, (at < 0 ? n : at) + step))); } else if (e.key === "Enter") jump();
  });

  // ---- taps ----
  const relist = () => { if (at >= 0) read(-1); drawNow(); };
  page.addEventListener("input", (e) => {
    if (!e.target.matches(".t2-input")) return;
    mem.find = e.target.value;
    mem.shown = PAGE;
    relist();
  });
  page.addEventListener("click", async (e) => {
    const b = e.target.closest("button, a");
    if (!b) return;
    if (b.matches("[data-back]")) {
      if (window.navigation?.canGoBack) { e.preventDefault(); history.back(); }
      return;
    }
    if (b.matches("[data-trade]")) {
      const t = byId(b.dataset.trade);
      if (t) openTradeSheet(t, { showAll: () => { clearFilters(); mem.stock = t.symbol; closeFind(); relist(); window.scrollTo({ top: 0 }); } });
    } else if (b.matches("[data-sidepick]")) {
      mem.side = b.dataset.sidepick; mem.shown = PAGE; relist();
    } else if (b.matches("[data-more]")) {
      mem.shown += PAGE; relist();
    } else if (b.matches("[data-clear]")) {
      clearFilters(); const f = q(".t2-input"); if (f) f.value = ""; relist();
    } else if (b.matches("[data-again]")) {
      if (b.disabled) return;
      b.disabled = true; b.textContent = "Loading";
      await loadAllFromDb();
      mode = ""; draw();
    } else if (b.matches("[data-find]")) {
      if (mem.finding) { closeFind(); relist(); } else {
        mem.finding = true;
        b.setAttribute("aria-expanded", "true");
        q("[data-findbox]").hidden = false;
        window.scrollTo({ top: 0 });
        q(".t2-input").focus();
      }
    } else if (b.matches("[data-pick]")) pickFrom(b.dataset.pick);
  });
  function closeFind() {
    mem.finding = false; mem.find = "";
    const f = q(".t2-input"); if (f) f.value = "";
    const box = q("[data-findbox]"); if (box) box.hidden = true;
    q("[data-find]")?.setAttribute("aria-expanded", "false");
  }
  async function pickFrom(key) {
    const all = allTrades();
    const n = (f) => plural(all.filter(f).length, "trade");
    const options = {
      stock: () => [{ value: "", label: "All stocks", meta: plural(all.length, "trade") }, ...syms().map((s) => ({ value: s, label: tradeName(s), meta: n((t) => t.symbol === s) })).sort((a, b) => a.label.localeCompare(b.label))],
      month: () => [{ value: "", label: "Any month", meta: plural(all.length, "trade") }, ...monthsOf(all, getState().dividends)],
      sort: () => SORT.map(([value, label]) => ({ value, label })),
    }[key]();
    const got = await openPickSheet({ title: { stock: "Show trades for", month: "Month", sort: "Sort by" }[key], options, value: mem[key], searchPlaceholder: "Search your stocks" });
    if (got === null || gone) return;
    mem[key] = got; mem.shown = PAGE; relist();
  }

  drawNow();
  window.addEventListener("ss:navigate", () => {
    gone = true;
    offPoll?.(); offState?.(); near?.disconnect();
    if (!isTradesUrl()) document.documentElement.removeAttribute("data-u2page");
  }, { once: true });
}

export const isTradesUrl = () => /^\/portfolio\/?$/.test(location.pathname) && new URLSearchParams(location.search).get("view") === "trades";
export const openTrades = (sym = "") => go(`/portfolio?view=trades${sym ? `&stock=${encodeURIComponent(sym)}` : ""}`);
