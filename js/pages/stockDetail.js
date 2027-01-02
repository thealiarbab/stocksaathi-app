// =============================================================================
// STOCK DETAIL — Real price + real history via marketData. Quantity selector
// for buy/sell. Panic-sell intervention before SELL executes.
// =============================================================================

import { getInstrument, canonicalSymbol, ensureMfUniverseLoaded, ensureUniverseLoaded, isMfUniverseLoaded, getNewestNavDay, fundFamiliesReady, getFundFamilies } from "../data/universe.js";
import { categoryWord, fundCategory, fundOrderNote, fundQuietSince, takesNewMoney, versionChoices, versionIn, versionLabel } from "../data/funds.js";
import { track } from "../features/track.js";
import { getQuote, getHistory, getMfHistory, historyNow, subscribeToQuotes, getFundamentals, getFreshCachedQuote } from "../data/marketData.js";
import { buildOrderBook, buildRecentTrades } from "../data/orderBook.js";
import { getPriceAt, getTodayChange, marketStatus } from "../data/prices.js";
import { beforeSession, priceDay } from "../data/portfolioDay.js";
import { endTurn, endCame, seenOf } from "../data/dayEnd.js";
import { loadLimitRange } from "../data/limitRange.js";
import { fitting, perShareNow, quoteNow } from "../data/splitDay.js";
import { ofShare, comingWords } from "../data/dividends.js";
import { newName, renamedWords } from "../data/newNames.js";
import { watchedNames } from "../data/watched.js";
import { rollDigits } from "../components/figures.js";
import { mountValueChart } from "../components/valueChart.js";
import { priceBand } from "../data/valueLine.js";
import { lineChart, stockChart, attachStockChartHover } from "../components/charts.js";
import { attachChartZoom, intervalForScale } from "../components/chartZoom.js";
import { formatRupees, formatPrice, formatPct, deltaClass, formatQty, dayMovePaise } from "../money.js";
import { getState, subscribe, recordCoachMessage, addToWatchlist, removeFromWatchlist, setSetting, pricesOnWay } from "../state.js";
import { coach } from "../coach/orchestrator.js";
import { primeRealCloses, primeOnTouch } from "../data/realCloses.js";
import { valueHolding } from "../data/valuation.js";
import { mountQuantitySelector } from "../components/quantitySelector.js";
import { termHtml } from "../features/aiExplainer.js";
import { go } from "../navigation.js";
import { bootTitleFor } from "./staticPage.js";
import { onBackdropClick } from "../components/backdrop.js";
import { morphHtml } from "../components/morph.js";
import { rmLookOn } from "../features/realityLook.js";
import { headsUpInPanel, headsUpFor, panelOrder, noteHeadsUp, headsUpSlotHtml, paintHeadsUp, resetHeadsUp } from "./stock/headsUp.js";
import { escapeHtml, escapeAttr } from "./stock/html.js";
import { _tradeBusy, placeMfOrder, fundUnits, orderStart, toast, promptSignupToTrade, openWhen, openPriceWords, limitRangeWords, freshTradeQuote, reviewTrade, tradeBtnLabel, clearTradeBusy, setOrderRedraw } from "./stock/orderFlow.js";
import { ui, qtySelectorHandle, setUi, setQtySelectorHandle } from "./stock/store.js";
import { mountOrderSteps } from "./stock/orderSteps.js";
import { isUi2 } from "../features/ui2.js";
import { stockView2 } from "./stock/view2.js";
import { openFullChart } from "./stock/fullChart.js";
import { icon as lineIcon } from "../components/icons.js";
import { openPickSheet } from "../components/pickSheet.js";
import { openLayer, layerSwitch } from "../layers.js";

// The order code (./stock/orderFlow.js) redraws this page through render().
setOrderRedraw(render);

// Timeframe → Yahoo range/interval. Granularity tuned to match Groww/
// Zerodha density at every TF the user lives in (1D, 1W, 1M).
//
// Hotfix47a: added YTD, 5Y, MAX. /api/history accepts all of these (see
// _RANGE_RE in api/history.py). User asked for long-term context that
// the previous 1Y cap blocked. Interval ladders down for longer ranges
// so we don't overload the chart with 2,500 daily candles on MAX.
//
// Hotfix62c: 1D was 5m → ~75 candles per session, looked sparse next to
// Groww/Google. Yahoo serves 1m for any range≤7d, so we get ~375 candles
// for a full session at no extra latency.
//
// Hotfix62g: 1W was 30m (~65 points across 5 days) and 1M was 1d (~22
// points across a month). User's side-by-side with Groww showed both
// were way too smooth/sparse — Groww shows minute-or-5-minute
// granularity at every multi-day TF. Yahoo serves 5m for range≤60d, so:
//   1W: 30m → 5m  (~375 points for 5 trading days)
//   1M: 1d  → 30m (~290 points for ~22 trading days)
// Same Yahoo endpoint, same latency, ~10× the visual texture. Candle
// width math floors at 1.5 px so dense bars merge into a smooth
// ribbon matching what Groww ships.
const TF_MAP = {
  "1D":  { range: "1d",  interval: "1m",  days: 1     },
  "1W":  { range: "5d",  interval: "5m",  days: 5     },
  "1M":  { range: "1mo", interval: "30m", days: 22    },
  "3M":  { range: "3mo", interval: "1d",  days: 66    },
  "6M":  { range: "6mo", interval: "1d",  days: 130   },
  "YTD": { range: "ytd", interval: "1d",  days: 260   },
  "1Y":  { range: "1y",  interval: "1d",  days: 260   },
  "5Y":  { range: "5y",  interval: "1wk", days: 260*5 },
  "MAX": { range: "max", interval: "1mo", days: 260*10},
};
const TF_ORDER = ["1D", "1W", "1M", "3M", "6M", "YTD", "1Y", "5Y", "MAX", "CUSTOM"];
// New look: the seven a phone shows at once come first; the rest scroll in.
const TF_ORDER_2 = ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "MAX", "YTD", "CUSTOM"];

let liveQuote = null;
let _noPrice = false;   // asked, and no source had a price
let liveHistory = null;
let liveFundamentals = null;
// What the order button and the Refresh button are doing right now. The page
// template reads these, so a redraw in the middle of a request (every 12 s
// price poll) draws the same busy button instead of wiping it back to idle.
// It used to wipe it: the button looked free again while the request ran, and
// people tapped it over and over (931 angry taps on Refresh, week to 3 Dec 2026).
let _refresh = { busy: false, note: "" };   // note = the result, shown beside the button for a few seconds
let _cancelToken = { cancelled: false };    // shared per-mount token
// Why a stock cannot be traded (suspended, delisted, an expired rights
// entitlement), from the database's instrument_status, or null. The database
// refuses the order either way (trigger on transactions/limit_orders); this
// only stops the page offering a trade it will refuse. One lookup per symbol
// per tab.
const _blockReason = new Map();          // symbol -> string | null
async function loadBlockReason(symbol) {
  if (_blockReason.has(symbol)) return _blockReason.get(symbol);
  _blockReason.set(symbol, null);
  try {
    const { sb } = await import("../db/supabase.js");
    const client = await sb();
    if (!client) return null;
    const { data, error } = await client.rpc("instrument_block_reason", { p_symbol: symbol });
    if (!error && typeof data === "string" && data) { _blockReason.set(symbol, data); return data; }
  } catch {}
  return null;
}
// Rights entitlements (-RE / -RE1) are temporary: say so while they trade.
function isRightsEntitlement(inst) {
  return /-RE\d*$/.test(inst?.symbol || "") || inst?.series === "R";
}

let _historyAbortCtrl = null;                // cancel a previous in-flight refresh
let _historyPoll = null;                     // setInterval for periodic 1D refresh
let _hoverDetach = null;                     // cleanup fn returned by attachStockChartHover
let _wireAbort = null;                       // removes every listener the last draw attached
let _zoomDetach = null;                      // cleanup fn returned by attachChartZoom
let _gestureActive = false;                  // true while a zoom/pan gesture is in flight
let _prevLastDataMs = null;                  // tracked for sticky-right-edge logic in refreshHistory


// Compute today's IST market session boundaries (09:15 → 15:30) as ms
// timestamps. Using an explicit "+05:30" offset string makes this work
// regardless of the user's machine timezone — pacific, eastern,
// anywhere. Returns null on holidays / weekends so the chart falls
// back to its default index-axis behaviour for previous-session data.
// 1D-with-fallback loader. The bare /api/history?range=1d returns nothing
// on weekends, market holidays, and the first ~5 minutes of the trading
// day before any candle has formed. In those cases we refetch range=5d
// interval=30m and slice to the most recent calendar-day's bars so the
// 1D tab keeps showing the *last actual trading session* — same UX Groww
// and Zerodha Kite ship. The returned object carries a `_fallbackLabel`
// when the slice is non-empty so render() can show a "Showing last
// session: 24 Apr" hint under the chart.
async function loadHistoryWithFallback(symbol, tf, interval, opts = {}) {
  let h = await getHistory(symbol, tf.range, interval, opts).catch(() => null);
  if (tf !== TF_MAP["1D"]) return h;
  // Hotfix64e: getHistory() silently substitutes synthHistory() on Yahoo
  // failure (returns 365 fake daily bars), so a non-empty `h` does NOT
  // prove we got real intraday data. On weekends + holidays Yahoo's
  // /api/history?range=1d returns 502 → getHistory returns synth →
  // without rejecting synth here the 5d-slice path below never runs and
  // the chart shows year-long synthetic data labelled "1D". Reject
  // synth so the fallback fires and we paint Friday's session instead.
  if (h && h.source && h.source !== "synthetic" && h.ohlc?.length >= 2) return h;
  // Refetch wider granularity, slice to last calendar day in IST.
  const wide = await getHistory(symbol, "5d", "30m", opts).catch(() => null);
  if (!wide?.ohlc?.length || wide.source === "synthetic") return h;   // give up — caller falls back to skeleton
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  });
  const buckets = new Map();
  for (const bar of wide.ohlc) {
    const k = fmt.format(new Date(bar.t));
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(bar);
  }
  const lastKey = [...buckets.keys()].sort().pop();
  const lastBars = lastKey ? buckets.get(lastKey) : null;
  if (!lastBars || !lastBars.length) return h;
  // Friendly date label — "24 Apr" / "12 Mar" — for the banner.
  const labelFmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short",
  });
  const label = labelFmt.format(new Date(lastBars[0].t));
  return { ...wide, ohlc: lastBars, _fallbackLabel: label };
}

function todaysMarketWindowMs() {
  const ms = marketStatus();
  // marketStatus exposes istDate, istTime, isHoliday, and istDay
  // ("mon".."sun"). For a robust IST date, derive YYYY-MM-DD via Intl
  // in IST and use the explicit offset string for parseable construction.
  //
  // Hotfix64e: was reading ms.weekday — that property doesn't exist.
  // The actual key is ms.istDay. So isWeekend was always false, weekend
  // windows leaked through to render() and the chart drew an empty
  // frame for today instead of falling back to the last trading session.
  // User: "on saturdays and sundays, the 1D graph STILL DRAWS." Now
  // weekends are treated identically to holidays — return null so the
  // render-side fallback below picks Friday's session and labels it
  // "Showing last session: 02 May".
  if (ms.isHoliday || ms.istDay === "sat" || ms.istDay === "sun") return null;
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  });
  const parts = fmt.formatToParts(new Date()).reduce((a, p) => (a[p.type] = p.value, a), {});
  const ymd = `${parts.year}-${parts.month}-${parts.day}`;
  const fromMs = new Date(`${ymd}T09:15:00+05:30`).getTime();
  const toMs   = new Date(`${ymd}T15:30:00+05:30`).getTime();
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  return { fromMs, toMs };
}

// Pick an SVG viewBox width that actually fits the user's viewport.
// Previously this was a hard `innerWidth < 640 ? 440 : 800` — but on a
// folded Galaxy Z Flip (~280 px viewport, ~232 px usable after card
// gutters) 440 overflows and causes horizontal clipping of axis labels
// on the right. Clamp to viewport-minus-padding with a 280 floor so
// the chart is always legible.
// Must match the host's CSS height, clamp(260px, 44vh, 360px): the SVG is
// drawn at this height, and a 360 px drawing in a 260 px host spilled over
// the next card on short phones.
// ── Full-screen chart (C3) ────────────────────────────────────────────
// A flag, not chartEl.requestFullscreen(): render() rewrites #main on every
// quote tick, which would throw a full-screened element (and with it the
// browser's full screen) away. While _chartFs is set the chart block is
// drawn as a fixed overlay; the browser's own full screen is asked for on
// <html>, which is never replaced, and is best effort (iPhone Safari has
// none, the overlay alone fills the view). Back, Esc and ✕ all close it.
let _chartFs = false;
let _chartFsRerender = null;   // () => render(inst, symbol) for the open page
let _chartFsDims = null;       // measured { w, h } of the chart box, px
let _chartFsResizeT = null;
const _chartFsLayer = layerSwitch(() => exitChartFs());
let _chartFsAnimate = false;  // fade in on the opening render only, not every quote tick

function enterChartFs(rerender, symbol) {
  if (_chartFs) return;
  _chartFs = true;
  _chartFsRerender = rerender;
  _chartFsDims = null;
  _chartFsAnimate = true;
  document.body.classList.add("chart-fs-open");
  _chartFsLayer(true);
  try {
    const p = document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
    p?.then?.(() => screen.orientation?.lock?.("landscape"))?.catch?.(() => {});
  } catch {}
  track("chart_interact", symbol, { action: "fullscreen" });
  rerender();
}

// ---- New look: the chart on the whole screen (stock/fullChart.js) ----------
/** The prices of any stock or fund for one range. null when they did not load. */
async function chartBars(symbol, range, { candles = false, custom = null, dayEnd = false } = {}) {
  const fund = getInstrument(symbol)?.kind === "MF";
  let h;
  if (fund) {
    h = await getMfHistory(symbol, range === "CUSTOM" ? "ALL" : range).catch(() => null);
    if (h && range === "CUSTOM") {
      const from = Date.parse(`${custom.from}T00:00:00+05:30`), to = Date.parse(`${custom.to}T23:59:59+05:30`);
      h = { ...h, ohlc: h.ohlc.filter((k) => k.t >= from && k.t <= to) };
    }
    return h && candles ? { ...h, ohlc: _synthMfDayOverDayOhlc(h.ohlc) } : h;
  }
  if (range === "CUSTOM") {
    const days = (new Date(custom.to) - new Date(custom.from)) / 86400000;
    h = await getHistory(symbol, "1y", days < 365 ? "1d" : days < 5 * 365 ? "1wk" : "1mo", custom).catch(() => null);
  } else {
    // Candles need fewer and wider bars than a line, or they become a smear.
    const tf = TF_MAP[range], wide = candles && { "1D": "5m", "1W": "30m", "1M": "1d" }[range];
    h = await loadHistoryWithFallback(symbol, tf, wide || tf.interval, { dayEnd }).catch(() => null);
  }
  return h?.source === "synthetic" ? null : h;
}

let _sideNext = null;   // { symbol, side }: Buy was tapped on the full-screen chart of another stock

function openChart2(inst, symbol) {
  openFullChart({
    symbol, range: ui.timeframe, mode: ui.chartMode === "candle" ? "candles" : "line",
    custom: ui.customFrom && ui.customTo ? { from: ui.customFrom, to: ui.customTo } : null,
    load: chartBars,
    pickDates: () => new Promise((done) => _openCustomRangeModal({ initialFrom: ui.customFrom, initialTo: ui.customTo, onSubmit: done, onCancel: () => done(null) })),
    canTrade: (s) => getState().isAuthed && !_blockReason.get(s) && !isRightsEntitlement(getInstrument(s)),
    onDeal(s, side) {
      if (s === symbol) openOrderSheet(() => render(inst, symbol), inst, side);
      else { _sideNext = { symbol: s, side }; go(`/stocks/${encodeURIComponent(s)}`); }
    },
    // The page takes over the range and the kind of chart that were on.
    onClose({ symbol: s, range, mode, custom }) {
      if (s !== symbol) { go(`/stocks/${encodeURIComponent(s)}`); return; }
      const kind = mode === "candles" ? "candle" : "area";
      const same = range === ui.timeframe && (range !== "CUSTOM" || (custom?.from === ui.customFrom && custom?.to === ui.customTo));
      ui.chartMode = kind;
      if (same) { render(inst, symbol); return; }
      ui.timeframe = range; ui.interval = null;
      if (custom) { ui.customFrom = custom.from; ui.customTo = custom.to; }
      ui.zoom = { scale: 1, centerMs: null, manualPan: false };
      reloadHistory(inst, symbol);
      startHistoryPoll(inst, symbol);
    },
  });
}

function exitChartFs({ rerender = true } = {}) {
  if (!_chartFs) return;
  _chartFs = false;
  _chartFsDims = null;
  document.body.classList.remove("chart-fs-open");
  try { screen.orientation?.unlock?.(); } catch {}
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  _chartFsLayer(false);
  const r = _chartFsRerender;
  _chartFsRerender = null;
  if (isUi2()) ui.zoom = { scale: 1, centerMs: null, manualPan: false };   // the page's chart has its own zoom
  if (rerender) r?.();
}

if (typeof window !== "undefined") {
  // Esc inside the browser's full screen leaves it without a keydown.
  document.addEventListener("fullscreenchange", () => {
    if (_chartFs && !document.fullscreenElement) exitChartFs();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && _chartFs && !document.querySelector(".modal-overlay")) exitChartFs();
  });
  window.addEventListener("resize", () => {
    if (!_chartFs) return;
    clearTimeout(_chartFsResizeT);
    _chartFsResizeT = setTimeout(() => { _chartFsDims = null; _chartFsRerender?.(); }, 150);
  });
}

// ---- New look: the order sheet a phone opens from the Sell / Buy bar ----
// ui.sheet says whether it is open, so every redraw draws it the same way.
// The phone's Back button closes it (js/layers.js). While an order is on its
// way it stays: the answer is said in it.
const _sheetLayer = layerSwitch(() => closeOrderSheet(), { hold: () => !!_steps?.busy?.() });
let _sheetRerender = null;
let _steps = null;            // the order steps in the sheet (stock/orderSteps.js)

function openOrderSheet(rerender, inst, side) {
  if (ui.side !== side) { ui.side = side; ui.qty = inst.kind === "MF" ? 0.5 : 1; }
  ui.sheet = true;
  ui.sellWhy = false;
  _sheetRerender = rerender;
  _steps?.open?.();
  document.documentElement.classList.add("u2-sheet-open");
  _sheetLayer(window.innerWidth < 900);   // from 900 px the form stands beside the page
  rerender();
  document.querySelector("#main .s2-sheet")?.focus({ preventScroll: true });
}

function closeOrderSheet({ leaving = false, rerender = true } = {}) {
  if (!leaving && ui.sheet && _steps?.busy?.()) return;
  document.documentElement.classList.remove("u2-sheet-open");
  if (!ui.sheet) return;
  ui.sheet = false;
  _sheetLayer(false);
  const r = _sheetRerender;
  _sheetRerender = null;
  if (rerender) r?.();
}

function leaveView2() {
  closeOrderSheet({ leaving: true, rerender: false });
  const d = document.documentElement;
  d.classList.remove("u2-scrolled");
  if (!/^\/stocks\/[^/]+/.test(location.pathname)) d.removeAttribute("data-u2page");
}

