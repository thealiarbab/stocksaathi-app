// =============================================================================
// One trade, new look: a sheet over the trade history. What the price did since,
// a small chart of the days around it, what Saathi noted, then the numbers.
// A line of the bill without a real number is left out.
// =============================================================================

import { getState } from "../../state.js";
import { getInstrument } from "../../data/universe.js";
import { getQuoteBatch } from "../../data/marketData.js";
import { computeTradeStats } from "../../data/tradeStats.js";
import { inTodaysShares, sharesSince } from "../../data/shareEvents.js";
import { formatPrice, formatPct, deltaClass } from "../../money.js";
import { biasCopy } from "../../coach/biasCopy.js";
import { icon } from "../../components/icons.js";
import { openSheet } from "../../components/pickSheet.js";
import { askSaathiText, openExplainer } from "../../components/tradeNote.js";
import { go } from "../../navigation.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";
import { pin } from "../stock/view2.js";
import { after, amountWords, clockWords, daysSince, dayWords, isFund, isNear, istDay, loadSeries, patternOf, plural, quoteOf, seriesOf, takeQuotes, tradeName, whenWords } from "./trades.js";

const DAY = 86_400_000;
const signedPct = (x) => formatPct(x, { sign: true });
const NIFTY = "NIFTYBEES";

/** How long the shares sold had been held and how many were left, from the
 *  student's own trades. null when they do not add up. */
function holdingAt(t) {
  let qty = 0;
  let from = null;
  for (const x of getState().transactions.filter((k) => k.symbol === t.symbol).sort((a, b) => a.ts - b.ts)) {
    const n = Number(inTodaysShares(x).qty);
    if (x.side === "BUY") { if (qty <= 1e-6) from = x.ts; qty += n; } else qty -= n;
    if (qty < -1e-6) return null;
    if (x.id === t.id) break;
  }
  return { left: Math.max(0, qty) / sharesSince(t.symbol, t.ts), days: from == null ? null : daysSince(from) - daysSince(t.ts) };
}

/** The days before the trade, the trade, and everything since. */
function around(t) {
  const near = isNear(t);
  const bars = seriesOf(t.symbol, near);
  const now = quoteOf(t.symbol);
  if (!bars) return null;
  const from = near ? 0 : t.ts - Math.max(14, Math.min(45, daysSince(t.ts))) * DAY;
  const own = inTodaysShares(t).pricePaise;
  const pts = [];
  let cut = -1;
  for (const b of bars) {
    if (b.t < from) continue;
    if (cut < 0 && b.t >= t.ts) { cut = pts.length; pts.push({ t: t.ts, v: own }); }
    pts.push({ t: b.t, v: b.c });
  }
  if (cut < 0) { cut = pts.length; pts.push({ t: t.ts, v: own }); }
  if (now != null) pts.push({ t: Date.now(), v: now });
  return pts.length > 2 ? { pts, cut, near, own } : null;
}

