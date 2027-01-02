// New look: the chart on the whole screen. It lies over the page in its own
// layer and the page's redraws never touch it, so a price tick cannot disturb a
// finger. Drawing and finger rules: bigChart.js. Here: the prices, the words
// around them, the options, measuring and comparing.
import { bigChart, time, DAY } from "./bigChart.js";
import { shortName } from "./view2.js";
import { escapeHtml as esc } from "./html.js";
import { icon } from "../../components/icons.js";
import { openSheet, openPickSheet } from "../../components/pickSheet.js";
import { fundRowName } from "../../data/funds.js";
import { getState } from "../../state.js";
import { watchedRows } from "../../data/watched.js";
import { getInstrument, getAllInstruments } from "../../data/universe.js";
import { getQuote, getCachedQuotes, historyNow, subscribeToQuotes, _sliceYtd } from "../../data/marketData.js";
import { marketStatus } from "../../data/prices.js";
import { endTurn, endCame, seenOf } from "../../data/dayEnd.js";
import { SHARE_EVENTS, inTodaysShares, sharesSince } from "../../data/shareEvents.js";
import { search } from "../../features/stockSearch.js";
import { track } from "../../features/track.js";
import { openLayer } from "../../layers.js";
import { formatPrice, formatPct, formatQty, deltaClass } from "../../money.js";

const RANGES = ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "MAX", "YTD", "CUSTOM"];
const LABEL = { MAX: "All", CUSTOM: "Custom" };
const SPAN = { "1W": "in 1 week", "1M": "in 1 month", "3M": "in 3 months", "6M": "in 6 months", "1Y": "in 1 year", "5Y": "in 5 years", YTD: "this year" };
const SPAN_DAYS = { "1W": 7, "1M": 31, "3M": 92, "6M": 183, "1Y": 366, "5Y": 1827 };
const NIFTY = "^NSEI";
const KEY = "ss.bigchart";

// What this student switched on last. Own trades and the average line are off
// until they are switched on (owner, 25 Dec 2026).
const kept = (() => { try { const k = JSON.parse(localStorage.getItem(KEY) || "{}"); return { marks: k.marks === true, avg: k.avg === true }; } catch { return { marks: false, avg: false }; } })();
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch {} };

const isFund = (s) => getInstrument(s)?.kind === "MF";
const nameOf = (s) => (s === NIFTY ? "Nifty 50" : isFund(s) ? fundRowName(getInstrument(s)) : shortName(getInstrument(s), s));
// With a mouse the same things have other names.
const mouse = () => matchMedia("(hover: hover) and (pointer: fine)").matches;
const count = (n, one) => `${n.toLocaleString("en-IN")} ${one}${n === 1 ? "" : "s"}`;
const amount = (n, s) => `${formatQty(n, isFund(s) ? "MF" : "EQUITY")} ${isFund(s) ? "unit" : "share"}${Number(n) === 1 ? "" : "s"}`;
const realQuote = (s) => { const q = getCachedQuotes([s])[s]; return q && q.source !== "synthetic" && q.pricePaise > 0 ? q : null; };
const quoteMs = (q) => Number(q?.ts) || Date.parse(q?.ts) || 0;

/** One bar for every step of the day. Minutes without a trade keep the last
 *  price; otherwise a quiet share's day would end in the middle of the chart. */
function evenDay(bars) {
  if (bars.length < 3) return bars;
  const gaps = bars.slice(1).map((b, i) => b.t - bars[i].t).sort((a, b) => a - b), step = Math.max(60000, gaps[gaps.length >> 1]);
  const out = [];
  let i = 0;
  for (let t = bars[0].t; t <= bars[bars.length - 1].t; t += step) {
    let hit = null;
    while (i < bars.length && bars[i].t < t + step) { hit = hit ? { ...hit, h: Math.max(hit.h, bars[i].h), l: Math.min(hit.l, bars[i].l), c: bars[i].c, v: (hit.v || 0) + (bars[i].v || 0) } : { ...bars[i], t }; i++; }
    const last = out[out.length - 1];
    out.push(hit || { t, o: last.c, h: last.c, l: last.c, c: last.c, v: 0 });
  }
  return out;
}