if (typeof window !== "undefined") {
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && ui.sheet && !document.querySelector(".modal-overlay, .term-pop-overlay")) closeOrderSheet();
  });
  // An order went through (stock/orderFlow.js): the sheet has done its job.
  window.addEventListener("ss:order-placed", () => { if (ui.sheet) closeOrderSheet(); });
  // The bar at the top picks up the name and price once the big ones scroll away.
  window.addEventListener("scroll", () => {
    const d = document.documentElement;
    if (d.getAttribute("data-u2page") !== "stock") return;
    d.classList.toggle("u2-scrolled", window.scrollY > 64);
  }, { passive: true });
}

// ---- The chart on the page in the new look ------------------------------
// components/valueChart.js draws it into a box the page's redraws never touch
// (data-keep), so a finger on the line keeps its reading while prices come in.
// Full screen still uses charts.js: it has the price and date scales.
let _line = null;        // { host, chart, key, mode, zoom }
const istTime = (ms, o) => new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", ...o });

/** The bars as the chart takes them, or null when the old drawing is used. */
function lineModel(inst, symbol, bars, span, base) {
  const candles = ui.chartMode === "candle";
  const src = inst.kind === "MF" && candles ? _synthMfDayOverDayOhlc(bars) : bars;
  const pts = src.filter((k) => Number.isFinite(k.c)).map((k) => ({ t: k.t, v: k.c, o: k.o, h: k.h, l: k.l, vol: k.v }));
  if (!pts.length) return null;
  const byDay = pts.length < 2 || (pts[pts.length - 1].t - pts[0].t) / (pts.length - 1) > 43200000;
  const day = (t) => istTime(t, { day: "numeric", month: "short", ...(byDay ? { year: "numeric" } : {}) });
  const vol = (p) => (p.vol > 0 ? [`Volume ${Math.round(p.vol).toLocaleString("en-IN")}`] : []);
  return {
    pts, candles, span: ui.timeframe === "1D" ? span : null, even: true, rebase: true,
    start: base ?? pts[0].v, band: (v) => priceBand(v), foot: 14, note: false, zoom: true,
    label: `${inst.name || symbol}, ${ui.timeframe === "MAX" ? "all years" : ui.timeframe === "CUSTOM" ? "your dates" : ui.timeframe}`,
    format: (v) => formatPrice(Math.round(v)),
    stamp: (t) => (byDay ? day(t) : `${day(t)}, ${istTime(t, { hour: "2-digit", minute: "2-digit" })}`),
    more: (p) => (candles && inst.kind !== "MF" ? [`Open ${formatPrice(Math.round(p.o))}`, `High ${formatPrice(Math.round(p.h))}`, `Low ${formatPrice(Math.round(p.l))}`, ...vol(p)] : vol(p)),
    onZoom: (times) => { if (_line) _line.zoom = times; paintLineZoom(); },
  };
}

const lineZoomText = () => (_line?.zoom > 1.001 ? `${_line.zoom.toFixed(1)}×` : "");
function paintLineZoom() {
  const b = document.getElementById("line-unzoom"), t = lineZoomText();
  if (b) { b.hidden = !t; b.textContent = `Reset zoom (${t || "1.0×"})`; }
}

function syncLine(symbol, m) {
  const host = document.querySelector("#stock-chart-host[data-keep]");
  if (!host) { _line?.chart.destroy(); _line = null; return; }
  if (!m) return;                                  // another range is loading: the old line stays, dimmed
  const key = `${symbol} ${ui.timeframe} ${ui.customFrom || ""} ${ui.customTo || ""}`;
  if (_line && (_line.host !== host || _line.symbol !== symbol || !host.querySelector("canvas"))) { _line.chart.destroy(); _line = null; }
  if (!_line) _line = { host, symbol, zoom: 1, chart: mountValueChart(host, m) };
  else _line.chart.set({ ...m, still: _line.key === key && _line.mode === ui.chartMode });
  _line.key = key; _line.mode = ui.chartMode; _line.bars = liveHistory;
}

// The chart drawing alone (the new look wraps it in its own box).
function chartSvg2(inst, chartView, xAxisRange, base = null) {
  // On the page: the line and nothing else. Full screen is for study, so the
  // price and date text come back there.
  const opts = { height: computeChartHeight(), width: computeChartWidth(), xAxisRange, base, bare: !_chartFs, barePad: window.innerWidth < 900 ? 16 : 0 };
  try {
    if (inst.kind === "MF") {
      return ui.chartMode === "candle"
        ? stockChart(_synthMfDayOverDayOhlc(chartView), { ...opts, mode: "candle" })
        : stockChart(chartView, { ...opts, mode: "area" });
    }
    return stockChart(chartView, { ...opts, mode: ui.chartMode });
  } catch (e) {
    console.warn("[stock chart] draw failed:", e);
    return "";
  }
}

function computeChartHeight() {
  if (typeof window === "undefined") return 360;
  if (_chartFs) return _chartFsDims?.h ?? Math.max(200, window.innerHeight - (window.innerWidth < 640 ? 200 : 150));
  // New look: the same rule as .s2-host in css/ui.css.
  if (isUi2()) return Math.round(Math.min(340, Math.max(220, window.innerHeight * 0.36)));
  return Math.round(Math.min(360, Math.max(260, window.innerHeight * 0.44)));
}

function computeChartWidth() {
  if (typeof window === "undefined") return 800;
  const iw = window.innerWidth;
  if (_chartFs) return _chartFsDims?.w ?? Math.max(280, iw - 40);
  if (isUi2()) {
    if (iw < 900) return Math.max(280, iw);   // new look: the chart runs edge to edge
    // Beside the 360 px order box: as wide as its column really is. At a fixed
    // 800 the picture was stretched to 1032 px on a full HD screen, grew taller
    // than .s2-host and ran over the range buttons.
    const host = document.getElementById("stock-chart-host")?.clientWidth;
    if (host) return host;
    const m = document.querySelector(".main");
    const pad = m ? getComputedStyle(m) : null;
    const col = m ? m.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight) - 392 : 0;
    return col > 400 ? Math.round(col) : 740;
  }
  if (iw >= 640) return 800;
  // 48 px accounts for card padding + page gutters (≈ 2 × var(--sp-3)).
  return Math.max(280, Math.min(440, iw - 48));
}

export function renderStockDetail(main, params) {
  // Old placeholder fund links (/stocks/MF_NIFTY50_INDEX) move to the real
  // scheme page, replacing the history entry so Back doesn't bounce.
  const canonical = canonicalSymbol(params.symbol);
  if (canonical !== params.symbol) {
    go(`/stocks/${encodeURIComponent(canonical)}`, { replace: true });
    return;
  }
  const symbol = params.symbol;
  const inst = getInstrument(symbol);
  // A share with a new name: its page is under that name now. Whoever still
  // holds it under the old one stays here and is told why nothing trades.
  const next = inst?._stub || inst?.listed === false ? newName(symbol) : null;
  if (next) {
    const move = () => !(Number(getState().holdings?.[symbol]?.qty) > 0) && (go(`/stocks/${encodeURIComponent(next.symbol)}${location.search}`, { replace: true }), true);
    let signedIn = false;
    try { signedIn = !!localStorage.getItem("ss.sb.session.v1"); } catch {}
    // Opened from a link, the holdings are not here yet: decided when they are.
    if (signedIn && !getState().holdingsAt) {
      const off = subscribe((s) => { if (s.holdingsAt) { off(); window.removeEventListener("ss:navigate", off); move(); } });
      window.addEventListener("ss:navigate", off, { once: true });
    } else if (move()) return;
    _blockReason.set(symbol, renamedWords(symbol));
  }
  // Throttled to one row per symbol per minute in track.js, so a
  // re-render or a quick back-and-forth does not inflate the count.
  track("stock_view", symbol, { sector: inst?.sector || null, kind: inst?.kind || null });
  resetHeadsUp(symbol);
  if (!inst) {
    main.innerHTML = `<div class="empty-state"><span class="emoji">${lineIcon("search", { size: 48 })}</span><h3>Instrument not found</h3><p>Symbol "${symbol}" isn't in the universe.</p><a href="/stocks" class="btn btn-primary">Back</a></div>`;
    return;
  }

  // The behaviour detectors read a year of real closes. Never in front of an
  // order (11 s of a 19 Oct limit sell was this plus a quote fetch): loaded
  // in the background, now for anything the user holds, else on the first
  // touch of the trade box (wired in render).
  if (getState().holdings?.[symbol] && inst.kind !== "MF") primeRealCloses(symbol);

  if (inst.kind !== "MF" && !_blockReason.has(symbol)) {
    loadBlockReason(symbol).then((why) => { if (why && location.pathname.includes(encodeURIComponent(symbol))) render(activeInst || inst, symbol); });
  }

  // Cancel any previous mount's pending work
  _cancelToken.cancelled = true;
  _cancelToken = { cancelled: false };
  const myToken = _cancelToken;

  // Hotfix52a: on hard-reload of an MF detail URL, the mfFull.json
  // bundle may not be loaded yet — getInstrument returns a bare stub
  // with no nav, no name, no AMC. The header price would fall through
  // to the synthetic walk-anchor (Rs.4,286 for MF_100033 etc.) and the
  // title would show the raw 'MF_100033' code. Kick the MF universe
  // load and re-render with the real instrument data when it resolves.
  if (symbol.startsWith("MF_") && (!inst.name || inst.name === symbol || typeof inst.nav !== "number")) {
    ensureMfUniverseLoaded().then(() => {
      if (myToken.cancelled) return;
      const fresh = getInstrument(symbol);
      // onFunds below has drawn it already when the list came in just now.
      if (fresh && fresh !== activeInst && fresh.name && fresh.name !== symbol) {
        // Hotfix53b: also reassign activeInst so the periodic polls
        // below (subscribe + subscribeToQuotes) re-render with the
        // fresh inst on subsequent ticks. Without this the title
        // flipped back to 'MF_100037' every 12 seconds when the poll
        // re-rendered with the stale bare-stub.
        activeInst = fresh;
        render(activeInst, symbol);
      }
    }).catch(() => {});
  }
  // Same upgrade for equities/ETFs: a cold load of /stocks/<SYM> can run
  // before universeFull.json lands, leaving a bare stub (name = symbol,
  // sector "Unknown", exchange unknown) on screen until something else
  // happens to re-render. Swap in the Tier-2 row as soon as it arrives.
  if (!symbol.startsWith("MF_") && inst._stub) {
    ensureUniverseLoaded().then(async () => {
      if (myToken.cancelled) return;
      const fresh = getInstrument(symbol);
      if (fresh && !fresh._stub) {
        activeInst = fresh;
        render(activeInst, symbol);
        return;
      }
      // U6: still unknown with the whole universe loaded. A listing the
      // universe has missed still has a quote, and a stock we have a page
      // for (SECURKLOUD) keeps it; with neither there is no such stock, so
      // say so instead of an empty trading page called "Unknown".
      if (bootTitleFor(location.pathname.replace(/\/+$/, ""))) return;
      const q = await freshTradeQuote(inst);
      if (myToken.cancelled || q) return;
      _notFoundSym = symbol;
      render(activeInst, symbol);
      onLeave();   // nothing to poll for a stock that does not exist
    }).catch(() => {});
  }

  setUi({
    side: "BUY",
    qty: inst.kind === "MF" ? 0.5 : 1,
    timeframe: "1M",
    // One NAV a day: a fund's "candle" is a flat tick, so funds open on Line.
    // The new look opens every chart as a line; candles are one tap away.
    chartMode: inst.kind === "MF" || isUi2() ? "area" : "candle",
    orderType: "MARKET", limitPrice: 0,
    zoom: { scale: 1, centerMs: null, manualPan: false },
    interval: null,
  });
  if (isUi2()) document.documentElement.setAttribute("data-u2page", "stock");
  _prevLastDataMs = null;
  _gestureActive = false;
  liveQuote = null;
  liveHistory = null;
  liveFundamentals = null;
  qtySelectorHandle?.destroy?.();
  setQtySelectorHandle(null);
  _steps?.destroy?.();
  _steps = null;
  clearTradeBusy();
  _refresh = { busy: false, note: "" };

  // Prefill liveQuote ONLY if the cache entry is fresh. This avoids the
  // "flash of stale price" bug where the page used to paint inst.price
  // (the seeded universe price, possibly months old) for 5-15 seconds
  // before the first poll landed. Fresh cache → instant paint with real
  // prices. No fresh cache → render() falls through to the price-block
  // skeleton and waits for the poll.
  const preQuote = inst.kind !== "MF" ? getFreshCachedQuote(symbol) : null;
  if (preQuote && preQuote.source !== "synthetic") liveQuote = preQuote;
  _noPrice = false;

  // Hotfix53b: mutable instance reference. The subscribe/poll callbacks
  // below close over this variable by reference, so when Hotfix52a's
  // ensureMfUniverseLoaded resolves and assigns a fresh inst, every
  // subsequent render() call (state ticks, 12s quote polls, history
  // poll) picks up the new instrument. Without this, the polling cycle
  // re-rendered with the stale bare-stub inst every 12s and reverted
  // the title back to 'MF_100037'.
  let activeInst = inst;
  render(activeInst, symbol);
  // The fund list came in: late, after a failed try, or anew for a page left
  // open overnight.
  const onFunds = async () => {
    if (myToken.cancelled || !symbol.startsWith("MF_")) return;
    activeInst = getInstrument(symbol) || activeInst;
    // A fund's quote is its NAV: the old one stood beside the new day until the next poll.
    const nav = await getQuote(symbol, { bustCache: true }).catch(() => null);
    if (myToken.cancelled) return;
    if (nav && nav.source !== "synthetic") liveQuote = nav;
    if (!_gestureActive) render(activeInst, symbol);
  };
  window.addEventListener("ss:mf-universe-loaded", onFunds);
  // Guard: any render() call during an in-flight zoom/pan gesture replaces
  // main.innerHTML and wipes the SVG mid-gesture. Defer until the next
  // tick lands after the gesture ends. render() is idempotent so skipping
  // a single tick produces no user-visible side-effect other than a
  // slightly-staler-by-12s price that auto-heals on the next tick.
  const unsub = subscribe(() => {
    if (myToken.cancelled || _gestureActive) return;
    render(activeInst, symbol);
  });
  const pollUnsub = subscribeToQuotes([symbol], (quotes) => {
    if (myToken.cancelled) return;
    loadDayEnd(activeInst, symbol);   // also the first thing when the page is looked at again
    if (quotes[symbol]) {
      // "synthetic" is a drawn walk: no source has a price for this share now.
      if (quotes[symbol].source !== "synthetic") liveQuote = quotes[symbol];
      _noPrice = !liveQuote;
      if (_gestureActive) return;    // defer render until gesture ends
      render(activeInst, symbol);
    }
  }, 12_000);  // 12s refresh on the currently-open stock
  const onLeave = () => {
    myToken.cancelled = true;
    unsub?.();
    pollUnsub?.();
    window.removeEventListener("ss:mf-universe-loaded", onFunds);
    if (_historyPoll) { clearInterval(_historyPoll); _historyPoll = null; }
    if (_historyAbortCtrl) { try { _historyAbortCtrl.abort(); } catch {} _historyAbortCtrl = null; }
    if (_zoomDetach) { _zoomDetach(); _zoomDetach = null; }
    if (_hoverDetach) { try { _hoverDetach(); } catch {} _hoverDetach = null; }
    _wireAbort?.abort();
    _gestureActive = false;
    exitChartFs({ rerender: false });
    leaveView2();
    _line?.chart.destroy(); _line = null;
  };
  window.addEventListener("ss:navigate", onLeave, { once: true });
  if (_sideNext?.symbol === symbol && isUi2() && getState().isAuthed) openOrderSheet(() => render(activeInst, symbol), activeInst, _sideNext.side);
  _sideNext = null;
  // Fetch history
  (async () => {
    try {
      const tf = TF_MAP[ui.timeframe] || TF_MAP["1M"];
      // Honour ui.interval if the user has zoomed in (overrides the
      // timeframe's default granularity with a finer one, e.g. "1m").
      const interval = ui.interval ?? tf.interval;
      // MF branch — real NAV history from mfapi.in via /api/mf-history.
      // Equities + ETFs go through the Yahoo path with 1D-fallback to last
      // trading session on weekends/holidays/pre-market.
      const h = inst.kind === "MF"
        ? await getMfHistory(symbol, ui.timeframe)
        : await loadHistoryWithFallback(symbol, tf, interval);
      if (myToken.cancelled) return;
      if (h) {
        liveHistory = h;
        if (h.ohlc?.length) _prevLastDataMs = h.ohlc[h.ohlc.length - 1].t;
        render(inst, symbol);
      }
    } catch (e) { console.warn("history:", e); }
  })();

  // For 1D intraday, poll history every 30 s during market hours so new
  // 5-min candles appear without a page reload. Uses refreshHistory()
  // (NOT reloadHistory) so liveHistory is never null'd mid-render —
  // that would flash the skeleton every 30s, which is worse UX than
  // staleness. AbortController prevents in-flight pile-ups when polls
  // overlap.
  startHistoryPoll(inst, symbol);

  // Fetch fundamentals. This was missing — liveFundamentals was declared
  // but never populated, so the Fundamentals card sat on "Loading…" forever
  // and fell back to universe.js static values + synthetic 52W range.
  (async () => {
    try {
      if (inst.kind === "MF") return;   // MFs don't have per-share fundamentals
      const f = await getFundamentals(symbol);
      if (myToken.cancelled) return;
      if (f) {
        liveFundamentals = f;
        render(inst, symbol);
        // Re-attempt the deferred STOCK_INTRO now that PE/MarketCap are
        // available — without this, intros for any stock that was opened
        // before fundamentals landed would never fire.
        maybeFireStockIntro();
      }
    } catch (e) { console.warn("fundamentals:", e); }
  })();

  // Stock intro coach (non-blocking, first view only).
  // Per Landing F: hand-typed inst.pe / inst.marketCap fields are gone
  // from the universe shape. The intro template reads instrument data to
  // generate "{NAME} is a {SECTOR} company. P/E is {pe}, ..." — so when
  // the live fundamentals haven't landed yet OR the sector is unknown
  // ("Other") we DEFER the intro until /api/fundamentals returns. Without
  // this guard the coach feed gets permanently polluted with
  // "RELIANCE is a Other company. P/E is —" gibberish that survives
  // localStorage reloads.
  const existing = getState().coachMessages.some(m => m.eventType === "STOCK_INTRO" && m.triggerSymbol === symbol);
  function fireStockIntro(event) {
    coach(event).then(msg => {
      if (myToken.cancelled) return;
      msg.triggerSymbol = symbol;
      recordCoachMessage(msg);
    }).catch(error => {
      console.warn("[stock-detail] intro coach message failed:", error?.message || error);
    });
  }
  function maybeFireStockIntro() {
    if (existing || inst._stub) return;
    if (inst.kind === "MF") {
      // MFs don't have PE/sector — fire with a different template path.
      fireStockIntro({ type: "STOCK_INTRO", symbol, instrument: inst });
      return;
    }
    // Equity / ETF: require both a real sector AND live fundamentals
    // (PE in particular — the intro template references it). If either
    // is missing, defer; the fundamentals fetch above will retrigger
    // render() once data lands and we'll come through here again.
    // Prefer the live Tickertape sector over the universe sector — Tickertape
    // ships the GIC sector ("Financials", "Consumer Staples", "Energy") which
    // is more accurate and up-to-date than build-universe.mjs's sector
    // assignment ("Banking", "Food", etc. derived from NSE Industry overlay).
    // E.g. HDFCBANK universe="Banking" but Tickertape says "Financials";
    // ADFFOODS universe="Food" but Tickertape says "Consumer Staples".
    const liveSector = liveFundamentals?.sector || inst.sector;
    const hasSector = liveSector && liveSector !== "Other" && liveSector !== "Unknown";
    const hasPE = liveFundamentals?.pe_ratio != null;
    if (!hasSector || !hasPE) return;
    fireStockIntro({
      type: "STOCK_INTRO",
      symbol,
      instrument: {
        ...inst,
        pe: liveFundamentals.pe_ratio,
        marketCap: liveFundamentals.market_cap,
        sector: liveSector,   // override stale universe sector
      }
    });
  }
  maybeFireStockIntro();
}

