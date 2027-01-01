// The stock page in the new look (css/ui.css, on only under <html data-ui="2">).
//
// This file only draws. The numbers, the chart drawing, the listeners and the
// order code stay in ../stockDetail.js and ./orderFlow.js, which hand this
// file one object (c) and get the page HTML back. The page still redraws
// through morphHtml on every price poll, so everything a tap changes is read
// from c.ui here: the open order sheet (c.ui.sheet), the side, the busy label.
//
// Names the listeners in stockDetail.js look for, kept from the old template:
//   .tf-btn[data-tf]  .chart-mode-btn[data-mode]  #chart-fs-btn  #chart-fs-close
//   #zoom-reset-btn  #price-refresh-btn  .watch-btn  [data-side]  [data-otype]
//   #limit-price-input  #qty-container  #os-total  #os-hold  #place-trade-btn
//   .trade-box  #stock-chart-host
// New in this look: [data-open-side] (the Sell / Buy bar), [data-sheet-close],
//   [data-s2-back], [data-sell-why], [data-s2-saathi] (the Ask Saathi row).
import { digits } from "../../components/figures.js";
import { icon } from "../../components/icons.js";
import { formatPrice, formatPct, deltaClass, formatQty } from "../../money.js";
import { escapeHtml, escapeAttr } from "./html.js";
import { valueHolding } from "../../data/valuation.js";
import { PRICE_ON_ITS_WAY } from "../../data/splitDay.js";
import { comingWords } from "../../data/dividends.js";
import { logoSrc, logoShown } from "../../features/logos.js";
import { fundRowLine, fundRowName } from "../../data/funds.js";

