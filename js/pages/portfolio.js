// =============================================================================
// PORTFOLIO — Dashboard. Clean state, news column, live refresh.
// =============================================================================

// Hotfix57a: dropped getPortfolioValue / getHoldingsValue / getPortfolio-
// ReturnPct / getHoldingPLPaise / getHoldingPLPct from this import — they
// all flow through getPriceAt() which returns the seeded stub-walk for
// Tier-2 equities (inst.price=null) and bare-stub MFs (inst.nav=undefined),
// producing hero values that disagreed with the holdings-table sum. We now
// derive these locally from the same quoteCache-first holdings array the
// table displays, so the two views AGREE.
import { yearIfOld } from "../dates.js";
import { getState, subscribe, accountKnown, getReservedCashPaise, getReturnSummary } from "../state.js";
import { loadAllFromDb, accountOld } from "../db/sync.js";
import { formatRupees, formatPrice, formatPct, deltaClass, formatQty } from "../money.js";
import { isUi2, u2View } from "../features/ui2.js";
import { portfolioView2, portfolioWait2, readLine } from "./portfolio/view2.js";
import { openValueSheet } from "./portfolio/valueSheet.js";
import { isTradesUrl, openTrades, renderTrades } from "./portfolio/trades.js";
import { setNavSub } from "../components/nav.js";
import { getInstrument } from "../data/universe.js";
// Hotfix57a: portfolio holdings of MFs were rendering bare-stub names
// ("MF_151908 ·") with synthetic walk-anchor LTPs (₹3,328.47 for a fund
// whose real NAV is ₹1,000.00). Root cause: getInstrument() returns a
// stub before mfFull.json loads, and getPriceAt/synthMFQuote both fall
// through to the seeded walk anchor (5000 + seedFromString(symbol) %
// 500000) when inst.nav is missing. Fix: kick off the universe loaders
// on portfolio mount and re-render on the loaded events. Same pattern
// stockDetail.js uses (Hotfix52a) so MF detail and portfolio agree.
import { ensureUniverseLoaded, ensureMfUniverseLoaded } from "../data/universeLoader.js";
import { marketStatus } from "../data/prices.js";
import { getQuoteBatch, getDataSource, subscribeToQuotes, getCachedQuotes } from "../data/marketData.js";
import { listPendingOrders, cancelOrder, onOrdersChanged } from "../features/limitOrders.js";
import { orderNavIsOut } from "../data/funds.js";
import { go } from "../navigation.js";
import { getNews, homeStories, nameCompanies, storiesTouching, fmtRelativeTime, labelSentiment } from "../data/news.js";
import { openStory, storySymbol } from "./news/view2.js";
import { rollDigits, clock24 } from "../components/figures.js";
import { mountValueChart } from "../components/valueChart.js";
import { dailyPoints } from "../data/valueLine.js";
import { stockChart, attachStockChartHover } from "../components/charts.js";
import { attachChartZoom } from "../components/chartZoom.js";
import { fetchDigest, cachedDigest } from "../features/portfolioDigest.js";
import { computeTradeStats, exactFundTrade, returnSummary } from "../data/tradeStats.js";
import { inTodaysShares } from "../data/shareEvents.js";
import { coming, received, paidPaise, sumPaise, rateWords, sharesWords, dayWords as divDay } from "../data/dividends.js";
import { pickPricePaise, valueHolding, navToPaise } from "../data/valuation.js";
import { fitting, priceOnWay, quoteNow, PRICE_ON_ITS_WAY, onWayWords } from "../data/splitDay.js";
import { pfDay, loadPfDay, pfDayWindow, dayMove, dayMoveWords, moveOf, navDay, soldOut, loadFundMoves } from "../data/portfolioDay.js";
import { askChoice } from "../components/askChoice.js";
import { toast } from "../components/toast.js";
import { openPickSheet } from "../components/pickSheet.js";
import { morphHtml } from "../components/morph.js";
import { rmOwnerSwitch, rmLookOn, rmEnterPending } from "../features/realityLook.js";
import { icon as lineIcon } from "../components/icons.js";

let newsItems = [];
let newsAsked = false;   // the news has answered, with or without stories
let newsFailed = false;  // no feed answered; "no stories right now" would be untrue
let quoteCache = {};
const istDay = (ts) => new Date(Number(ts) || Date.parse(ts) || 0).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
let pendingOrders = [];
// Queued orders being cancelled right now. The template draws the busy
// button from this, so the 15 s price redraw cannot put "Cancel" back
// while the request is still running (see docs/agents/stock-page.md).
const pfCancelling = new Set();
let ordersUnavailable = false;
let ordersKnown = false;   // the list was read at least once
// The last reading of the account failed: from when the numbers are (db/sync.js).
function oldWords() {
  const old = accountOld();
  if (!old) return "";
  if (!old.at) return "Your account could not be read just now. Trying again.";
  const at = new Date(old.at), zone = { timeZone: "Asia/Kolkata" };
  return `Your account as of ${at.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...zone })}, ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...zone })}. Trying again.`;
}
let aiDigest = null;      // { narrative, mood } | null
let aiDigestLoading = false;
let aiDigestFailed = false;    // asked and nothing came: the card keeps its place and says so
const PF_WAIT = `<div class="pf-wait" role="status" aria-label="Loading your portfolio"><div class="skeleton"></div><div class="skeleton"></div></div>`;
// Takes the room of a usual summary before it is there (half of them are 435 to
// 481 letters long), at any width and letter size, so nothing below it moves.
const DIGEST_ROOM = "Your portfolio is up a little today and most of it is cash. ".repeat(8).slice(0, 460);

// v276: the portfolio chart now renders through stockChart() — the same
// engine the stock-detail page uses — instead of the bare areaChart().
//
// areaChart positions points by ARRAY INDEX, so a trade in April and a trade
// yesterday landed the same distance apart: the x-axis was a list, not a
// timeline, and five months of holding looked identical to five minutes.
// It also had no axis dates, no hover, no reference line and no last-value
// badge. stockChart already solves every one of those for share prices, and
// a portfolio series is just an OHLC series where o === h === l === c.
//
// Selected range survives re-render (the page re-paints on every state
// change and on the 15s quote poll), so it lives at module scope.
const PF_RANGES = [
  { key: "1D",  ms: 1   * 86400000 },
  { key: "1W",  ms: 7   * 86400000 },
  { key: "1M",  ms: 30  * 86400000 },
  { key: "3M",  ms: 91  * 86400000 },
  { key: "6M",  ms: 182 * 86400000 },
  { key: "YTD", ms: null },            // start of the calendar year
  { key: "1Y",  ms: 365 * 86400000 },
  { key: "ALL", ms: Infinity },
];

// Mirrors stockDetail's ui.zoom. Lives at module scope because render()
// repaints main.innerHTML wholesale on every state change and 15s quote poll.
let pfChart = { range: "ALL", zoom: { scale: 1, centerMs: null, manualPan: false } };
// New look: the chart (components/valueChart.js), its own page, and whether the
// waiting orders are unfolded.
let pfLine = null;        // { host, chart, key }
let pfValueSheet = null;
let pfOrdersOpen = false;
let pfHoverDetach = null;
let pfZoomDetach = null;
// Removes every listener the last draw attached (see render()).
let pfWireAbort = null;
let pfGestureActive = false;

// The chart is drawn at the size of the box it sits in. It used to be drawn
// 800 x 300 and stretched (width:100%, height:auto) into a box with a fixed
// clamp(240px, 38vh, 300px) height: on a 1,080px-wide card that is 405px of
// SVG in a 240px box, so the chart and its dates spilled over Holdings.
// First paint uses the estimate below; one measured redraw fits it exactly.
let pfChartDims = null;   // { w } measured from #pf-chart-host
let pfResizeT = null;

// Reading the window's width makes the browser lay the page out on the spot, and
// every drawing asked for it: kept until the window changes.
let pfWinW = 0;
if (typeof window !== "undefined") window.addEventListener("resize", () => { pfWinW = 0; }, { passive: true });
const winW = () => (pfWinW ||= window.innerWidth);

function pfChartHeight() {
  if (typeof window === "undefined") return 300;
  return winW() < 640 ? 240 : 300;
}

function pfChartWidth() {
  if (typeof window === "undefined") return 800;
  if (pfChartDims?.w) return pfChartDims.w;
  const iw = winW();
  if (iw >= 900) return 800;
  if (iw >= 640) return 640;
  return Math.max(280, Math.min(440, iw - 48));
}

/**
 * DB snapshots + (optionally) the live "right now" value, as a sorted,
 * de-duplicated {t, v} series in paise.
 *
 * `liveValuePaise` is passed as null when any holding has not priced yet.
 * That matters: holdValue only sums rows with priceReady, so mid-load the
 * live total is cash-only and appending it draws a cliff straight down to
 * the cash line — a fake "you lost everything" spike on every page load.
 * When prices are not in yet we simply end the line at the last real
 * snapshot instead of inventing a point.
 */
function buildPfSeries(histRows, liveValuePaise) {
  const pts = (histRows || [])
    .map(r => ({ t: Number(r.ts), v: Number(r.valuePaise) }))
    .filter(pt => Number.isFinite(pt.t) && Number.isFinite(pt.v) && pt.v >= 0)
    .sort((a, b) => a.t - b.t);

  if (Number.isFinite(liveValuePaise) && liveValuePaise >= 0) {
    const now = Date.now();
    // Drop a snapshot written in the last 2 minutes — the daily-snapshot
    // cron or a just-executed trade would otherwise sit a pixel away from
    // the live point and render as a visual spike.
    while (pts.length && now - pts[pts.length - 1].t < 120000) pts.pop();
    pts.push({ t: now, v: liveValuePaise });
  }

  const out = [];
  for (const pt of pts) {
    if (out.length && out[out.length - 1].t === pt.t) out[out.length - 1] = pt;
    else out.push(pt);
  }
  return out;
}

const IST = { timeZone: "Asia/Kolkata" };
const pfDate = (ms) => new Date(ms).toLocaleDateString("en-IN", { ...IST, day: "numeric", month: "short", year: "numeric" });
const pfClock = (ms) => new Date(ms).toLocaleTimeString("en-GB", { ...IST, hour: "2-digit", minute: "2-digit" });

/** New look: a window of the saved totals as the line to draw, and the words for it. */
function pfLineModel(win, key, day) {
  // One saved total is a dot, never a flat line that did not happen.
  const real = win.pts.length === 2 && win.pts[1].synthetic ? win.pts.slice(0, 1) : win.pts;
  const pts = day ? real : dailyPoints(real);
  const fine = day || (pts.length === real.length && pts.length < 40 && real.some((p, i) => i && pfDate(p.t) === pfDate(real[i - 1].t)));      // more than one point a day: the hour counts
  return {
    key, pts, span: day ? { fromMs: win.fromMs, toMs: win.toMs } : null, start: pts[0].v,
    since: day ? "the previous close" : pfDate(pts[0].t),
    stamp: (t) => (day ? pfClock(t) : fine ? `${pfDate(t)}, ${pfClock(t)}` : pfDate(t)),
  };
}
let pfSheetModel = null;

/** Draws the line, or lets the drawn one move. The page's HTML only holds its empty box. */
function syncPfLine(l) {
  const host = document.getElementById("pf-chart-host");
  if (!l || !host) { pfLine?.chart.destroy(); pfLine = null; return; }
  const onScrub = (p) => { const el = document.getElementById("pf-read"); if (el) el.innerHTML = readLine(l, p); };
  const data = { pts: l.pts, span: l.span, start: l.start, stamp: l.stamp, format: (v) => formatPrice(Math.round(v)), onScrub };
  if (pfLine && pfLine.host !== host) { pfLine.chart.destroy(); pfLine = null; }
  if (pfLine) pfLine.chart.set({ ...data, still: pfLine.key === l.key });
  else pfLine = { host, chart: mountValueChart(host, data) };
  pfLine.key = l.key;
  pfValueSheet?.update();
}