// Reload — used on TF change. Nulls liveHistory first so the skeleton
// shows while the new TF loads (intentional UX — switching TF is an
// explicit action so the user expects to wait).
async function reloadHistory(inst, symbol) {
  const myToken = _cancelToken;
  const tf = TF_MAP[ui.timeframe] || TF_MAP["1M"];
  const interval = ui.interval ?? tf.interval;
  liveHistory = null;
  // Clear sticky-edge baseline — the next fetch belongs to a different
  // (timeframe, interval) combo, and comparing timestamps across those
  // would produce nonsense sticky-shift math.
  _prevLastDataMs = null;
  render(inst, symbol);
  // Hotfix48b: CUSTOM range fetch path. Sends from/to dates to the
  // backend instead of a preset range. Picks an interval based on the
  // span: <1y -> 1d, 1-5y -> 1wk, >5y -> 1mo. mfapi.in only takes preset
  // ranges, so a fund loads ALL and is cut to the dates here.
  let h;
  if (ui.timeframe === "CUSTOM" && ui.customFrom && ui.customTo) {
    if (inst.kind === "MF") {
      h = await getMfHistory(symbol, "ALL").catch(() => null);
      const from = Date.parse(`${ui.customFrom}T00:00:00+05:30`), to = Date.parse(`${ui.customTo}T23:59:59+05:30`);
      // lastTwo: the newest NAVs, for the day change, which is not about the range.
      if (h) h = { ...h, lastTwo: h.ohlc.slice(-2), ohlc: h.ohlc.filter((k) => k.t >= from && k.t <= to) };
    } else {
      const dayMs = 86400000;
      const span = (new Date(ui.customTo) - new Date(ui.customFrom)) / dayMs;
      const customInterval = span < 365 ? "1d" : span < 5 * 365 ? "1wk" : "1mo";
      h = await getHistory(symbol, "1y", customInterval, {
        from: ui.customFrom, to: ui.customTo,
      }).catch(() => null);
    }
  } else if (inst.kind === "MF") {
    h = await getMfHistory(symbol, ui.timeframe).catch(() => null);
  } else {
    h = await loadHistoryWithFallback(symbol, tf, interval).catch(() => null);
  }
  if (myToken.cancelled) return;
  if (h) {
    liveHistory = h;
    if (h.ohlc?.length) _prevLastDataMs = h.ohlc[h.ohlc.length - 1].t;
    render(inst, symbol);
  }
}

// Refresh — used by the 30-second 1D poll. Does NOT null liveHistory
// (no skeleton flash); the new fetch silently replaces the old data
// and the next render paints the additional candle. AbortController
// cancels any previous in-flight refresh so slow responses can't
// overwrite a fresher one.
//
// CRITICAL: noCache:true. getHistory has a 10-minute in-memory cache
// (HISTORY_TTL_MS) so a naive poll would return the same ohlc array
// 20 times in a row between 11:00 and 11:10 IST — defeating the entire
// point of polling. Passing noCache forces the underlying /api/history
// fetch each tick, picking up newly-closed 5-min candles as they land.
// The server-side cache (Vercel edge + upstream Yahoo's own caching)
// still absorbs the load; only OUR in-memory cache is bypassed here.
async function refreshHistory(inst, symbol) {
  const myToken = _cancelToken;
  // Defer the refresh if the user is in the middle of a zoom/pan gesture.
  // Replacing main.innerHTML mid-gesture would wipe the in-flight SVG
  // transform and break the pinch halfway. The next 30-s tick picks it up.
  if (_gestureActive) return;
  if (_historyAbortCtrl) { try { _historyAbortCtrl.abort(); } catch {} }
  _historyAbortCtrl = new AbortController();
  const sig = _historyAbortCtrl.signal;
  try {
    const tf = TF_MAP[ui.timeframe] || TF_MAP["1M"];
    // Honour ui.interval if the user has zoomed in. The Vercel edge cache
    // on /api/history keys per (symbol, range, interval) so switching
    // intervals gets a distinct cache entry, not a stale hit.
    const interval = ui.interval ?? tf.interval;
    const h = await getHistory(symbol, tf.range, interval, { signal: sig, noCache: true });
    if (sig.aborted || myToken.cancelled) return;
    if (h?.ohlc?.length) {
      // Sticky-right-edge: if we are zoomed in AND the user has not
      // explicitly panned, shift centerMs forward by the delta between
      // the new latest candle and the old one so the zoomed window
      // keeps tracking live. Detection: the rightmost visible edge
      // before this refresh must have been at/past the prev lastDataMs
      // (the user was watching live). Otherwise freeze the window
      // (user panned left at some point without flipping manualPan).
      const prevLast = _prevLastDataMs;
      const newLast = h.ohlc[h.ohlc.length - 1].t;
      if (
        ui.timeframe === "1D"
        && ui.zoom.scale > 1
        && !ui.zoom.manualPan
        && Number.isFinite(prevLast)
        && Number.isFinite(newLast)
        && newLast > prevLast
        && ui.zoom.centerMs != null
      ) {
        // Was the previous visible right edge at or past prevLast?
        const win = todaysMarketWindowMs();
        if (win) {
          const totalSpan = win.toMs - win.fromMs;
          const prevSpan = totalSpan / ui.zoom.scale;
          const prevRightEdge = ui.zoom.centerMs + prevSpan / 2;
          if (prevRightEdge >= prevLast - 1000) {
            // User was watching live — scoot centerMs forward to follow.
            ui.zoom.centerMs += (newLast - prevLast);
          }
        }
      }
      _prevLastDataMs = newLast;
      liveHistory = h;
      render(inst, symbol);
    }
  } catch (e) {
    if (e?.name !== "AbortError") console.warn("[refreshHistory]", e?.message || e);
  }
}

// Apply a zoom commit from chartZoom.js. Called on wheel-stop / pinch-end
// / pan-end. Updates ui.zoom state (which the next render uses to narrow
// xAxisRange), and on 1D ALSO swaps ui.interval if the zoom level crosses
// a granularity threshold (5m → 2m → 1m) and re-fetches. Works on every
// timeframe now — non-1D TFs just narrow the visible window without
// changing interval (Yahoo's constraints make per-TF interval ladders
// fiddly; users still get meaningful zoom behaviour).
async function applyZoomCommit(inst, symbol, next) {
  const newScale = next.scale;
  const newCenter = next.centerMs;
  const newManualPan = next.manualPan;

  // Persist state first so render() sees the new zoom.
  ui.zoom = { scale: newScale, centerMs: newCenter, manualPan: newManualPan };

  // Granularity ladder is 1D-only. On other timeframes the interval
  // stays at TF_MAP[timeframe].interval; zoom just narrows the visible
  // window over the existing candles, with Y-axis auto-fit doing the
  // heavy lifting for visible-price-range refinement.
  // Funds have one NAV a day, so there is no finer interval to fetch.
  if (ui.timeframe === "1D" && inst.kind !== "MF") {
    const newInterval = intervalForScale(newScale);
    const curInterval = ui.interval ?? (TF_MAP["1D"]?.interval ?? "1m");
    const intervalChanged = newInterval !== curInterval;
    ui.interval = (newScale <= 1) ? null : newInterval;

    if (intervalChanged) {
      // Fire a fresh fetch for the new granularity. No skeleton flash —
      // reuse refreshHistory's "update in place" semantics. If the
      // fetch is slow the old candles stay visible until it lands.
      const myToken = _cancelToken;
      if (_historyAbortCtrl) { try { _historyAbortCtrl.abort(); } catch {} }
      _historyAbortCtrl = new AbortController();
      const sig = _historyAbortCtrl.signal;
      try {
        const tf = TF_MAP["1D"];
        const h = await getHistory(symbol, tf.range, newInterval, { signal: sig });
        if (sig.aborted || myToken.cancelled) return;
        if (h?.ohlc?.length) {
          liveHistory = h;
          _prevLastDataMs = h.ohlc[h.ohlc.length - 1].t;
        }
      } catch (e) {
        if (e?.name !== "AbortError") console.warn("[applyZoomCommit]", e?.message || e);
      }
    }
  }
  render(inst, symbol);
}

// Reset zoom back to full session 1x. Dropped back to TF_MAP default
// interval (1m post-Hotfix62c) so the user sees the same "stable"
// view they started with.
function resetZoom(inst, symbol) {
  if (ui.zoom.scale === 1 && ui.interval == null) return;   // already reset
  ui.zoom = { scale: 1, centerMs: null, manualPan: false };
  ui.interval = null;
  // Refetch at the coarser interval — reuse reloadHistory so the
  // skeleton flashes briefly (acceptable for an explicit user action).
  reloadHistory(inst, symbol);
}

/** The last minutes of the day, once after the close (data/dayEnd.js). */
async function loadDayEnd(inst, symbol) {
  const before = liveHistory, seen = seenOf(before), myToken = _cancelToken;
  if (ui.timeframe !== "1D" || !seen || inst.kind === "MF" || document.hidden || _gestureActive || marketStatus().open) return;
  if (document.body.classList.contains("f2-on")) return;   // the full-screen chart lies over it and asks itself
  const interval = ui.interval ?? TF_MAP["1D"].interval;
  if (!endTurn(`page|${symbol}|${interval}`, seen)) return;
  const h = await loadHistoryWithFallback(symbol, TF_MAP["1D"], interval, { dayEnd: true }).catch(() => null);
  if (myToken.cancelled || liveHistory !== before || !endCame(h, seen)) return;
  liveHistory = h;
  _prevLastDataMs = h.ohlc[h.ohlc.length - 1].t;
  render(inst, symbol);
}

// Start (or restart) the 30-second 1D refresh poll. Idempotent — clears
// the previous interval first so calling twice doesn't double-fire.
function startHistoryPoll(inst, symbol) {
  if (_historyPoll) clearInterval(_historyPoll);
  _historyPoll = setInterval(() => {
    if (_cancelToken.cancelled) return;
    if (ui.timeframe !== "1D") return;
    if (!marketStatus().open) { loadDayEnd(inst, symbol); return; }
    refreshHistory(inst, symbol);
  }, 30_000);
}

// Symbol shown as "no such stock" (U6); render() keeps showing that view
// through the quote polls and subscriptions that would redraw the page.
let _notFoundSym = null;

function renderStockNotFound(main, symbol) {
  const sym = escapeHtml(symbol);
  main.innerHTML = `
    <div class="empty-state" style="padding-top: var(--sp-12);">
      <span class="emoji" aria-hidden="true">${lineIcon("search", { size: 48 })}</span>
      <h1 style="font-size: var(--text-xl); margin: var(--sp-2) 0;">No stock called ${sym}</h1>
      <p>We couldn't find <strong>${sym}</strong> on the NSE or BSE. It may be misspelt, renamed or delisted.</p>
      <a href="/stocks" class="btn btn-primary">Search Markets</a>
    </div>`;
  document.title = `${symbol} not found | StockSaathi`;
  let robots = document.querySelector('meta[name="robots"]');
  if (!robots) { robots = document.createElement("meta"); robots.name = "robots"; document.head.appendChild(robots); }
  robots.content = "noindex, follow";
}