/** Today's price in the newest bar, when both are of the same day. */
function withLive(bars, s) {
  const q = realQuote(s), last = bars[bars.length - 1];
  if (!q || !last || isFund(s) || time.ymd(last.t) !== time.ymd(quoteMs(q))) return bars;
  return [...bars.slice(0, -1), { ...last, c: q.pricePaise, h: Math.max(last.h, q.pricePaise), l: Math.min(last.l, q.pricePaise) }];
}

let _open = null;
export const fullChartOpen = () => !!_open;

/**
 * o.symbol, o.range, o.mode ("line" | "candles"), o.custom ({ from, to } or null)
 * o.load(symbol, range, { candles, custom, dayEnd }) -> Promise<{ ohlc } | null>
 * o.pickDates() -> Promise<{ from, to } | null>
 * o.canTrade(symbol) -> bool, o.onDeal(symbol, side), o.onClose({ symbol, range, mode, custom })
 */
export function openFullChart(o) {
  if (_open) return;
  const st = { symbol: o.symbol, from: o.symbol, range: o.range, mode: o.mode === "candles" ? "candles" : "line", custom: o.custom || null, turned: false, vs: null, two: false };
  if (!RANGES.includes(st.range) || (st.range === "CUSTOM" && !st.custom)) st.range = "1M";
  const root = document.createElement("div");
  root.className = "f2";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  const find = (s) => root.querySelector(s);
  let big = null, bars = [], byDay = null, vsBars = null, seen = null, vsSeen = null, ask = 0, zoomed = false, view = null, point = null, span2 = null, widest = "", shown = null, sayLater = 0, dead = false, poll = null, state = "load";

  const ranges = () => RANGES.filter((r) => !(r === "1D" && isFund(st.symbol)) && !(r === "CUSTOM" && !o.pickDates));
  const held = () => getState().holdings?.[st.symbol]?.qty > 0 ? getState().holdings[st.symbol] : null;
  const own = () => getState().isAuthed;
  const trades = () => (own() ? (getState().transactions || []).filter((t) => t.symbol === st.symbol) : []);
  const lastSession = () => !marketStatus().open && bars.length && time.ymd(bars[bars.length - 1].t) !== time.ymd(Date.now());
  const setText = (el, t) => { if (el && el.textContent !== t) el.textContent = t; };
  const setHtml = (el, h) => { if (el && el.__h !== h) { el.innerHTML = h; el.__h = h; } };

  function frame() {
    const s = st.symbol, fund = isFund(s), can = o.canTrade ? o.canTrade(s) : true;
    root.setAttribute("aria-label", `${nameOf(s)}, chart on the whole screen`);
    root.innerHTML = `<div class="f2-box${can ? (held() ? " deal2" : " deal1") : ""}${trades().length ? " mine1" : ""}" data-box>
      <button type="button" class="u-tap f2-shut" data-do="shut" aria-label="Close the full-screen chart">${icon("close", { size: 24 })}</button>
      <button type="button" class="f2-name" data-do="other" data-track="f2_other" aria-label="${esc(nameOf(s))}. Show another stock"><b>${esc(nameOf(s))}</b>${icon("unfold", { size: 16 })}</button>
      <button type="button" class="u-tap f2-opts" data-do="options" data-track="f2_options" aria-label="Chart options">${icon("tune", { size: 24 })}</button>
      <button type="button" class="u-tap f2-mode" data-do="mode" data-track="f2_mode"></button>
      <button type="button" class="u-tap f2-turn" data-do="turn" data-track="f2_turn"></button>
      ${trades().length ? `<button type="button" class="f2-mine" role="switch" data-do="mine" data-track="f2_mine">My trades<i aria-hidden="true"></i></button>` : ""}
      <div class="f2-top"><div class="f2-now u-num"><b data-price></b><span data-read></span></div><div class="f2-cells u-num idle" data-cells></div></div>
      <div class="f2-plot"><div class="f2-canvas" data-big tabindex="0" role="img" aria-label="Chart"></div><div class="f2-mid" data-mid hidden></div></div>
      <div class="f2-note"><div class="f2-words"><span class="paper">Virtual money</span><span class="how" data-note></span><button type="button" class="f2-unzoom" data-do="unzoom" hidden></button></div>
        ${can ? `<span class="f2-deal">${held() ? `<button type="button" class="u-pb sell" data-do="deal" data-side="SELL" data-track="f2_sell">${fund ? "Redeem" : "Sell"}</button>` : ""}<button type="button" class="u-pb buy" data-do="deal" data-side="BUY" data-track="f2_buy">${fund ? "Invest" : "Buy"}</button></span>` : ""}</div>
      <p class="sr-only" data-say aria-live="polite"></p>
      <div class="f2-ranges" role="group" aria-label="Chart range">${ranges().map((r) => `<button type="button" data-do="range" data-range="${r}">${LABEL[r] || r}</button>`).join("")}</div>
    </div>`;
    modeButton(); turnButton(); lightRange(); lie();
  }
  function modeButton() { const b = find(".f2-mode"), c = st.mode === "candles"; b.innerHTML = icon(c ? "line" : "candles", { size: 24 }); b.setAttribute("aria-label", c ? "Show as a line" : "Show as candles"); }
  function turnButton() { const b = find(".f2-turn"); b.innerHTML = icon("turn", { size: 24 }); b.setAttribute("aria-pressed", String(st.turned)); b.setAttribute("aria-label", st.turned ? "Turn the chart upright" : "Turn the chart sideways"); }
  function lightRange() {
    for (const b of root.querySelectorAll("[data-range]")) {
      const on = b.dataset.range === st.range;
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
      if (on) { const row = b.parentElement; row.scrollLeft = b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2; }
    }
  }
  /** Sideways by the button, or because the screen itself is wide: then nothing has to be turned. */
  function lie() {
    const wide = root.clientWidth > root.clientHeight, box = find("[data-box]");
    if (!box) return;
    root.classList.toggle("turned", st.turned && !wide);
    box.classList.toggle("side", st.turned || wide); box.classList.toggle("laid", wide && !st.turned);
    box.classList.toggle("slim", (st.turned || wide) && Math.max(root.clientWidth, root.clientHeight) < 860);
  }

  // ---- the words ----
  const setPrice = (t, tone = "") => { const b = find("[data-price]"); setText(b, t); b.className = tone; };
  function head() {
    if (!view || st.two) return;
    const v = point ? point.v : view.last.v, d = Math.round(v - view.base);
    const span = zoomed || view.young || !(SPAN[st.range] || st.range === "1D") ? `since ${view.first.text}` : st.range === "1D" ? (lastSession() ? "last session" : "today") : SPAN[st.range];
    setPrice(formatPrice(v));
    setHtml(find("[data-read]"), `<b class="${deltaClass(d)}">${formatPrice(d, { sign: true })} (${formatPct(view.base ? d / view.base : 0, { sign: true })})</b> ${esc(point ? `by ${point.text}` : span)}`);
  }
  const cell = (label, value, more = "") => `<span class="c ${more}"><small>${label}</small><b>${value}</b></span>`;
  const four = (b) => cell("Open", formatPrice(b.o)) + cell("High", formatPrice(b.h)) + cell("Low", formatPrice(b.l)) + (b.v > 0 ? cell("Volume", Math.round(b.v).toLocaleString("en-IN")) : "");
  const endBtn = (what, label) => `<button type="button" class="f2-end" data-do="${what}" aria-label="${esc(label)}">${icon("close", { size: 20 })}</button>`;
  /** The day under the finger. On 1D: the day so far. */
  function barOf(p) {
    if (st.range === "1D") {
      const till = bars.filter((b) => b.t <= p.t);
      return till.length ? { o: till[0].o, h: Math.max(...till.map((b) => b.h)), l: Math.min(...till.map((b) => b.l)), v: till.reduce((s, b) => s + (b.v || 0), 0) } : null;
    }
    if (p.bar) return p.bar;
    if (st.range === "1W" || st.range === "1M") return byDay?.get(time.ymd(p.t)) || null;
    return bars[p.i] || null;
  }
  /** The small numbers under the price. Their place stays free when there are none, so nothing moves when a finger comes down. */
  function cells() {
    const el = find("[data-cells]"), box = find("[data-box]");
    let html = "";
    if (st.two && span2) html = cell(time.dayYear(span2.a.t), formatPrice(span2.a.v)) + cell(time.dayYear(span2.b.t), formatPrice(span2.b.v)) + endBtn("endtwo", "Stop measuring");
    else if (st.vs && view) {
      const x = (point && point.vs) || view.vs;
      if (x) html = cell(`<i class="k ${x.m >= 0 ? "up" : "down"}"></i><span>${esc(nameOf(st.symbol))}</span>`, formatPct(x.m, { sign: true }), "vs") + cell(`<i class="k two"></i><span>${esc(nameOf(st.vs))}</span>`, x.c == null ? "No price yet" : formatPct(x.c, { sign: true }), "vs");
      html += endBtn("endvs", `Stop comparing with ${nameOf(st.vs)}`);
    } else if (point && !isFund(st.symbol)) { const b = barOf(point); if (b) html = four(b); }
    const want = html || widest;
    el.classList.toggle("idle", !html); box.classList.toggle("told", !!html);
    if (want === shown) return;
    shown = want; el.innerHTML = want; el.classList.toggle("end", want.includes("f2-end"));
  }
  function note() {
    setText(find("[data-note]"), st.two ? "Drag either line" : mouse() ? "Point to read, scroll to zoom" : "Touch to read, pinch to zoom");
  }
  const aloud = (t) => { clearTimeout(sayLater); sayLater = setTimeout(() => setText(find("[data-say]"), t), 350); };
  function measured(m) {
    const d = Math.round(m.b.v - m.a.v), days = Math.round((Date.parse(time.ymd(m.b.t)) - Date.parse(time.ymd(m.a.t))) / DAY), share = m.a.v ? d / m.a.v : 0;
    span2 = m;
    setPrice(formatPrice(d, { sign: true }), deltaClass(d));
    setHtml(find("[data-read]"), `<b class="${deltaClass(d)}">${formatPct(share, { sign: true })}</b> ${days ? `in ${count(days, "day")}` : `${time.clock(m.a.t)} to ${time.clock(m.b.t)}`}${m.vs != null && st.vs ? `, ${esc(nameOf(st.vs))} ${formatPct(m.vs, { sign: true })}` : ""}`);
    cells();
    aloud(`From ${time.dayYear(m.a.t)} to ${time.dayYear(m.b.t)}: ${formatPrice(d, { sign: true })}, ${formatPct(share, { sign: true })}`);
  }

  // ---- the chart ----
  function mount() {
    const box = find("[data-box]"), top = find(".f2-top"), un = find(".f2-unzoom");
    big = bigChart(find("[data-big]"), {
      label: nameOf(st.symbol),
      turned: () => root.classList.contains("turned"),
      room: () => (box.classList.contains("side") ? null : [top.offsetHeight + 14, 60]),
      corner: () => { const m = find(".f2-mine"); return m && !m.hidden && !box.classList.contains("side") ? { top: m.offsetTop - find(".f2-plot").offsetTop, right: m.offsetLeft + m.offsetWidth } : null; },
      top: () => (box.classList.contains("side") ? find("[data-cells]").offsetHeight : 0),
      onTick: () => { try { navigator.vibrate?.(6); } catch {} },
      onRead(p) {
        point = p; box.classList.toggle("reading", !!p);
        if (!st.two) { head(); cells(); }
        if (p) aloud(`${p.text}, ${formatPrice(p.v)}${p.news ? `. ${p.news[0]}` : ""}`);
      },
      onMeasure: measured,
      onView(v) {
        view = v;
        view.young = !!SPAN_DAYS[st.range] && v.start > Date.now() - (SPAN_DAYS[st.range] - (st.range === "1W" ? 2 : 10)) * DAY;
        const on = v.zoom > 1.01;
        if (on) setText(un, `Reset zoom (${v.zoom.toFixed(1)}×)`);
        zoomed = on; un.hidden = !on; box.classList.toggle("zoomed", on);
        if (!st.two) { head(); cells(); }
      },
    });
  }
  const shape = () => (st.mode === "candles" ? { bars } : { data: { t: bars.map((b) => b.t), p: bars.map((b) => b.c) } });
  /** Own trades, own average, splits and the other line. Old trades count in the shares of today. */
  function over() {
    const s = st.symbol, fund = isFund(s), h = held();
    const splits = (SHARE_EVENTS[s] || []).map(([day, f]) => ({ t: time.at(day, "09:15"), n: +Number(f).toFixed(2) })).filter((x) => x.t <= Date.now());
    const marks = !kept.marks ? [] : trades().map((x) => {
      const now = inTodaysShares(x), did = x.side === "BUY" ? "You bought " : "You sold ", unit = (n) => formatQty(n, fund ? "MF" : "EQUITY");
      return { t: x.ts, side: x.side, v: Math.round(now.pricePaise), qty: now.qty, words: sharesSince(s, x.ts) === 1
        ? [`${did}${unit(x.qty)} at ${formatPrice(x.pricePaise)}`, `${unit(x.qty)} at ${formatPrice(x.pricePaise)}`]
        : [`${did}${unit(x.qty)} at ${formatPrice(x.pricePaise)}, now ${unit(now.qty)} at ${formatPrice(Math.round(now.pricePaise))}`, `Now ${unit(now.qty)} at ${formatPrice(Math.round(now.pricePaise))}`] };
    });
    return { kind: fund ? "MF" : "EQUITY", trades: marks, avg: kept.avg && h ? h.avgCostPaise : null,
      vs: st.vs && vsBars ? { t: vsBars.ohlc.map((b) => b.t), p: vsBars.ohlc.map((b) => b.c), prev: vsBars.prev } : null,
      splits: splits.map((x) => ({ t: x.t, word: `1 share became ${x.n}`, words: [`Each share became ${x.n}`, `1 became ${x.n}`] })) };
  }
  /** Yesterday's close, for 1D: the price the day is measured from. */
  function dayBase() {
    const q = realQuote(st.symbol), last = bars[bars.length - 1];
    return q && last && q.prevClosePaise > 0 && time.ymd(quoteMs(q)) === time.ymd(last.t) ? q.prevClosePaise : null;
  }
  /** The last close of the old year, for the line and the candles. null: not traded then. */
  const yearBase = () => (bars.length > 1 && time.ymd(bars[0].t).slice(0, 4) < time.ymd(Date.now()).slice(0, 4) ? bars[0].c : null);
  function draw({ still = false, win = null } = {}) {
    switches();
    const fund = isFund(st.symbol);
    // The widest words this line can get keep its place.
    const top = bars.reduce((m, b) => ({ h: Math.max(m.h, b.h), v: Math.max(m.v, b.v || 0) }), { h: 0, v: 0 });
    widest = fund ? "" : four({ o: top.h, h: top.h, l: top.h, v: st.range === "1D" ? bars.reduce((s, b) => s + (b.v || 0), 0) : Math.max(top.v, 1) });
    span2 = null; point = null; shown = null; cells();
    big.set({ ...shape(), over: over(), from: st.range === "1D" ? dayBase() : st.range === "YTD" ? yearBase() : null, name: st.range, still, win, daily: !["1D", "1W", "1M"].includes(st.range) || fund });
    note(); head();
  }
  function middle(kind) {
    const el = find("[data-mid]");
    state = kind;
    el.hidden = kind === "ok";
    find("[data-big]").classList.toggle("off", kind !== "ok");
    root.classList.toggle("bare", kind !== "ok");
    if (kind === "load") el.innerHTML = `<span class="f2-wait" role="status" aria-label="Loading the chart"></span>`;
    if (kind === "none") el.innerHTML = `<div><b>No past prices for these dates</b><p>Pick another range below.</p></div>`;
    if (kind === "fail") el.innerHTML = navigator.onLine === false
      ? `<div><b>No chart without internet</b><p>The chart loads again when you are back online.</p></div>`
      : `<div><b>The chart did not load</b><p>Your money and orders are not affected.</p><button type="button" class="u-pb line" data-do="again">Try again</button></div>`;
    if (kind !== "ok") { const q = realQuote(st.symbol); setPrice(q ? formatPrice(q.pricePaise) : ""); setHtml(find("[data-read]"), ""); }
  }
  async function loadVs(dayEnd = false) {
    const s = st.vs, r = st.range;
    if (!s) { vsBars = null; return; }
    // 1D counts from yesterday's close. Five days hold it for the index as well.
    const h = s === NIFTY ? await niftyBars(r, st.custom) : await o.load(s, r === "1D" && isFund(s) ? "1W" : r, { candles: false, custom: st.custom, dayEnd });
    if (dayEnd && s !== NIFTY ? !endCame(h, vsSeen || { gotAt: 0, lastT: 0 }) : dayEnd && !h.ohlc.length) return;   // keep the line there is
    if (!h?.ohlc?.length) { vsBars = null; return; }
    vsSeen = seenOf(h);
    vsBars = { ohlc: h.ohlc, prev: r === "1D" ? h.prev ?? realQuote(s)?.prevClosePaise ?? null : null };
  }
  async function load({ still = false, win = null, quiet = false, dayEnd = false } = {}) {
    const mine = ++ask, { symbol: s, range: r } = st;
    if (!quiet) middle("load");
    try {
      const near = r === "1W" || r === "1M";
      const [h] = await Promise.all([o.load(s, r, { candles: st.mode === "candles", custom: st.custom, dayEnd }), loadVs(dayEnd).catch(() => { if (!dayEnd) vsBars = null; })]);
      if (dead || mine !== ask) return;
      if (dayEnd && !endCame(h, seen)) return;
      const got = (h?.ohlc || []).filter((b) => b.c > 0);
      if (!got.length) { if (!quiet) middle(h && navigator.onLine !== false ? "none" : "fail"); return; }
      seen = seenOf(h);
      bars = withLive(r === "1D" ? evenDay(got) : got, s);
      if (quiet) { big.touch({ ...shape(), over: over() }); return; }
      middle("ok");
      draw({ still, win });
      if (st.two) st.two = big.measure(true);
      if (near && !isFund(s)) {
        const d = await o.load(s, "3M", { candles: false }).catch(() => null);
        if (!dead && mine === ask) byDay = new Map((d?.ohlc || []).map((b) => [time.ymd(b.t), b]));
      }
    } catch { if (!dead && mine === ask && !quiet) middle("fail"); }
  }

  /** The last minutes of the day, once after the close (data/dayEnd.js). */
  function loadEnd() {
    if (state !== "ok" || st.range !== "1D" || document.hidden || marketStatus().open) return;
    if (endTurn(`big|${st.symbol}|${st.mode}`, seen)) load({ quiet: true, dayEnd: true });
  }

  // ---- turning ----
  // Where the phone can turn the page itself (Android), it does, and the sheets
  // and the keyboard turn with it. Elsewhere the drawing is turned instead.
  let locked = false;
  async function sideways() {
    if (!screen.orientation?.lock || !document.documentElement.requestFullscreen || !matchMedia("(pointer: coarse)").matches) return;
    try {
      await document.documentElement.requestFullscreen({ navigationUI: "hide" });
      await screen.orientation.lock("landscape");
      locked = true;
      if (dead) upright();
    } catch { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
  }
  function upright() {
    if (!locked) return;
    locked = false;
    try { screen.orientation.unlock(); } catch {}
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  const onScreen = () => { if (locked && !document.fullscreenElement) { locked = false; st.turned = false; turnButton(); lie(); } };
  /** A sheet over a turned drawing is turned with it. */
  const layTo = () => { if (root.classList.contains("turned")) [...document.querySelectorAll(".ps-overlay")].pop()?.classList.add("f2-lay"); };

  // ---- what the buttons do ----
  function list() {
    const mine = Object.entries(getState().holdings || {}).filter(([, h]) => h.qty > 0), ownSet = new Set(mine.map(([s]) => s));
    return [...mine.map(([s, h]) => ({ value: s, label: nameOf(s), hint: `You own ${amount(h.qty, s)}` })),
      ...watchedRows(getState().watchlist).filter((r) => !r.gone && !ownSet.has(r.symbol)).map(({ symbol: s }) => ({ value: s, label: nameOf(s), hint: "On your watchlist" }))];
  }
  const more = (q) => search(q, getAllInstruments()).results.slice(0, 30).map((i) => ({ value: i.symbol, label: nameOf(i.symbol), hint: i.kind === "MF" ? "Mutual fund" : i.symbol }));
  async function pick(title, first, value) {
    const asked = openPickSheet({ title, options: [...first, ...list().filter((x) => title !== "Compare with" || x.value !== st.symbol)], value, searchPlaceholder: "Search stocks", more: (q) => more(q).filter((x) => title !== "Compare with" || x.value !== st.symbol) });
    layTo();
    const got = await asked;
    return dead ? null : got;
  }
  async function compare() {
    const got = await pick("Compare with", [...(st.vs ? [{ value: "", label: "Nothing", hint: `Only ${nameOf(st.symbol)}` }] : []), { value: NIFTY, label: "Nifty 50", hint: "50 large companies on NSE" }], st.vs || "");
    if (got == null) return;
    st.vs = got || null;
    if (st.vs && st.mode === "candles") { st.mode = "line"; modeButton(); }
    track("chart_interact", st.symbol, { action: "compare", with: st.vs || "" });
    load({ still: true, win: big.part() });
  }
  function measure(on) { point = null; span2 = null; st.two = big.measure(on); if (!st.two) { setPrice(""); head(); } note(); cells(); big.fit(); }
  function lay() { big.more(over()); cells(); big.fit(); switches(); }
  /** The switch on the chart itself: own buys, sells and average, all at once. */
  function switches() { const b = find(".f2-mine"), on = kept.marks || kept.avg; if (b) { b.setAttribute("aria-checked", String(on)); b.hidden = !!st.vs; } }
  function options() {
    const t = trades(), n = (side) => t.filter((x) => x.side === side).length, h = held();
    const row = (what, ic, title, sub) => `<button type="button" class="f2-row" data-what="${what}" data-track="f2_${what}"><i>${icon(ic, { size: 24 })}</i><span><b>${title}</b><small>${esc(sub)}</small></span>${icon("next", { size: 20 })}</button>`;
    const flip = (what, title, sub) => `<label class="f2-flip"><span><b>${title}</b><small>${esc(sub)}</small></span><span class="switch"><input type="checkbox" role="switch" data-flip="${what}" data-track="f2_${what}"${kept[what] ? " checked" : ""}><span class="slider"></span></span></label>`;
    const tradeWords = t.length ? [n("BUY") && count(n("BUY"), "buy"), n("SELL") && count(n("SELL"), "sell")].filter(Boolean).join(", ") : "You have not traded this one";
    const sheet = openSheet({ title: "Chart options", className: "f2-sheet", html: `
      ${row("measure", "measure", "Measure", "The change between two days, in ₹ and %")}
      ${row("compare", "compare", "Compare", st.vs ? `With ${nameOf(st.vs)}` : "With the Nifty 50 or another stock, in %")}
      ${own() ? flip("marks", "My buys and sells", tradeWords) + flip("avg", "My average price", h ? `${formatPrice(h.avgCostPaise)} for ${amount(h.qty, st.symbol)}` : "You own none now") : ""}
      <h3>On the chart</h3>
      <dl>${(mouse() ? [["Point", "Read a price"], ["Scroll wheel", "Zoom in or out"], ["Drag, when zoomed", "Move"]] : [["Touch", "Read a price"], ["Two fingers", "Zoom in or out"], ["Double tap", "Zoom in, then back"], ["Drag, when zoomed", "Move"], ["Hold, when zoomed", "Read a price"]]).map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join("")}</dl>`,
      onMount(card, close) {
        card.addEventListener("change", (e) => { const k = e.target.dataset?.flip; if (k) { kept[k] = e.target.checked; keep(); if (state === "ok") lay(); } });
        card.addEventListener("click", (e) => { const w = e.target.closest("[data-what]")?.dataset.what; if (w) close(w); });
      } });
    layTo();
    sheet.closed.then((w) => { if (dead) return; if (w === "measure" && state === "ok") measure(true); if (w === "compare") compare(); });
  }
  const acts = {
    shut: () => close(),
    again: () => load(),
    options,
    unzoom: () => big.reset(),
    endvs() { st.vs = null; vsBars = null; draw({ still: true, win: big.part() }); find("[data-big]").focus({ preventScroll: true }); },
    endtwo() { measure(false); find("[data-big]").focus({ preventScroll: true }); },
    mode() {
      const win = big.part();
      st.mode = st.mode === "candles" ? "line" : "candles";
      if (st.mode === "candles") { st.vs = null; vsBars = null; }
      modeButton();
      load({ win });
    },
    mine() { kept.marks = kept.avg = !(kept.marks || kept.avg); keep(); switches(); if (state === "ok") lay(); },
    async turn() {
      if (st.turned) { st.turned = false; upright(); } else { await sideways(); if (dead) return; st.turned = true; }
      turnButton(); lie(); big.fit(); lightRange();
    },
    async range(b) {
      let r = b.dataset.range;
      if (r === "CUSTOM") { const got = await o.pickDates(); if (!got || dead) return; st.custom = got; }
      st.range = r; byDay = null; lightRange(); load();
    },
    async other() {
      const s = await pick("Show another stock", [], st.symbol);
      if (!s || s === st.symbol) return;
      big?.destroy(); st.symbol = s; st.two = false; byDay = null; if (st.vs === s) st.vs = null;
      if (st.range === "1D" && isFund(s)) st.range = "1W";
      frame(); mount(); switches(); load();
      getQuote(s).then(() => { if (!dead && st.symbol === s && state === "load") middle("load"); }).catch(() => {});
    },
    deal(b) { const s = st.symbol, side = b.dataset.side; close({ then: () => o.onDeal(s, side) }); },
  };
  root.addEventListener("click", (e) => { const b = e.target.closest("[data-do]"); if (b && root.contains(b)) acts[b.dataset.do]?.(b); });

  // ---- open and close ----
  const onKey = (e) => { if (e.key !== "Escape" || document.querySelector(".term-pop-overlay, .modal-overlay")) return; e.preventDefault(); if (st.two) acts.endtwo(); else close(); };
  const onLeave = () => close({ silent: true });
  const watch = new ResizeObserver(() => { lie(); });
  function close({ silent = false, then = null } = {}) {
    if (dead) return;
    dead = true; _open = null;
    gone();   // out of the history first, so Back leaves the page as usual afterwards
    clearTimeout(sayLater); clearInterval(poll); offQuotes?.(); watch.disconnect(); big?.destroy(); upright(); root.remove();
    document.body.classList.remove("f2-on");
    document.removeEventListener("keydown", onKey); document.removeEventListener("fullscreenchange", onScreen); window.removeEventListener("ss:navigate", onLeave);
    if (silent) return;
    if (then) then(); else o.onClose?.({ symbol: st.symbol, range: st.range, mode: st.mode, custom: st.custom });
  }
  _open = close;
  document.body.classList.add("f2-on");
  document.body.appendChild(root);
  const gone = openLayer((how) => close({ silent: how === "leave" }));
  document.addEventListener("keydown", onKey); document.addEventListener("fullscreenchange", onScreen); window.addEventListener("ss:navigate", onLeave);
  frame(); mount(); switches(); watch.observe(root);
  find("[data-big]").focus({ preventScroll: true });
  track("chart_interact", st.symbol, { action: "fullscreen" });
  const offQuotes = subscribeToQuotes(() => [st.symbol], () => {
    if (dead || state !== "ok" || isFund(st.symbol)) return;
    loadEnd();
    // Open since before 09:13 on the morning of a split: the line goes to the new size.
    const sized = historyNow(st.symbol, { ohlc: bars }).ohlc;
    if (sized !== bars) { bars = withLive(sized, st.symbol); draw({ still: true }); return; }
    const next = withLive(bars, st.symbol);
    if (next !== bars && next[next.length - 1].c !== bars[bars.length - 1].c) { bars = next; big.touch({ ...shape(), over: over() }); }
  }, 12_000);
  poll = setInterval(() => { if (state === "ok" && st.range === "1D" && marketStatus().open && !document.hidden) load({ quiet: true }); else loadEnd(); }, 60_000);
  load({ win: o.win || null });
  return close;
}

/** The Nifty 50, from our own server like every other history. Asked by its ticker: it is not in the list of stocks. */
async function niftyBars(range, custom) {
  const spec = { "1D": ["5d", "5m"], "1W": ["5d", "5m"], "1M": ["1mo", "30m"], "3M": ["3mo", "1d"], "6M": ["6mo", "1d"], YTD: ["1y", "1d"], "1Y": ["1y", "1d"], "5Y": ["5y", "1wk"], MAX: ["max", "1mo"], CUSTOM: ["1y", "1d"] }[range];
  const dates = range === "CUSTOM" && custom ? `&from=${custom.from}&to=${custom.to}` : "";
  const res = await fetch(`/api/history?symbol=${encodeURIComponent(NIFTY)}&range=${spec[0]}&interval=${spec[1]}${dates}`);
  const got = res.ok ? await res.json() : null, all = (got?.ohlc || []).filter((b) => b.c > 0), ohlc = range === "YTD" ? _sliceYtd(all) : all;
  if (range !== "1D" || !ohlc.length) return { ohlc };
  const day = time.ymd(ohlc[ohlc.length - 1].t), before = ohlc.filter((b) => time.ymd(b.t) < day);
  return { ohlc: ohlc.filter((b) => time.ymd(b.t) === day), prev: before[before.length - 1]?.c ?? null };
}
