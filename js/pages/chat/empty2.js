// Saathi's empty page in the new look (the owner's pick of 24 December 2026,
// drawn in the Android app).
//
//   A student who owns something: the day as one big card, and two short
//   questions as tiles. In the pop-up on a stock page the card shows that stock.
//   A student who owns nothing, or is signed out: four posters (./posters2.js).
//
// Every number comes from real prices: the day from data/portfolioDay.js, the
// same as Home, a single stock from its own history. With no real price the
// page shows the posters, never ₹0.00.
//
// ../chat.js calls emptyHtml2() while it draws and mountEmpty2() right after.
// Prices that come in later change the card in place; it is never built again.
import { getState, getReservedCashPaise, subscribe } from "../../state.js";
import { getInstrument, ensureUniverseLoaded } from "../../data/universe.js";
import { getHistory, getMfHistory, getQuoteBatch, getCachedQuotes, historyNow, subscribeToQuotes } from "../../data/marketData.js";
import { endTurn, endCame, endRange, newestDay, seenOf } from "../../data/dayEnd.js";
import { pfDay, loadPfDay, pfDayWindow, dayMove, loadFundMoves, heldNow } from "../../data/portfolioDay.js";
import { quoteNow, splitToday } from "../../data/splitDay.js";
import { navToPaise } from "../../data/valuation.js";
import { listPendingOrders } from "../../features/limitOrders.js";
import { loadSearchSnapshot, searchSnapshotAsOf } from "../../features/stockSearch.js";
import { reportedMove, latestSession } from "../../data/news.js";
import { formatPrice, formatPct } from "../../money.js";
import { digits, rollDigits } from "../../components/figures.js";
import { icon } from "../../components/icons.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";
import { pin, shortName } from "../stock/view2.js";
import { postersHtml2, mountPosters2, setKite2 } from "./posters2.js";

const lines = new Map();   // "HDFCBANK|1D" -> [{ t, v }], the real prices of one stock or fund
const lineSeen = new Map();   // when a line was asked for, and its last minute (dayEnd.js)
let orders = null;         // waiting orders, null until they are read
let tried = false;         // the first loading is over
let reported = null;       // the held share whose move today the papers wrote about

const istDay = (ms) => new Date(ms + 19_800_000).toISOString().slice(0, 10);
const clock = (ms) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
const dayYear = (ms) => new Date(ms).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const pct = (n) => formatPct(n, { sign: true });
/** The name to say in a question: the company, or the ticker when the name is long. */
const spare = (inst, sym) => { const n = shortName(inst, sym); return n.length > 14 && sym.length < n.length && !sym.startsWith("MF_") ? sym : n; };
const real = (q) => (q && q.source !== "synthetic" && q.pricePaise > 0 ? q : null);
const quoteOf = (sym) => real(getCachedQuotes([sym])[sym]) || real(quoteNow(sym, pfDay.quotes[sym]));
/** A line kept since before a split, in the size of the price beside it. */
const lineOf = (sym, range) => {
  const pts = lines.get(`${sym}|${range}`);
  if (!pts || !splitToday(sym)) return pts;
  return historyNow(sym, { ohlc: pts.map((p) => ({ t: p.t, c: p.v })) }).ohlc.map((k) => ({ t: k.t, v: k.c }));
};

/** Sixty points are enough for a drawing one hand wide. The last one stays. */
function thin(pts, n = 60) {
  return pts.length <= n ? pts : Array.from({ length: n }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (n - 1))]);
}

async function loadLine(sym, range) {
  const key = `${sym}|${range}`;
  const seen = lineSeen.get(key), late = range === "1D" && lines.has(key) && endTurn(`line|${sym}`, seen);
  if (lines.has(key) && !late) return;
  try {
    if (late) {
      const h = await getHistory(sym, endRange(), "5m", { dayEnd: true });
      if (!endCame(h, seen)) return;
      lines.set(key, newestDay(h.ohlc).filter((k) => k.c > 0).map((k) => ({ t: k.t, v: k.c })));
      lineSeen.set(key, seenOf(h));
      return true;
    }
    const h = sym.startsWith("MF_") ? await getMfHistory(sym, "1Y") : await getHistory(sym, range === "1D" ? "1d" : "1y", range === "1D" ? "5m" : "1d");
    if (h?.source !== "synthetic" && h?.ohlc?.length > 1) lines.set(key, h.ohlc.filter((k) => k.c > 0).map((k) => ({ t: k.t, v: k.c })));
    lineSeen.set(key, seenOf(h));
  } catch { /* no prices: the page shows something else */ }
}