function render(inst, symbol) {
  // Timers and button handlers can still hold the record from before the fund
  // list loaded: no NAV day, no versions. Always draw a fund from the list.
  // The same for a share: a late chart or quote answer put "RELIANCE, Unknown"
  // back over the real name until the next price poll.
  if (symbol.startsWith("MF_") || inst?._stub) inst = getInstrument(symbol) || inst;
  if (_notFoundSym && _notFoundSym === symbol) {
    const m = document.getElementById("main");
    document.documentElement.removeAttribute("data-u2page");
    if (m) renderStockNotFound(m, symbol);
    return;
  }
  // Guard: external render triggers (state subscribe, quote polling,
  // fundamentals fetch) are no-ops while a zoom/pan gesture is in flight.
  // Re-rendering mid-gesture would replace main.innerHTML, destroying the
  // SVG and wiping the Layer-A transform the gesture engine is managing.
  // applyZoomCommit's own render() sails through because commitNow()
  // calls setGestureActive(false) BEFORE invoking onCommit. Quote ticks
  // that land during a gesture are implicitly recovered on the next 12 s
  // tick after gesture-end — liveQuote is updated in place regardless.
  if (_gestureActive) return;
  const main = document.getElementById("main");
  const state = getState();
  const holding = state.holdings[symbol], dividends = ofShare(state.dividends, symbol);

  // Price-block loading state. Mutual funds don't have a live feed so we
  // never show a skeleton for them. Equities: show a skeleton until the
  // first live (or fresh-cache-prefilled) quote lands — better than
  // flashing the seeded universe price for 5-15 seconds while the poll
  // ticks over.
  // On the morning of a split the price turns to the new share size at 09:13.
  liveQuote = quoteNow(symbol, liveQuote) || liveQuote;
  const facts = perShareNow(symbol, liveFundamentals, liveQuote?.pricePaise);
  const priceLoading = inst.kind !== "MF" && !liveQuote;
  // A share without a real price has none here: the order box waits, and the
  // price reads as loading or "No price right now". Funds: the NAV.
  const curPrice = liveQuote?.pricePaise ?? (inst.kind === "MF" ? getPriceAt(symbol, 0) : null);
  const change = liveQuote?.changePct ?? getTodayChange(symbol);
  const dayChangeVal = dayMovePaise(curPrice, change, liveQuote?.changePct != null ? liveQuote.prevClosePaise : null);
  // The before-trade line, drawn with the panel so a quote-tick redraw keeps
  // it as it is. Never from the seeded price: only once a real quote is in.
  const huPanel = headsUpInPanel() && !priceLoading;
  const huNow = huPanel ? headsUpFor(inst, symbol, panelOrder(main, inst, curPrice, holding, { fromUi: true })) : null;
  if (huPanel) noteHeadsUp(symbol, ui.side, huNow, "panel");
  const huHtml = huPanel ? headsUpSlotHtml(huNow) : "";

  // A saved price from before the last session: the move and the line under it name their day.
  const moveDay = inst.kind === "MF" ? "" : beforeSession(liveQuote?.ts);
  const tfSpec = TF_MAP[ui.timeframe] || TF_MAP["1M"];
  // Pre-Hotfix5: historyLoading was forced to false for MFs because there
  // was no MF history fetch — the chart immediately rendered the synthetic
  // stub-walk. Now that getMfHistory() actually fetches real NAV history
  // from /api/mf-history, MFs need the same skeleton-until-resolved
  // behaviour as equities.
  const historyLoading = !liveHistory;
  // Real bars only. The seeded walk is never drawn as a price chart (D2).
  const history = liveHistory?.ohlc?.length ? historyNow(symbol, liveHistory).ohlc : [];
  const noChart = !historyLoading && (liveHistory?.ohlc?.length || 0) < (inst.kind === "MF" ? 1 : 2);
  const eodOnly = liveHistory?.source === "nse_eod";
  // Funds: the move since the previous NAV. There is no intraday feed, so
  // the old "₹0 (0.00%) today" was a placeholder, not a fact.
  let mfPrev = null;
  // curPrice is null until the NAV loads; null minus the previous NAV read
  // as a 100% fall (and the coach card said so).
  const navs = liveHistory?.lastTwo || history;
  // The price before is the last one before the NAV's own day. By the amount alone
  // (the old rule, kept for when that day is unknown) an unchanged NAV, or past
  // prices a day older or newer than the fund list, took the wrong day.
  const navKey = inst.kind === "MF" && inst.nav_date ? String(inst.nav_date).slice(0, 10) : "";
  // A saved copy that ends before the NAV's own day may miss days in between:
  // no move is shown rather than several days' move under one day's name.
  const navGap = !!liveHistory?.stale && !(navKey && navs.length && navDayKey(navs[navs.length - 1].t) >= navKey);
  // A fund with no prices drew an empty box and said nothing. "none": the source did not answer.
  const fundNote = inst.kind !== "MF" ? null
    : noChart ? (liveHistory.source === "none"
      ? ["The chart did not load", "The service that sends past fund prices did not answer. Your money and orders are not affected. Pick a range to try again."]
      : ["No past prices for these dates", "Pick another range."])
    : navGap && navs.length ? ["", `Prices up to ${fmtNavDay(navDayKey(navs[navs.length - 1].t))}. Newer ones may be missing.`] : null;
  const navBefore = navKey && !navGap && curPrice > 0 ? navs.filter((b) => b.c > 0 && navDayKey(b.t) < navKey).pop() : null;
  if (navBefore) mfPrev = navBefore.c;
  else if (inst.kind === "MF" && !navKey && !navGap && navs.length >= 2 && curPrice > 0) {
    const lastBar = navs[navs.length - 1];
    mfPrev = Math.abs(lastBar.c - curPrice) < 1 ? navs[navs.length - 2].c : lastBar.c;
  }
  const mfDelta = mfPrev ? curPrice - mfPrev : null;
  const mfChange = mfPrev ? mfDelta / mfPrev : null;
  // The day that move belongs to, "21 Dec": only when the price before that day is known.
  const navMoveDay = navBefore ? fmtNavDay(inst.nav_date) : "";

  // Merge liveQuote into the last candle so the chart's newest tick matches
  // the header price. Previously the header updated every 12 s from
  // subscribeToQuotes while the chart's last candle close only updated
  // every 30 s when refreshHistory polled — at 11:36 IST the header could
  // read ₹1365.20 while the 11:30 candle still showed its close of
  // ₹1362.80 until a new candle landed. Demo-day foot-gun.
  //
  // Non-mutating derivation: mutating liveHistory.ohlc[N-1] would fight
  // the 30 s refreshHistory poll, which replaces liveHistory with a
  // fresh object from getHistory and would silently reset any in-place
  // write. Deriving a fresh array inside render() runs on every quote
  // tick AND every poll landing — both paths produce a chart that
  // agrees with the header at render time.
  //
  // Applied on EVERY non-MF timeframe now (was 1D-only): on 1W/1M/etc.
  // the last 30m / daily candle also becomes live-ticking, so the
  // "header vs chart" invariant holds regardless of the selected TF.
  // The earlier concern about Y-axis reflow on daily candles is now
  // moot — Y-auto-fit operates on the visible window only, so a 0.1%
  // tick on a month-scale view is invisible, and on a heavy zoom the
  // same tick would show on 1D too (fundamental zoom behaviour).
  let chartOhlc = history;
  // Only fold the live price into a bar from the SAME IST trading day. A bar
  // from an earlier session stretched to today's price draws a candle that
  // never traded.
  const _istDay = (ms) => new Date(ms + 19800000).toISOString().slice(0, 10);
  const _lastBar = history[history.length - 1];
  const _sameDay = !!(_lastBar && liveQuote?.ts && _istDay(_lastBar.t) === _istDay(Number(liveQuote.ts) || Date.parse(liveQuote.ts)));
  if (liveQuote?.pricePaise && history.length && inst.kind !== "MF" && _sameDay) {
    const last = history[history.length - 1];
    const lp = liveQuote.pricePaise;
    chartOhlc = history.slice(0, -1).concat([{
      ...last,
      c: lp,
      h: Math.max(last.h, lp),
      l: Math.min(last.l, lp),
    }]);
  }
  const closes = chartOhlc.map(k => k.c);
  // 1D is measured from yesterday's close, like the number above it. It used to
  // be measured from the day's first price, so a stock that opened high and
  // slipped back drew a red line under a green number. Only when the bars and
  // the price are of the same day.
  const dayBase = ui.timeframe === "1D" && inst.kind !== "MF" && _sameDay && dayChangeVal != null ? curPrice - dayChangeVal : null;

  // sessionWindow — the "full bounds" the zoom gesture engine operates on.
  // Computed for every timeframe so zoom works everywhere, not just 1D:
  //
  //   1D in-window: 09:15 → 15:30 IST today (intraday market hours).
  //                 Chart ALWAYS uses time-axis here so the chart draws
  //                 left→right as the day progresses.
  //   1D out-of-window / weekend / holiday: null — no zoom.
  //   Non-1D (1W/1M/3M/6M/1Y): data-bounded. Covers the first-to-last
  //                 candle's timestamps. Chart uses its original
  //                 index-based mapping at scale=1 (cleaner — no
  //                 overnight / weekend gaps to confuse the user), and
  //                 switches to time-axis only when the user actually
  //                 zooms in.
  let chartXAxisRange = null;
  let sessionWindow = null;
  // Hotfix50c: MF charts now opt into the data-bounded sessionWindow path
  // (was gated behind 'inst.kind !== "MF"'). Zoom + crosshair use the
  // first-to-last candle timestamps, identical to non-1D stocks. AMFI has
  // no intraday so the 1D-time-axis special-case stays equity-only.
  if (inst.kind !== "MF" && ui.timeframe === "1D") {
    const win = todaysMarketWindowMs();
    if (win) {
      // Hotfix64e: isWeekend check removed — todaysMarketWindowMs now
      // returns null on weekends/holidays, so reaching this branch
      // means it's a valid trading day. POST_CLOSE_GRACE_MS keeps the
      // window pinned through 16:00 IST so end-of-day viewers don't
      // see the chart snap to a 5d index axis at the bell.
      const POST_CLOSE_GRACE_MS = 30 * 60 * 1000;
      const inWindow = Date.now() < (win.toMs + POST_CLOSE_GRACE_MS);
      if (inWindow) {
        sessionWindow = { fromMs: win.fromMs, toMs: win.toMs };
      }
    }
    // 1D fallback to last trading session — sessionWindow comes from the
    // actual data range so zoom + crosshair still operate against real
    // candle timestamps. _fallbackLabel is set inside loadHistoryWithFallback.
    // Outside market hours range=1d usually still returns the last session
    // (no fallback label), and requiring the label left 1D unzoomable on
    // weekends and evenings.
    if (!sessionWindow && chartOhlc.length >= 2) {
      sessionWindow = {
        fromMs: chartOhlc[0].t,
        toMs: chartOhlc[chartOhlc.length - 1].t,
      };
    }
  } else if (chartOhlc.length >= 2) {
    // Data-bounded window for non-1D stocks AND for ALL MF timeframes.
    // chartOhlc is the live-injected array so the window right-edge
    // tracks the latest candle.
    sessionWindow = {
      fromMs: chartOhlc[0].t,
      toMs: chartOhlc[chartOhlc.length - 1].t,
    };
  }

  // chartXAxisRange — what gets passed to stockChart, controlling the
  // visible time window. Decides between time-axis and index-axis rendering:
  //   1D in-window: ALWAYS time-axis (even at scale=1, so the session
  //                 frame shows 09:15→15:30 regardless of elapsed time).
  //   Non-1D scale=1: null → index-axis (cleaner multi-day view).
  //   Any scale > 1: time-axis shrunk to the zoom window.
  if (sessionWindow) {
    const mustUseTimeAxis = (ui.timeframe === "1D") || (ui.zoom.scale > 1);
    if (mustUseTimeAxis) {
      if (ui.zoom.scale <= 1) {
        chartXAxisRange = { fromMs: sessionWindow.fromMs, toMs: sessionWindow.toMs };
      } else {
        const totalSpan = sessionWindow.toMs - sessionWindow.fromMs;
        const span = totalSpan / ui.zoom.scale;
        let center = ui.zoom.centerMs ?? (sessionWindow.fromMs + totalSpan / 2);
        let vFrom = center - span / 2;
        let vTo   = center + span / 2;
        if (vFrom < sessionWindow.fromMs) { vTo += (sessionWindow.fromMs - vFrom); vFrom = sessionWindow.fromMs; }
        if (vTo > sessionWindow.toMs)     { vFrom -= (vTo - sessionWindow.toMs); vTo = sessionWindow.toMs; }
        chartXAxisRange = { fromMs: vFrom, toMs: vTo };
      }
    }
  }

  // Multi-day charts zoom in TRADING time: the zoom window is measured in
  // bars and the visible bars are drawn side by side. Zooming used to switch
  // to a clock-time axis, so on 1M (30-minute bars, market open 6h15m a day)
  // ~75% of the zoomed chart was empty nights, weekends and holidays, with
  // the candles squeezed into islands between them. 1D keeps its clock axis
  // (one session, 09:15 to 15:30, no gaps to hide).
  let chartView = chartOhlc;
  const barZoom = !(inst.kind !== "MF" && ui.timeframe === "1D") && chartOhlc.length >= 2;
  if (barZoom) {
    const n = chartOhlc.length;
    sessionWindow = { fromMs: 0, toMs: n - 1 };      // bar units for chartZoom
    chartXAxisRange = null;
    // Never zoom past ~12 bars: 8× of a 24-point fund month left three.
    const barMaxScale = Math.max(1, Math.min(8, (n - 1) / 11));
    sessionWindow.maxScale = barMaxScale;
    const scale = Math.min(ui.zoom.scale, barMaxScale);
    if (scale > 1) {
      const span = (n - 1) / scale;
      let c = Number.isFinite(ui.zoom.centerMs) && ui.zoom.centerMs <= n ? ui.zoom.centerMs : (n - 1) / 2;
      let a = c - span / 2, b = c + span / 2;
      if (a < 0) { b -= a; a = 0; }
      if (b > n - 1) { a -= b - (n - 1); b = n - 1; }
      chartView = chartOhlc.slice(Math.max(0, Math.floor(a)), Math.min(n, Math.ceil(b) + 1));
      if (chartView.length < 2) chartView = chartOhlc.slice(-2);
    }
  }
  // 1D candles of a thinly traded stock: many minutes have no trade, so a
  // 1-minute chart is a scatter of dashes and gaps (20MICRONS had 200 of 375
  // minutes). Groww draws its 1D candles from 5-minute bars for the same
  // data. We pick the smallest bar that fills most of its slots on screen,
  // so TCS keeps 1-minute candles and 20MICRONS gets 5-minute ones. The line
  // view keeps every minute.
  if (inst.kind !== "MF" && ui.timeframe === "1D" && ui.chartMode === "candle") {
    chartView = adaptiveIntradayBars(chartView, chartXAxisRange, computeChartWidth());
  }

  // 52-week high/low come only from live fundamentals (renderFundamentals);
  // the seeded walk's range is invented and is never shown (D1).
  const hi = null, lo = null;
  const isWatched = watchedNames(state.watchlist, symbol).length > 0;

  const dataSource = liveQuote?.source === "yahoo" || liveQuote?.source === "finnhub"
    ? { label: "Live", live: true }
    : { label: "Cached", live: false };
  const ms = marketStatus();
  const shutToday = ms.isHoliday || ms.istDay === "sat" || ms.istDay === "sun";

  // ===================================================================
  // After-hours AMO mode — mirror Groww.
  // When NSE is closed, Market orders are disabled. The trade form
  // forces the Limit tab (== AMO) and pre-fills with the last-shown
  // price so the user can one-tap queue an order that fills at the
  // next market open. This also bypasses the apply_trade RPC hang that
  // happens out-of-hours by routing through placeLimitOrder() instead.
  //
  // SKIP for MFs — they don't trade on NSE, AMO is meaningless. MFs
  // execute at end-of-day NAV regardless of when the order is placed
  // (with cutoff-based same-day vs next-day NAV allocation handled in
  // the MF-specific Invest UX, not the equity AMO flow). Pre-fix the
  // MF detail page showed a misleading "NSE Closed — AMO mode" banner
  // 21 hours of every day, with NaN limit price.
  // ===================================================================
  if (!ms.open && inst.kind !== "MF") {
    // After hours both tabs work: Market = fill at the opening price
    // (AMO_MARKET), Limit = an AMO at the user's price.
    // Only pre-fill from a real live quote. Pre-fix: when liveQuote was
    // null at first render (typical for the first 1–10 s on cold load),
    // curPrice fell back to getPriceAt() → prices.js synthetic walk:
    //   anchor = 5000 + (seedFromString(symbol) % 500000)
    // For MTNL that resolves to 162910 paise → ₹1629.10 even though
    // the actual close was ₹30.61. The synthetic value got pinned to
    // ui.limitPrice and the gate `!ui.limitPrice || <=0` prevented any
    // re-sync once liveQuote arrived. Auto-resync stops once user
    // edits (ui._limitDirty, set in the input handler).
    if (liveQuote && !ui._limitDirty) {
      ui.limitPrice = (curPrice / 100).toFixed(2);
    }
  }

  const u2 = isUi2();
  const wound = isTerminatedFund(inst).terminated;
  // New look, on the page: the whole range goes to the chart, which zooms by itself.
  const onLine = u2 && !_chartFs && !wound && !noChart;
  const lineSpan = sessionWindow && !sessionWindow.maxScale ? { fromMs: sessionWindow.fromMs, toMs: sessionWindow.toMs } : null;
  const line = onLine && !historyLoading && chartOhlc.length
    ? lineModel(inst, symbol, inst.kind !== "MF" && ui.timeframe === "1D" && ui.chartMode === "candle" ? adaptiveIntradayBars(chartOhlc, lineSpan, computeChartWidth()) : chartOhlc, lineSpan, dayBase)
    : null;
  const lineKept = onLine && historyLoading && _line?.symbol === symbol;
  const blocked = _blockReason.get(symbol) || "";
  const html = u2 ? stockView2({
    inst, symbol, ui, ms, holding, dividends, onWay: !!holding && pricesOnWay(state).includes(symbol),
    heldPrice: holding && liveQuote ? fitting(state, symbol, [liveQuote])[0]?.pricePaise ?? null : curPrice,   // in the size of the shares this page has
    isAuthed: !!state.isAuthed,
    cashPaise: state.portfolio?.cashPaise ?? 0,
    priceLoading, noPrice: priceLoading && _noPrice, curPrice, change, dayChangeVal, moveDay, mfChange, mfDelta,
    navDate: inst.kind === "MF" ? fmtNavDate(inst.nav_date || (history.length ? navDayKey(history[history.length - 1].t) : null)) : "",
    navMoveDay,
    quote: liveQuote, refresh: _refresh, openWhen: openWhen(ms), isWatched,
    week52: Number.isFinite(facts?.fifty_two_week_low) && Number.isFinite(facts?.fifty_two_week_high)
      && facts.fifty_two_week_high > facts.fifty_two_week_low && facts.fifty_two_week_low > 0
      ? { lowPaise: Math.round(facts.fifty_two_week_low * 100), highPaise: Math.round(facts.fifty_two_week_high * 100) }
      : null,
    chart: {
      fs: _chartFs, fsAnimate: _chartFsAnimate, loading: historyLoading, terminated: wound, none: noChart, fundNote,
      line: !!line || lineKept, dim: lineKept, lineZoom: lineZoomText(),
      svg: historyLoading || noChart || wound || onLine ? "" : chartSvg2(inst, chartView, chartXAxisRange, dayBase),
      eodDays: eodOnly && !noChart ? liveHistory.ohlc.length : 0,
      lastSession: liveHistory?._fallbackLabel && ui.timeframe === "1D" ? liveHistory._fallbackLabel : "",
      shutToday,
      ranges: TF_ORDER_2.filter(tf => !(inst.kind === "MF" && tf === "1D")).map(tf => ({
        tf, on: ui.timeframe === tf,
        label: tf === "CUSTOM"
          ? (ui.timeframe === "CUSTOM" && ui.customFrom && ui.customTo ? `${ui.customFrom} to ${ui.customTo}` : "Custom")
          : tf === "MAX" ? "All" : tf,
      })),
      zoom: ui.zoom.scale > 1 ? `${ui.zoom.scale.toFixed(1)}×${chartView.barMinutes ? `, ${chartView.barMinutes}m` : ui.interval ? `, ${ui.interval}` : ""}` : "",
      mode: ui.chartMode, modes: !wound, canFs: !noChart && !_chartFs,
    },
    fundamentals: {
      html: renderFundamentals(inst, facts, hi, lo),
      loaded: !!liveFundamentals,
      gaps: !!(liveFundamentals && inst.kind !== "MF" && (liveFundamentals.market_cap == null || liveFundamentals.pe_ratio == null || liveFundamentals.pb_ratio == null)),
    },
    orderBookHtml: inst.kind !== "MF" && curPrice > 0 ? orderBook2(symbol, curPrice) : "",
    blockReason: blocked,
    // A fund that takes no new money, and is not held, keeps the old box: it only says so.
    fundShut: inst.kind === "MF" ? fundShut(inst)?.why || "" : "",
    mfBoxHtml: inst.kind === "MF" && !blocked && !holding && fundShut(inst) ? renderMfInvestBox(inst, symbol, curPrice, holding, huHtml) : "",
    rights: isRightsEntitlement(inst),
    fundVersion: fundVersionOf(inst),
    huHtml, tradeBusy: _tradeBusy, tradeLabel: tradeBtnLabel(),
  }) : `
    <div style="margin-bottom: var(--sp-5);">
      <div class="flex items-center gap-2">
        <a href="/stocks" class="btn btn-ghost btn-sm">← Markets</a>
        <span class="dim">/</span>
        <span class="dim text-sm">${escapeHtml(inst.sector || (inst.kind === "MF" ? "Mutual funds" : "Stocks"))}</span>
      </div>
    </div>

    <div class="stock-detail-grid">
      <div>
        <div class="flex items-start justify-between wrap gap-3">
          <div class="flex items-center gap-3">
            <div class="stock-avatar" style="width: 52px; height: 52px; font-size: 13px;">${escapeHtml(inst.logo || symbol.slice(0, 3))}</div>
            <div>
              <h1 style="font-size: var(--text-2xl); margin-bottom: 2px;">${escapeHtml(inst.name || symbol)}</h1>
              <div class="dim text-xs">
                ${[symbol, inst.kind === "MF" ? "Mutual Fund" : inst.exchange === "BSE" ? "BSE" : inst.exchange === "NSE_SME" ? "NSE SME" : "NSE", inst.kind === "MF" ? categoryWord(fundCategory(inst)) : (inst.sector || "")].filter(Boolean).map(escapeHtml).join(" · ")}
                ${inst.kind === "MF" ? "" : `<span class="data-badge market-status" tabindex="0" style="margin-left: 8px; position: relative;" data-ms-state="${ms.state}">
                  <span class="dot ${ms.open ? "" : ms.state === "pre-open" ? "preopen" : "closed"}"></span>
                  NSE · ${ms.state === "open" ? "Live" : ms.state === "pre-open" ? "Pre-open" : "Closed"}${ms.state !== "open" ? " · " + escapeHtml(ms.istTime) : ""}
                  <div class="market-status-pop" role="tooltip">
                    <div class="ms-pop-head">
                      <span class="ms-pop-label">NSE · ${ms.state === "open" ? "Live" : ms.state === "pre-open" ? "Pre-open" : "Closed"}</span>
                    </div>
                    <div class="ms-pop-row"><span class="ms-pop-key">Now</span><span>${escapeHtml(ms.istDate)} · ${escapeHtml(ms.istTime)}</span></div>
                    ${ms.state === "open"
                      ? `<div class="ms-pop-row"><span class="ms-pop-key">Closes</span><span>3:30 PM IST today</span></div>`
                      : `<div class="ms-pop-row"><span class="ms-pop-key">${ms.state === "pre-open" ? "Opens" : "Last close"}</span><span>${ms.state === "pre-open" ? "9:15 AM IST today" : escapeHtml(ms.lastCloseLabel || "—")}</span></div>`
                    }
                    ${ms.state !== "open" && ms.nextOpenLabel ? `<div class="ms-pop-row"><span class="ms-pop-key">Next open</span><span>${escapeHtml(ms.nextOpenLabel)}</span></div>` : ""}
                    ${ms.isHoliday ? `<div class="ms-pop-row"><span class="ms-pop-key">Holiday</span><span>Yes</span></div>` : ""}
                    <div class="ms-pop-row"><span class="ms-pop-key">Hours</span><span>Mon–Fri · 9:15 AM – 3:30 PM IST</span></div>
                    <div class="ms-pop-foot">Clock is server-trusted. Changing your system time won't move it.</div>
                  </div>
                </span>`}
              </div>
            </div>
          </div>
          ${fundVersionOf(inst) ? `<button type="button" class="btn btn-ghost btn-sm" data-fund-version aria-haspopup="dialog">${escapeHtml(fundVersionOf(inst))}</button>` : ""}
          <button class="btn btn-ghost btn-sm watch-btn">${isWatched ? "★ Watching" : "☆ Watchlist"}</button>
        </div>

        <div class="price-block" style="margin-top: var(--sp-4);">
          ${priceLoading && _noPrice ? `<div class="price">—</div><div class="change dim">No price right now</div>` : priceLoading ? `
            <div class="skeleton" style="width: 180px; height: 40px;" aria-label="Loading price"></div>
            <div class="skeleton" style="width: 200px; height: 18px;" aria-label="Loading change"></div>
          ` : `
            <div class="price tabular">${formatPrice(curPrice)}</div>
            ${inst.kind === "MF" ? `
              ${mfChange == null ? "" : `<div class="change ${deltaClass(mfChange)} tabular">
                ${formatPrice(mfDelta, { sign: true })} (${formatPct(mfChange, { sign: true })}) ${navMoveDay ? `on ${escapeHtml(navMoveDay)}` : "since the previous NAV"}
              </div>`}
              <div class="dim text-xs" style="margin-top: 4px;">NAV for ${escapeHtml(fmtNavDate(inst.nav_date || (history.length ? navDayKey(history[history.length - 1].t) : null)))} · AMFI, published after the day ends</div>
            ` : `
            <div class="change ${deltaClass(change)} tabular">
              ${formatPrice(dayChangeVal, { sign: true })} (${formatPct(change, { sign: true })}) ${moveDay ? `on ${escapeHtml(moveDay)}` : "today"}
            </div>
            ${renderPriceFreshness(liveQuote)}`}
          `}
        </div>

        <div class="chart-block${_chartFs ? " chart-fullscreen" : ""}${_chartFs && _chartFsAnimate ? " chart-fs-enter" : ""}"${_chartFs ? ` role="dialog" aria-modal="true" aria-label="${escapeHtml(inst.name || symbol)} chart, full screen"` : ""}>
        ${_chartFs ? `
          <div class="chart-fs-head">
            <div class="chart-fs-title">
              <strong>${escapeHtml(inst.name || symbol)}</strong>
              <span class="tabular">${formatPrice(curPrice)}</span>
              ${change == null ? "" : `<span class="${deltaClass(change)} tabular">${formatPct(change, { sign: true })}</span>`}
            </div>
            <button type="button" class="chart-fs-close" id="chart-fs-close" aria-label="Exit full screen">✕ Close</button>
          </div>
        ` : ""}
        <div class="tf-buttons" style="display:flex; align-items:center; gap:var(--sp-2); flex-wrap:wrap;">
          <div style="display:flex; gap:4px; flex-wrap: wrap;">
            ${TF_ORDER.filter(tf => !(inst.kind === "MF" && tf === "1D")).map(tf => {
              // Hotfix48b: render the CUSTOM button with a different
              // label so it reads as a control, not a preset window.
              // Click opens the date-range picker (handled below).
              const label = tf === "CUSTOM"
                ? (ui.timeframe === "CUSTOM" && ui.customFrom && ui.customTo
                    ? `${ui.customFrom} → ${ui.customTo}`
                    : "Custom…")
                : tf;
              return `<button class="tf-btn ${ui.timeframe === tf ? "active" : ""}" data-tf="${tf}">${label}</button>`;
            }).join("")}
          </div>
          ${ui.zoom.scale > 1 ? `
            <button class="btn btn-ghost btn-sm" id="zoom-reset-btn" title="Reset chart zoom" style="font-size: 11px; padding: 4px 10px;">↻ Reset zoom (${ui.zoom.scale.toFixed(1)}×${chartView.barMinutes ? ` · ${chartView.barMinutes}m` : ui.interval ? ` · ${ui.interval}` : ""})</button>
          ` : ""}
          ${!isTerminatedFund(inst).terminated ? `
            <div class="chart-mode-toggle" style="margin-left:auto; display:flex; gap:2px; background:var(--bg-soft); border:1px solid var(--border); border-radius:var(--r-sm); padding:2px;">
              <button class="chart-mode-btn ${ui.chartMode === "candle" ? "active" : ""}" data-mode="candle" aria-label="Candlestick" title="Candlestick view" style="border:0; background:${ui.chartMode === "candle" ? "var(--surface)" : "transparent"}; color:${ui.chartMode === "candle" ? "var(--text-strong)" : "var(--text-muted)"}; padding:4px 10px; border-radius:calc(var(--r-sm) - 2px); cursor:pointer; font-size:var(--text-xs); display:flex; align-items:center; gap:4px;">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><rect x="3" y="3" width="2" height="8" fill="currentColor" opacity="0.9"/><line x1="4" y1="1" x2="4" y2="13" stroke="currentColor" stroke-width="1"/><rect x="9" y="5" width="2" height="5" fill="currentColor" opacity="0.9"/><line x1="10" y1="3" x2="10" y2="12" stroke="currentColor" stroke-width="1"/></svg>
                Candle
              </button>
              <button class="chart-mode-btn ${ui.chartMode === "area" ? "active" : ""}" data-mode="area" aria-label="Area line" title="Area / line view" style="border:0; background:${ui.chartMode === "area" ? "var(--surface)" : "transparent"}; color:${ui.chartMode === "area" ? "var(--text-strong)" : "var(--text-muted)"}; padding:4px 10px; border-radius:calc(var(--r-sm) - 2px); cursor:pointer; font-size:var(--text-xs); display:flex; align-items:center; gap:4px;">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M1 10 L4 6 L7 8 L10 3 L13 5" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>
                Line
              </button>
            </div>
          ` : ""}
          ${!noChart && !_chartFs ? `
            <button type="button" class="chart-fs-btn" id="chart-fs-btn" aria-label="Full-screen chart" title="Full screen"${isTerminatedFund(inst).terminated ? ' style="margin-left:auto;"' : ""}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          ` : ""}
        </div>

        <div class="card" style="padding: var(--sp-3);">
          ${historyLoading ? `
            <div id="stock-chart-host" style="height: clamp(260px, 44vh, 360px); width: 100%; display:grid; place-items:center; gap:var(--sp-3);">
              <div class="skeleton" style="width: 100%; height: 75%;" aria-label="Loading chart"></div>
              <div class="dim text-xs">Loading ${ui.timeframe} chart…</div>
            </div>
          ` : inst.kind === "MF" && (!noChart || isTerminatedFund(inst).terminated)
            ? (isTerminatedFund(inst).terminated
                ? `<div style="height: 300px; display: grid; place-items: center; gap: var(--sp-2); padding: var(--sp-4); text-align: center;">
                     <div style="font-size: 32px; opacity: 0.5;" aria-hidden="true">${lineIcon("hourglass", { size: 32 })}</div>
                     <h3 style="margin: 0; font-size: var(--text-base);">Scheme wound up</h3>
                     <div class="dim text-sm" style="max-width: 380px;">
                       AMFI hasn't published a NAV for this fund since
                       <strong>${escapeHtml(inst.nav_date || "the maturity date")}</strong>.
                       The chart isn't shown because there's no recent
                       data — showing a flatline at ₹0 would be misleading.
                     </div>
                   </div>`
                : _renderMfChartSafe(chartView, ui, computeChartWidth(), chartXAxisRange))
            : noChart
              ? `<div id="stock-chart-host" style="height: clamp(200px, 30vh, 260px); width: 100%; display: grid; place-items: center; text-align: center; padding: var(--sp-4);">
                   <div>
                     <div style="font-size: 28px; opacity: .5;" aria-hidden="true">${lineIcon("fall", { size: 28 })}</div>
                     <div class="font-semi" style="color: var(--text-strong);">${fundNote ? fundNote[0] : "Chart not available for this stock yet"}</div>
                     <div class="dim text-sm" style="max-width: 360px; margin-top: 4px;">${fundNote ? fundNote[1] : "Our price-history source doesn't cover it. A chart appears once enough daily closes are recorded."}</div>
                   </div>
                 </div>`
              : `<div id="stock-chart-host" style="height: clamp(260px, 44vh, 360px); width: 100%;">${stockChart(chartView, { height: computeChartHeight(), mode: ui.chartMode, width: computeChartWidth(), xAxisRange: chartXAxisRange, base: dayBase })}</div>`}
          ${fundNote && !noChart ? `<div class="dim text-xs">${fundNote[1]}</div>` : ""}
          ${eodOnly && !noChart ? `
            <div class="dim text-xs" style="margin-top: 6px; padding: 4px 8px; background: var(--bg-soft); border-radius: var(--r-sm); display: inline-flex; align-items: center; gap: 6px;">
              <span aria-hidden="true">${lineIcon("calendar", { size: 16 })}</span>
              Last ${liveHistory.ohlc.length} trading days · NSE closing prices (no fuller history for this stock)
            </div>
          ` : ""}
          ${liveHistory?._fallbackLabel && ui.timeframe === "1D" ? `
            <div class="dim text-xs" style="margin-top: 6px; padding: 4px 8px; background: var(--bg-soft); border-radius: var(--r-sm); display: inline-flex; align-items: center; gap: 6px;">
              <span aria-hidden="true">${lineIcon("calendar", { size: 16 })}</span>
              Showing last session: ${escapeHtml(liveHistory._fallbackLabel)}
              ${shutToday ? `<span class="dim">· NSE was closed today</span>` : ""}
            </div>
          ` : ""}
        </div>
        </div>

        ${inst.kind !== "MF" ? renderOrderBook(symbol, curPrice) : ""}

        <div class="card" style="margin-top: var(--sp-4);">
          <div class="card-head">
            <h3>Fundamentals</h3>
            ${liveFundamentals ? `<span class="data-badge"><span class="dot"></span> NSE</span>` : `<span class="data-badge"><span class="dot offline"></span> Loading…</span>`}
          </div>
          ${liveFundamentals && inst.kind !== "MF"
            && (liveFundamentals.market_cap == null
                || liveFundamentals.pe_ratio == null
                || liveFundamentals.pb_ratio == null) ? `
            <!-- Show banner if ANY of the three core ratios is missing —
                 not just when ALL three are missing. ETFs typically have
                 PE but no market_cap or pb_ratio; pre-fix the banner only
                 fired in the rare all-null case so users with partial-data
                 ETFs/stocks saw an apparently complete card with silent gaps. -->
            <div class="info-msg" style="margin-bottom: var(--sp-3); font-size: var(--text-xs); padding: var(--sp-2) var(--sp-3); border-radius: var(--r-sm); background: var(--bg-soft); border: 1px solid var(--border);">
              Some fundamentals are missing for ${escapeHtml(symbol)} via our automated feed. View full details on
              <a href="https://www.tickertape.in/stocks/${escapeAttr(symbol.toLowerCase())}" target="_blank" rel="noopener noreferrer" style="color: var(--brand); font-weight: 600;">Tickertape ↗</a>.
            </div>
          ` : ""}
          <div class="fundamentals">
            ${renderFundamentals(inst, facts, hi, lo)}
          </div>
        </div>
      </div>

      <aside>
        <div class="card trade-box">
          ${_blockReason.get(symbol) ? `
            <div class="trade-blocked" role="status">
              <div class="trade-blocked-title">Can't be traded</div>
              <p>${escapeHtml(_blockReason.get(symbol))}</p>
              ${holding ? `<p class="dim">Your ${formatQty(holding.qty, inst.kind)} stay in your portfolio at the last traded price.</p>` : ""}
              <a href="/stocks" class="btn btn-ghost btn-sm">Browse other stocks</a>
            </div>` : inst.kind === "MF" ? renderMfInvestBox(inst, symbol, curPrice, holding, huHtml) : `
          ${inst.listed === false ? `
            <div class="trade-note-re">
              <strong>Not on StockSaathi's stock list${inst.unlistedSince ? ` since ${escapeHtml(new Date(inst.unlistedSince).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }))}` : ""}.</strong> It dropped out of the NSE / BSE files the app follows (a delisting, a suspension or a move to a restricted segment). It is kept so you can still see what you hold; it trades here only while the exchange still gives a real price.
            </div>` : ""}
          ${isRightsEntitlement(inst) ? `
            <div class="trade-note-re">
              <strong>Rights entitlement.</strong> A temporary security issued during a rights issue. It trades for a couple of weeks and then stops for good; it has no company fundamentals of its own.
            </div>` : ""}
          ${!ms.open ? `
            <div class="amo-banner" style="margin-bottom: var(--sp-3); padding: var(--sp-3); border-radius: var(--r-md); background: color-mix(in srgb, var(--brand) 7%, var(--bg-soft)); border: 1px solid color-mix(in srgb, var(--brand) 35%, var(--border)); font-size: var(--text-xs); line-height: 1.45;">
              <div style="font-weight: 600; color: var(--text-strong); margin-bottom: 2px;">${lineIcon("clock", { size: 16 })} Market closed: after-market order</div>
              <div class="dim">${ui.orderType === "LIMIT"
                ? `Your order queues now and fills from the open (<strong style="color: var(--text-strong);">${escapeHtml(openWhen(ms))}</strong>) once the price reaches your limit.`
                : `Your order queues now and fills at ${openPriceWords(ms)} (<strong style="color: var(--text-strong);">${escapeHtml(openWhen(ms))}</strong>). ${ui.side === "BUY" ? "20% extra is held in case it opens higher; the rest comes back after the fill." : ""}`}</div>
            </div>
          ` : ""}

          <div class="trade-tabs">
            <button class="trade-tab buy ${ui.side === "BUY" ? "active" : ""}" data-side="BUY">Buy</button>
            <button class="trade-tab sell ${ui.side === "SELL" ? "active" : ""}" data-side="SELL">Sell</button>
          </div>

          <div class="lb-tabs" style="margin-bottom: var(--sp-3); width: 100%;">
            <button class="lb-tab ${ui.orderType === "MARKET" ? "active" : ""}" data-otype="MARKET" style="flex: 1;">
              ${!ms.open ? "Market (at open)" : "Market"}
            </button>
            <button class="lb-tab ${ui.orderType === "LIMIT" ? "active" : ""}" data-otype="LIMIT" style="flex: 1;">${!ms.open ? "Limit (AMO)" : "Limit"}</button>
          </div>

          ${ui.orderType === "LIMIT" ? `
            <div style="margin-bottom: var(--sp-3);">
              <label class="label" for="limit-price-input">${!ms.open ? "AMO price (₹)" : "Limit price (₹)"}</label>
              <input class="input" id="limit-price-input" type="number" min="0.01" step="0.05"
                placeholder="${curPrice > 0 ? (curPrice/100).toFixed(2) : ""}"
                value="${ui._limitDirty ? ui.limitPrice : ui.limitPrice || (curPrice > 0 ? (curPrice/100).toFixed(2) : "")}" inputmode="decimal" />
              <div class="dim text-xs" style="margin-top: 4px;">
                ${!ms.open
                  ? `Fills from the open once the price is ${ui.side === "BUY" ? "at or below" : "at or above"} this. <span id="limit-range">${limitRangeWords(symbol, curPrice)}</span>`
                  : ui.side === "BUY"
                    ? "Fires when market price drops to this level or lower."
                    : "Fires when market price rises to this level or higher."}
              </div>
            </div>
          ` : ""}

          ${holding ? `
            <div class="pill pill-brand" style="margin-bottom: var(--sp-3); font-size: var(--text-xs);">
              Holding: ${formatQty(holding.qty, inst.kind)} @ ${formatPrice(holding.avgCostPaise)} avg
            </div>
          ` : (ui.side === "SELL" ? `
            <div class="info-msg" style="margin-bottom: var(--sp-3); font-size: var(--text-xs);">You don't hold this. Buy some first.</div>
          ` : "")}
          ${(dividends?.coming || []).map((d) => `<p class="dim text-xs">${escapeHtml(comingWords(d))}</p>`).join("")}
          ${dividends?.paidPaise > 0 ? `<p class="dim text-xs">Dividends received from this share: ${formatPrice(dividends.paidPaise)}</p>` : ""}

          <div id="qty-container" data-keep></div>

          <div class="order-summary">
            <div class="row"><span>Price</span><span class="num">${formatPrice(curPrice)}</span></div>
            <div class="row"><span>Qty</span><span class="num" id="os-qty">${formatQty(ui.qty, inst.kind)}</span></div>
            <div class="row total"><span>Estimated ${ui.side === "BUY" ? "cost" : "proceeds"}</span><span class="num" id="os-total">${formatRupees(curPrice > 0 ? Math.round(ui.qty * curPrice) : null)}</span></div>
            ${!ms.open && ui.orderType === "MARKET" && ui.side === "BUY" ? `
              <div class="row"><span class="dim">Held until the fill (+20%)</span><span class="num dim" id="os-hold">${formatRupees(curPrice > 0 ? Math.round(ui.qty * curPrice * 1.2) : null)}</span></div>` : ""}
          </div>
          ${huHtml}

          <button class="btn btn-block ${ui.side === "BUY" ? "btn-buy" : "btn-sell"}" id="place-trade-btn"
            ${_tradeBusy ? "disabled data-busy" : (ui.side === "SELL" && !holding ? "disabled" : "")}>
            ${_tradeBusy ? escapeHtml(_tradeBusy) : tradeBtnLabel()}
          </button>

          ${ui.side === "SELL" && !holding ? `
            <div class="dim text-xs center" style="margin-top: var(--sp-3); color: var(--warning, var(--text-muted));">
              You don't hold any ${inst.symbol} to sell. Switch to Buy, or pick a stock from your portfolio.
            </div>
          ` : `
            <div class="dim text-xs center" style="margin-top: var(--sp-3);">
              ${!ms.open
                ? `Virtual money · After-market order · Market opens ${escapeHtml(openWhen(ms))}`
                : "Virtual money · Reviewed on a confirmation step · Coach reflection follows every trade"}
            </div>
          `}
          `}
        </div>
      </aside>
    </div>
  `;
  // Same page as the last draw for this stock: leave the DOM alone (see
  // portfolio.js). A redraw on every quote poll made the page flicker.
  // The stamp sits on the first node this draw created, so another page (or
  // another stock) having replaced the content always redraws.
  const drawn = main.firstElementChild;
  if (drawn && drawn.__drawnHtml === html && drawn.__drawnFor === symbol) {
    // The line is not part of the HTML: new bars under the same price still belong on it.
    if (line && _line && _line.bars !== liveHistory) syncLine(symbol, line);
    return;
  }
  // A real change (a new price, a tab, a typed quantity): change only the
  // nodes that differ instead of rebuilding the page, so the chart, the
  // order box and the text around them do not blink on every quote poll.
  // Kept nodes would keep the last draw's listeners, so those are removed
  // here and attached again in attachListeners() through on().
  if (_hoverDetach) { try { _hoverDetach(); } catch {} _hoverDetach = null; }
  if (_zoomDetach) { try { _zoomDetach(); } catch {} _zoomDetach = null; }
  _wireAbort?.abort();
  _wireAbort = new AbortController();
  const was2 = isUi2() && drawn?.__drawnFor === symbol ? main.querySelector(".s2-price .big")?.textContent : null;
  if (drawn && drawn.__drawnHtml != null && drawn.__drawnFor === symbol) morphHtml(main, html, { syncInputs: true });
  else main.innerHTML = html;
  if (main.firstElementChild) { main.firstElementChild.__drawnHtml = html; main.firstElementChild.__drawnFor = symbol; }

  // The "Why is this moving today?" card was removed: 91% of its AI notes
  // (2,452 of 2,691 in the week to 1 Dec 2026) said there was no clear news
  // reason for the move, so students paid a 5 s wait for filler.

  // Attach the trade-button + every other click handler FIRST, before
  // the optional side-effects below. Previously mountQuantitySelector ran
  // before attachListeners — if it threw for any reason (stale state,
  // DOM race), the Queue AMO Buy / Place Limit / Market buttons would
  // never get a click listener and the button appeared dead (user would
  // only see the browser's default :active press animation and nothing
  // else). Reordering makes the core trade action bulletproof.
  if (u2) syncLine(symbol, line);
  if (u2) rollDigits(main.querySelector(".s2-price .big"), was2);
  attachListeners(main, inst, symbol, curPrice, holding, chartView, sessionWindow);

  // Mount quantity selector (wrapped in try/catch so a crash here can
  // never silently kill the trade buttons).
  try {
    const qtyContainer = main.querySelector("#qty-container");
    if (qtyContainer) {
      const qtyOpts = {
        side: ui.side,
        kind: inst.kind,
        // An at-the-open buy holds 120% of the price (place_limit_order,
        // AMO_MARKET), so Max must divide cash by that, not by the price.
        // Max used to offer a quantity the order then refused with "Not
        // enough cash: an order at the open holds 20% extra".
        pricePaise: !marketStatus().open && ui.orderType !== "LIMIT" && ui.side === "BUY" && inst.kind !== "MF"
          ? Math.round(curPrice * 1.2) : curPrice,
        cashPaise: state.portfolio?.cashPaise ?? 0,
        // Reality Mode accounts (and an owner looking at the look) only:
        // every other account keeps the order box it had.
        explainShort: !!state.isAuthed && (rmLookOn(state) || state.portfolio?.revealPending === true),
        priceNote: !marketStatus().open && ui.orderType !== "LIMIT" && ui.side === "BUY" && inst.kind !== "MF"
          ? "set aside (the price plus 20%, held until the order fills at the open)" : "",
        holdingQty: holding?.qty || 0,
        initialQty: ui.qty,
        onChange: (qty) => {
          ui.qty = qty;
          const qtyEl = main.querySelector("#os-qty");
          const totalEl = main.querySelector("#os-total");
          if (qtyEl) qtyEl.textContent = formatQty(qty, inst.kind);
          const money = u2 ? formatPrice : formatRupees;
          if (totalEl) totalEl.textContent = money(curPrice > 0 ? Math.round(qty * curPrice) : null);
          const holdEl = main.querySelector("#os-hold");
          if (holdEl) holdEl.textContent = money(curPrice > 0 ? Math.round(qty * curPrice * 1.2) : null);
          paintHeadsUp(main, inst, symbol, curPrice);
        },
      };
      // The box survives redraws (data-keep): give it the new numbers. Build
      // a new one only when the page has made a new, empty container.
      if (qtySelectorHandle?.el === qtyContainer && qtyContainer.firstChild) {
        qtySelectorHandle.update(qtyOpts);
      } else {
        qtySelectorHandle?.destroy?.();
        setQtySelectorHandle(mountQuantitySelector(qtyContainer, qtyOpts));
      }
    }
  } catch (e) {
    console.error("[stockDetail] mountQuantitySelector failed (trade button still works):", e);
  }
  // The new quantity box may have clamped the quantity (e.g. to what is held).
  if (huPanel) paintHeadsUp(main, inst, symbol, curPrice);

  // The new look's order steps: built once per page, then handed fresh
  // numbers on every redraw (they patch text, never rebuild).
  if (u2) {
    try {
      const box = main.querySelector("#o2");
      if (box) {
        const ctx = {
          inst, symbol, curPrice, holding,
          cashPaise: state.portfolio?.cashPaise ?? 0,
          isAuthed: !!state.isAuthed,
          marketOpen: !!ms.open, openWhen: openWhen(ms),
          rights: isRightsEntitlement(inst),
          fund: inst.kind === "MF" ? fundStepRules(inst, holding) : null,
          onClose: () => closeOrderSheet(),
        };
        if (_steps?.el === box && box.firstChild) _steps.update(ctx);
        else { _steps?.destroy?.(); _steps = mountOrderSteps(box, ctx); }
      }
    } catch (e) {
      console.error("[stockDetail] order steps failed:", e);
    }
  }
}