/** The second line of the top bar, long and for a narrow phone. */
const navHours = (ms) => (ms.open ? ["Market open till 15:30", "Open till 15:30"] : ms.state === "pre-open" ? ["Pre-open till 09:15", "Pre-open"] : [`Closed. ${clock24(ms.nextOpenLabel)}`.trim(), clock24(ms.nextOpenLabel) || "Closed"]);

function pfRangeCutoff(key) {
  if (key === "ALL") return -Infinity;
  // 1 January in India, wherever the phone is.
  if (key === "YTD") return Date.parse(`${new Date(Date.now() + 19800000).getUTCFullYear()}-01-01T00:00:00+05:30`);
  const r = PF_RANGES.find(x => x.key === key);
  return Date.now() - (r && Number.isFinite(r.ms) ? r.ms : 30 * 86400000);
}

/**
 * Narrow the series to a fixed window, CARRYING THE LAST KNOWN VALUE FORWARD
 * to the window's left edge.
 *
 * v279: this is what makes fixed ranges work on a sparse series, and it is why
 * 1M/3M are back. A portfolio is not a stock: it is sampled on trades plus one
 * daily snapshot, so a 90-day window can easily contain three points all
 * written on the same afternoon. Plotting only those gave a vertical spike
 * against the right edge of an otherwise empty quarter, which is why the
 * buttons were withdrawn in v278.
 *
 * The honest fix is the one every broker uses — last observation carried
 * forward. If the newest snapshot before the cutoff said Rs 99,900, then at the
 * start of the window the portfolio was worth Rs 99,900, and the line should
 * start there. The carried point is flagged `synthetic` so it is never drawn as
 * a sampled dot: it states what we knew, not that we measured.
 */
function pfWindow(pts, key) {
  const now = Date.now();
  if (!pts.length) return { pts: [], fromMs: now - 86400000, toMs: now };

  const cutoff = pfRangeCutoff(key);
  if (!Number.isFinite(cutoff)) {
    return { pts: pts.slice(), fromMs: pts[0].t, toMs: Math.max(now, pts[pts.length - 1].t) };
  }

  const within = pts.filter(pt => pt.t >= cutoff);
  const before = pts.filter(pt => pt.t < cutoff);
  const out = [];
  if (before.length) out.push({ t: cutoff, v: before[before.length - 1].v, synthetic: true });
  out.push(...within);

  // One point cannot be a line. Extend the last known value to "now" so the
  // window still reads as a flat stretch rather than rendering nothing.
  if (out.length === 1) out.push({ t: now, v: out[0].v, synthetic: true });

  const fromMs = before.length ? cutoff : (out[0] ? out[0].t : cutoff);
  return { pts: out, fromMs, toMs: Math.max(now, out[out.length - 1].t) };
}

/** Apply the current zoom to a window, clamped so it never slides outside. */
function pfZoomedRange(win) {
  const { scale, centerMs } = pfChart.zoom;
  const total = win.toMs - win.fromMs;
  if (!(scale > 1) || !(total > 0)) return { fromMs: win.fromMs, toMs: win.toMs };
  const span = total / scale;
  let c = centerMs ?? (win.fromMs + total / 2);
  if (c - span / 2 < win.fromMs) c = win.fromMs + span / 2;
  if (c + span / 2 > win.toMs)   c = win.toMs - span / 2;
  return { fromMs: c - span / 2, toMs: c + span / 2 };
}

/**
 * Y bounds with a FLOOR on the visible span.
 *
 * stockChart auto-fits Y to the visible data, which is right for a share price
 * that genuinely ranges during a session. Portfolio snapshots can sit within a
 * few rupees of each other, and auto-fit then magnifies Rs 3 of rounding noise
 * to full chart height: a real 3M view rendered an axis of 99821.71 -> 99824.47
 * and a line that looked like a crash. Accurate, and completely misleading.
 *
 * Floor the band at 1% of the portfolio's value (min Rs 100) so a move only
 * looks big when it IS big. Returns paise.
 */
function pfYBounds(values) {
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const ref = values[values.length - 1] || hi || 0;
  const minSpan = Math.max(Math.abs(ref) * 0.01, 10000); // 1%, floor Rs 100
  if (!(hi - lo >= minSpan)) {
    const mid = (hi + lo) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  } else {
    const pad = (hi - lo) * 0.06;
    lo -= pad;
    hi += pad;
  }
  return { min: Math.max(0, lo), max: hi };
}