// One of six pin colours per stock, always the same one for the same stock.
export function pinClass(symbol) {
  let h = 0;
  for (const ch of String(symbol || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return "k" + ((h % 6) + 1);
}

// Two or three letters for the pin: the stock's own short mark, else its symbol.
export function pinText(inst, symbol) {
  if (inst?.kind === "MF") {
    const words = String(inst.amc || inst.name || "MF").replace(/[^A-Za-z ]/g, " ").trim().split(/\s+/);
    return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
  }
  return String(inst?.logo || symbol || "").replace(/[^A-Za-z0-9&]/g, "").slice(0, 3).toUpperCase();
}

// The pin: the letters, and over them the company's own logo, or the fund
// house's for a fund or an ETF (../../features/logos.js). o.logo false:
// letters only, for a row that is still waiting far off screen. o.eager: on
// the first screen, so do not wait for it to scroll into view.
export function pin(inst, symbol, o = {}) {
  const src = o.logo === false ? "" : logoSrc(symbol, inst);
  const img = src
    ? `<img class="u-logo" src="${escapeAttr(src)}" alt="" width="40" height="40" decoding="async"${o.eager ? "" : ` loading="lazy"`} data-logo="${escapeAttr(symbol)}">`
    : "";
  return `<span class="u-pin ${pinClass(symbol)}${src && logoShown(symbol) ? " has-logo" : ""}" aria-hidden="true">${escapeHtml(pinText(inst, symbol))}${img}</span>`;
}

// "Reliance Industries Limited" -> "Reliance Industries", for a title with little room.
export function shortName(inst, symbol) {
  return String(inst?.name || symbol || "").replace(/\s+(Limited|Ltd\.?)$/i, "");
}

const exchangeOf = (inst) => (inst.exchange === "BSE" ? "BSE" : inst.exchange === "NSE_SME" ? "NSE SME" : "NSE");

function count(n) {
  if (!(n > 0)) return "";
  if (n >= 1e7) return (n / 1e7).toFixed(2) + " crore";
  if (n >= 1e5) return (n / 1e5).toFixed(2) + " lakh";
  return Math.round(n).toLocaleString("en-IN");
}

const cell = (label, value, cls = "") => `<div><div class="l">${label}</div><div class="v u-num${cls ? " " + cls : ""}">${value}</div></div>`;

function clock(ts) {
  try {
    return new Date(ts).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
  } catch { return ""; }
}

// The line under the price: when the price is from, and Refresh while the
// market is open (a button that cannot change anything is not drawn).
export function freshLine(c) {
  const q = c.quote;
  if (c.inst.kind === "MF" || !q?.ts) return "";
  // Closed: the change line already carries "Market closed" (priceBlock).
  if (!c.ms.open) return c.refresh.note ? `<div class="s2-fresh"><span class="s2-fresh-note" role="status">${escapeHtml(c.refresh.note)}</span></div>` : "";
  const behind = q.source === "yahoo" ? ", can be 15 minutes behind" : "";
  return `<div class="s2-fresh">
      <span>Price at ${escapeHtml(clock(q.ts))}${c.moveDay ? ` on ${escapeHtml(c.moveDay)}` : ""}${q.stale || c.moveDay ? ", delayed" : behind}</span>
      <button type="button" class="u-tap s2-refresh" id="price-refresh-btn" aria-label="Get the latest price" data-track="s2_refresh"${c.refresh.busy ? " disabled data-busy" : ""}>${icon("refresh", { size: 20 })}</button>
      ${c.refresh.note ? `<span class="s2-fresh-note" role="status">${escapeHtml(c.refresh.note)}</span>` : ""}
    </div>`;
}

export function priceBlock(c) {
  if (c.noPrice) return `<div class="s2-price none"><div class="big">Price not available</div><div class="chg">No real price could be loaded for this stock. It cannot be ordered until one arrives.</div></div>`;
  if (c.priceLoading) {
    return `<div class="s2-price"><div class="skeleton s2-sk-price" aria-label="Loading price"></div><div class="skeleton s2-sk-chg" aria-label="Loading change"></div></div>`;
  }
  const { inst } = c;
  let chg = "";
  if (inst.kind === "MF") {
    if (c.mfChange != null) chg = `<div class="chg ${deltaClass(c.mfChange)} u-num">${formatPrice(c.mfDelta, { sign: true })} (${formatPct(c.mfChange, { sign: true })}) ${c.navMoveDay ? `on ${escapeHtml(c.navMoveDay)}` : "since the previous NAV"}</div>`;
    chg += `<div class="s2-fresh"><span>${escapeHtml(c.fundShut || `NAV for ${c.navDate}. Funds are priced once a day, after it ends.`)}</span></div>`;
  } else {
    // Closed: the change is the last session's, and the order sheet says when it opens.
    const shut = !c.ms.open && !!c.quote?.ts;
    chg = `<div class="s2-chgrow"><div class="chg ${deltaClass(c.change)} u-num">${formatPrice(c.dayChangeVal, { sign: true })} (${formatPct(c.change, { sign: true })}) <span class="s2-when">${c.moveDay ? `on ${escapeHtml(c.moveDay)}` : shut ? "last session" : "today"}</span></div>${shut ? `<span class="s2-shut">Market closed</span>` : ""}</div>${freshLine(c)}`;
  }
  return `<div class="s2-price"><div class="big u-num" aria-label="${formatPrice(c.curPrice)}">${digits(formatPrice(c.curPrice))}</div>${chg}</div>`;
}

function chartBlock(c) {
  const k = c.chart, name = escapeHtml(c.inst.name || c.symbol);
  let body;
  if (k.line) {
    body = `<div class="s2-hostbox${k.dim ? " loading" : ""}"><div id="stock-chart-host" class="s2-host" data-keep></div></div>`;
  } else if (k.loading) {
    // The same box as the chart's: a redraw then fills it, and no other row becomes it.
    body = `<div class="s2-hostbox"><div id="stock-chart-host" class="s2-host s2-host-wait"><div class="skeleton s2-sk-chart" aria-label="Loading chart"></div></div></div>`;
  } else if (k.terminated) {
    body = `<div class="s2-host s2-host-note"><div><b>Scheme wound up</b><p>No NAV has been published for this fund since ${escapeHtml(c.inst.nav_date || "it matured")}, so there is no chart to show.</p></div></div>`;
  } else if (k.none) {
    body = `<div id="stock-chart-host" class="s2-host s2-host-note"><div><b>${k.fundNote ? k.fundNote[0] : "No chart for this stock yet"}</b><p>${k.fundNote ? k.fundNote[1] : "A chart appears once enough daily closes are recorded."}</p></div></div>`;
  } else {
    body = `<div id="stock-chart-host" class="s2-host">${k.svg}</div>`;
  }
  const zoomBtn = k.line ? `<button type="button" class="s2-tool" id="line-unzoom"${k.lineZoom ? "" : " hidden"}>Reset zoom (${escapeHtml(k.lineZoom || "1.0×")})</button>` : k.zoom ? `<button type="button" class="s2-tool" id="zoom-reset-btn">Reset zoom (${escapeHtml(k.zoom)})</button>` : "";
  // The line under the chart: nothing lies on the chart itself, so no button hides a price.
  const under = k.canFs || k.zoom ? `<div class="s2-under">
          <span>Paper trading, virtual money</span>
          ${zoomBtn}
          ${k.canFs ? `<button type="button" class="u-tap chart-fs-btn s2-fs" id="chart-fs-btn" aria-label="Full-screen chart">${icon("expand", { size: 20 })}</button>` : ""}
        </div>` : "";
  const notes = [
    k.fundNote && !k.none && !k.loading && !k.terminated ? k.fundNote[1] : "",
    k.eodDays ? `Last ${k.eodDays} trading days, NSE closing prices. There is no fuller history for this stock.` : "",
    k.lastSession ? `Showing the last session, ${escapeHtml(k.lastSession)}.${k.shutToday ? " NSE was closed today." : ""}` : "",
  ].filter(Boolean).map((t) => `<p class="s2-chart-note">${t}</p>`).join("");
  return `
    <div class="chart-block s2-chart${k.fs ? " chart-fullscreen" : ""}${k.fs && k.fsAnimate ? " chart-fs-enter" : ""}"${k.fs ? ` role="dialog" aria-modal="true" aria-label="${name} chart, full screen"` : ""}>
      ${k.fs ? `<div class="chart-fs-head">
        <div class="chart-fs-title"><strong>${name}</strong><span class="u-num">${formatPrice(c.curPrice)}</span>${c.change == null ? "" : `<span class="${deltaClass(c.change)} u-num">${formatPct(c.change, { sign: true })}</span>`}</div>
        <button type="button" class="chart-fs-close" id="chart-fs-close">Close</button>
      </div>` : ""}
      <div class="tf-buttons s2-ranges">
        <div class="s2-range-row">
          ${k.ranges.map((r) => `<button type="button" class="tf-btn${r.on ? " active" : ""}${r.tf === "YTD" || r.tf === "CUSTOM" ? " x" : ""}" data-tf="${escapeAttr(r.tf)}">${escapeHtml(r.label)}</button>`).join("")}
          ${k.modes ? `<button type="button" class="chart-mode-btn u-tap" data-mode="${k.mode === "candle" ? "area" : "candle"}" aria-label="${k.mode === "candle" ? "Show as a line" : "Show as candles"}" data-track="s2_chart_mode">${icon(k.mode === "candle" ? "line" : "candles", { size: 20 })}</button>` : ""}
        </div>
      </div>
      <div class="card s2-chart-card">
        ${body}
        ${k.fs ? zoomBtn : under}
        ${notes}
      </div>
    </div>`;
}

/** The dividends of this share: what is on its way with its day, and the sum that came. */
const dividendNotes = (c) => (c.dividends?.coming || []).map((d) => `<p class="s2-div u-num">${escapeHtml(comingWords(d))}</p>`).join("");

function positionBlock(c) {
  const h = c.holding, div = c.dividends;
  // Sold on or after the ex-date: the money still comes, or came.
  if (!h) return !div ? "" : `
    <section class="s2-sec" aria-label="Your dividends">
      <h2>Your dividends</h2>
      ${div.paidPaise > 0 ? `<div class="u-grid2">${cell("Dividends received", formatPrice(div.paidPaise))}</div>` : ""}
      ${dividendNotes(c)}
    </section>`;
  const { inst } = c;
  const fund = inst.kind === "MF";
  const v = valueHolding(h, c.priceLoading || c.onWay ? null : c.heldPrice);   // the same sum as the portfolio page
  const wait = c.onWay ? PRICE_ON_ITS_WAY : "…";
  const worth = v.priced ? v.valuePaise : null;
  const cost = Math.round(h.qty * h.avgCostPaise);
  const pl = v.plPaise;
  const plPct = pl != null && cost > 0 ? pl / cost : null;
  return `
    <section class="s2-sec" aria-label="Your position">
      <h2>Your position</h2>
      <div class="u-grid2">
        ${cell(fund ? "Units" : "Shares", formatQty(h.qty, inst.kind))}
        ${cell(fund ? "Average NAV" : "Average price", formatPrice(h.avgCostPaise))}
        ${cell("Worth now", worth == null ? wait : formatPrice(worth))}
        ${cell("Profit", pl == null ? wait : `${formatPrice(pl, { sign: true })} (${formatPct(plPct, { sign: true })})`, pl == null ? "" : deltaClass(pl))}
        ${div?.paidPaise > 0 ? cell("Dividends received", formatPrice(div.paidPaise)) : ""}
      </div>
      ${dividendNotes(c)}
    </section>`;
}

// A low, a high, and a mark on the line between them where the price is now.
// The mark is an SVG rect (x is a plain attribute), so no inline style.
function span(lowLabel, highLabel, low, high, now) {
  if (!(high > low)) return "";
  const at = Math.min(100, Math.max(0, ((now - low) / (high - low)) * 100));
  return `<div class="s2-span">
      <div class="h"><span>${lowLabel}</span><span>${highLabel}</span></div>
      <div class="n u-num"><b>${formatPrice(low)}</b><b>${formatPrice(high)}</b></div>
      <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect class="t" x="0" y="4" width="100" height="2"/><rect class="m" x="${Math.min(98.4, Math.max(0, at - 0.8)).toFixed(1)}" y="0" width="1.6" height="10"/></svg>
    </div>`;
}

function todayBlock(c) {
  const q = c.quote;
  if (c.inst.kind === "MF" || !q || !(q.high > 0) || !(q.low > 0)) return "";
  const traded = count(q.volume);
  const now = c.curPrice > 0 ? c.curPrice : q.low;
  const w = c.week52;
  // On a closed day, and before the market opens, these are not today's.
  const shut = !c.ms.open && !/today$/.test(c.ms.lastCloseLabel || "");
  const day = c.moveDay || (shut ? "Last session's" : "Today's");
  return `
    <section class="s2-sec" aria-label="Low and high">
      <h2>Low and high</h2>
      ${span(`${day} low`, `${day} high`, q.low, q.high, now)}
      ${w ? span("52-week low", "52-week high", Math.min(w.lowPaise, q.low), Math.max(w.highPaise, q.high), now) : ""}
      <div class="u-grid2">
        ${q.prevClosePaise > 0 ? cell("Previous close", formatPrice(q.prevClosePaise)) : ""}
        ${traded ? cell("Shares traded", traded) : ""}
      </div>
    </section>`;
}

// Saathi, the way Groww shows its helper: one named row under the chart.
function askRow(c) {
  if (!c.isAuthed) return "";
  return `<button type="button" class="s2-ask" data-s2-saathi data-track="s2_saathi">
      ${icon("saathi", { size: 20 })}<span><b>Ask Saathi</b> about ${escapeHtml(shortName(c.inst, c.symbol))}</span>${icon("next", { size: 20 })}
    </button>`;
}

function aboutBlock(c) {
  const kind = c.inst.kind;
  return `
    <section class="s2-sec" aria-label="Key numbers">
      <h2>${kind === "MF" ? "About the fund" : kind === "ETF" ? "About this ETF" : "About the company"}${c.fundamentals.loaded || kind === "MF" ? "" : `<span class="s2-wait">Loading</span>`}</h2>
      ${c.fundamentals.gaps ? `<p class="s2-chart-note">Some numbers are missing for ${escapeHtml(c.symbol)}. <a href="https://www.tickertape.in/stocks/${escapeAttr(c.symbol.toLowerCase())}" target="_blank" rel="noopener noreferrer">See it on Tickertape</a>.</p>` : ""}
      <div class="fundamentals${c.week52 && kind !== "MF" ? " has-w52" : ""}">${c.fundamentals.html}</div>
    </section>`;
}

function blockedNotice(c) {
  return `<div class="s2-notice" role="status">
      <h2>${icon("alert", { size: 20 })}Can't be traded</h2>
      <p>${escapeHtml(c.blockReason)}</p>
      ${c.holding ? `<p>Your ${formatQty(c.holding.qty, c.inst.kind)} ${c.inst.kind === "MF" ? "units stay" : c.holding.qty === 1 ? "share stays" : "shares stay"} in your portfolio at the last traded price.</p>` : ""}
      <a href="/stocks" class="u-pb line">Browse other stocks</a>
    </div>`;
}

// The order steps (./orderSteps.js, the owner's pick of 21 Dec 2026) build
// themselves inside this box once. A redraw leaves it alone (data-keep) and
// the page hands the steps fresh numbers, so a price tick never rebuilds the
// number pad under a finger or the slider under a drag.
function orderForm() {
  return `<div class="o2" id="o2" data-keep></div>`;
}

// The Sell / Buy bar a phone keeps at the bottom of the screen.
function dock(c) {
  const { inst, ui, holding } = c;
  if (c.blockReason || c.noPrice) return "";
  if (!c.isAuthed) {
    return `<div class="s2-dock col">
        <p class="s2-why">A free account starts with ₹1,00,000.00 of virtual money.</p>
        <div class="s2-dock-row">
          <a class="u-pb line" href="/login" data-track="s2_dock_login">Log in</a>
          <a class="u-pb buy" href="/register" data-track="s2_dock_signup">Create free account</a>
        </div>
      </div>`;
  }
  if (inst.kind === "MF") {
    if (c.fundShut && !holding) return "";
    return `<div class="s2-dock">
        ${holding ? `<button type="button" class="u-pb sell" data-open-side="SELL" data-track="s2_dock_redeem">Redeem</button>` : ""}
        ${c.fundShut ? "" : `<button type="button" class="u-pb buy" data-open-side="BUY" data-track="s2_dock_invest">${holding ? "Invest more" : "Invest"}</button>`}
      </div>`;
  }
  return `<div class="s2-dock${ui.sellWhy && !holding ? " col" : ""}">
      ${ui.sellWhy && !holding ? `<p class="s2-why" role="status">You hold no ${escapeHtml(shortName(inst, c.symbol))}, so there is nothing to sell.</p>` : ""}
      <div class="s2-dock-row">
        ${holding
          ? `<button type="button" class="u-pb sell" data-open-side="SELL" data-track="s2_dock_sell">Sell</button>`
          : `<button type="button" class="u-pb off" data-sell-why data-track="s2_dock_sell_none">Sell</button>`}
        <button type="button" class="u-pb buy" data-open-side="BUY" data-track="s2_dock_buy">Buy</button>
      </div>
    </div>`;
}

export function stockView2(c) {
  const { inst, symbol, ui } = c;
  const fund = inst.kind === "MF";
  const name = escapeHtml(fund ? fundRowName(inst) : shortName(inst, symbol));
  const sub = fund
    ? ["Mutual fund", fundRowLine(inst)].filter(Boolean).map(escapeHtml).join(", ")
    : [`${escapeHtml(symbol)} on ${exchangeOf(inst)}`, inst.sector && inst.sector !== "Unknown" && inst.sector !== "Other" ? escapeHtml(inst.sector) : ""].filter(Boolean).join(", ");
  const pct = c.priceLoading ? "" : formatPct(fund ? c.mfChange : c.change, { sign: true });
  const sheetOpen = !!ui.sheet && !c.blockReason;
  return `
    <div class="s2${sheetOpen ? " sheet-open" : ""}" data-kind="${escapeAttr(inst.kind || "EQUITY")}">
      <div class="s2-bar">
        <a class="u-tap" href="/stocks" data-s2-back aria-label="Back" data-track="s2_back">${icon("back")}</a>
        <div class="s2-bar-mid" aria-hidden="true">
          <b>${name}</b>
          ${c.priceLoading ? "" : `<span class="u-num">${formatPrice(c.curPrice)}${pct && pct !== "—" ? ` <i class="${deltaClass(fund ? c.mfChange : c.change)}">${pct}</i>` : ""}</span>`}
        </div>
        <button type="button" class="u-tap watch-btn${c.isWatched ? " on" : ""}" aria-pressed="${c.isWatched}" aria-label="${c.isWatched ? "Remove from watchlist" : "Add to watchlist"}" data-track="s2_watch">${icon("save")}</button>
        <a class="u-tap" href="/stocks" aria-label="Search stocks" data-track="s2_search">${icon("search")}</a>
      </div>
      <div class="s2-cols">
        <div class="s2-main">
          <div class="s2-id">
            ${pin(inst, symbol, { eager: true })}
            <div><h1>${fund ? name : escapeHtml(inst.name || symbol)}</h1><p>${sub}</p></div>
          </div>
          ${c.fundVersion ? `<div class="s2-version"><button type="button" class="u-chip pick" data-fund-version aria-haspopup="dialog" data-track="s2_version"><span>${escapeHtml(c.fundVersion)}</span>${icon("next", { size: 16 })}</button></div>` : ""}
          ${priceBlock(c)}
          ${chartBlock(c)}
          ${askRow(c)}
          ${positionBlock(c)}
          ${todayBlock(c)}
          ${aboutBlock(c)}
          ${c.orderBookHtml ? `<section class="s2-sec s2-book">${c.orderBookHtml}</section>` : ""}
        </div>
        <div class="s2-side">
          ${c.blockReason ? blockedNotice(c) : ""}
          <div class="s2-veil" data-sheet-close></div>
          <aside class="s2-sheet trade-box" tabindex="-1" aria-label="${fund ? "Invest or redeem" : "Place an order"}"${c.blockReason ? " hidden" : ""}>
            <button type="button" class="s2-grab" data-sheet-close aria-label="Close" data-track="s2_sheet_close"><i></i></button>
            ${c.blockReason ? "" : c.mfBoxHtml ? `<div class="s2-mf">${c.mfBoxHtml}</div>` : orderForm()}
          </aside>
        </div>
      </div>
      ${dock(c)}
    </div>`;
}