function attachListeners(main, inst, symbol, curPrice, holding, chartOhlc, sessionWindow) {
  // Every listener below dies with this signal on the next draw (render()).
  const wire = _wireAbort?.signal;
  const on = (el, type, fn, opts) => { if (el) el.addEventListener(type, fn, wire ? { ...(opts || {}), signal: wire } : opts); };
  main.querySelectorAll(".tf-btn").forEach(btn => {
    on(btn, "click", () => {
      const tf = btn.dataset.tf;
      // Hotfix49b: CUSTOM opens a CSS modal (was native prompt() pair).
      // Native prompts steal focus, look like a 1995 alert(), and ignore
      // the app's theming. Custom modal uses two <input type="date">
      // controls inside a styled card; ESC + click-outside cancel; the
      // chosen range stamps onto ui.customFrom / ui.customTo and triggers
      // the same reloadHistory flow.
      if (tf === "CUSTOM") {
        _openCustomRangeModal({
          initialFrom: ui.customFrom,
          initialTo: ui.customTo,
          onSubmit: ({ from, to }) => {
            ui.customFrom = from;
            ui.customTo   = to;
            ui.timeframe = "CUSTOM";
            ui.zoom = { scale: 1, centerMs: null, manualPan: false };
            ui.interval = null;
            reloadHistory(inst, symbol);
            startHistoryPoll(inst, symbol);
          },
        });
        return;   // skip the default tf-switch path below; modal's onSubmit handles it
      }
      // Every TF switch resets zoom: each timeframe has its own data
      // range and centerMs from the previous TF would land off-range
      // or outside the new sessionWindow. Starting fresh at scale=1
      // always keeps the post-switch view sensible.
      if (ui.timeframe !== tf) {
        ui.zoom = { scale: 1, centerMs: null, manualPan: false };
        ui.interval = null;
      }
      ui.timeframe = tf;
      reloadHistory(inst, symbol);
      // Restart the 1D poll lifecycle on TF changes — entering 1D
      // starts the 30-s refresh; leaving it lets the existing
      // interval's internal guard skip-without-fetching but we still
      // re-call to ensure idempotency.
      startHistoryPoll(inst, symbol);
    });
  });

  // Reset-zoom pill click handler. Only present in DOM when scale > 1.
  on(main.querySelector("#zoom-reset-btn"), "click", () => {
    resetZoom(inst, symbol);
  });
  // Refresh button — forces a fresh upstream fetch (bypasses our cache
  // AND Vercel's edge cache) so the user can pull the absolute latest
  // tick on demand. Useful when the visible "as of" timestamp lags
  // noticeably behind real-time (e.g. Yahoo's free feed is officially
  // 15-min delayed but in practice often only 1-2 min).
  on(main.querySelector("#price-refresh-btn"), "click", async () => {
    if (_refresh.busy) return;
    const page = _cancelToken;              // set when this stock page opened
    _refresh = { busy: true, note: "" };
    render(inst, symbol);                   // the button now reads "Refreshing…" and stays so across redraws
    // Always say what happened, and say it beside the price, where the
    // student is looking: the old answer was a toast at the bottom of the
    // screen, and the button was tapped again and again.
    const before = liveQuote?.pricePaise;
    const beforeTs = liveQuote?.ts;
    let note = "";
    try {
      const fresh = await getQuote(symbol, { bustCache: true });
      // No source answered: getQuote gives the old price back, marked stale.
      if (fresh && fresh.source !== "synthetic" && !(fresh.stale && fresh.ts === beforeTs)) {
        if (!page.cancelled) liveQuote = fresh;
        const price = formatRupees(fresh.pricePaise, { showDecimals: true });
        note = before != null && fresh.pricePaise !== before ? `Updated to ${price}` : `No change, still ${price}`;
      } else {
        note = isUi2() ? "No newer price. Try again in a minute." : "Couldn't get a newer price. Try again in a minute.";
      }
    } catch (e) {
      console.warn("[price-refresh]", e?.message || e);
      note = isUi2() ? "No newer price. Try again in a minute." : "Couldn't get a newer price. Try again in a minute.";
    }
    if (page.cancelled) return;             // the student left this stock while it loaded
    _refresh = { busy: false, note };
    render(inst, symbol);
    setTimeout(() => {
      if (page.cancelled || _refresh.note !== note) return;
      _refresh = { busy: false, note: "" };
      render(inst, symbol);
    }, 5000);
  });
  // Full-screen chart (C3).
  if (_chartFs) {
    _chartFsRerender = () => render(inst, symbol);
    // Fit the drawing to the box the overlay actually gives it: one
    // measured redraw (the first frame uses an estimate). setTimeout, not
    // requestAnimationFrame: reading clientHeight forces layout anyway, and
    // rAF never fires in a hidden tab.
    setTimeout(() => {
      const fade = _chartFsAnimate;
      _chartFsAnimate = false;
      const host = main.querySelector(".chart-fullscreen #stock-chart-host");
      if (!_chartFs || !host) return;
      const w = Math.round(host.clientWidth), h = Math.round(host.clientHeight);
      if (w < 200 || h < 150) return;
      const prev = _chartFsDims || { w: computeChartWidth(), h: computeChartHeight() };
      _chartFsDims = { w, h };
      if (Math.abs(prev.w - w) > 6 || Math.abs(prev.h - h) > 6) {
        _chartFsAnimate = fade;   // the fitted redraw keeps the opening fade
        render(inst, symbol);
        _chartFsAnimate = false;
      }
    }, 0);
  }
  on(main.querySelector("#ob-toggle"), "click", () => { _obOpen = !_obOpen; render(inst, symbol); });
  on(main.querySelector("#line-unzoom"), "click", () => _line?.chart.unzoom());
  on(main.querySelector("#chart-fs-btn"), "click", () => (isUi2() ? openChart2(inst, symbol) : enterChartFs(() => render(inst, symbol), symbol)));
  on(main.querySelector("#chart-fs-close"), "click", () => exitChartFs());
  // Candle/Line mode toggle — no refetch, just re-render with other mode.
  main.querySelectorAll(".chart-mode-btn").forEach(btn => {
    on(btn, "click", () => {
      ui.chartMode = btn.dataset.mode;
      render(inst, symbol);
    });
  });
  // Attach hover crosshair + tooltip (re-called on every render). Skip for
  // MFs which use the simpler lineChart (no OHLC data available). Also
  // skip while the chart-host is showing the loading skeleton — there's
  // no SVG inside it to hang hover events off, and we don't want to
  // attach hover to seeded history the user doesn't actually see.
  // Hotfix49a: previously this was gated on `inst.kind !== "MF"`. After
  // Hotfix47c-d MFs render through stockChart (with synthesized day-over-
  // day OHLC for candle mode), so they have the same SVG structure stocks
  // do — the hover crosshair + tooltip work identically. User-reported
  // 'mfs have no cursors or are traversable' — this was the gate.
  // For candle mode, pass the synthesized OHLC so the tooltip's o/h/l/c
  // values reflect what the rendered candle shows. For area mode, raw
  // OHLC works (h=l=c=NAV per day, tooltip shows the close).
  if (chartOhlc?.length) {
    const host = main.querySelector("#stock-chart-host");
    if (host && host.querySelector(".chart-svg")) {
      try {
        const hoverOhlc = (inst.kind === "MF" && ui.chartMode === "candle")
          ? _synthMfDayOverDayOhlc(chartOhlc)
          : chartOhlc;
        _hoverDetach = attachStockChartHover(host, hoverOhlc, { mode: ui.chartMode });
      } catch (e) {
        // Hotfix50a: don't let a hover-attach failure (most likely from
        // synthMfOhlc on edge-case data shapes) cascade up into the
        // router's error boundary. The chart itself is already rendered;
        // hover is a polish layer, not a hard requirement.
        console.warn("[mf chart] hover attach failed:", e);
      }

      // Attach zoom + pan gestures ONLY when xAxisRange is active (1D
      // intraday window). Other timeframes use the index-axis fallback
      // which doesn't support zoom semantics — gesture would produce
      // garbage coordinates. sessionWindow is null unless we're in the
      // 1D in-window path.
      if (_zoomDetach) { _zoomDetach(); _zoomDetach = null; }
      if (sessionWindow) {
        _zoomDetach = attachChartZoom(host, {
          getState: () => ({
            scale: ui.zoom.scale,
            centerMs: ui.zoom.centerMs,
            manualPan: ui.zoom.manualPan,
            fromMs: sessionWindow.fromMs,
            toMs: sessionWindow.toMs,
          }),
          onCommit: (next) => applyZoomCommit(inst, symbol, next),
          onReset: () => resetZoom(inst, symbol),
          onGestureActive: (active) => { _gestureActive = active; },
          maxScale: sessionWindow.maxScale,
        });
      }
    }
  }

  if (isUi2()) {
    const redraw = () => render(inst, symbol);
    main.querySelectorAll("[data-open-side]").forEach(btn => {
      on(btn, "click", () => openOrderSheet(redraw, inst, btn.dataset.openSide));
    });
    main.querySelectorAll("[data-sheet-close]").forEach(el => on(el, "click", () => closeOrderSheet()));
    on(main.querySelector("[data-sell-why]"), "click", () => { ui.sellWhy = true; redraw(); });
    // Back goes where the student came from; opened straight from a link, to Markets.
    on(main.querySelector("[data-s2-back]"), "click", (e) => {
      if (window.navigation?.canGoBack) { e.preventDefault(); history.back(); }
    });
    on(main.querySelector("[data-s2-saathi]"), "click", () => {
      const opening = !getState().settings.coachPanelOpen;
      setSetting("coachPanelOpen", opening);
      if (opening) track("coach_open", location.pathname);
    });
    if (ui.sheet) _sheetRerender = redraw;
  }

  main.querySelectorAll("[data-side]").forEach(btn => {
    on(btn, "click", () => {
      // Students tap the "Buy" tab expecting it to buy (60 rapid repeat taps
      // on 18 Oct). It used to reset the quantity to 1 and redraw, so their
      // chosen quantity vanished. Same side: keep everything and point at
      // the button that actually places the order.
      if (ui.side === btn.dataset.side) {
        const go = main.querySelector("#place-trade-btn");
        if (go) {
          go.scrollIntoView({ block: "center", behavior: "smooth" });
          go.classList.remove("nudge"); void go.offsetWidth; go.classList.add("nudge");
        }
        return;
      }
      ui.side = btn.dataset.side;
      ui.qty = inst.kind === "MF" ? 0.5 : 1;
      ui.mfTyped = ui.mfAll = null;
      render(inst, symbol);
    });
  });

  main.querySelectorAll("[data-otype]").forEach(btn => {
    on(btn, "click", () => {
      ui.orderType = btn.dataset.otype;
      // Same liveQuote gate as the AMO branch — never seed from
      // getPriceAt() synthetic walk. Stays empty until a real price
      // arrives.
      if (ui.orderType === "LIMIT" && !ui.limitPrice && liveQuote) {
        ui.limitPrice = (curPrice / 100).toFixed(2);
      }
      render(inst, symbol);
    });
  });

  const limitInput = main.querySelector("#limit-price-input");
  if (limitInput) {
    // The exchange's range for this share: only its own words change.
    loadLimitRange(symbol).then((r) => {
      const words = r && main.querySelector("#limit-range");
      if (words) words.textContent = limitRangeWords(symbol, curPrice);
    });
    on(limitInput, "input", (e) => {
      const v = parseFloat(e.target.value);
      // An emptied box is an empty price: the order check asks for one.
      ui.limitPrice = Number.isFinite(v) && v > 0 ? v : "";
      // Mark the input as user-edited so the live-quote auto-resync
      // logic in render() stops overwriting it. Without this flag,
      // every quote tick would reset the typed value back to the
      // current close.
      ui._limitDirty = true;
      paintHeadsUp(main, inst, symbol, curPrice);
    });
  }

  // Direct or Regular, growth or payout: another version of the same fund is
  // another page. It takes this one's place, so Back still leads to the list.
  on(main.querySelector("[data-fund-version]"), "click", async () => {
    const choices = versionChoices(getFundFamilies(), inst);
    if (!choices.length) return;
    const picked = await openPickSheet({
      title: "Plan and option", value: symbol,
      options: choices.map(v => ({ value: v.inst.symbol, label: versionLabel(v), hint: versionHint(v) })),
    });
    if (picked && picked !== symbol) go("/stocks/" + encodeURIComponent(picked), { replace: true });
  });

  on(main.querySelector(".watch-btn"), "click", () => {
    const watched = watchedNames(getState().watchlist, symbol);
    if (watched.length) {
      watched.forEach(removeFromWatchlist);
      track("watchlist_remove", symbol);
    } else {
      addToWatchlist(symbol);
      track("watchlist_add", symbol);
    }
  });

  // Real daily bars feed the price-based checks (a spike, a run-up, a panic
  // sell); until they load those checks are skipped, then the line is redone.
  if (inst.kind !== "MF") on(main.querySelector(".trade-box"), "pointerdown", primeOnTouch(symbol, () => paintHeadsUp(main, inst, symbol, curPrice)));
  on(main.querySelector("#place-trade-btn"), "click", async () => {
    if (!getState().isAuthed) { promptSignupToTrade(symbol); return; }
    // Wrap in try/catch so any silent throw inside reviewTrade surfaces
    // as a visible toast instead of the button appearing "dead".
    try {
      console.log("[trade] click on place-trade-btn", { side: ui.side, qty: ui.qty, symbol });
      // The tap is answered in the button itself (reviewTrade sets it busy).
      // A "Processing…" toast used to do that job: it fired on every tap,
      // vanished after 1.5 s while the button still looked idle, and people
      // tapped the toast.
      await reviewTrade(inst, symbol, curPrice, holding);
    } catch (e) {
      console.error("[trade] reviewTrade threw:", e);
      toast({ kind: "error", message: e?.message || "Trade review failed. Check console." });
    }
  });

  // ── MF-specific handlers ──────────────────────────────────────────────
  // Live-update the units estimate + total as the user types in the
  // amount field. Approx-units math uses curPrice (paise) which for MFs
  // is set from inst.nav by the universeLoader fix.
  // What he typed stays his amount: a redraw (the fund list, a price) used to
  // put the suggested one back into the box, and the next tap ordered that.
  const mfAmt = main.querySelector("#mf-amount-input");
  if (mfAmt) {
    const updateEstimate = () => {
      ui.mfTyped = { side: "BUY", text: mfAmt.value };
      const amount = parseFloat(mfAmt.value) || 0;
      const navRupees = curPrice > 0 ? curPrice / 100 : 0;
      const units = navRupees > 0 ? (amount / navRupees).toFixed(4) : "—";
      const unitsEl = main.querySelector("#mf-units-estimate");
      const totalEl = main.querySelector("#mf-amount-display");
      if (unitsEl) unitsEl.textContent = units;
      if (totalEl) totalEl.textContent = formatPrice(Math.round(amount * 100));
      paintHeadsUp(main, inst, symbol, curPrice);
    };
    on(mfAmt, "input", updateEstimate);
  }
  const mfRedeem = main.querySelector("#mf-redeem-input");
  // Everything he holds, typed by hand, is no amount of its own: with another NAV
  // it is another number, and the box shows that one.
  const meansAll = () => {
    const all = holding ? Math.floor(holding.qty * curPrice / 100) : 0, amount = parseFloat(mfRedeem.value);
    return !!all && amount >= all && amount < all + 1;
  };
  if (mfRedeem) {
    // A box with the focus keeps its number when a new NAV draws the page.
    on(mfRedeem, "focus", () => { if (meansAll()) ui.mfAll = { text: mfRedeem.value, qty: holding.qty }; });
    on(mfRedeem, "input", () => {
      const all = meansAll();
      ui.mfAll = all ? { text: mfRedeem.value, qty: holding.qty } : null;
      ui.mfTyped = all ? null : { side: "SELL", text: mfRedeem.value };
      paintHeadsUp(main, inst, symbol, curPrice);
    });
  }

  // MF Invest button — converts ₹ amount → unit count at current NAV,
  // then routes through the standard reviewTrade flow with that unit count.
  on(main.querySelector("#mf-invest-btn"), "click", async () => {
    if (!getState().isAuthed) { promptSignupToTrade(symbol); return; }
    try {
      const amountInput = main.querySelector("#mf-amount-input");
      const amount = parseFloat(amountInput?.value || "0");
      orderStart(symbol, { side: "BUY", path: "mf", amount_paise: Math.round((amount || 0) * 100), nav_paise: curPrice || null });
      if (!amount || amount <= 0) {
        toast({ kind: "error", message: "Enter a valid amount." });
        return;
      }
      const navRupees = curPrice > 0 ? curPrice / 100 : 0;
      if (navRupees <= 0) {
        toast({ kind: "error", message: "NAV not available right now. Try again in a moment." });
        return;
      }
      // Allotment math: units = amount / NAV (rupees). 4 decimal places
      // matches AMFI's standard unit allotment precision.
      const units = fundUnits(Math.round(amount * 100), curPrice, getState().portfolio?.cashPaise);
      ui.side = "BUY";
      ui.qty = units;
      await placeMfOrder(inst, "BUY", units, curPrice, Math.round(amount * 100));
    } catch (e) {
      console.error("[mf-invest]", e);
      toast({ kind: "error", message: e?.message || "Invest failed. Check console." });
    }
  });

  // MF Redeem — same conversion, opposite side.
  on(main.querySelector("#mf-redeem-btn"), "click", async () => {
    if (!getState().isAuthed) { promptSignupToTrade(symbol); return; }
    try {
      const redeemInput = main.querySelector("#mf-redeem-input");
      const amount = parseFloat(redeemInput?.value || "0");
      orderStart(symbol, { side: "SELL", path: "mf", amount_paise: Math.round((amount || 0) * 100), nav_paise: curPrice || null });
      if (!amount || amount <= 0) {
        toast({ kind: "error", message: "Enter a valid redeem amount." });
        return;
      }
      const navRupees = curPrice > 0 ? curPrice / 100 : 0;
      if (navRupees <= 0) {
        toast({ kind: "error", message: "NAV not available right now. Try again in a moment." });
        return;
      }
      // The box is filled with everything held, in whole rupees. That amount
      // means every unit: the rounding used to leave a crumb in the list.
      const maxRupees = holding ? Math.floor(holding.qty * curPrice / 100) : 0;
      const sellAll = !!holding && ((amount >= maxRupees && amount < maxRupees + 1) || (ui.mfAll?.text === redeemInput.value && ui.mfAll.qty === holding.qty));
      const units = sellAll ? holding.qty : +(amount / navRupees).toFixed(4);
      if (!holding || holding.qty < units - 1e-9) {
        toast({ kind: "error", message: `You only hold ${(holding?.qty || 0).toFixed(4)} units.` });
        return;
      }
      ui.side = "SELL";
      ui.qty = units;
      await placeMfOrder(inst, "SELL", units, curPrice, Math.round(units * curPrice), { sellAll });
    } catch (e) {
      console.error("[mf-redeem]", e);
      toast({ kind: "error", message: e?.message || "Redeem failed. Check console." });
    }
  });
}