const isFund = (sym) => sym.startsWith("MF_") || getInstrument(sym)?.kind === "MF";
/** The stock the pop-up was opened on, or "". */
function stockHere() {
  const m = /^\/stocks?\/([^/?#]+)/.exec(location.pathname);
  const sym = m ? decodeURIComponent(m[1]).toUpperCase() : "";
  return sym && getInstrument(sym) ? sym : "";
}

/** One stock or fund as a card: its price and its move. null without a real price. */
function oneFacts(sym, range, ask) {
  const inst = getInstrument(sym), q = quoteOf(sym), pts = lineOf(sym, range);
  const price = q?.pricePaise || (isFund(sym) && navToPaise(inst?.nav)) || pts?.[pts.length - 1].v;
  if (!price) return null;
  const s = pts ? thin(pts) : null;
  const move = range === "1D" ? (Number.isFinite(q?.changePct) ? q.changePct : null) : s ? (price - s[0].v) / s[0].v : null;
  // Within the day the move counts from the close before, like everywhere else on the site.
  const from = range === "1D" ? (move == null ? null : price / (1 + move)) : s?.[0].v;
  return {
    sym, title: shortName(inst, sym), big: formatPrice(price), side: move == null ? "" : pct(move) + (range === "1D" ? "" : " in a year"), tone: move || 0, pts: s, ask,
    read: (p) => ({ big: formatPrice(p.v), side: from ? pct((p.v - from) / from) : "", when: range === "1D" ? `At ${clock(p.t)}` : dayYear(p.t) }),
  };
}

/** What the big card shows. null: posters. { wait }: the prices are still on their way. */
function heroFacts(embedded) {
  const here = embedded ? stockHere() : "";
  if (here) {
    const f = oneFacts(here, "1Y", `How has ${here.startsWith("MF_") ? shortName(getInstrument(here), here) : here} moved in a year?`);
    return f || (tried ? null : { wait: true });
  }
  const state = getState();
  const held = heldNow(state);
  if (!held.length) return null;
  const m = held.every((h) => h.priceReady) ? dayMove(state, held) : null, day = m?.paise;
  if (day) {
    const worth = held.reduce((n, h) => n + h.value, 0);
    const win = pfDayWindow(state, held, worth + state.portfolio.cashPaise + getReservedCashPaise(state), true);
    if (!win && !tried) return { wait: true };
    if (win && win.pts.length > 7) {
      const today = istDay(win.toMs) === istDay(Date.now()), base = m.basePaise, start = win.pts[0].v;
      const pts = thin(win.pts).map((p) => ({ t: p.t, v: p.v - start }));
      pts[pts.length - 1].v = day;
      return {
        title: `Your ${m.funds === "out" ? "shares" : "holdings"}${today ? " today" : ", last session"}`, big: formatPrice(day, { sign: true }), side: base > 0 ? pct(day / base) : "", tone: day, pts,
        read: (p) => ({ big: formatPrice(p.v, { sign: true }), side: base > 0 ? pct(p.v / base) : "", when: `At ${clock(p.t)}` }),
        ask: today ? `Why is my portfolio ${day > 0 ? "up" : "down"} today?` : "What moved my portfolio in the last session?",
      };
    }
  }
  if (!tried) return { wait: true };
  const top = held.find((h) => h.priceReady);
  return top ? oneFacts(top.sym, isFund(top.sym) ? "1Y" : "1D", `How is my ${spare(top.inst, top.sym)} doing?`) : null;
}

/** The line as a solid shape: x from 0 to 100, y 0 at the top and 100 where the solid part under it begins. */
function landOf(pts) {
  const v = pts?.length > 1 ? pts.map((p) => p.v) : [0, 0], n = v.length, lo = Math.min(...v), hi = Math.max(...v);
  const at = v.map((x, i) => [(i * 100) / (n - 1), hi === lo ? 60 : 8 + (1 - (x - lo) / (hi - lo)) * 84]);
  const line = at.map(([a, b], i) => (i ? "L" : "M") + a.toFixed(2) + " " + b.toFixed(2)).join("") + `L140 ${at[n - 1][1].toFixed(2)}`;
  return { at, line, area: line + "V102H0Z" };
}
const toneOf = (n) => (n > 0 ? "up" : n < 0 ? "down" : "flat");
const spoken = (f) => [f.ask, f.title, f.big, f.side].filter(Boolean).join(". ");

function heroHtml(f) {
  if (f.wait) return `<div class="k2-hero w-flat wait" aria-busy="true"><span class="k2-top"><i></i><i></i><i></i></span></div>`;
  const l = landOf(f.pts);
  return `<button type="button" class="k2-hero w-${toneOf(f.tone)}" data-hero data-track="k2_day_card" aria-label="${escapeAttr(spoken(f))}">
      <span class="k2-top"><span class="k2-name">${f.sym ? pin(getInstrument(f.sym), f.sym, { eager: true }) : ""}<span data-hname>${escapeHtml(f.title)}</span></span><b class="k2-big" data-hbig>${digits(f.big)}</b><span class="k2-side" data-hside>${escapeHtml(f.side)}</span></span>
      <span class="k2-land" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path class="area" d="${l.area}"/></svg><svg class="under" viewBox="0 0 100 100" preserveAspectRatio="none"><path class="line" d="${l.line}"/></svg><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path class="line" d="${l.line}"/></svg><i class="cut"></i><i class="dot"></i></span>
      <span class="k2-ask"><span data-hq>${escapeHtml(f.ask)}</span><span class="k2-go" aria-hidden="true">${icon("send", { size: 22 })}</span></span></button>`;
}

const topMove = (held) => held.filter((h) => !h.fund && h.priceReady && h.dayChange != null).sort((a, b) => Math.abs(b.dayChange) - Math.abs(a.dayChange))[0];

/** Two short questions that are not the card's own. */
function tiles(ask) {
  const out = [], held = heldNow(getState());
  const near = (orders || []).filter((o) => o.order_type === "LIMIT" && Number(o.limit_price_paise) > 0 && quoteOf(o.symbol))
    .map((o) => ({ o, far: Math.abs(o.limit_price_paise / quoteOf(o.symbol).pricePaise - 1) })).sort((a, b) => a.far - b.far)[0];
  if (near) out.push({ q: `How far is ${spare(getInstrument(near.o.symbol), near.o.symbol)} from ${formatPrice(near.o.limit_price_paise)}?`, sym: near.o.symbol });
  const move = topMove(held);
  if (move && !near) {
    const name = spare(move.inst, move.sym);
    out.push({ sym: move.sym, q: Math.abs(move.dayChange) >= 0.02 && reported === move.sym ? `Why is ${name} ${move.dayChange > 0 ? "up" : "down"} ${formatPct(Math.abs(move.dayChange))}?` : `How is my ${name} doing?` });
  }
  out.push({ q: "What is a market order?", icon: "bag", look: "mari" }, { q: "How does compounding work?", icon: "sprout", look: "sky" });
  return out.filter((t) => t.q !== ask).slice(0, 2);
}
const tilesHtml = (ask) => `<div class="k2-tiles">${tiles(ask).map((t) => `<button type="button" class="k2-tile" data-ask="${escapeAttr(t.q)}" data-track="k2_tile">${t.sym ? pin(getInstrument(t.sym), t.sym, { eager: true }) : `<i class="${t.look}" aria-hidden="true">${icon(t.icon, { size: 22 })}</i>`}<b>${escapeHtml(t.q)}</b></button>`).join("")}</div>`;

function insideHtml(embedded) {
  const f = heroFacts(embedded);
  return f ? heroHtml(f) + (f.wait ? "" : tilesHtml(f.ask)) : postersHtml2();
}

/** The whole empty page. */
export function emptyHtml2(embedded) {
  return `<div class="cc-empty k2">
      <h2 class="cc-empty-title">What do you want to understand today?</h2>
      <div class="k2-in">${insideHtml(embedded)}</div>
      <p class="k2-note">Saathi is an AI and can make mistakes. Practice only, not investment advice.</p>
    </div>`;
}

/** Brings the page to life. `ask(question)` sends one. */
export function mountEmpty2(main, { ask, embedded }) {
  const root = main.querySelector(".k2");
  const box = root?.querySelector(".k2-in");
  if (!box || box.dataset.on) return;
  box.dataset.on = "1";
  const here = () => box.isConnected;
  let f = null, l = null, reading = false;

  const fit = (el, text) => el.style.setProperty("--n", text.length);
  function drawDot(el, i, width) {
    const [a, b] = l.at[i], dot = el.querySelector(".dot");
    dot.style.top = b.toFixed(2) + "%";
    dot.style.left = width == null ? "" : `${(a * width) / 100}px`;
  }
  function patch() {
    const el = box.querySelector("[data-hero]");
    if (!el || reading) return;
    const now = heroFacts(embedded);
    // Another kind of card (the first price of a new account, the last share sold) is drawn afresh.
    if (!now || now.wait || (now.sym || "") !== (f?.sym || "") || !!now.pts !== !!f?.pts) return refill();
    f = now; l = landOf(f.pts);
    const big = el.querySelector("[data-hbig]"), was = big.textContent;
    if (was !== f.big) { big.innerHTML = digits(f.big); fit(big, f.big); rollDigits(big, was); }
    for (const [at, text] of [["hname", f.title], ["hside", f.side], ["hq", f.ask]]) { const n = el.querySelector(`[data-${at}]`); if (n.textContent !== text) n.textContent = text; }
    for (const w of ["up", "down", "flat"]) el.classList.toggle("w-" + w, toneOf(f.tone) === w);
    el.querySelector(".area").setAttribute("d", l.area);
    el.querySelectorAll(".line").forEach((p) => p.setAttribute("d", l.line));
    drawDot(el, l.at.length - 1);
    el.setAttribute("aria-label", spoken(f));
  }
  function refill() {
    if (!here()) return;
    box.innerHTML = insideHtml(embedded);
    wire();
  }

  /** A finger that slides along the line reads the day at that minute. Letting go brings the present back; only a tap asks. */
  function touch(el) {
    const land = el.querySelector(".k2-land");
    let id = null, x0 = 0, y0 = 0, read = false;
    const show = (x) => {
      const r = land.firstElementChild.getBoundingClientRect(), n = l.at.length - 1;
      const i = Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * n);
      const v = i === n ? { big: f.big, side: f.side, when: f.title } : f.read(f.pts[i]);
      drawDot(el, i, r.width);
      const big = el.querySelector("[data-hbig]");
      fit(big, v.big); big.innerHTML = digits(v.big);
      el.querySelector("[data-hside]").textContent = v.side;
      el.querySelector("[data-hname]").textContent = v.when;
    };
    const stop = () => {
      id = null;
      if (!reading) return;
      reading = false; read = true;
      setTimeout(() => { read = false; }, 0);
      el.classList.remove("reading");
      patch();
    };
    el.addEventListener("pointerdown", (e) => { id = e.pointerId; x0 = e.clientX; y0 = e.clientY; });
    el.addEventListener("pointermove", (e) => {
      if (e.pointerId !== id || !f.pts) return;
      if (!reading) {
        if (Math.abs(e.clientX - x0) < 8 || Math.abs(e.clientY - y0) > Math.abs(e.clientX - x0)) return;
        reading = true;
        el.classList.add("reading");
        el.setPointerCapture(id);
      }
      show(e.clientX);
    });
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointercancel", stop);
    el.addEventListener("click", () => { if (!read) ask(f.ask); });
  }

  function wire() {
    const el = box.querySelector("[data-hero]");
    if (el) {
      f = heroFacts(embedded);
      l = landOf(f.pts);
      el.classList.toggle("no-line", !f.pts);
      fit(el.querySelector("[data-hbig]"), f.big);
      drawDot(el, l.at.length - 1);
      touch(el);
    }
    box.querySelectorAll(".k2-tile").forEach((t) => t.addEventListener("click", () => ask(t.dataset.ask)));
    if (box.querySelector(".k2-posters")) { mountPosters2(box, ask); kite(); }
  }

  /** The kite asks why a large company rose, when the papers say why; else for a price. */
  async function kite() {
    let sym = "TCS", q = "What's TCS at?";
    try {
      const snap = await loadSearchSnapshot(), asOf = searchSnapshotAsOf();
      // More than 25% in a day at this size is nearly always a split in the raw close.
      const rose = [...snap].filter(([, o]) => o.mc > 0 && typeof o.d === "number" && Math.abs(o.d) <= 25).sort((a, b) => b[1].mc - a[1].mc).slice(0, 100)
        .filter(([, o]) => o.d > 2).sort((a, b) => b[1].d - a[1].d).slice(0, 5);
      const why = asOf && rose.length ? await reportedMove(rose.map(([s]) => s), asOf) : null;
      if (why) {
        sym = why;
        const name = spare(getInstrument(why), why), move = snap.get(why).d.toFixed(2);
        q = asOf === istDay(Date.now()) ? `Why is ${name} up ${move}%?` : `Why did ${name} rise ${move}% on ${new Date(asOf + "T12:00:00+05:30").toLocaleDateString("en-IN", { weekday: "long" })}?`;
      }
    } catch { /* the question about TCS stands */ }
    await loadLine(sym, "1D");
    if (here()) setKite2(box, { q, values: lines.get(`${sym}|1D`)?.map((p) => p.v) });
  }

  async function load() {
    await ensureUniverseLoaded?.();
    const state = getState(), sym = embedded ? stockHere() : "", held = Object.keys(state.holdings || {}).filter((s) => Number(state.holdings[s].qty) > 0);
    if (sym) await Promise.all([loadLine(sym, "1Y"), getQuoteBatch([sym, ...held]).catch(() => {})]);
    if (held.length) {
      if (!sym) loadFundMoves(state, () => { if (tried && here() && box.querySelector("[data-hero]")) patch(); }).catch(() => {});
      const jobs = [getQuoteBatch(held).catch(() => {}), listPendingOrders().then((o) => { orders = o; }).catch(() => {})];
      if (!sym) jobs.push(loadPfDay(state, () => {}));
      await Promise.all(jobs);
      const far = (orders || []).map((o) => o.symbol).filter((s) => !quoteOf(s));
      if (far.length) await getQuoteBatch(far).catch(() => {});
      const top = heldNow(getState()).find((h) => h.priceReady);
      if (!sym && top) await loadLine(top.sym, isFund(top.sym) ? "1Y" : "1D");
    }
    tried = true;
    if (!here()) return;
    if (box.querySelector("[data-hero]")) { patch(); freshTiles(); } else if (held.length || sym) refill();
    // "Why is it up?" only once a report about the move is found.
    const big = topMove(heldNow(getState()));
    if (big && Math.abs(big.dayChange) >= 0.02 && reported !== big.sym) {
      reported = await reportedMove([big.sym], latestSession());
      if (reported && here()) freshTiles();
    }
  }
  function freshTiles() {
    const old = box.querySelector(".k2-tiles");
    if (!old || !f) return;
    const next = tiles(f.ask).map((t) => t.q).join();
    if ([...old.children].map((t) => t.dataset.ask).join() === next) return;
    old.outerHTML = tilesHtml(f.ask);
    box.querySelectorAll(".k2-tile").forEach((t) => t.addEventListener("click", () => ask(t.dataset.ask)));
  }

  wire();
  load().catch((e) => { tried = true; console.warn("[saathi] start page:", e); refill(); });

  // While the market is open: new prices in place. The day's line is asked for again at most every two minutes.
  const offQuotes = subscribeToQuotes(() => (here() ? Object.keys(getState().holdings || {}) : []), () => {
    if (!here()) return done();
    patch();
    if (!embedded) loadPfDay(getState(), patch).then(() => {
      const top = heldNow(getState()).find((h) => h.priceReady);
      return top && lines.has(`${top.sym}|1D`) ? loadLine(top.sym, "1D") : false;   // the last minutes, after the close
    }).then((more) => { if (more && here()) patch(); }).catch(() => {});
  }, 15_000);
  let own = Object.keys(getState().holdings || {}).join();
  const offState = subscribe(() => {
    if (!here()) return done();
    const now = Object.keys(getState().holdings || {}).join();
    if (now === own) return patch();
    own = now;
    load();
  });
  const move = () => setTimeout(() => {
    if (!here()) return done();
    if (embedded) load();
  }, 0);
  window.addEventListener("ss:navigate", move);
  function done() { offQuotes?.(); offState?.(); window.removeEventListener("ss:navigate", move); }
}