function drawChart(box, t, out) {
  const s = around(t);
  if (!s) return false;
  const a = after(t);
  const { pts, cut } = s;
  const W = Math.max(200, box.clientWidth);
  const H = 132;
  const pad = 8;
  const lo = Math.min(...pts.map((p) => p.v));
  const hi = Math.max(...pts.map((p) => p.v));
  const gap = (hi - lo) * 0.08 || hi * 0.01;
  const last = pts.length - 1;
  const X = (i) => pad + (i / last) * (W - 2 * pad);
  const Y = (v) => H - 6 - ((v - lo + gap) / (hi - lo + 2 * gap)) * (H - 12);
  const path = (i, j) => pts.slice(i, j + 1).map((p, k) => `${k ? "L" : "M"}${X(i + k).toFixed(1)} ${Y(p.v).toFixed(1)}`).join("");
  const others = getState().transactions
    .filter((x) => x.symbol === t.symbol && x.id !== t.id && x.ts >= pts[0].t)
    .map((x) => ({ x, i: pts.findIndex((p) => p.t >= x.ts), v: inTodaysShares(x).pricePaise }))
    .filter((o) => o.i > 0);
  box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
    <line class="own" x1="${pad}" x2="${W - pad}" y1="${Y(s.own)}" y2="${Y(s.own)}"/>
    <path class="before" d="${path(0, cut)}"/><path class="since ${a?.tone || "flat"}" d="${path(cut, last)}"/>
    ${others.map((o) => `<circle class="other ${o.x.side === "BUY" ? "up" : "down"}" cx="${X(o.i)}" cy="${Math.max(4, Math.min(H - 4, Y(o.v)))}" r="3.5"/>`).join("")}
    <circle class="mine" cx="${X(cut)}" cy="${Y(s.own)}" r="6"/>
    <g hidden><line class="cross" y1="0" y2="${H}"/><circle class="at" r="4.5"/></g></svg>`;
  const g = box.querySelector("g");
  const read = (i) => {
    if (i == null) {
      g.setAttribute("hidden", "");
      out.innerHTML = `<i class="t2-dot"></i> <span class="muted">Where you ${t.side === "BUY" ? "bought" : "sold"}. The dashed line is your price.${others.length ? " Small dots: your other trades." : ""}</span>`;
      return;
    }
    const p = pts[i];
    g.removeAttribute("hidden");
    g.firstElementChild.setAttribute("x1", X(i));
    g.firstElementChild.setAttribute("x2", X(i));
    g.lastElementChild.setAttribute("cx", X(i));
    g.lastElementChild.setAttribute("cy", Y(p.v));
    out.innerHTML = i === cut ? `<b>Your price</b> ${formatPrice(Math.round(p.v))}, ${dayWords(p.t)}`
      : `<b>${i === last ? "Now" : dayWords(p.t)}${s.near && i !== last ? `, ${clockWords(p.t)}` : ""}</b> ${formatPrice(Math.round(p.v))} <span class="muted">${signedPct((p.v - s.own) / s.own)} from your price</span>`;
  };
  const show = (e) => {
    const r = box.getBoundingClientRect();
    read(Math.max(0, Math.min(last, Math.round(((e.clientX - r.left - pad) / (W - 2 * pad)) * last))));
  };
  box.onpointerdown = (e) => { show(e); try { box.setPointerCapture(e.pointerId); } catch { /* a made-up tap */ } };
  box.onpointermove = (e) => { if (e.buttons || e.pointerType === "mouse") show(e); };
  box.onpointerup = box.onpointercancel = box.onpointerleave = () => read(null);
  read(null);
  return dayWords(pts[0].t);
}

const bill = (rows) => `<dl class="t2-bill">${rows.filter(Boolean).map(([k, v, cls]) => `<div><dt>${escapeHtml(k)}</dt><dd class="u-num ${cls || ""}">${escapeHtml(v)}</dd></div>`).join("")}</dl>`;

function bodyHtml(t) {
  const buy = t.side === "BUY";
  const fund = isFund(t.symbol);
  const a = after(t);
  const name = tradeName(t.symbol);
  const sale = buy ? null : computeTradeStats(getState().transactions).sells.find((x) => x.id === t.id);
  const held = holdingAt(t);
  const note = patternOf(t);
  const words = note && biasCopy(note, { name });
  const others = getState().transactions.filter((x) => x.symbol === t.symbol).length - 1;
  const own = Math.abs(sharesSince(t.symbol, t.ts) - 1) < 1e-9;
  const bar = own && !fund ? (seriesOf(t.symbol, false) || []).find((b) => istDay(b.t) === istDay(t.ts) && b.l > 0) : null;
  const nb = quoteOf(NIFTY);
  const year = seriesOf(NIFTY, false);
  const follows = /nifty 50\b/i.test(getInstrument(t.symbol)?.name || "");
  const start = !follows && nb && year && daysSince(t.ts) >= 1 ? year.find((b) => istDay(b.t) >= istDay(t.ts)) : null;
  const nifty = start ? (nb - start.c) / start.c : null;
  const say = !a ? "" : a.way === 0 ? `Now ${formatPrice(a.now)}.`
    : `Now ${formatPrice(a.now)}. ${buy ? `${formatPrice(a.diff, { sign: true })} on the ${amountWords(t.qty, t.symbol)} you bought.` : a.diff > 0 ? `Kept, they would be worth ${formatPrice(a.diff)} more.` : `You got ${formatPrice(-a.diff)} more than they are worth now.`}`;
  return `
    <div class="t2-hero">${pin(getInstrument(t.symbol) || { name: t.symbol }, t.symbol, { eager: true })}
      <div><p>Since you ${buy ? "bought" : "sold"} ${a ? a.ago : dayWords(t.ts)}</p><p class="t2-big u-num ${a?.tone || "flat"}">${a ? a.what : "Waiting for a price"}</p></div></div>
    ${a ? `<p class="t2-now u-num">${a.way ? `<span class="t2-pill ${a.tone}">${a.way > 0 ? "Went your way" : "Went against you"}</span> ` : ""}${say}</p>` : ""}
    <div data-keep class="t2-chartbox" hidden><p class="t2-read u-num"></p><div class="t2-chart" role="img" aria-label="${escapeAttr(`Price of ${name} before and after this trade`)}"></div><div class="t2-ends"><span></span><span>Now</span></div></div>
    ${words ? `<button type="button" class="t2-saathi" data-learn data-track="t2_learn"><span><b>${icon("saathi", { size: 16 })}Saathi</b>${escapeHtml(words.note)}<em>${escapeHtml(words.learn)}</em></span>${icon("next", { size: 20 })}</button>` : ""}
    ${a ? `<h3>What came after</h3>${bill([
      [fund ? "NAV now" : "Price now", formatPrice(a.now)],
      [`${name} since`, a.way ? signedPct(a.move) : "About the same", buy && a.way ? deltaClass(a.move) : ""],
      nifty != null && ["Nifty 50 ETF, same days", signedPct(nifty), buy ? deltaClass(nifty) : ""],
    ])}` : ""}
    <h3>The trade</h3>${bill([
      ["When", whenWords(t.ts)],
      [buy ? "You bought" : "You sold", `${amountWords(t.qty, t.symbol)} at ${formatPrice(t.pricePaise)}`],
      [buy ? "Paid" : "Back to cash", formatPrice(t.valuePaise)],
      sale && ["Average cost", formatPrice(sale.avgCostPaise)],
      sale && [sale.plPaise < 0 ? "Loss booked" : "Profit booked", formatPrice(sale.plPaise, { sign: true }) + (sale.avgCostPaise > 0 ? ` (${signedPct((t.pricePaise - sale.avgCostPaise) / sale.avgCostPaise)})` : ""), deltaClass(sale.plPaise)],
      sale && held?.days != null && ["Held for", held.days < 1 ? "Less than a day" : plural(held.days, "day")],
      held && ["Held after it", held.left > 1e-6 ? amountWords(Number(held.left.toFixed(4)), t.symbol) : "None"],
      bar && ["Low and high that day", `${formatPrice(Math.round(bar.l))} to ${formatPrice(Math.round(bar.h))}`],
    ])}
    ${others > 0 ? `<button type="button" class="t2-others" data-others><span><b>Your ${others === 1 ? "other trade" : `${others} other trades`} in it</b><span>Show every trade in ${escapeHtml(name)}</span></span>${icon("next", { size: 20 })}</button>` : ""}
    <div class="t2-foot"><button type="button" class="u-pb line" data-open data-track="t2_open">${fund ? "Open fund" : "Open stock"}</button><button type="button" class="u-pb ask" data-ask data-track="t2_ask">${icon("saathi", { size: 20 })}Ask Saathi</button></div>`;
}

let open = null;

export function openTradeSheet(t, { showAll } = {}) {
  if (open) return;
  const buy = t.side === "BUY";
  const name = tradeName(t.symbol);
  const sheet = openSheet({
    title: `${buy ? "Bought" : "Sold"} ${name}`, className: "t2-sheet", html: `<div class="t2-in-sheet">${bodyHtml(t)}</div>`,
  });
  open = sheet;
  const root = sheet.card.querySelector(".t2-in-sheet");
  const fill = () => {
    // Prices or the Nifty line came in: the numbers are drawn again, the chart
    // box (with a finger on it, perhaps) is taken over as it is.
    const kept = root.querySelector(".t2-chartbox");
    const box = document.createElement("div");
    box.innerHTML = bodyHtml(t);
    box.querySelector(".t2-chartbox").replaceWith(kept);
    root.replaceChildren(...box.childNodes);
  };
  const chart = () => {
    const box = root.querySelector(".t2-chartbox");
    if (!around(t)) return;
    box.hidden = false;
    const from = drawChart(box.querySelector(".t2-chart"), t, box.querySelector(".t2-read"));
    if (from) box.querySelector(".t2-ends span").textContent = from;
  };
  chart();
  Promise.all([
    loadSeries(t.symbol, isNear(t)),
    isFund(t.symbol) ? null : loadSeries(t.symbol, false),
    loadSeries(NIFTY, false),
    quoteOf(NIFTY) == null || quoteOf(t.symbol) == null ? getQuoteBatch([NIFTY, t.symbol]).then(takeQuotes).catch(() => {}) : null,
  ]).then(() => { if (open === sheet) { fill(); chart(); } }).catch(() => {});

  root.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.matches("[data-learn]")) { openExplainer(patternOf(t), { name, hi: false }); return; }
    sheet.close();
    if (b.matches("[data-open]")) go(`/stocks/${encodeURIComponent(t.symbol)}`);
    else if (b.matches("[data-others]")) showAll?.();
    else if (b.matches("[data-ask]")) {
      askSaathiText(`I ${buy ? "bought" : "sold"} ${amountWords(t.qty, t.symbol)} of ${name} at ${formatPrice(t.pricePaise)} on ${dayWords(t.ts)}. Can you go through this trade with me?`);
    }
  });
  const leave = () => sheet.close();
  window.addEventListener("ss:navigate", leave, { once: true });
  sheet.closed.then(() => { open = null; window.removeEventListener("ss:navigate", leave); });
}