// Source-aware "as of HH:MM:SS" line shown beneath the price block.
// liveQuote.ts is in MILLISECONDS (mirrors Date.now()) — confirmed in
// marketData.js normalizeFromApi() which reads payload.ts_ms. Don't
// multiply by 1000 thinking it's seconds. The timestamp here is the
// upstream tick time (when Yahoo/Dhan recorded the price), not when
// our server fetched it — so the user sees the honest data age, not
// just the cache freshness.
function renderPriceFreshness(quote) {
  if (!quote || !quote.ts) return "";
  const asOf = new Date(quote.ts).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const day = priceDay(quote.ts);      // none for a price of today
  const src = quote.source || "—";
  // Caveat copy reflects the actual upstream. Yahoo's free NSE feed is
  // officially 15 min delayed; Dhan is real-time when configured;
  // anything else (synthetic / mf-static / unknown) just labels itself.
  let srcLabel;
  if (src === "yahoo") srcLabel = "via Yahoo (~15-min officially)";
  else if (src === "dhan") srcLabel = "via Dhan (real-time)";
  else if (src === "mf-static") srcLabel = "MF NAV (end-of-day)";
  else if (src === "nse_eod") srcLabel = "NSE close";
  else if (src === "synthetic") srcLabel = "via synthetic fallback";
  else srcLabel = `via ${escapeHtml(src)}`;
  const staleChip = quote.stale
    ? ` <span style="color: var(--warning, #F39C12); font-weight: 600;">· stale</span>`
    : "";
  // No Refresh while the market is closed or for a fund's once-a-day NAV:
  // the price cannot move then, and a button that changes nothing was the
  // most angrily tapped spot on the site.
  const canRefresh = marketStatus().open && src !== "mf-static";
  return `
    <div class="dim text-xs price-fresh">
      <span>As of ${asOf}${day ? ` on ${escapeHtml(day)}` : ""} · ${srcLabel}${staleChip}${canRefresh ? "" : (src === "mf-static" ? "" : " · market closed")}</span>
      ${canRefresh ? `<button class="btn btn-ghost btn-sm price-refresh" id="price-refresh-btn" title="Get the latest price" ${_refresh.busy ? "disabled data-busy" : ""}>${_refresh.busy ? "Refreshing…" : "↻ Refresh"}</button>` : ""}
      ${_refresh.note ? `<span class="price-refresh-note" role="status">${escapeHtml(_refresh.note)}</span>` : ""}
    </div>
  `;
}