export function renderPortfolio(main) {
  // New look: the trade history has its own page, /portfolio?view=trades.
  if (isUi2() && isTradesUrl()) { renderTrades(main); return; }
  // ... and so do More and the Inbox (phones; loaded when they are opened).
  const view = u2View();
  if (view === "more" || view === "inbox" || view === "lately") {
    main.innerHTML = `<div class="y2-wait" role="status" aria-label="Loading"></div>`;
    const here = location.href;
    import(view === "inbox" ? "./inbox.js" : "./more.js").then((m) => { if (location.href === here) (view === "inbox" ? m.renderInbox : view === "lately" ? m.renderLately : m.renderMore)(main); })
      .catch(() => { if (location.href === here) main.innerHTML = `<div class="i2-mid" role="alert"><b>This page did not load</b><p>Check your connection, then try again.</p><a class="u-pb line" href="${here}">Try again</a></div>`; });
    return;
  }
  // "Value over time" under More (?open=value): the page stands at the chart
  // until it has settled or he scrolls. A reload shows Home from the top.
  let wantValue = isUi2() && new URLSearchParams(location.search).get("open") === "value" ? Date.now() + 4000 : 0;
  const toValue = () => {
    if (Date.now() > wantValue) { wantValue = 0; return; }
    const c = main.querySelector(".p2-chart");
    if (c) window.scrollTo({ top: c.getBoundingClientRect().top + window.scrollY - 64, behavior: "instant" });
  };
  if (wantValue) {
    history.replaceState(history.state, "", "/portfolio");
    for (const t of ["pointerdown", "wheel", "keydown"]) window.addEventListener(t, () => { wantValue = 0; }, { once: true, passive: true });
  }
  let cancelled = false;
  let pollUnsub = null;
  // Old look: that address opens the full trade history on this page, at the
  // share it names, and goes there until the page has settled or he scrolls.
  // On a slow phone the trades come late: the 3 seconds begin when they are there.
  let toTrades = isTradesUrl() ? Date.now() + 20000 : 0;
  if (toTrades) {
    actView = { open: true, side: "all", sym: "", limit: ACT_PAGE };
    const touches = ["wheel", "touchstart", "keydown", "pointerdown"];
    const stop = (e) => { if (e.target?.closest?.("#modal-root")) return; toTrades = 0; for (const t of touches) window.removeEventListener(t, stop); };   // closing a message is no scrolling
    for (const t of touches) window.addEventListener(t, stop, { passive: true });
  }
  // New look: nothing of this account has arrived yet. Grey shapes, then after
  // 12 s the words that it did not load.
  let accountLate = false, lateTimer = 0;
  const waitForAccount = () => {
    accountLate = false;
    clearTimeout(lateTimer);
    lateTimer = setTimeout(() => { if (cancelled || accountKnown(getState())) return; accountLate = true; render(); }, 12_000);
  };
  const askAccountAgain = () => { waitForAccount(); render(); loadAllFromDb().catch(() => {}); };
  if (!accountKnown(getState())) waitForAccount();
  // The reading failed, or works again: the line that says from when it is.
  const onRead = () => { if (!cancelled) render(); };
  window.addEventListener("ss:account-read", onRead);

  // Instant first paint: prefill cache from localStorage-backed in-memory cache
  const state0Syms = Object.keys(getState().holdings || {});
  if (state0Syms.length) quoteCache = { ...quoteCache, ...getCachedQuotes(state0Syms) };

  // Show any same-day cached AI digest immediately so the card isn't a
  // loading skeleton on reload.
  const state0 = getState();
  aiDigest = cachedDigest(state0.user?.id || "anon");
  aiDigestFailed = false;

  // Hotfix57a: kick the universe loaders BEFORE first render so the
  // holdings table doesn't paint with bare-stub names + walk-anchor
  // LTPs and then snap to real values a moment later. We still call
  // render() immediately for fast first-paint of cash / digest / news,
  // but the holdings-row helpers use the loaded?-aware logic below to
  // show "—" for MF LTPs that haven't resolved yet rather than the
  // misleading synthetic anchor (~₹3,328 for a real-NAV ₹1,000 fund).
  // Lists and account rows arrive in bursts (each list answers twice): one drawing for all of them.
  let soonT = 0;
  const renderSoon = () => { if (!cancelled && !soonT) soonT = setTimeout(() => { soonT = 0; if (!cancelled) render(); }, 30); };
  const holdingSyms0 = Object.keys(state0.holdings || {});
  const hasMfHolding = holdingSyms0.some(s => s.startsWith("MF_"));
  const hasEquityHolding = holdingSyms0.some(s => !s.startsWith("MF_"));
  if (hasEquityHolding) {
    ensureUniverseLoaded().then(renderSoon).catch(() => {});
  }
  if (hasMfHolding) {
    ensureMfUniverseLoaded().then(renderSoon).catch(() => {});
  }
  // Defensive belt-and-braces: also re-render on the global events the
  // loaders dispatch (someone else might trigger the load first; we still
  // want the portfolio to refresh as soon as it lands).
  const onUniLoaded = renderSoon;
  const onMfLoaded  = renderSoon;
  window.addEventListener("ss:universe-loaded", onUniLoaded);
  window.addEventListener("ss:mf-universe-loaded", onMfLoaded);

  render();
  const unsub = subscribe(renderSoon);

  refreshData();

  // Poll live quotes for user's holdings every 15s
  // (asked every time, so a stock bought while the page is open is included).
  // Shares sold completely today still count in the day's move.
  pollUnsub = subscribeToQuotes(() => daySyms(getState()), (q) => {
    if (cancelled) return;
    quoteCache = { ...quoteCache, ...q };
    render();
  }, 15_000);


  // The cash set aside in the total comes with the cash itself (db/sync.js),
  // never from this list: an order that is gone from it has changed the cash
  // and the holdings too. limitOrders.js reads the account again then.
  // Load pending limit orders (initial fetch)
  // listPendingOrders() now returns null when it could not load the list at
  // all (timeout / error), which is NOT the same as "you have no orders".
  // Rendering 0 in that case tells the user their order vanished.
  listPendingOrders().then(o => {
    if (cancelled) return;
    if (o === null) { ordersUnavailable = true; render(); return; }
    ordersUnavailable = false;
    ordersKnown = true;
    pendingOrders = o;
    render();
  }).catch(() => { if (!cancelled) { ordersUnavailable = true; render(); } });

  // Orders change only when the server fills or cancels one, and the server
  // pushes that (onOrdersChanged, a Realtime channel in limitOrders.js). This
  // page used to re-read the list every 15 s instead. On a push, re-read once.
  const refreshPending = async () => {
    if (cancelled) return;
    try {
      const o = await listPendingOrders();
      if (cancelled) return;
      if (o === null) {
        // Could not reach the list. Keep whatever is on screen and say so,
        // rather than silently collapsing to zero.
        if (!ordersUnavailable) { ordersUnavailable = true; render(); }
        return;
      }
      ordersUnavailable = false;
      ordersKnown = true;
      pendingOrders = o;
      render();
    } catch (e) {
      console.warn("[portfolio] pending-orders refresh failed:", e?.message || e);
    }
  };
  const ordersUnsub = onOrdersChanged(() => { refreshPending(); });

  const onLeave = () => {
    cancelled = true;
    unsub?.();
    pollUnsub?.();
    ordersUnsub();
    pfWireAbort?.abort();
    pfLine?.chart.destroy(); pfLine = null;
    window.removeEventListener("scroll", onScroll2);
    setNavSub();
    // Hotfix57a: detach the universe-loaded listeners so navigating away
    // from /portfolio doesn't leave them firing render() against a stale
    // closure (which would either throw or silently rebuild a DOM that's
    // no longer mounted).
    window.removeEventListener("ss:universe-loaded", onUniLoaded);
    window.removeEventListener("ss:account-read", onRead);
    window.removeEventListener("ss:mf-universe-loaded", onMfLoaded);
    window.removeEventListener("resize", onResize);
    clearTimeout(pfResizeT);
    if (!/^\/portfolio\/?$/.test(location.pathname)) document.documentElement.removeAttribute("data-u2page");
  };
  window.addEventListener("ss:navigate", onLeave, { once: true });
  if (isUi2()) document.documentElement.setAttribute("data-u2page", "portfolio");
  window.addEventListener("resize", onResize);
  // New look, phone: once the big total has scrolled away, the top bar shows it.
  function onScroll2() {
    const big = main.querySelector(".p2-total .big");
    document.documentElement.toggleAttribute("data-u2past", !!big && big.getBoundingClientRect().bottom < (document.querySelector(".nav")?.getBoundingClientRect().bottom || 0));
  }
  if (isUi2()) window.addEventListener("scroll", onScroll2, { passive: true });
  function onResize() {
    clearTimeout(pfResizeT);
    if (isUi2()) return;   // the new look's chart follows its box by itself
    pfResizeT = setTimeout(() => {
      if (cancelled) return;
      const host = main.querySelector("#pf-chart-host");
      const w = host ? Math.round(host.clientWidth) : 0;
      if (w >= 200 && Math.abs(w - (pfChartDims?.w || 0)) > 4) { pfChartDims = { w }; render(); }
    }, 150);
  }

  function daySyms(state) { return [...new Set([...Object.keys(state.holdings || {}), ...soldOut(state)])]; }

  async function refreshData() {
    const state = getState();
    const syms = Object.keys(state.holdings);
    if (daySyms(state).length) {
      loadFundMoves(state, (q) => {
        if (cancelled) return;
        quoteCache = { ...quoteCache, ...q };
        render();
      }).catch(() => {});
      try {
        const q = await getQuoteBatch(daySyms(state));
        if (cancelled) return;
        quoteCache = q;
        render();
      } catch (e) { console.warn("quote refresh:", e); }
    }
    await loadNews(syms);
    if (cancelled) return;
    render();
    // Fire the AI digest once quotes + news have landed. Cached hits return
    // instantly; uncached generation runs ~2 s on Gemini Pro and patches in.
    refreshAiDigest();
  }

  // Stories about what the student holds, one per company. With none of those,
  // the latest ones; with none at all, no feed answered.
  async function loadNews(syms) {
    let all = [];
    try { all = await getNews({ limit: syms.length ? 1000 : 40 }); } catch (e) { console.warn("news load failed:", e); }
    if (cancelled) return;
    const mine = await storiesTouching(all, syms);
    if (cancelled) return;
    newsFailed = !all.length;
    if (all.length) {
      await nameCompanies(all.slice(0, 40));   // for one per company, and the logo beside each
      if (cancelled) return;
      newsItems = homeStories(all.slice(0, 40), mine, syms);
    }
    newsAsked = true;
  }
  function onNewsClick(e) {
    if (e.target.closest("[data-news-retry]")) {
      newsAsked = false;
      render();
      loadNews(Object.keys(getState().holdings)).then(() => { if (!cancelled) render(); });
      return;
    }
    // New look: a story opens as a sheet, without leaving Home.
    const row = isUi2() && !e.ctrlKey && !e.metaKey && !e.shiftKey ? e.target.closest(".news-item[data-nid]") : null;
    const story = row && newsItems.find((n) => String(n.id) === row.dataset.nid);
    if (story) { e.preventDefault(); openStory(story); }
  }
  main.addEventListener("click", onNewsClick);
  window.addEventListener("ss:navigate", () => main.removeEventListener("click", onNewsClick), { once: true });

  async function refreshAiDigest() {
    if (aiDigestLoading) return;
    // Fund NAVs first: a fund missing from one request and present in the
    // next made the saved digest "not fit" and paid for a new one each time.
    try { await ensureMfUniverseLoaded(); } catch {}
    if (cancelled) return;
    const state = getState();
    const userId = state.user?.id || "anon";
    // No total to write about yet (a split this morning): the saved text stays.
    if (Object.keys(state.holdings).some((sym) => priceOnWay(state, sym, [getCachedQuotes([sym])[sym], quoteCache[sym]]))) { aiDigestFailed = true; render(); return; }
    const holdings = Object.entries(state.holdings).map(([sym, h]) => {
      const inst = getInstrument(sym);
      const quote = fitting(state, sym, [quoteCache[sym]])[0];
      // Hotfix57a: same priceReady gate as the holdings table — don't
      // poison the AI digest with null/0/−100% P&L for bare-stub MFs
      // before AMFI loads. Skip pending MFs from the digest entirely;
      // the prompt asks for "your portfolio's holdings" which is fine
      // to be partial — the AI will simply describe what we know.
      // Real prices only: the AI must not narrate a chart walk. Same rule and
      // order as the hero total (pickPricePaise), so the digest's total is
      // the page's.
      const isMf = sym.startsWith("MF_") || inst?.kind === "MF";
      const navPaise = isMf && inst && !inst._stub ? navToPaise(inst.nav) : null;
      let curPx = pickPricePaise(fitting(state, sym, [getCachedQuotes([sym])[sym], quote]), navPaise);
      // No real price yet: keep the holding at its cost (0% P/L, no day move)
      // instead of dropping it. Dropping it changed the holdings list between
      // visits, so the saved digest stopped fitting and a new one was paid for.
      const priced = curPx != null;
      if (!priced) curPx = h.avgCostPaise > 0 ? h.avgCostPaise : null;
      if (curPx == null) return null;
      return {
        symbol: sym,
        name: inst?.name || sym,
        sector: inst?.sector || "",
        qty: h.qty,
        avgRupees: h.avgCostPaise / 100,
        curRupees: curPx / 100,
        dayPct: (priced && quote && quote.source !== "synthetic" && Number.isFinite(quote.changePct) ? quote.changePct : 0) * 100,
        plPct: h.avgCostPaise > 0 ? (curPx - h.avgCostPaise) / h.avgCostPaise : 0,
      };
    }).filter(Boolean);
    // Hotfix57a: derive total + deltaPct from the same quoteCache-aware
    // holdings array we just built. Same reason the hero uses local
    // computation — getPortfolioValue/getPortfolioReturnPct route through
    // getPriceAt() which serves the seeded stub-walk for Tier-2 stocks
    // (inst.price=null), making the AI digest narrate fake numbers.
    let holdingsRupees = 0;
    for (const h of holdings) holdingsRupees += h.qty * h.curRupees;
    // Cash held for pending BUY orders is part of the total, as in the hero.
    const reservedPaise = getReservedCashPaise(state);
    const totalRupees = (state.portfolio.cashPaise + reservedPaise) / 100 + holdingsRupees;
    // Return on the money put in (cash from outside a trade is not profit).
    const deltaPct = getReturnSummary(state).pct * 100;
    const payload = {
      totalRupees,
      deltaPct,
      cashRupees: state.portfolio.cashPaise / 100,
      holdings,
    };
    // A Reality Mode account: the summary is told what it started with, so it
    // drops the warnings written for ₹1,00,000 (api/ai.js, SYSTEM_PORTFOLIO_RM).
    if (state.portfolio.realityMode || state.portfolio.revealPending) payload.startRupees = state.portfolio.startingCashPaise / 100;
    aiDigestLoading = true;
    aiDigestFailed = false;
    render();
    try {
      const d = await fetchDigest(userId, payload);
      if (cancelled) return;
      aiDigest = d;
    } catch (e) {
      console.warn("portfolio digest:", e);
      aiDigestFailed = true;
      // Leave any previously-cached digest on screen; fail silently.
    } finally {
      aiDigestLoading = false;
      if (!cancelled) render();
    }
  }

  function render() {
    // v279: any render() replaces main.innerHTML wholesale, which destroys the
    // SVG the zoom gesture is mid-way through transforming — the pointer
    // capture dies and the pinch/drag freezes. The 15s quote poll and every
    // state change both land here, so a gesture in flight would be killed by
    // routine background work. stockDetail guards its render the same way.
    if (pfGestureActive) return;
    const state = getState();
    // Nothing of the account on this device yet. It used to draw ₹1,00,000 and "No
    // holdings yet" for a second, then the real account, which pushed the page down.
    if (!isUi2() && state.user?.id && !accountLate && !accountKnown(state)) {
      if (!main.querySelector(".pf-wait")) main.innerHTML = PF_WAIT;
      return;
    }
    const cash = state.portfolio.cashPaise;
    // His trades may arrive after the first drawing; until then no share can be chosen.
    if (toTrades && state.transactions.length) toTrades = Math.min(toTrades, Date.now() + 3000);
    if (toTrades && !actView.sym && state.transactions.length) actView.sym = new URLSearchParams(location.search).get("stock") || "";

    const holdings = Object.entries(state.holdings)
      .map(([sym, h]) => {
        const inst = getInstrument(sym);
        if (!inst) return null;
        // A "synthetic" quote is the chart walk, not a price.
        const quote = quoteCache[sym]?.source === "synthetic" ? null : quoteCache[sym];

        // Hotfix57a: separate "have a real price" from "fall through to
        // the seeded walk anchor". For MFs, the synthetic walk produces
        // values like ₹3,328.47 for a fund whose real NAV is ₹1,000.00
        // (seedFromString("MF_151908") % 500000 happens to land there),
        // which then drives a fake +232% P&L and a misleading "value"
        // tile. We refuse to render those numbers — show "—" until either
        // a real quote arrives or AMFI universe loads inst.nav.
        const isMf = inst.kind === "MF" || sym.startsWith("MF_");
        const isBareStub = inst._stub === true;

        // The price comes from pickPricePaise (data/valuation.js), the same
        // rule the nav, the drawer, the coach and the report card use through
        // state.js. The app-wide cache first (the newest real price this
        // device has, stale or not: that is what the others read), then this
        // page's own copy, then a fund's NAV. Only trust inst.nav when the
        // AMFI universe has loaded (the bare-stub path leaves nav undefined).
        // Never the seeded walk: it used to stand in here as "a believable
        // price line" and went straight into the total and the P&L.
        const navPaise = isMf && !isBareStub ? navToPaise(inst.nav) : null;
        const known = [getCachedQuotes([sym])[sym], quote];
        const curPx = pickPricePaise(fitting(state, sym, known), navPaise);
        const onWay = priceOnWay(state, sym, known);
        const priceReady = curPx != null;

        // No real price at all: valued at what was paid (atCost), so the
        // total stays whole without an invented number. Shown as such.
        const atCost = !priceReady;
        const { valuePaise: value, plPaise: pl } = valueHolding(h, curPx);
        const plPct = priceReady && h.avgCostPaise > 0
          ? (curPx - h.avgCostPaise) / h.avgCostPaise
          : null;
        // The day's move belongs to the price on screen, so it comes from the
        // same quote. Without internet the page's own copy is empty and only
        // the app-wide one still has both. An older day's move is not "today".
        const cachedQuote = getCachedQuotes([sym])[sym];
        const kept = cachedQuote && cachedQuote.source !== "synthetic" && (!marketStatus().open || istDay(cachedQuote.ts) === istDay(Date.now())) ? cachedQuote : null;
        const move = fitting(state, sym, [isMf ? kept ?? quote : quote ?? kept])[0];
        const dayChange = onWay ? null : moveOf(move, isMf);

        return {
          sym, inst, h, curPx, value, pl, plPct, dayChange, moveOn: move?.changeOn || "", atCost, onWay,
          source: quote?.source,
          priceReady, isMf, isBareStub,
        };
      })
      .filter(Boolean)
      // priceReady rows sorted by value desc; pending rows pinned at the
      // bottom with a stable order so they don't flicker positions while
      // the universe is loading.
      .sort((a, b) => {
        if (a.priceReady !== b.priceReady) return a.priceReady ? -1 : 1;
        if (a.priceReady) return b.value - a.value;
        return a.sym.localeCompare(b.sym);
      });

    // Hotfix57a: derive hero/invested-tile values from the `holdings`
    // array we just built — they use the same quoteCache-first logic as
    // the holdings table, so the two displays AGREE. Previously we called
    // getHoldingsValue(state) which goes back through getPriceAt() and
    // ends up reading the seeded stub-walk for any Tier-2 equity whose
    // inst.price is null (i.e. nearly all of them — Tier-2 rows leave
    // price=null and live values come from /api/live-quote into
    // _quoteCache). Result: hero invested said ₹6,857 while the holdings
    // table summed to ₹7,733 — a ~₹876 discrepancy on a 2-position
    // portfolio. Fixed by deriving locally.
    let holdValue = 0;
    for (const h of holdings) {
      if (Number.isFinite(h.value)) holdValue += h.value;   // at cost when unpriced
    }
    // Cash reserved against pending BUY orders belongs in the total.
    // place_limit_order deducts it from cash_paise the moment an order is
    // queued, and the shares do not exist yet, so without this term the
    // money is in NEITHER bucket. Queueing a Rs 6,287 AMO on a Rs 1,00,019
    // portfolio rendered "Rs 93,732 -6.27% since start" -- telling a
    // teenager they lost 6% for placing an order they had not even filled.
    const reserved = getReservedCashPaise(state);
    const pfValue = cash + holdValue + reserved;
    // The "since start" number mixes two different things a teenager needs
    // kept apart: profit/loss already BOOKED by selling (it is in cash now)
    // and profit/loss ON PAPER in what they still hold. A sell's proceeds
    // are not a gain -- selling ₹12,593 of stock at a ₹28/share loss is a
    // loss, even though cash went up by ₹12,593.
    const tradeStats = computeTradeStats(state.transactions);
    const bookedPaise = tradeStats.realisedPaise;
    const paperPaise = holdings.reduce((n, h) => n + (h.priceReady && Number.isFinite(h.pl) ? h.pl : 0), 0);
    // Since the start = booked + on paper + dividends, over the money put in. The old
    // "value minus starting cash" counted cash received from other accounts
    // as profit (see returnSummary in data/tradeStats.js).
    const ret = returnSummary({ cashPaise: cash, reservedPaise: reserved, startingCashPaise: state.portfolio.startingCashPaise, stats: tradeStats, paperPaise, dividendPaise: paidPaise(state.dividends) });
    const divsComing = coming(state.dividends).map((d) => ({ ...d, name: shortName(getInstrument(d.symbol)?.name || d.symbol) }));
    const deltaPaise = ret.plPaise;
    const returnPct = ret.pct;
    const unpriced = holdings.filter((h) => h.atCost).length;
    // Shares that split this morning and have no new price yet: no total.
    const onWay = holdings.filter((h) => h.onWay).map((h) => h.sym);
    // The move of the last session's day, sales of that day included, from
    // real quotes only. Unknown (null) until every share has one.
    const day = dayMove(state, holdings), dayPaise = day ? day.paise : null, dayWords = day ? dayMoveWords(day) : "";

    const src = getDataSource();
    // Hotfix66a: state.portfolioHistory is populated by sync.js with
    // {ts, valuePaise} rows from Supabase. (v275 fixed the reason those
    // rows never arrived: js/state.js rebuilds its store from an explicit
    // key allowlist, portfolioHistory was in neither the getState()
    // projection nor applyFullPatch's, so every fetched row was written
    // into a throwaway object and dropped one line later. This value read
    // `undefined` for every user, which is why the placeholder below was
    // pinned on screen for all of them regardless of their data.)
    const histPaiseRows = Array.isArray(state.portfolioHistory) ? state.portfolioHistory : [];
    // Only anchor the right edge to the live value once EVERY holding has a
    // real price — see buildPfSeries for why a half-priced total is worse
    // than no point at all.
    const allPriced = holdings.every(h => h.priceReady);
    const pfSeries = buildPfSeries(histPaiseRows, allPriced ? pfValue : null);
    const hasRealHistory = pfSeries.length > 1;

    // Full range ladder, always offered — same shape as the markets chart.
    // Sparse windows are handled by carrying the last known value forward
    // (see pfWindow) rather than by hiding the button.
    const onDay = hasRealHistory && pfChart.range === "1D";
    if (onDay) setTimeout(() => { if (!cancelled) loadPfDay(getState(), () => { if (!cancelled) render(); }); }, 0);
    const pfDayWin = onDay ? pfDayWindow(state, holdings, pfValue, allPriced) : null;
    if (pfDayWin) pfChart.before = "1D";   // after a trade the prices load again: stay on 1D
    // While the day's prices load, the range before stays drawn: a two-point
    // line that turns into another one is a flicker.
    const pfDrawn = onDay && !pfDayWin && !pfDay.tried ? pfChart.before || "1D" : pfChart.range;
    const pfWin = pfDayWin || (hasRealHistory ? pfWindow(pfSeries, pfDrawn) : { pts: [], fromMs: 0, toMs: 0 });
    const pfXr = pfZoomedRange(pfWin);
    const pfOhlc = pfWin.pts.map(pt => ({
      t: pt.t, o: pt.v, h: pt.v, l: pt.v, c: pt.v, synthetic: !!pt.synthetic,
    }));
    // Y auto-fits to what the ZOOM actually shows, like stockChart does, so
    // zooming into a quiet stretch does not leave the line pinned flat.
    const pfSeen = pfOhlc.filter(k => k.t >= pfXr.fromMs && k.t <= pfXr.toMs);
    const pfForY = (pfSeen.length >= 2 ? pfSeen : pfOhlc).map(k => k.c);
    const pfBounds = pfForY.length ? pfYBounds(pfForY) : { min: 0, max: 1 };
    const pfZoomed = pfChart.zoom.scale > 1;

    const u2 = isUi2();
    // New look: each queued order as plain facts; portfolio/view2.js draws them.
    const orders2 = !u2 ? [] : pendingOrders.map((o) => {
      const w = orderWords(o);
      const aside = w.aside && w.type !== "MF" ? `, ${w.aside} set aside` : "";
      return {
        id: String(o.id), side: o.side, name: w.name, label: w.label,
        what: `${w.what}${aside}. Queued ${timeSince(new Date(o.created_at))} ago${o.expires_at ? `, valid till ${orderDay(o.expires_at)}` : ""}.`,
        busy: pfCancelling.has(String(o.id)),
      };
    });
    const msNow = marketStatus();
    // New look: the same window as one point a day, with the words for it.
    const pfLine2 = !u2 || !pfSeries.length || !state.transactions.length ? null : pfLineModel(hasRealHistory && pfWin.pts.length ? pfWin : { pts: pfSeries }, pfDrawn, !!pfDayWin);
    const pfRanges = PF_RANGES.map(r => ({ key: r.key, label: r.key === "ALL" ? "All" : r.key, on: pfChart.range === r.key }));
    const waiting2 = u2 && !accountKnown(state), old = oldWords();
    const html = waiting2 ? portfolioWait2(accountLate) : !accountKnown(state) ? accountWait(accountLate) : u2 ? portfolioView2({
      old,
      rm: { look: rmLookOn(state), owner: rmOwnerSwitch(state), enter: rmEnterPending(state), account: !!state.portfolio.realityMode },
      startingCashPaise: state.portfolio.startingCashPaise,
      cash, asidePaise: reserved, holdValue, pfValue, deltaPaise, returnPct, unpriced, dayPaise, dayWords, onWay,
      marketOpen: msNow.open,
      outsidePaise: ret.outsidePaise, capitalPaise: ret.capitalPaise,
      dividends: { paidPaise: ret.dividendPaise, coming: divsComing },
      hasTrades: state.transactions.length > 0, bookedPaise, paperPaise, allPriced,
      holdings,
      orders: orders2, ordersUnavailable, asideUnknown: ordersUnavailable && !ordersKnown && !reserved, ordersOpen: pfOrdersOpen,
      ordersWhen: msNow.open
        ? "A limit order fills when the price reaches your price."
        : `The market ${(u2 ? clock24 : String)(msNow.nextOpenLabel || "opens on the next trading day").replace(/^Opens/, "opens")}. Orders fill from then.`,
      chart: {
        has: !!pfLine2, line: pfLine2, ranges: pfRanges, loading: onDay && !pfDayWin && !pfDay.tried,
        waiting: hasRealHistory && !allPriced,
      },
      digestHtml: renderDigestCard(),
      activity: activityModel(state),
      newsAsked, newsFailed,
      news: newsItems.slice(0, 5).map(n => ({
        id: n.id, symbol: storySymbol(n), source: n.source, when: fmtRelativeTime(n.ts),
        headline: n.headline,
      })),
    }) : `
      <div class="portfolio-hero">
        ${rmLookOn(state) ? `<div class="rm-band"><span class="rm-band-word"><svg viewBox="0 0 24 22" width="15" height="14" aria-hidden="true"><path d="M12 1 23 21H1Z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="miter"/><path d="M12 8v6M12 16.6v1.6" stroke="currentColor" stroke-width="2.4"/></svg>Reality Mode</span><span class="rm-band-fact">${rmOwnerSwitch(state)
          ? "Owner preview. Your balance is not changed."
          : `Started with ${formatRupees(state.portfolio.startingCashPaise, { showDecimals: true })}. Cash left: ${formatRupees(state.portfolio.cashPaise, { showDecimals: true })}.`}</span></div>` : ""}
        <div>
          <div class="dim text-xs uppercase" style="margin-bottom: 6px;">
            ${escapeHtml(state.user.displayName || state.user.username || "Your")} portfolio
          </div>
          <div class="pf-value tabular">${onWay.length ? PRICE_ON_ITS_WAY : formatRupees(pfValue)}${rmEnterPending(state)
            ? `<button type="button" class="pill rm-badge rm-off" data-rm-enter title="Plays once. After that this account stays in Reality Mode."><span class="pill-dot"></span>Enter Reality Mode</button>`
            : rmOwnerSwitch(state)
            ? (rmLookOn(state)
              ? `<button type="button" class="pill pill-red rm-badge" data-rm-toggle aria-pressed="true" title="Reality Mode is on for you, on this device. Tap to switch it off. Only owner accounts have this button."><span class="pill-dot"></span>Reality Mode on</button>`
              : "")
            :state.portfolio.realityMode ? `<span class="pill pill-red rm-badge" title="This account started with ${formatRupees(state.portfolio.startingCashPaise)}, not the usual ₹1,00,000."><span class="pill-dot"></span>Reality Mode</span>` : ""}</div>
          ${onWay.length ? `<div class="pf-day">${escapeHtml(onWayWords(onWay))}</div>` : `<div class="pf-delta tabular ${deltaClass(deltaPaise)}">
            ${formatRupees(deltaPaise, { sign: true })} (${formatPct(returnPct, { sign: true })}) since start${unpriced ? `<span class="pf-unpriced" title="No live price yet for ${unpriced} holding${unpriced === 1 ? "" : "s"}: counted at what you paid until one arrives."> · ${unpriced} without a price yet</span>` : ""}
          </div>`}
          ${dayPaise != null ? `<div class="pf-day tabular">${marketStatus().open ? "Today" : "Last session"} <strong class="${deltaClass(dayPaise)}">${formatRupees(dayPaise, { sign: true })}</strong> ${dayWords}</div>` : holdings.length ? `<div class="pf-day" aria-hidden="true">&nbsp;</div>` : ""}
          ${old ? `<div class="pf-capital dim text-xs" role="status">${old}</div>` : ""}
          ${ordersUnavailable && !ordersKnown && !reserved ? `<div class="pf-capital dim text-xs">Your waiting orders did not load. If you have any, the cash set aside for them is missing here.</div>` : ""}
          ${ret.outsidePaise > 100 ? `<div class="pf-capital dim text-xs">Return is on ${formatRupees(ret.capitalPaise, { compact: true })} put in: your ${formatRupees(state.portfolio.startingCashPaise, { compact: true })} start plus ${formatRupees(ret.outsidePaise, { compact: true })} that came in outside trades. Money received is not profit.</div>` : ""}
          ${state.transactions.length ? `
          <div class="pf-split tabular">
            <span title="Profit or loss you locked in by selling. It is already in your cash.">Booked by selling <strong class="${deltaClass(bookedPaise)}">${formatRupees(bookedPaise, { sign: true })}</strong></span>
            <span title="Profit or loss on shares you still hold, at today's price. It changes until you sell.">On paper (still holding) <strong class="${allPriced ? deltaClass(paperPaise) : ""}">${allPriced ? formatRupees(paperPaise, { sign: true }) : "…"}</strong></span>
            ${ret.dividendPaise ? `<span>Dividends received <strong class="up">${formatPrice(ret.dividendPaise, { sign: true })}</strong></span>` : ""}
          </div>` : ""}
          ${divsComing.length ? `<div class="pf-day tabular">Dividends on the way <strong>${formatPrice(sumPaise(divsComing))}</strong>. ${divsComing.length === 1 ? `${escapeHtml(divsComing[0].name)}, in your cash on` : "The next one is in your cash on"} ${divDay(divsComing[0].payOn)}.</div>` : ""}
        </div>
        <div class="flex gap-2 wrap">
          <a href="/stocks" class="btn btn-primary">+ Invest</a>
          <a href="/report-card" class="btn btn-ghost">Report card</a>
        </div>
      </div>

      ${renderDigestCard()}

      ${pendingOrders.length ? renderAmoBanner(pendingOrders) : ""}

      <div class="portfolio-stats">
        <div class="stat-tile"><div class="l">Cash</div><div class="v tabular">${formatRupees(cash, { compact: true })}</div></div>
        <div class="stat-tile"><div class="l">Invested</div><div class="v tabular">${onWay.length ? "…" : formatRupees(holdValue, { compact: true })}</div></div>
        <div class="stat-tile"><div class="l">Holdings</div><div class="v tabular">${holdings.length}</div></div>
        <div class="stat-tile ${pendingOrders.length ? 'has-pending' : ''}"><div class="l">Queued orders</div><div class="v tabular" ${ordersUnavailable ? 'title="Could not load your queued orders just now — this is a display problem, not a cancellation. Your orders are safe."' : ''}>${ordersUnavailable ? "—" : pendingOrders.length}</div></div>
      </div>

      <div class="portfolio-grid">
        <div class="flex-col gap-4">
          <div class="card">
            <div class="card-head">
              <h3>Value over time</h3>
              <span class="data-badge"><span class="dot"></span> ${escapeHtml(src.name)}</span>
            </div>
            ${hasRealHistory ? `
              <div class="tf-buttons" style="display:flex; align-items:center; gap:var(--sp-2); flex-wrap:wrap; margin-bottom: var(--sp-2);">
                <div style="display:flex; gap:4px; flex-wrap:wrap;">
                  ${PF_RANGES.map(r => `<button class="tf-btn ${pfChart.range === r.key ? "active" : ""}" data-pf-range="${r.key}">${r.key}</button>`).join("")}
                </div>
                ${pfZoomed ? `
                  <button class="btn btn-ghost btn-sm" id="pf-zoom-reset" title="Reset chart zoom" style="font-size:11px; padding:4px 10px;">↻ Reset zoom (${pfChart.zoom.scale.toFixed(1)}×)</button>
                ` : ""}
              </div>` : ""}
            <div id="pf-chart-host" style="${hasRealHistory ? "" : "height: clamp(240px, 38vh, 300px); "}position: relative; overflow: hidden;">
              ${hasRealHistory
                ? stockChart(pfOhlc, {
                    height: pfChartHeight(),
                    width: pfChartWidth(),
                    mode: "area",
                    xAxisRange: pfXr,
                    min: pfBounds.min,
                    max: pfBounds.max,
                    // Few samples? Show where they actually are, so a straight
                    // run between two points does not read as continuous data.
                    showPoints: !pfDayWin && pfOhlc.length <= 40,
                    lastLabelFormat: (paise) => formatRupees(paise, { compact: true }),
                    // Portfolio spreads are small relative to a lakh-scale
                    // total, so the y-axis needs span-derived precision or
                    // every tick reads the same number. See makeAxisFormatter.
                    axisFormat: "span",
                  })
                : `<div style="height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; border: 1px dashed var(--border); border-radius: var(--r); background: var(--surface);">
                    <div style="font-size: 40px; opacity: 0.45;">${lineIcon("markets", { size: 40 })}</div>
                    <div class="font-semi" style="color: var(--text-strong);">Make your first trade to start charting</div>
                    <div class="muted text-sm" style="text-align: center; max-width: 340px;">Buy any stock or fund and your portfolio value gets snapshotted automatically. The line builds up from there.</div>
                  </div>`}
            </div>
            ${hasRealHistory && !allPriced ? `
              <div class="dim text-xs" style="margin-top:6px;">Live value lands once every holding has priced — the line ends at your last snapshot until then.</div>` : ""}
          </div>

          <div class="card">
            <div class="card-head">
              <h3>Holdings</h3>
              ${holdings.length ? `<span class="dim text-xs">${holdings.length} position${holdings.length !== 1 ? "s" : ""}</span>` : ""}
            </div>
            ${holdings.length ? renderHoldingsTable(holdings) : renderEmptyHoldings()}
          </div>

          ${ordersUnavailable && !pendingOrders.length ? `
            <div class="card" id="order-list" style="border: 1px solid var(--warning, #b26a00);">
              <div class="card-head"><h3>${lineIcon("clock", { size: 18 })} Queued orders</h3></div>
              <p class="dim text-sm" style="margin: 0;">
                Couldn't load your queued orders just now — that's a display
                problem on our side, not a cancellation. Nothing has been
                cancelled and any queued order will still execute on our
                servers. Try again in a moment.
              </p>
            </div>
          ` : ""}

          ${pendingOrders.length ? `
            <div class="card" id="order-list" style="border: 1px solid color-mix(in srgb, var(--brand) 40%, var(--border));">
              <div class="card-head">
                <h3>
                  <span style="color: var(--brand);">${lineIcon("clock", { size: 16 })}</span>
                  Queued orders
                  <span class="pill pill-brand" style="margin-left: 6px; font-size: 11px;">${pendingOrders.length}</span>
                </h3>
              </div>
              <div class="flex-col gap-2">
                ${pendingOrders.map(o => {
                  const inst = getInstrument(o.symbol) || { name: o.symbol };
                  const otype = o.order_type || (String(o.symbol).startsWith("MF_") ? "MF" : "LIMIT");
                  const typeLabel = otype === "MF" ? (o.side === "BUY" ? "INVEST" : "REDEEM")
                    : otype === "AMO_MARKET" ? `${o.side} AT OPEN` : `${o.side} LIMIT`;
                  const fmtDay = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
                  const what = otype === "MF"
                    ? (o.side === "BUY"
                        ? `${formatPrice(Number(o.reserved_cash || 0))} · allotted at the ${o.nav_from_date ? `${fmtDay(`${o.nav_from_date}T12:00:00+05:30`)} NAV or later` : "next NAV"}`
                        : `${formatQty(o.qty, "MF")} units · paid out at the ${o.nav_from_date ? `${fmtDay(`${o.nav_from_date}T12:00:00+05:30`)} NAV or later` : "next NAV"}`)
                    : otype === "AMO_MARKET"
                      ? `${formatQty(o.qty)} at the opening price (last ${formatPrice(Number(o.limit_price_paise))})${o.side === "BUY" ? ` · ${formatPrice(Number(o.reserved_cash || 0))} held` : ""}`
                      : `${formatQty(o.qty)} × ${formatPrice(Number(o.limit_price_paise))}${o.side === "BUY" ? ` · ${formatPrice(Number(o.reserved_cash || 0))} reserved` : ""}`;
                  const validTill = o.expires_at ? ` · valid till ${fmtDay(o.expires_at)}` : "";
                  return `
                    <div class="flex items-center justify-between" style="padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--r); background: var(--surface);">
                      <div>
                        <div class="text-md"><span class="pill ${o.side === "BUY" ? "pill-green" : "pill-red"}">${typeLabel}</span> <strong>${escapeHtml(inst.name)}</strong></div>
                        <div class="dim text-xs">${what} · queued ${timeSince(new Date(o.created_at))} ago${validTill}</div>
                      </div>
                      <button class="btn btn-ghost btn-sm" data-cancel-order="${o.id}" ${pfCancelling.has(String(o.id)) ? "disabled data-busy" : ""}>${pfCancelling.has(String(o.id)) ? "Cancelling…" : "Cancel"}</button>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>
          ` : ""}

          <div class="card" id="pf-activity">
            <div class="card-head"><h3>${actView.open ? "Trade history" : "Recent activity"}</h3></div>
            ${renderActivity(state)}
          </div>
        </div>

        <div class="flex-col gap-4">
          <div class="card">
            <div class="card-head">
              <h3>In the news</h3>
              <a href="/news" class="btn-link">See all →</a>
            </div>
            ${newsItems.length
              ? `<div class="flex-col gap-2">${newsItems.slice(0, 5).map(n => `
                  <a href="/news" class="news-item" style="padding: 12px;" data-nid="${escapeAttr(n.id)}">
                    <div class="meta">
                      <span class="news-source">${escapeHtml(n.source)} · ${fmtRelativeTime(n.ts)}</span>
                      ${n.sentiment ? `<span class="sentiment ${n.sentiment}">${labelSentiment(n.sentiment)}</span>` : ""}
                    </div>
                    <div class="headline" style="font-size: var(--text-sm);">${escapeHtml(n.headline)}</div>
                  </a>`).join("")}</div>`
              : newsAsked && newsFailed
                ? `<p class="muted text-sm">Couldn't load news. Market news feeds are temporarily unreachable. Try refreshing in a minute.</p><button type="button" class="btn btn-ghost btn-sm" data-news-retry data-track="home_news_retry">Try again</button>`
                : `<p class="muted text-sm">${newsAsked ? "No stories right now." : "Loading market news…"}</p>`
            }
          </div>

        </div>
      </div>
    `;
    if (u2) {
      pfSheetModel = pfLine2 && {
        line: pfLine2, big: pfValue, ranges: pfRanges,
        boxes: [
          { label: "Booked by selling, already in your cash", value: formatPrice(bookedPaise, { sign: true }), tone: deltaClass(bookedPaise) },
          { label: "On paper, changes until you sell", value: allPriced ? formatPrice(paperPaise, { sign: true }) : "…", tone: allPriced ? deltaClass(paperPaise) : "" },
          ...(ret.dividendPaise ? [{ label: "Dividends, already in your cash", value: formatPrice(ret.dividendPaise, { sign: true }), tone: "up" }] : []),
        ],
      };
      if (waiting2) setNavSub(navHours(msNow));
      else setNavSub(navHours(msNow), { total: onWay.length ? PRICE_ON_ITS_WAY : formatPrice(pfValue), move: dayPaise != null ? formatPrice(dayPaise, { sign: true }) : "", cls: deltaClass(dayPaise || 0) });
      setTimeout(() => { if (!cancelled) syncPfLine(pfLine2); }, 0);
    }
    // Same page as the last draw (a price tick with no change, a state
    // notice about something not shown here): leave the DOM alone.
    const drawn = main.firstElementChild;
    if (drawn && drawn.__drawnHtml === html) return;
    // Otherwise change only what differs (morphHtml). Replacing the whole
    // page on every 15 s price tick made it flicker, restarted its
    // animations and dropped hover and inner scroll. Kept nodes would keep
    // the last draw's listeners, so those are all removed first and
    // attached again below through on().
    if (pfHoverDetach) { try { pfHoverDetach(); } catch {} pfHoverDetach = null; }
    if (pfZoomDetach) { try { pfZoomDetach(); } catch {} pfZoomDetach = null; }
    pfWireAbort?.abort();
    pfWireAbort = new AbortController();
    const wire = pfWireAbort.signal;
    const on = (el, type, fn, opts) => { if (el) el.addEventListener(type, fn, { ...(opts || {}), signal: wire }); };
    const total2 = u2 ? main.querySelector(".p2-total .big")?.textContent : null;
    if (drawn && drawn.__drawnHtml != null) morphHtml(main, html, { syncInputs: true });
    else main.innerHTML = html;
    if (main.firstElementChild) main.firstElementChild.__drawnHtml = html;
    if (u2) rollDigits(main.querySelector(".p2-total .big"), total2);
    if (toTrades > Date.now() && state.transactions.length) setTimeout(() => { const card = main.querySelector("#pf-activity"); if (cancelled || !toTrades || !card) return; card.style.scrollMarginTop = "84px"; card.scrollIntoView({ block: "start" }); }, 60);

    // Chart: crosshair + tooltip, and the range selector. Both have to be
    // re-wired on every render because render() replaces main.innerHTML
    // wholesale (state change, 15s quote poll, universe load...).
    if (pfHoverDetach) { try { pfHoverDetach(); } catch {} pfHoverDetach = null; }
    const chartHost = main.querySelector("#pf-chart-host");
    // Fit the drawing to the real box (see pfChartDims). setTimeout, not
    // requestAnimationFrame, so it also runs in a background tab.
    if (!u2 && chartHost && hasRealHistory) {
      const drawnW = pfChartWidth();
      setTimeout(() => {
        if (cancelled || !chartHost.isConnected) return;
        const w = Math.round(chartHost.clientWidth);
        if (w < 200 || Math.abs(w - drawnW) <= 4) return;
        pfChartDims = { w };
        render();
      }, 0);
    }
    if (!u2 && chartHost && pfOhlc.length > 1) {
      pfHoverDetach = attachStockChartHover(chartHost, pfOhlc, {
        mode: "area",
        // The stock tooltip reports O/H/L/C and quantises to NSE's 5-paise
        // equity tick. Both are wrong here: a portfolio point has no
        // intraday range (o === h === l === c), and rounding somebody's net
        // worth to a share-price tick is meaningless. Show what the user
        // actually wants off this chart — what it was worth, when, and how
        // far that is from where the visible window started.
        tooltipRows: ({ interpClose, noDataHere, headerRow, first }) => {
          if (noDataHere || interpClose == null) {
            return [headerRow, `<span style="color:var(--text-dim); font-style:italic;">(no snapshot yet)</span>`];
          }
          const deltaPaise = interpClose - first.c;
          const pct = first.c ? deltaPaise / first.c : 0;
          const cls = deltaPaise >= 0 ? "var(--up-ink)" : "var(--down-ink)";
          return [
            headerRow,
            `<strong style="font-size:13px;">${formatRupees(Math.round(interpClose))}</strong>`,
            `<span style="color:${cls}">${formatRupees(Math.round(deltaPaise), { sign: true })} (${formatPct(pct, { sign: true })})</span>`,
            `<span style="color:var(--text-dim)">since ${pfDayWin ? "the previous close" : new Date(first.t).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}</span>`,
          ];
        },
      });
    }
    const pickRange = (key) => {
      if (!key || key === pfChart.range) return;
      // Every range switch resets zoom: centerMs from the previous window
      // would land outside the new one. Same rule stockDetail uses.
      pfChart = { range: key, before: pfChart.range, zoom: { scale: 1, centerMs: null, manualPan: false } };
      render();
    };
    main.querySelectorAll("[data-pf-range]").forEach(btn => { on(btn, "click", () => pickRange(btn.dataset.pfRange)); });
    on(main.querySelector("[data-value-open]"), "click", () => {
      if (pfValueSheet || !pfSheetModel) return;
      pfValueSheet = openValueSheet({ get: () => pfSheetModel, pick: pickRange, onClose: () => { pfValueSheet = null; } });
    });
    if (wantValue) toValue();
    on(main.querySelector("[data-orders-toggle]"), "click", () => { pfOrdersOpen = !pfOrdersOpen; render(); });

    on(main.querySelector("#pf-zoom-reset"), "click", () => {
      pfChart.zoom = { scale: 1, centerMs: null, manualPan: false };
      render();
    });

    // Wheel / pinch / drag-pan, via the same engine the markets chart uses.
    if (pfZoomDetach) { try { pfZoomDetach(); } catch {} pfZoomDetach = null; }
    if (!u2 && chartHost && pfOhlc.length > 1 && pfWin.toMs > pfWin.fromMs) {
      pfZoomDetach = attachChartZoom(chartHost, {
        getState: () => ({
          scale: pfChart.zoom.scale,
          centerMs: pfChart.zoom.centerMs,
          manualPan: pfChart.zoom.manualPan,
          fromMs: pfWin.fromMs,
          toMs: pfWin.toMs,
        }),
        onCommit: (next) => {
          pfChart.zoom = {
            scale: next.scale,
            centerMs: next.centerMs,
            manualPan: next.manualPan ?? pfChart.zoom.manualPan,
          };
          render();
        },
        onReset: () => {
          pfChart.zoom = { scale: 1, centerMs: null, manualPan: false };
          render();
        },
        onGestureActive: (active) => { pfGestureActive = active; },
      });
    }

    // Wire up Cancel buttons on Pending orders. Without this the buttons
    // looked active but did nothing — users assumed the AMO system was
    // broken when they couldn't cancel a queued order.
    // Holdings rows are styled clickable but had no handler, so only the
    // small "Trade" button at the far right worked — off-screen on a phone,
    // where the table scrolls sideways. A user reported "trade ko tap karne
    // par nahi khul raha" to the coach on 2026-10-12. The whole row opens
    // the stock page now; the button's own link still works as before.
    main.querySelectorAll("tr.clickable[data-sym]").forEach(row => {
      on(row, "click", (e) => {
        if (e.target.closest("a, button")) return;
        const sym = row.dataset.sym;
        if (sym) go("/stocks/" + sym);
      });
    });
    // Trade history: toggle, filters, paging. State lives at module level
    // because render() replaces the whole page every 15 s quote tick.
    main.querySelectorAll("[data-act]").forEach(el => {
      on(el, "click", () => {
        const a = el.dataset.act;
        if (a === "toggle" && isUi2()) { openTrades(); return; }
        if (a === "toggle") { actView.open = !actView.open; actView.limit = ACT_PAGE; }
        else if (a === "more") actView.limit += ACT_PAGE;
        else if (a.startsWith("side:")) { actView.side = a.slice(5); actView.limit = ACT_PAGE; }
        render();
        if (a === "toggle" && !actView.open) main.querySelector("#pf-activity")?.scrollIntoView({ block: "nearest" });
      });
    });
    on(main.querySelector("[data-act-sym]"), "click", async () => {
      const st = getState();
      const counts = new Map();
      for (const t of st.transactions) counts.set(t.symbol, (counts.get(t.symbol) || 0) + 1);
      const options = [
        { value: "", label: "All stocks", meta: `${st.transactions.length}` },
        ...[...counts.entries()]
          .map(([s, n]) => ({ value: s, label: shortName(getInstrument(s)?.name || s), meta: `${n} trade${n === 1 ? "" : "s"}` }))
          .sort((a, b) => a.label.localeCompare(b.label)),
      ];
      const picked = await openPickSheet({ title: "Show trades for", options, value: actView.sym, searchPlaceholder: "Search your stocks" });
      if (picked === null || cancelled) return;
      actView.sym = picked; actView.limit = ACT_PAGE; render();
    });
    loadActQuotes(() => { if (!cancelled) render(); });
    main.querySelectorAll("[data-cancel-order]").forEach(btn => {
      on(btn, "click", async () => {
        const id = btn.dataset.cancelOrder;
        if (!id || pfCancelling.has(id) || document.getElementById("choice-overlay")) return;
        // Ask first, in both looks. The box is outside the page, so a price
        // redraw does not close it; leaving the page does.
        const o = pendingOrders.find((x) => String(x.id) === String(id));
        const w = o ? orderWords(o) : null;
        if (o && orderNavIsOut(o, getInstrument(o.symbol))) {
          toast({ kind: "info", message: "The NAV for this order is out, so it can no longer be cancelled. It is booked while the market is open, from 9:15 AM.", duration: 6000 });
          return;
        }
        const pick = await askChoice({
          title: "Cancel this order?",
          body: w ? `${w.label} ${w.name}: ${w.what}.${w.aside ? ` The ${w.aside} set aside goes back to your cash.` : ""}` : "",
          okLabel: "Cancel order", cancelLabel: "Keep it", danger: true,
        });
        if (pick !== "ok" || cancelled || pfCancelling.has(id)) return;
        pfCancelling.add(id);
        render();
        try {
          await cancelOrder(id);
          // Gone, also when the next read of the list fails: its cash is back.
          pendingOrders = pendingOrders.filter((o) => String(o.id) !== String(id));
          // Refresh the pending-orders list + portfolio cash (the cancelled
          // order's reserved cash should now be back in the wallet).
          try {
            await refreshPending();
            await loadAllFromDb({ afterOrder: true });
          } catch {}
        } catch (e) {
          console.error("[portfolio] cancel order failed:", e);
          if (!cancelled) toast({ kind: "error", message: e?.message || "Could not cancel this order.", duration: 6000 });
          refreshPending();        // it may have filled, or be cancelled after all
        } finally {
          pfCancelling.delete(id);
          if (!cancelled) render();
        }
      });
    });

    // Smooth-scroll anchors marked data-scroll-to="<selector>". Replaces
    // the previous inline onclick="..." on the AMO banner's "Jump to
    // orders" link — that inline handler violated the site's CSP
    // (script-src 'self' https://esm.sh has no 'unsafe-inline'), spamming
    // the console with one violation per banner render. Delegated JS
    // listener keeps the smooth-scroll behaviour without tripping CSP.
    main.querySelectorAll("[data-pf-again]").forEach(el => { on(el, "click", askAccountAgain); });
    main.querySelectorAll("[data-scroll-to]").forEach(el => {
      on(el, "click", (e) => {
        e.preventDefault();
        const target = el.getAttribute("data-scroll-to");
        if (!target) return;
        document.querySelector(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  function renderDigestCard() {
    // The card stands from the first drawing. It used to come in once the prices and
    // the news had loaded, and pushed the page down by its own height.
    const none = !aiDigest && aiDigestFailed && !aiDigestLoading;
    if (isUi2()) {
      const head = `<div class="pf-digest-head"><span class="pf-digest-label">${lineIcon("saathi", { size: 16 })}Saathi</span></div>`;
      if (none) return `<div class="pf-digest-card">${head}<div class="pf-digest-body">No summary right now. It is written again when you next open this page.</div></div>`;
      if (!aiDigest) return `<div class="pf-digest-card loading">${head}<div class="pf-digest-body">Reading your portfolio…<i class="skeleton"></i><i class="skeleton"></i><i class="skeleton short"></i></div></div>`;
      return `<div class="pf-digest-card">${head}<div class="pf-digest-body">${escapeHtml(aiDigest.narrative)}</div>${aiDigestLoading ? `<div class="pf-digest-more">Refreshing…</div>` : ""}</div>`;
    }
    if (!aiDigest) {
      return `
        <div class="pf-digest-card${none ? "" : " loading"}">
          <div class="pf-digest-head"><span class="pf-digest-label">Saathi</span>${none ? "" : `<span class="dim text-xs">reading your portfolio…</span>`}</div>
          ${none ? `<div class="pf-digest-body">No summary right now. It is written again when you next open this page.</div>` : `<div class="pf-digest-body pf-digest-room skeleton"><span aria-hidden="true">${DIGEST_ROOM}</span></div>`}
        </div>
      `;
    }
    const moodClass = `mood-${aiDigest.mood || "flat"}`;
    return `
      <div class="pf-digest-card ${moodClass}">
        <div class="pf-digest-head">
          <span class="pf-digest-label">Saathi</span>
          ${aiDigestLoading ? `<span class="dim text-xs">refreshing…</span>` : ""}
        </div>
        <div class="pf-digest-body">${escapeHtml(aiDigest.narrative)}</div>
      </div>
    `;
  }
}

// Old look: nothing of this account has arrived yet. The start values (₹1,00,000
// and no holdings) would look like a new account.
function accountWait(late) {
  return late
    ? `<div class="empty-state" role="alert"><h3>Your portfolio did not load</h3><p class="dim">Check your connection, then try again.</p><button type="button" class="btn btn-primary" data-pf-again>Try again</button></div>`
    : `<div class="empty-state" role="status"><p class="dim">Loading your portfolio…</p></div>`;
}

function renderHoldingsTable(holdings) {
  return `
    <div class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th></th>
            <th>Instrument</th>
            <th class="num">Qty</th>
            <th class="num">Avg cost</th>
            <th class="num">LTP</th>
            <th class="num">Today</th>
            <th class="num">Value</th>
            <th class="num">P&amp;L</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${holdings.map(h => {
            // Hotfix57a: stub-aware row rendering. Bare-stub rows are
            // common during cold-load before the AMFI catalog finishes
            // streaming in (especially MF holdings — equities have
            // featured-symbol stubs that look reasonable). Don't show
            // "MF_151908 · " with a synthetic walk-anchor LTP; show the
            // ticker + a "Loading…" hint and "—" in the price cells.
            const displayName = h.isBareStub
              ? (h.isMf ? "Loading fund details…" : escapeHtml(h.inst.name || h.sym))
              : escapeHtml(h.inst.name || h.sym);
            const sectorPart = h.inst.sector && h.inst.sector !== "Unknown"
              ? " · " + escapeHtml(h.inst.sector)
              : "";
            // Dropped from the exchange lists (build-universe.mjs keeps the
            // row for its holders): say so instead of a silent bare ticker.
            const unlistedTag = h.inst.listed === false ? ` <span class="pill pill-neutral pf-unlisted" title="No longer on the NSE / BSE lists StockSaathi follows">Not listed</span>` : "";
            const ltpCell = h.priceReady
              ? formatRupees(h.curPx)
              : `<span class="dim">—</span>`;
            // A fund's move belongs to the day of its NAV, not to today.
            const todayCell = h.priceReady && h.dayChange != null
              ? `<span class="${deltaClass(h.dayChange)}">${formatPct(h.dayChange, { sign: true })}</span>${h.isMf ? `<div class="dim text-xs">${navDay(h.moveOn)}</div>` : ""}`
              : `<span class="dim">—</span>`;
            const valueCell = h.priceReady
              ? formatRupees(h.value, { compact: true })
              : `<span class="dim" title="No live price yet. Counted at what you paid.">${formatRupees(h.value, { compact: true })}<br><small>at cost</small></span>`;
            const plCell = h.priceReady
              ? `<div class="${deltaClass(h.pl)}">${formatRupees(h.pl, { sign: true, compact: true })}</div>
                 <div class="${deltaClass(h.pl)}" style="font-size: 11px;">${formatPct(h.plPct, { sign: true })}</div>`
              : `<span class="dim">—</span>`;
            return `
            <tr class="clickable" data-sym="${h.sym}">
              <td><div class="stock-avatar" style="width: 32px; height: 32px; font-size: 10px;">${escapeHtml(h.inst.logo || h.sym.slice(0, 3))}</div></td>
              <td>
                <div class="font-semi" style="color: var(--text-strong);">${displayName}${unlistedTag}</div>
                <div class="dim text-xs">${escapeHtml(h.sym)}${sectorPart}</div>
              </td>
              <td class="num">${formatQty(h.h.qty, h.inst.kind)}</td>
              <td class="num">${formatRupees(h.h.avgCostPaise)}</td>
              <td class="num">${ltpCell}</td>
              <td class="num">${todayCell}</td>
              <td class="num">${valueCell}</td>
              <td class="num">${plCell}</td>
              <td><a class="btn btn-ghost btn-sm" href="/stocks/${h.sym}">Trade</a></td>
            </tr>
          `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderEmptyHoldings() {
  return `
    <div class="empty-state">
      <span class="emoji">${lineIcon("pie", { size: 48 })}</span>
      <h3>No holdings yet</h3>
      <p>Pick a stock or mutual fund to get started. Every trade triggers a behavioral reflection from the coach.</p>
      <a href="/stocks" class="btn btn-primary">Browse markets</a>
    </div>
  `;
}

// ── Trade history (Recent activity + the full list behind a toggle) ──
// Only trades: buys and sells from state.transactions (market, AMO, limit
// and fund fills all land there). Coach, learning and other site activity
// are deliberately left out.
const ACT_PAGE = 30;
let actView = { open: false, side: "all", sym: "", limit: ACT_PAGE };
// Prices for stocks the user traded but no longer holds (the page's
// quoteCache only covers current holdings). Fetched once per symbol.
let actQuotes = {};
const actAsked = new Set();
let actWanted = [];

function actQuote(sym) {
  const q = quoteNow(sym, quoteCache[sym] || actQuotes[sym]);
  return q && q.source !== "synthetic" && q.pricePaise > 0 ? q : null;
}

function loadActQuotes(onDone) {
  const need = actWanted.filter(s => !actAsked.has(s) && !actQuote(s));
  if (!need.length) return;
  need.forEach(s => actAsked.add(s));
  getQuoteBatch(need).then(q => {
    actQuotes = { ...actQuotes, ...(q || {}) };
    onDone();
  }).catch(() => {});
}

// "Tata Banking & Financial Services Fund - Direct Plan - Growth Option" ->
// "Tata Banking & Financial Services Fund"; "Reliance Industries Limited" ->
// "Reliance Industries". For the filter chip and its sheet only.
function shortName(n) {
  return String(n || "")
    .replace(/\s*-\s*(?:Direct|Regular)\s+Plan.*$/i, "")
    .replace(/\s*-\s*Growth(?:\s+Option)?$/i, "")
    .replace(/\s+(?:Limited|Ltd\.?)$/i, "")
    .trim() || String(n || "");
}

function fmtAgo(ms) {
  const d = Math.floor(ms / 86_400_000);
  if (d < 1) return "today";
  if (d < 60) return `in ${d} day${d > 1 ? "s" : ""}`;
  return `in ${Math.round(d / 30.4)} months`;
}

// What the stock did after this trade, in the user's own rupees.
function afterLine(t, inst) {
  const q = actQuote(t.symbol);
  if (!q || !(t.pricePaise > 0)) return "";
  const now = q.pricePaise;
  // In today's shares: across a 1:10 split the price alone looks like a 90% fall.
  const own = inTodaysShares(exactFundTrade(t));
  const pct = (now - own.pricePaise) / own.pricePaise;
  const diffPaise = Math.round((now - own.pricePaise) * Number(own.qty || 0));
  const ago = fmtAgo(Date.now() - t.ts);
  const isMf = String(t.symbol).startsWith("MF_");
  const unitWord = isMf ? "units" : (Number(t.qty) === 1 ? "share" : "shares");
  const flat = Math.abs(pct) < 0.0005;
  const move = flat ? "about the same" : `${pct > 0 ? "up" : "down"} ${formatPct(Math.abs(pct))}`;
  let tone, sayRupees;
  if (flat) {
    tone = "flat"; sayRupees = "";
  } else if (t.side === "BUY") {
    tone = pct > 0 ? "good" : "bad";
    sayRupees = `${formatRupees(diffPaise, { sign: true })} on the ${formatQty(t.qty, inst?.kind)} ${unitWord} you bought`;
  } else {
    // A sale looks good in hindsight when the price fell afterwards.
    tone = pct < 0 ? "good" : "bad";
    sayRupees = pct > 0
      ? `if kept, worth ${formatRupees(diffPaise)} more`
      : `you got ${formatRupees(-diffPaise)} more than they are worth now`;
  }
  const arrow = flat ? "→" : pct > 0 ? "▲" : "▼";
  return `
    <div class="pf-after pf-after-${tone}">
      <span class="pf-after-move">${arrow} Since you ${t.side === "BUY" ? "bought" : "sold"}: ${move} ${ago}</span>
      <span class="pf-after-now">now ${formatRupees(now)}${sayRupees ? ` · ${sayRupees}` : ""}</span>
    </div>`;
}

function actRow(t, plById) {
  const inst = getInstrument(t.symbol);
  const sell = t.side === "SELL" ? plById.get(t.id) : null;
  let amount, ac, cashLine, label;
  if (sell) {
    amount = formatRupees(sell.plPaise, { sign: true, compact: true });
    ac = deltaClass(sell.plPaise);
    label = sell.plPaise > 0 ? "profit" : sell.plPaise < 0 ? "loss" : "no gain";
    cashLine = `${formatRupees(t.valuePaise, { compact: true })} back to cash · avg cost ${formatRupees(sell.avgCostPaise)}`;
  } else if (t.side === "SELL") {
    amount = formatRupees(t.valuePaise, { compact: true });
    ac = ""; label = "to cash"; cashLine = "";
  } else {
    amount = formatRupees(t.valuePaise, { compact: true });
    ac = ""; label = "invested"; cashLine = "";
  }
  const d = new Date(t.ts);
  const when = d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", ...yearIfOld(d), timeZone: "Asia/Kolkata" }) + " · " + d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
  const name = inst ? escapeHtml(inst.name) : escapeHtml(t.symbol);
  return `
    <div class="pf-act-row">
      <div class="pf-act-top">
        <div class="pf-act-main">
          <div class="text-md"><span class="pill ${t.side === "BUY" ? "pill-green" : "pill-red"}">${t.side}</span> <a href="/stocks/${encodeURIComponent(t.symbol)}" class="pf-act-name">${name}</a></div>
          <div class="dim text-xs">${when} · ${formatQty(t.qty, inst?.kind)} @ ${formatRupees(t.pricePaise)}</div>
          ${cashLine ? `<div class="dim text-xs">${cashLine}</div>` : ""}
        </div>
        <div class="pf-act-amt">
          <div class="num font-bold ${ac}">${amount}</div>
          <div class="dim text-xs">${label}</div>
        </div>
      </div>
      ${afterLine(t, inst)}
    </div>`;
}

// The trade list for the new look, as plain data: portfolio/view2.js draws
// it. Same rules as renderActivity below (five rows when closed; filters and
// paging when open), and it fills actWanted the same way so the prices the
// "since you bought" lines need get fetched.
const divWhen = (ts) => new Date(ts).toLocaleDateString("en-IN", { ...IST, day: "numeric", month: "short", ...(istYear(ts) === istYear(Date.now()) ? {} : { year: "numeric" }) });
const istYear = (ts) => new Date(ts + 19_800_000).getUTCFullYear();

function activityModel(state) {
  const all = state.transactions.slice().sort((a, b) => b.ts - a.ts);
  if (!all.length) { actWanted = []; return { open: false, total: 0, rows: [] }; }
  const plById = new Map(computeTradeStats(state.transactions).sells.map(x => [x.id, x]));
  const row = (t) => {
    const inst = getInstrument(t.symbol);
    if (t.exDate) return { dividend: true, sym: t.symbol, name: inst?.name || t.symbol, qty: t.qty, rupees: t.rupees, valuePaise: t.valuePaise, when: `${divWhen(t.ts)}, ${pfClock(t.ts)}` };
    const sell = t.side === "SELL" ? plById.get(t.id) : null;
    const q = actQuote(t.symbol);
    const d = new Date(t.ts);
    return {
      sym: t.symbol, side: t.side, name: inst?.name || t.symbol, kind: inst?.kind,
      fund: String(t.symbol).startsWith("MF_"), qty: Number(t.qty || 0),
      pricePaise: t.pricePaise, valuePaise: t.valuePaise,
      // The same trade in today's shares, for "since you bought" across a split.
      ownPaise: inTodaysShares(t).pricePaise, ownQty: Number(inTodaysShares(t).qty || 0),
      when: `${d.toLocaleDateString("en-IN", { ...IST, day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) })}, ${pfClock(t.ts)}`,
      month: d.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }),
      plPaise: sell ? sell.plPaise : null, avgCostPaise: sell ? sell.avgCostPaise : null,
      nowPaise: q && t.pricePaise > 0 ? q.pricePaise : null, ago: fmtAgo(Date.now() - t.ts),
    };
  };
  if (!actView.open) {
    const recent = withDividends(all, state).slice(0, 5);
    actWanted = [...new Set(recent.map(t => t.symbol))];
    return { open: false, total: all.length, rows: recent.map(row) };
  }
  const syms = [...new Set(all.map(t => t.symbol))].map(s => ({ s, n: getInstrument(s)?.name || s }));
  if (actView.sym && !syms.some(x => x.s === actView.sym)) actView.sym = "";
  const list = all.filter(t =>
    (actView.side === "all" || t.side === actView.side) && (!actView.sym || t.symbol === actView.sym));
  const shown = list.slice(0, actView.limit);
  actWanted = [...new Set(shown.map(t => t.symbol))];
  const buys = list.filter(t => t.side === "BUY");
  const sells = list.filter(t => t.side === "SELL");
  const priced = sells.map(t => plById.get(t.id)).filter(Boolean);
  return {
    open: true, total: all.length, rows: shown.map(row),
    side: actView.side,
    symLabel: actView.sym ? shortName(syms.find(x => x.s === actView.sym)?.n || actView.sym) : "",
    count: list.length, buys: buys.length, sells: sells.length,
    investedPaise: buys.reduce((s, t) => s + (t.valuePaise || 0), 0),
    pricedSells: priced.length,
    bookedPaise: priced.reduce((s, x) => s + (x.plPaise || 0), 0),
    wins: priced.filter(x => x.plPaise > 0).length,
    more: Math.max(0, Math.min(ACT_PAGE, list.length - shown.length)),
  };
}

/** Trades and the dividends that came, the newest first. */
const withDividends = (trades, state) => [...trades, ...received(state.dividends)].sort((a, b) => b.ts - a.ts);

function dividendActRow(d) {
  const inst = getInstrument(d.symbol);
  return `
    <div class="pf-act-row">
      <div class="pf-act-top">
        <div class="pf-act-main">
          <div class="text-md"><span class="pill pill-green">DIVIDEND</span> <a href="/stocks/${encodeURIComponent(d.symbol)}" class="pf-act-name">${escapeHtml(inst?.name || d.symbol)}</a></div>
          <div class="dim text-xs">${divWhen(d.ts)} · ${rateWords(d.rupees)} a share on ${sharesWords(d.qty)}</div>
        </div>
        <div class="pf-act-amt">
          <div class="num font-bold up">${formatPrice(d.valuePaise, { sign: true })}</div>
          <div class="dim text-xs">in your cash</div>
        </div>
      </div>
    </div>`;
}

function renderActivity(state) {
  const all = state.transactions.slice().sort((a, b) => b.ts - a.ts);
  if (!all.length) {
    actWanted = [];
    return `<p class="muted text-sm" style="text-align: center; padding: var(--sp-4);">No activity yet. Your trades will show here.</p>`;
  }
  // Realised P&L per SELL, from the same running-average-cost walk the
  // report card and the coach use. A SELL's proceeds are cash moving, not
  // a gain, so the amount column shows the profit or loss instead.
  const stats = computeTradeStats(state.transactions);
  const plById = new Map(stats.sells.map(x => [x.id, x]));

  if (!actView.open) {
    const recent = withDividends(all, state).slice(0, 5);
    actWanted = [...new Set(recent.map(t => t.symbol))];
    return `
      <div class="flex-col gap-2">${recent.map(t => t.exDate ? dividendActRow(t) : actRow(t, plById)).join("")}</div>
      ${withDividends(all, state).length > 5 ? `<button class="btn btn-ghost btn-sm pf-act-toggle" data-act="toggle">Show full history (${all.length} trades) ▾</button>` : ""}`;
  }

  // Full history: filters, month groups, paged.
  const syms = [...new Set(all.map(t => t.symbol))]
    .map(s => ({ s, n: getInstrument(s)?.name || s }))
    .sort((a, b) => a.n.localeCompare(b.n));
  if (actView.sym && !syms.some(x => x.s === actView.sym)) actView.sym = "";
  const list = all.filter(t =>
    (actView.side === "all" || t.side === actView.side) && (!actView.sym || t.symbol === actView.sym));
  const divs = actView.side === "all" || actView.side === "DIV" ? received(state.dividends).filter((d) => !actView.sym || d.symbol === actView.sym) : [];
  const rowsAll = [...list, ...divs].sort((a, b) => b.ts - a.ts);
  const shown = rowsAll.slice(0, actView.limit);
  actWanted = [...new Set(shown.map(t => t.symbol))];

  const buys = list.filter(t => t.side === "BUY");
  const sellsIn = list.filter(t => t.side === "SELL");
  const investedPaise = buys.reduce((s, t) => s + (t.valuePaise || 0), 0);
  const priced = sellsIn.map(t => plById.get(t.id)).filter(Boolean);
  const bookedPaise = priced.reduce((s, x) => s + (x.plPaise || 0), 0);
  const wins = priced.filter(x => x.plPaise > 0).length;

  let lastMonth = "";
  const rows = shown.map(t => {
    const m = new Date(t.ts).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
    const head = m !== lastMonth ? `<div class="pf-act-month">${m}</div>` : "";
    lastMonth = m;
    return head + (t.exDate ? dividendActRow(t) : actRow(t, plById));
  }).join("");

  const chip = (key, label) => `<button class="pf-act-chip${actView.side === key ? " on" : ""}" data-act="side:${key}">${label}</button>`;
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return `
    <div class="pf-act-tools">
      <div class="pf-act-chips">${chip("all", "All")}${chip("BUY", "Buys")}${chip("SELL", "Sells")}${received(state.dividends).length ? chip("DIV", "Dividends") : ""}</div>
      <button type="button" class="pf-act-chip pf-act-sym${actView.sym ? " on" : ""}" data-act-sym aria-haspopup="dialog">
        <span>${actView.sym ? escapeHtml(shortName(syms.find(x => x.s === actView.sym)?.n || actView.sym)) : "All stocks"}</span><span aria-hidden="true">▾</span>
      </button>
    </div>
    <div class="pf-act-sum dim text-xs">
      ${divs.length ? `${plural(divs.length, "dividend")} (${formatPrice(sumPaise(divs))}) · ` : ""}${actView.side === "DIV" ? "in your cash" : `${plural(list.length, "trade")} · ${plural(buys.length, "buy")}${buys.length ? ` (${formatRupees(investedPaise, { compact: true })} put in)` : ""} · ${plural(sellsIn.length, "sell")}${priced.length ? ` (<span class="${deltaClass(bookedPaise)}">${formatRupees(bookedPaise, { sign: true, compact: true })}</span> booked, ${wins} at a profit)` : ""}`}
    </div>
    <div class="flex-col gap-2">${rows || `<p class="muted text-sm" style="text-align:center; padding: var(--sp-4);">No trades match.</p>`}</div>
    ${rowsAll.length > shown.length ? `<button class="btn btn-ghost btn-sm pf-act-toggle" data-act="more">Show ${Math.min(ACT_PAGE, rowsAll.length - shown.length)} more</button>` : ""}
    <button class="btn btn-ghost btn-sm pf-act-toggle" data-act="toggle">Show less ▴</button>`;
}

function escapeHtml(s) { const d = document.createElement("div"); d.textContent = String(s ?? ""); return d.innerHTML; }
function escapeAttr(s) { return String(s ?? "").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }

// Human-readable "X ago" for Pending-orders queued timestamps.
function orderDay(d) {
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", ...yearIfOld(d), timeZone: "Asia/Kolkata" });
}
// A queued order in words: the new look's row and the box that asks before
// cancelling, in both looks.
function orderWords(o) {
  const inst = getInstrument(o.symbol) || { name: o.symbol };
  const buy = o.side === "BUY";
  const reserve = buy ? Number(o.reserved_cash || 0) : 0;
  const type = o.order_type || (String(o.symbol).startsWith("MF_") ? "MF" : "LIMIT");
  const nav = o.nav_from_date ? `the ${orderDay(`${o.nav_from_date}T12:00:00+05:30`)} NAV or later` : "the next NAV";
  const verb = buy ? "Buy" : "Sell";
  return {
    type, name: inst.name,
    label: type === "MF" ? (buy ? "Invest" : "Redeem") : type === "AMO_MARKET" ? `${verb} at open` : `${verb} limit`,
    what: type === "MF"
      ? (buy ? `${formatPrice(reserve)}, allotted at ${nav}` : `${formatQty(o.qty, "MF")} units, paid out at ${nav}`)
      : type === "AMO_MARKET"
        ? `${formatQty(o.qty)} at the opening price`
        : `${formatQty(o.qty)} at ${formatPrice(Number(o.limit_price_paise))}`,
    aside: reserve > 0 ? formatPrice(reserve) : "",
  };
}
function timeSince(d) {
  const ms = Date.now() - d.getTime();
  const s = Math.max(1, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

// Hero-style banner shown above the stat tiles whenever the user has at
// least one pending AMO / limit order. Makes it unmissable that money
// is reserved for an order queued at the next market open — previously
// the pending-orders card was tucked below Holdings and users wondered
// where their cash went after queuing an AMO.
function renderAmoBanner(pendingOrders) {
  const ms = marketStatus();
  const countLabel = `${pendingOrders.length} order${pendingOrders.length > 1 ? "s" : ""}`;
  const buyCount = pendingOrders.filter(o => o.side === "BUY").length;
  const sellCount = pendingOrders.length - buyCount;
  const breakdown = [
    buyCount ? `${buyCount} buy` : null,
    sellCount ? `${sellCount} sell` : null,
  ].filter(Boolean).join(" · ");
  const timingLine = ms.open
    ? "Fills when the market price crosses your limit."
    : `Fills from the open${ms.nextOpenLabel ? `, ${escapeHtml(ms.nextOpenLabel.replace(/^Opens\s+/i, ""))}` : ""}.`;
  return `
    <div class="card" style="margin-bottom: var(--sp-4); padding: var(--sp-4); background: color-mix(in srgb, var(--brand) 8%, var(--bg-soft)); border: 1px solid color-mix(in srgb, var(--brand) 38%, var(--border));">
      <div class="flex items-center gap-3 wrap">
        <span style="font-size: 22px;" aria-hidden="true">${lineIcon("clock", { size: 22 })}</span>
        <div style="flex: 1; min-width: 0;">
          <div style="font-weight: 600; color: var(--text-strong);">${countLabel} queued${breakdown ? ` · ${escapeHtml(breakdown)}` : ""}</div>
          <div class="muted text-xs" style="margin-top: 2px; line-height: 1.5;">${timingLine} Scroll down to review or cancel.</div>
        </div>
        <a href="#order-list" class="btn btn-ghost btn-sm" data-scroll-to="#order-list">Jump to orders</a>
      </div>
    </div>
  `;
}