// Regroup 1-minute bars into the smallest of 1/2/3/5/10/15/30-minute bars
// whose slots are at least 85% filled within the visible window AND that
// leave each candle ~4px of the plot. Without the width rule a phone drew
// 20MICRONS' 75 five-minute candles at 3px each, still a scatter of dashes;
// zooming in narrows the window, so the bars get finer again. Buckets line
// up with the 09:15 IST open (03:45 UTC = minute 225 of the UTC day).
const BAR_STEPS_MIN = [1, 2, 3, 5, 10, 15, 30];
const MIN_CANDLE_PX = 4;
function adaptiveIntradayBars(ohlc, range, width = 800) {
  if (!Array.isArray(ohlc) || ohlc.length < 3) return ohlc;
  const steps = [];
  for (let i = 1; i < ohlc.length; i++) steps.push(ohlc[i].t - ohlc[i - 1].t);
  steps.sort((a, b) => a - b);
  if (steps[Math.floor(steps.length / 2)] > 70000) return ohlc;   // not 1-minute data
  const inView = range ? ohlc.filter(k => k.t >= range.fromMs && k.t <= range.toMs) : ohlc;
  if (inView.length < 3) return ohlc;
  const bucketOf = (t, m) => Math.floor((Math.floor(t / 60000) - 225) / m);
  // stockChart's plot is the width less ~116 of axis gutters.
  const fit = Math.max(12, (width - 116) / MIN_CANDLE_PX);
  const spanMin = range ? (range.toMs - range.fromMs) / 60000 : (inView[inView.length - 1].t - inView[0].t) / 60000;
  let pick = BAR_STEPS_MIN[BAR_STEPS_MIN.length - 1];
  for (const m of BAR_STEPS_MIN) {
    if (spanMin / m > fit) continue;
    const first = bucketOf(inView[0].t, m), last = bucketOf(inView[inView.length - 1].t, m);
    const filled = new Set(inView.map(k => bucketOf(k.t, m))).size;
    if (filled / (last - first + 1) >= 0.85) { pick = m; break; }
  }
  if (pick === 1) return ohlc;
  const out = [];
  let cur = null, curB = null;
  for (const k of ohlc) {
    const b = bucketOf(k.t, pick);
    if (b !== curB) {
      if (cur) out.push(cur);
      curB = b;
      cur = { ...k, t: (b * pick + 225) * 60000, h: k.h ?? k.c, l: k.l ?? k.c, o: k.o ?? k.c, v: k.v || 0 };
    } else {
      cur.h = Math.max(cur.h, k.h ?? k.c);
      cur.l = Math.min(cur.l, k.l ?? k.c);
      cur.c = k.c;
      cur.v += k.v || 0;
    }
  }
  if (cur) out.push(cur);
  out.barMinutes = pick;
  return out;
}

// The IST calendar day of a history bar, as YYYY-MM-DD for fmtNavDate.
function navDayKey(t) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
}

function fmtNavDate(d) {
  if (!d) return "the latest day";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d));
  if (!m) return String(d);
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// "21 Dec", for the move beside a fund's price. "" when the day is unknown.
function fmtNavDay(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
  if (!m) return "";
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

// Our guess for a share or an ETF. Nobody publishes it, and the row says so.
const RISK_WORD = { low: "Low", med: "Medium", high: "High" };

function fundRow(l, v, html = false, key = "") {
  return `<div class="item"${key ? ` data-k="${key}"` : ""}><div class="l">${l}</div><div class="v">${html ? v : escapeHtml(v)}</div></div>`;
}

// A rupee amount in the facts list: always 2 decimals, always Indian commas.
// (It used to print "₹1,611.8" for one and "₹1261.70" for the next.)
const factRupees = (v) => "₹" + v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function fmtMarketCap(v) {
  if (v == null) return "—";
  // v is in absolute INR
  if (v >= 1e12) return `${(v / 1e12).toFixed(2)} L Cr`;
  if (v >= 1e7)  return `${(v / 1e7).toFixed(2)} Cr`;
  if (v >= 1e5)  return `${(v / 1e5).toFixed(2)} L`;
  return v.toLocaleString("en-IN");
}

function renderFundamentals(inst, live, hi52, lo52) {
  // ZERO hand-typed fallbacks — every numerical field comes from the
  // /api/fundamentals 4-tier chain (Yahoo crumb → Tickertape → cache → v8).
  // If a field is null after that chain, we render "—" rather than dragging
  // in a hand-typed inst.pe / inst.marketCap value (those fields no longer
  // exist on the instrument shape per Landing F).
  // typeof === "number" instead of != null — Yahoo's v10 quoteSummary
  // returns `dividend_yield: {}` (empty object) for many ETFs (NIFTYBEES,
  // GOLDBEES, BANKBEES). Empty object is not null/undefined so `!= null`
  // passes, then `{}.toFixed(2)` blows up to "NaN%" in the rendered UI.
  // Same defence for every numeric field — non-finite values (NaN, Infinity,
  // empty objects) all return "—" instead of crashing.
  const _num = (v) => typeof v === "number" && Number.isFinite(v);
  const mcap = _num(live?.market_cap) ? "₹" + fmtMarketCap(live.market_cap) : "—";
  const pe   = _num(live?.pe_ratio)   ? live.pe_ratio.toFixed(2) : "—";
  const pb   = _num(live?.pb_ratio)   ? live.pb_ratio.toFixed(2) : "—";
  const beta = _num(live?.beta)       ? live.beta.toFixed(2) : "—";
  const dy   = _num(live?.dividend_yield)
    ? `${(live.dividend_yield * 100).toFixed(2)}%`
    : "—";
  const hi = _num(live?.fifty_two_week_high) ? factRupees(live.fifty_two_week_high) : "—";
  const lo = _num(live?.fifty_two_week_low) ? factRupees(live.fifty_two_week_low) : "—";
  const eps = _num(live?.eps) ? factRupees(live.eps) : "—";
  const fma = _num(live?.fifty_day_average) ? factRupees(live.fifty_day_average) : null;
  const tma = _num(live?.two_hundred_day_average) ? factRupees(live.two_hundred_day_average) : null;

  // ── MF branch: a totally different shape than equity fundamentals ──
  // MFs don't have PE/PB/Beta/Dividend Yield in the equity sense — they
  // have NAV, AUM, expense ratio, fund manager, benchmark, plan/option,
  // Riskometer level. Build script ships category_bucket, nav,
  // nav_date, plan_type, scheme_kind, amfi_code, amc, bench, isin_growth.
  // We'll show those today; a follow-up PR can add AUM + expense ratio
  // once mfdata.in is wired up.
  if (inst.kind === "MF") {
    const navStr  = _num(inst.nav) ? `₹${inst.nav.toLocaleString("en-IN", { maximumFractionDigits: 4 })}` : "—";
    const navDate = inst.nav_date || "—";
    return [
      fundRow(termHtml("Current NAV"), navStr),
      fundRow(termHtml("NAV date"), navDate),
      fundRow(termHtml("Category"), inst.category || categoryWord(fundCategory(inst)) || "—"),
      fundRow(termHtml("Plan type"), inst.plan_type || "—"),
      fundRow(termHtml("Option"), versionLabel(versionIn(inst)).replace(/^(Direct|Regular) plan, /, "")),
      fundRow(termHtml("AMC"), inst.amc || "—"),
      inst.bench ? fundRow(termHtml("Benchmark"), inst.bench) : "",
      fundRow(termHtml("AMFI code"), inst.amfi_code || (inst.symbol || "").replace(/^MF_/, "")),
      inst.isin_growth ? fundRow(termHtml("ISIN (Growth)"), inst.isin_growth) : "",
      fundRow(termHtml("Scheme type"), inst.scheme_kind === "Interval" ? "Interval fund" : inst.scheme_kind ? inst.scheme_kind + " Ended" : "—"),
      // No risk row: SEBI's Riskometer is set by the fund house every month, and we do not have it.
    ].filter(Boolean).join("");
  }

  // ── ETF branch: NAV + AUM + expense ratio matter more than PE/PB.
  // ETFs trade on NSE intraday so we still show day-range / 52W / market
  // status — but PE/PB/Beta are weighted-avg of underlying constituents
  // and labeled appropriately. EPS is meaningless for an ETF basket.
  if (inst.kind === "ETF") {
    return [
      fundRow(termHtml("Type"), "Exchange Traded Fund"),
      fundRow(termHtml("Market Cap"), mcap),
      fundRow(termHtml("P/E Ratio"), pe),    // weighted-avg of underlying basket
      fundRow(termHtml("P/B Ratio"), pb),
      fundRow(termHtml("Dividend Yield", "Div Yield"), dy),
      fundRow(termHtml("Beta"), beta),
      fundRow(termHtml("52-week high", "52W High"), hi, false, "w52"),
      fundRow(termHtml("52-week low", "52W Low"), lo, false, "w52"),
      fma ? fundRow(termHtml("50-day moving average", "50-day avg"), fma) : "",
      tma ? fundRow(termHtml("200-day moving average", "200-day avg"), tma) : "",
      fundRow(termHtml("Risk tier", "Our own risk guess"), RISK_WORD[inst.risk] || RISK_WORD.med),
    ].filter(Boolean).join("");
  }

  // Equity branch — original layout.
  // P/E label clarified to "P/E (TTM)" since pe_ratio is explicitly the
  // trailing-12-months value from Tickertape (matches Yahoo's trailingPE).
  // Annual fiscal-year PE is exposed via pe_annual for power users but
  // not displayed by default (it's typically older + materially different
  // — RELIANCE TTM 21.59 vs annual 25.80, e.g.).
  return [
    fundRow(termHtml("Market Cap"), mcap),
    fundRow(termHtml("P/E Ratio (TTM)", "P/E (TTM)"), pe),
    fundRow(termHtml("P/B Ratio"), pb),
    fundRow(termHtml("Dividend Yield", "Div Yield"), dy),
    fundRow(termHtml("Beta"), beta),
    fundRow(termHtml("52-week high", "52W High"), hi, false, "w52"),
    fundRow(termHtml("52-week low", "52W Low"), lo, false, "w52"),
    fundRow(termHtml("EPS", "EPS (TTM)"), eps),
    fma ? fundRow(termHtml("50-day moving average", "50-day avg"), fma) : "",
    tma ? fundRow(termHtml("200-day moving average", "200-day avg"), tma) : "",
    fundRow(termHtml("Risk tier", "Our own risk guess"), RISK_WORD[inst.risk] || RISK_WORD.med),
  ].filter(Boolean).join("");
}

// "Direct plan, Growth", when the fund has another version to switch to.
function fundVersionOf(inst) {
  if (inst.kind !== "MF" || !isMfUniverseLoaded()) return "";
  const v = versionIn(inst);
  if (fundFamiliesReady() ? !versionChoices(getFundFamilies(), inst).length : !v.saysPlan) return "";
  return versionLabel(v);
}
function versionHint(v) {
  return [v.plan === "Regular" && v.saysPlan ? "A distributor's commission is part of the yearly cost" : v.saysPlan ? "Lower yearly cost, no distributor" : "",
    v.kind.split(" ").includes("idcw") ? "pays money out, and its price drops by that much" : ""].filter(Boolean).join("; ");
}

// Build the MF-appropriate Invest/SIP/Redeem box. Replaces the entire
// equity Buy/Sell + Market/Limit + AMO trade-box for MFs.
//
// Indian MF mechanics that drive this UI:
//   - Buy in RUPEES (not units). User says "invest ₹5,000".
//   - Cutoff: 3:00 PM IST; 1:30 PM to buy a liquid or overnight fund, 7 PM to
//     redeem an overnight one (fundCutoff in js/data/funds.js, the server's
//     _mf_nav_from_date). Pre-cutoff order = today's NAV (declared ~9 PM IST).
//     Post-cutoff = tomorrow's NAV.
//   - Settlement: T+1 (liquid) to T+3 (equity). No intraday exit.
//   - SIP: monthly auto-debit ₹100/₹500 min, fixed deduction date.
//   - Redemption: ₹ amount or units. Exit load 1% within
//     1 year for most equity funds.
//   - No bid/ask, no Market/Limit, no order book, no AMO.
//
// Phase 1 (this commit): Lump Sum Invest tab + Redeem tab if holding.
// Phase 2 (follow-up): SIP setup, exit-load warning with held-time math,
// step-up SIP, STP/SWP.
// Hotfix46a: detect funds that have been wound up / are zombie schemes.
// Two signals (any one is sufficient):
//   - nav < 0.01: AMFI's last-known value collapsed to ~0 (e.g. Kotak
//     Monthly Interval Plan Series 4: nav 0.0001, nav_date 2019-04-22)
//   - nav_date older than 365 days: live AMFI publishing for legitimate
//     schemes runs daily for equity/debt/hybrid and at least quarterly
//     for FOFs/closed-ended funds. A year of staleness is a strong
//     termination signal. (5,000+ MFs in mfFull.json fall under this
//     bucket — real graveyard.)
// Returns { terminated: bool, navDate: ISO string, ageDays: number }
function isTerminatedFund(inst) {
  if (!inst || inst.kind !== "MF") return { terminated: false };
  const nav = typeof inst.nav === "number" ? inst.nav : null;
  const navDate = inst.nav_date || null;
  if (nav != null && nav < 0.01) return { terminated: true, navDate, ageDays: null };
  if (navDate) {
    const dt = new Date(navDate);
    if (!isNaN(dt)) {
      const ageDays = Math.floor((Date.now() - dt.getTime()) / 86400000);
      if (ageDays > 365) return { terminated: true, navDate, ageDays };
    }
  }
  return { terminated: false, navDate, ageDays: null };
}

// Does this fund take no new money? Then why, and what a redemption waits for.
function fundShut(inst) {
  const wound = isTerminatedFund(inst).terminated;
  const since = wound ? inst.nav_date : fundQuietSince(inst, getNewestNavDay());
  if (!wound && !since && !takesNewMoney(inst)) {
    return { wound, version: true, why: "This version of the fund takes no new money.", redeem: fundOrderRules(inst, true).note("SELL", true) };
  }
  if (!wound && !since) return null;
  const day = since ? fmtNavDate(since) : "";
  return {
    wound,
    why: wound ? "This fund is wound up. Nobody can invest in it any more." : `This fund has had no new NAV since ${day}, so it takes no new money.`,
    redeem: `No new NAV${day ? ` since ${day}` : ""}. A redemption waits until the fund has one, for up to 30 days.`,
  };
}

// Hotfix50a: MF chart render with try-catch fallback. Hotfix49a removed
// the `inst.kind !== 'MF'` gate on attachStockChartHover, and Hotfix47c
// routed MFs through stockChart with synthesized OHLC. Together those
// changes broke MF page reload — user-reported 'Something broke on this
// page' on every reload of any MF detail page. Without a clean stack
// trace from prod we can't pin the exact line, so this wrapper:
//   1. Tries the candle/area stockChart path first (same as before)
//   2. On any throw, logs the error to console and falls back to the
//      pre-Hotfix47c lineChart render. The page then loads degraded
//      (no candle mode, no zoom) but doesn't blank out.
// The console.warn surfaces the actual error so the next user report
// can include a real stack trace.
function _renderMfChartSafe(chartOhlc, uiState, width, xAxisRange) {
  try {
    if (uiState.chartMode === "candle") {
      const synth = _synthMfDayOverDayOhlc(chartOhlc);
      return `<div id="stock-chart-host" style="height: clamp(260px, 44vh, 360px); width: 100%;">${stockChart(synth, { height: computeChartHeight(), mode: "candle", width, xAxisRange })}</div>`;
    }
    return `<div id="stock-chart-host" style="height: clamp(260px, 44vh, 360px); width: 100%;">${stockChart(chartOhlc, { height: computeChartHeight(), mode: "area", width, xAxisRange })}</div>`;
  } catch (e) {
    console.warn("[mf chart] candle/area render failed — falling back to lineChart:", e);
    const closes = (chartOhlc || []).map(k => k?.c).filter(c => Number.isFinite(c));
    return `<div id="stock-chart-host" style="height: 300px; width: 100%;">${lineChart(closes.map(c => c / 100), { height: 300, color: "var(--brand)", rupees: true })}</div>`;
  }
}

// Hotfix49b: custom date-range picker modal. Replaces the prior native
// prompt() pair with a CSS-styled modal in #modal-root. Two date inputs
// (HTML5 type=date), defaults to the existing custom range or last
// 6 months. Submit fires onSubmit({from, to}); cancel closes silently.
// ESC key + click-outside cancel; tab/shift-tab loops within the modal.
function _openCustomRangeModal({ initialFrom, initialTo, onSubmit, onCancel }) {
  const root = document.getElementById("modal-root");
  if (!root) return;
  const today = new Date();
  const sixMoAgo = new Date(today.getTime() - 180 * 86400000);
  const defFrom = initialFrom || sixMoAgo.toISOString().slice(0, 10);
  const defTo   = initialTo   || today.toISOString().slice(0, 10);
  const todayIso = today.toISOString().slice(0, 10);

  root.innerHTML = `
    <div class="modal-overlay" id="custom-range-overlay" role="dialog" aria-modal="true" aria-labelledby="custom-range-title">
      <div class="modal" style="max-width: 420px;">
        <h3 id="custom-range-title" style="margin: 0 0 var(--sp-1); font-size: var(--text-lg);">Custom date range</h3>
        <div class="dim text-xs" style="margin-bottom: var(--sp-4);">Pick a window. Yahoo data goes back ~10 years.</div>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-3); margin-bottom: var(--sp-4);">
          <div>
            <label class="label" for="custom-from">From</label>
            <input class="input" id="custom-from" type="date" value="${escapeAttr(defFrom)}" max="${todayIso}" />
          </div>
          <div>
            <label class="label" for="custom-to">To</label>
            <input class="input" id="custom-to" type="date" value="${escapeAttr(defTo)}" max="${todayIso}" />
          </div>
        </div>
        <div id="custom-range-err" class="dim text-xs" style="color: var(--down-ink); min-height: 16px; margin-bottom: var(--sp-2);"></div>
        <div style="display:flex; gap: var(--sp-2); justify-content: flex-end;">
          <button class="btn btn-ghost" id="custom-range-cancel" type="button">Cancel</button>
          <button class="btn btn-primary" id="custom-range-apply" type="button">Apply</button>
        </div>
      </div>
    </div>
  `;
  const overlay = root.querySelector("#custom-range-overlay");
  const fromEl  = root.querySelector("#custom-from");
  const toEl    = root.querySelector("#custom-to");
  const errEl   = root.querySelector("#custom-range-err");
  const close = () => { gone(); root.innerHTML = ""; document.removeEventListener("keydown", onKey); };
  const cancel = () => { close(); onCancel?.(); };
  const onKey = (e) => { if (e.key === "Escape") cancel(); };
  document.addEventListener("keydown", onKey);
  onBackdropClick(overlay, cancel);
  const gone = openLayer(cancel, { alive: () => overlay.isConnected });
  root.querySelector("#custom-range-cancel").addEventListener("click", cancel);
  root.querySelector("#custom-range-apply").addEventListener("click", () => {
    const from = fromEl.value;
    const to   = toEl.value;
    if (!from || !to) { errEl.textContent = "Please pick both dates."; return; }
    if (new Date(to) <= new Date(from)) { errEl.textContent = "‘To’ must be after ‘From’."; return; }
    const dayMs = 86400000;
    const span = (new Date(to) - new Date(from)) / dayMs;
    if (span > 366 * 10) { errEl.textContent = "Range can't exceed 10 years."; return; }
    close();
    onSubmit({ from, to });
  });
  // Auto-focus the From input so keyboard users don't have to tab in.
  setTimeout(() => fromEl?.focus(), 50);
}

// Hotfix47c: AMFI publishes one NAV per scheme per day, so the raw MF
// OHLC array has o=h=l=c=NAV on every entry — candles render as flat
// dots, useless. Synthesize meaningful day-over-day candles where:
//   open  = previous day's close
//   close = today's NAV
//   high  = max(prev close, today's NAV)
//   low   = min(prev close, today's NAV)
//   volume = 0 (always; no volume concept for MF NAV)
// First day in the series stays as o=h=l=c since there's no prior close
// to anchor against. Result: candle body height encodes the day's NAV
// move; up days are green, down days red. Same look as a stock candle
// chart but without intraday wicks (which AMFI doesn't publish).
function _synthMfDayOverDayOhlc(rawOhlc) {
  if (!Array.isArray(rawOhlc) || rawOhlc.length < 2) return rawOhlc || [];
  const out = [{ ...rawOhlc[0] }];
  for (let i = 1; i < rawOhlc.length; i++) {
    const prev = rawOhlc[i - 1];
    const cur  = rawOhlc[i];
    const o = prev.c;
    const c = cur.c;
    out.push({
      t: cur.t,
      o,
      c,
      h: Math.max(o, c),
      l: Math.min(o, c),
      v: 0,
    });
  }
  return out;
}

// What an order for this fund goes by today: which day's NAV it gets, and the
// amounts it starts from. Both looks read it from here.
function fundOrderRules(inst, holding) {
  // Compute current IST hour:minute to pick same-day vs next-day NAV msg.
  let minute = 24 * 60;
  try {
    const fmt = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false,
    });
    const parts = fmt.formatToParts(new Date()).reduce((a, p) => (a[p.type] = p.value, a), {});
    minute = (parseInt(parts.hour, 10) % 24) * 60 + parseInt(parts.minute, 10);
  } catch (_) {}
  // Hotfix51e: corrected NAV declaration timing. SEBI mandates AMCs
  // publish daily NAVs by 11 PM IST on every business day. In practice
  // most equity NAVs land 9-10 PM, debt 10-11 PM, but the regulatory
  // deadline (and the messaging that's accurate for ALL scheme types)
  // is 11 PM. Previous text said '~9 PM' which understated the window
  // and confused users seeing late updates.
  const istDow = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata", weekday: "short" });
  const nonBusinessDay = istDow === "Sat" || istDow === "Sun" || !!marketStatus().isHoliday;
  // Initial amount default: ₹5000 first investment, ₹1000 if user already holds
  // (typical "additional purchase" amount).
  // An account whose whole starting amount (set per account on the server) is
  // smaller than these suggestions is offered what it has: a ₹100 account
  // was pre-filled ₹5,000 and told the minimum was ₹500.
  const pfNow = getState().portfolio || {};
  const smallStart = Number(pfNow.startingCashPaise) > 0 && Number(pfNow.startingCashPaise) < 500000;
  const cashRupeesNow = Math.floor((Number(pfNow.cashPaise) || 0) / 100);
  const defaultAmount = smallStart ? Math.max(0, Math.min(holding ? 1000 : 5000, cashRupeesNow)) : (holding ? 1000 : 5000);
  const minInitial = smallStart ? Math.max(1, Math.min(500, cashRupeesNow)) : 500;
  // The same account adding to a fund it holds: the usual 100 rupee floor is
  // more than it may have left.
  const minMore = smallStart ? Math.max(1, Math.min(100, cashRupeesNow)) : 100;
  const amtStep = smallStart ? 1 : 100;
  const note = (side, clock24) => fundOrderNote(inst, side, { minute, shut: nonBusinessDay, clock24 });
  return { note, smallStart, defaultAmount, minInitial, minMore, amtStep };
}

// The same for the new look's order steps, in its words and 24-hour times.
function fundStepRules(inst, holding) {
  const r = fundOrderRules(inst, holding), shut = fundShut(inst);
  return {
    note: { BUY: shut?.why || r.note("BUY", true), SELL: shut?.redeem || r.note("SELL", true) },
    navDay: inst.nav_date ? fmtNavDay(inst.nav_date) : "", version: fundVersionOf(inst),
    start: r.defaultAmount, minFirst: r.minInitial, minMore: r.minMore, small: r.smallStart,
    closed: !!shut, why: shut?.why || "",
  };
}

function renderMfInvestBox(inst, symbol, curNavPaise, holding, huHtml = "") {
  // Hotfix46a: short-circuit the entire invest UI for terminated funds.
  // The 'Invest' button on a wound-up scheme is a footgun — user can
  // click, it'd queue an order, but no AMFI feed will ever process it.
  // Show a clear status banner instead. If the user already holds the
  // fund (legacy holding from before termination), let them redeem
  // — redemption against frozen NAV is at least closeable, even if
  // economically degenerate.
  const term = isTerminatedFund(inst);
  if (term.terminated && !holding) {
    const navDate = term.navDate || "unknown date";
    const ageNote = term.ageDays != null ? ` (last NAV update ≈ ${term.ageDays} days ago)` : "";
    return `
      <div class="trade-head" style="margin-bottom: var(--sp-3);">
        <h3 style="font-size: var(--text-base); margin-bottom: 4px;">Scheme wound up</h3>
        <div class="dim text-xs" style="line-height: 1.5;">
          This fund is no longer active${ageNote}. AMFI's last-known NAV is from
          <strong>${navDate}</strong>. New investments aren't possible — the AMC
          has stopped processing units for this scheme.
        </div>
      </div>
      <button class="btn btn-block" disabled style="opacity:0.5; cursor:not-allowed; background:var(--bg-soft); color:var(--text-dim);">Wound up</button>
      <div class="dim text-xs center" style="margin-top: var(--sp-3); line-height: 1.5;">
        Use Markets &rarr; Mutual Funds to find a similar active scheme from the same AMC.
      </div>
    `;
  }
  const shut = fundShut(inst);
  if (shut && !holding) {
    return `
      <div class="trade-head">
        <h3>No new money</h3>
        <p class="dim text-sm">${escapeHtml(shut.why)}${shut.version ? "" : " A fund stops like this when it has ended or was merged into another one."}</p>
      </div>
      <button class="btn btn-block" disabled>Not open</button>
    `;
  }
  if (shut) ui.side = "SELL";   // held: only a redemption is left
  const cat = (inst.category_bucket || inst.category || "").toLowerCase();
  const { note, smallStart, defaultAmount, minInitial, minMore, amtStep } = fundOrderRules(inst, holding);
  const navNote = escapeHtml(shut && !shut.version ? shut.redeem : note(ui.side === "SELL" && holding ? "SELL" : "BUY"));

  // Holding card (only when user holds the fund).
  const holdingHtml = holding ? (() => {
    const units = holding.qty;
    const avgCost = holding.avgCostPaise;
    const navPaise = curNavPaise || 0;
    const v = valueHolding(holding, navPaise);      // the same sum as the portfolio page
    const valueP = v.priced ? v.valuePaise : null;
    const cost = Math.round(units * avgCost);
    const pl = v.plPaise;
    const plPct = cost > 0 && pl != null ? pl / cost : null;
    return `
      <div style="margin-bottom: var(--sp-3); padding: var(--sp-3); background: var(--bg-soft); border-radius: var(--r-md); font-size: var(--text-xs);">
        <div class="flex justify-between"><span class="dim">Units held</span><span class="tabular">${units.toFixed(4)}</span></div>
        <div class="flex justify-between" style="margin-top: 4px;"><span class="dim">Avg cost / unit</span><span class="tabular">${formatPrice(avgCost)}</span></div>
        ${valueP != null ? `
          <div class="flex justify-between" style="margin-top: 4px;"><span class="dim">Current value</span><span class="tabular">${formatRupees(valueP)}</span></div>
          <div class="flex justify-between" style="margin-top: 4px;">
            <span class="dim">P&amp;L</span>
            <span class="tabular ${deltaClass(plPct)}">${formatRupees(pl, { sign: true })} (${formatPct(plPct, { sign: true })})</span>
          </div>
        ` : ""}
      </div>
    `;
  })() : "";

  // Approx units estimate at current NAV — informative only; actual units
  // get allotted at the day-end NAV after AMC processing.
  const navRupees = curNavPaise > 0 ? curNavPaise / 100 : 0;
  const typed = ui.mfTyped?.side === ui.side ? ui.mfTyped.text : null;
  const amount = typed != null ? parseFloat(typed) || 0 : defaultAmount;
  const approxUnits = navRupees > 0 ? (amount / navRupees).toFixed(4) : "—";

  return `
    <div class="trade-head" style="margin-bottom: var(--sp-3);">
      <h3 style="font-size: var(--text-base); margin-bottom: 4px;">${holding ? "Manage holding" : "Invest in this fund"}</h3>
      <div class="dim text-xs" style="line-height: 1.5;">${navNote}</div>
    </div>

    ${holdingHtml}

    <div class="lb-tabs" style="margin-bottom: var(--sp-3); width: 100%;">
      ${shut ? "" : `<button class="lb-tab ${ui.side === "BUY" ? "active" : ""}" data-side="BUY" style="flex:1;">${holding ? "Invest more" : "Invest"}</button>`}
      ${holding ? `<button class="lb-tab ${ui.side === "SELL" ? "active" : ""}" data-side="SELL" style="flex:1;">Redeem</button>` : ""}
    </div>

    ${ui.side === "BUY" ? `
      <div style="margin-bottom: var(--sp-3);">
        <label class="label" for="mf-amount-input">Amount (₹)</label>
        <input class="input" id="mf-amount-input" type="number" min="${holding ? minMore : minInitial}" step="${amtStep}"
          value="${escapeAttr(typed ?? defaultAmount)}" placeholder="min ₹${holding ? minMore : minInitial}" inputmode="decimal" />
        <div class="dim text-xs" style="margin-top: 4px;">
          ${holding ? `Min ₹${minMore} additional purchase.` : `Min ₹${minInitial} first investment, ₹${minMore} additional.`}
        </div>
      </div>
      <div class="order-summary">
        <div class="row"><span>NAV</span><span class="num">${curNavPaise ? formatPrice(curNavPaise) : "—"}</span></div>
        <div class="row"><span>Approx units</span><span class="num dim" id="mf-units-estimate">${approxUnits}</span></div>
        <div class="row total"><span>Investment</span><span class="num" id="mf-amount-display">${formatPrice(Math.round(amount * 100))}</span></div>
      </div>
      ${huHtml}
      <button class="btn btn-block btn-buy" id="mf-invest-btn">${holding ? "Invest More" : "Invest"}</button>
      <div class="dim text-xs center" style="margin-top: var(--sp-3); line-height: 1.5;">
        Virtual money · Units allotted at day-end NAV · No intraday price · Settlement T+1 to T+3
      </div>
    ` : `
      <div style="margin-bottom: var(--sp-3);">
        <label class="label" for="mf-redeem-input">Redeem amount (₹)</label>
        <input class="input" id="mf-redeem-input" type="number" min="${smallStart ? 1 : 100}" step="${amtStep}"
          value="${escapeAttr(typed ?? (holding && curNavPaise ? Math.floor(holding.qty * curNavPaise / 100) : 0))}" inputmode="decimal" />
        <div class="dim text-xs" style="margin-top: 4px; line-height: 1.5;">
          ${/equity|elss|small cap|mid cap|flexi cap|focused/i.test(cat) ? "1% exit load if redeemed within 1 year. " : ""}
          Money credited T+1 (liquid) to T+3 (equity) business days.
        </div>
      </div>
      ${huHtml}
      <button class="btn btn-block btn-sell" id="mf-redeem-btn">Redeem</button>
      <div class="dim text-xs center" style="margin-top: var(--sp-3); line-height: 1.5;">
        Virtual money · Redemption at day-end NAV · No intraday exit
      </div>
    `}
  `;
}

// U10: on a phone (≤480px) the simulated order book and trades are long
// tables below the buy box; they start folded behind a button. Module
// level so the quote-tick re-renders keep the reader's choice.
let _obOpen = false;

// New look: folded, and it stays as it was left for the next stock.
function orderBook2(symbol, curPrice) {
  const ob = buildOrderBook(symbol, curPrice, 5), trades = buildRecentTrades(symbol, curPrice, 8);
  if (!ob.bids.length) return "";
  const n = (v) => Number(v).toLocaleString("en-IN");
  const ago = (ts) => { const s = Math.max(1, Math.floor((Date.now() - ts) / 1000)); return s < 60 ? `${s} s ago` : `${Math.floor(s / 60)} min ago`; };
  return `
    <h2>Order book<span class="s2-tag">Simulated</span></h2>
    <p class="s2-booknote">Made-up orders around the price now, to show how an order book reads. Spread ${formatPrice(ob.spread)}.</p>
    <button type="button" class="u-pb line" id="ob-toggle" aria-expanded="${_obOpen}" data-track="s2_book">${_obOpen ? "Hide order book" : "Show order book"}</button>
    ${_obOpen ? `<div class="s2-bk u-num">
      <div><h3>Bids (buy)</h3><p class="hd"><span>Qty</span><span>Price</span></p>${ob.bids.map((b) => `<p><span>${n(b.qty)}</span><b class="up">${formatPrice(b.price)}</b></p>`).join("")}</div>
      <div><h3>Asks (sell)</h3><p class="hd"><span>Price</span><span>Qty</span></p>${ob.asks.map((a) => `<p><b class="down">${formatPrice(a.price)}</b><span>${n(a.qty)}</span></p>`).join("")}</div>
      <div class="wide"><h3>Recent trades (simulated)</h3><p class="hd"><span>When</span><span>Side</span><span>Qty</span><span>Price</span></p>${trades.map((t) => `<p><span>${ago(t.ts)}</span><b class="${t.side === "BUY" ? "up" : "down"}">${t.side === "BUY" ? "Buy" : "Sell"}</b><span>${n(t.qty)}</span><span>${formatPrice(t.price)}</span></p>`).join("")}</div>
    </div>` : ""}`;
}

function renderOrderBook(symbol, curPrice) {
  const ob = buildOrderBook(symbol, curPrice, 5);
  const trades = buildRecentTrades(symbol, curPrice, 8);
  if (!ob.bids.length) return "";
  const fmt = p => "₹" + (p / 100).toFixed(2);
  const nowAgo = ts => {
    const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
  };
  const narrow = typeof window !== "undefined" && window.innerWidth <= 480;
  const open = !narrow || _obOpen;
  return `
    <div class="card" style="margin-top: var(--sp-4);">
      <div class="card-head">
        <h3>Order book <span class="pill pill-yellow" style="font-size:10px; margin-left:6px; vertical-align:middle;" title="Real NSE market depth requires a paid data feed (Dhan/TrueData). This book + trades are synthesised around the live LTP — useful for teaching the concept, not actual tradeable queue positions.">SIMULATED</span></h3>
        <span class="data-badge"><span class="dot"></span> Spread ${fmt(ob.spread)}</span>
      </div>
      ${narrow ? `<button type="button" class="btn btn-ghost btn-sm btn-block" id="ob-toggle" aria-expanded="${open}" style="margin-top: var(--sp-2);">${open ? "Hide order book ▴" : "Show order book ▾"}</button>` : ""}
      ${open ? `
      <div class="grid ob-grid" style="grid-template-columns: 1fr 1fr; gap: var(--sp-4);">
        <div>
          <div class="text-xs uppercase muted" style="margin-bottom: var(--sp-2); color: var(--up-ink);">Bids (buy)</div>
          <div class="table-wrap">
            <table class="table ob-table" style="font-size: var(--text-sm);">
              <thead><tr><th class="num">Qty</th><th class="num">Price</th></tr></thead>
              <tbody>
                ${ob.bids.map(b => `
                  <tr><td class="num">${b.qty.toLocaleString("en-IN")}</td>
                      <td class="num up">${fmt(b.price)}</td></tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <div class="text-xs uppercase muted" style="margin-bottom: var(--sp-2); color: var(--down-ink);">Asks (sell)</div>
          <div class="table-wrap">
            <table class="table ob-table" style="font-size: var(--text-sm);">
              <thead><tr><th class="num">Price</th><th class="num">Qty</th></tr></thead>
              <tbody>
                ${ob.asks.map(a => `
                  <tr><td class="num down">${fmt(a.price)}</td>
                      <td class="num">${a.qty.toLocaleString("en-IN")}</td></tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div style="margin-top: var(--sp-4);">
        <div class="text-xs uppercase muted" style="margin-bottom: var(--sp-2);">Recent trades <span class="dim" style="text-transform:none; font-weight:400;">(simulated)</span></div>
        <div class="table-wrap">
          <table class="table ob-table" style="font-size: var(--text-sm);">
            <thead><tr><th>When</th><th>Side</th><th class="num">Qty</th><th class="num">Price</th></tr></thead>
            <tbody>
              ${trades.map(t => `
                <tr>
                  <td class="dim">${nowAgo(t.ts)} ago</td>
                  <td><span class="pill ${t.side === "BUY" ? "pill-green" : "pill-red"}" style="font-size: 10px;">${t.side}</span></td>
                  <td class="num">${t.qty}</td>
                  <td class="num">${fmt(t.price)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
      ` : ""}
    </div>
  `;
}
