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
import { icon } from "../../components/icons.js";
import { formatPrice, formatPct, deltaClass, formatQty } from "../../money.js";
import { escapeHtml, escapeAttr } from "./html.js";
import { logoSrc, logoShown } from "../../features/logos.js";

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

// The pin: the stock's letters, and over them its own logo when the stock is
// on the checked list (../../features/logos.js). o.logo false: letters only,
// for a row that is still waiting far off screen. o.eager: on the first
// screen, so do not wait for it to scroll into view.
export function pin(inst, symbol, o = {}) {
  const src = o.logo === false || inst?.kind === "MF" ? "" : logoSrc(symbol);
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
    return new Date(ts).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", second: "2-digit" });
  } catch { return ""; }
}

// The line under the price: when the price is from, and Refresh while the
// market is open (a button that cannot change anything is not drawn).
function freshLine(c) {
  const q = c.quote;
  if (c.inst.kind === "MF" || !q?.ts) return "";
  // Closed: the change line already carries "Market closed" (priceBlock).
  if (!c.ms.open) return c.refresh.note ? `<div class="s2-fresh"><span class="s2-fresh-note" role="status">${escapeHtml(c.refresh.note)}</span></div>` : "";
  const behind = q.source === "yahoo" ? ", can be 15 minutes behind" : "";
  return `<div class="s2-fresh">
      <span>Price at ${escapeHtml(clock(q.ts))}${q.stale ? ", delayed" : behind}</span>
      <button type="button" class="u-tap s2-refresh" id="price-refresh-btn" aria-label="Get the latest price" data-track="s2_refresh"${c.refresh.busy ? " disabled data-busy" : ""}>${icon("refresh", { size: 20 })}</button>
      ${c.refresh.note ? `<span class="s2-fresh-note" role="status">${escapeHtml(c.refresh.note)}</span>` : ""}
    </div>`;
}

function priceBlock(c) {
  if (c.priceLoading) {
    return `<div class="s2-price"><div class="skeleton s2-sk-price" aria-label="Loading price"></div><div class="skeleton s2-sk-chg" aria-label="Loading change"></div></div>`;
  }
  const { inst } = c;
  let chg = "";
  if (inst.kind === "MF") {
    if (c.mfChange != null) chg = `<div class="chg ${deltaClass(c.mfChange)} u-num">${formatPrice(c.mfDelta, { sign: true })} (${formatPct(c.mfChange, { sign: true })}) since the previous NAV</div>`;
    chg += `<div class="s2-fresh"><span>NAV for ${escapeHtml(c.navDate)}. Funds are priced once a day, after it ends.</span></div>`;
  } else {
    // Closed: the change is the last session's, and the order sheet says when it opens.
    const shut = !c.ms.open && !!c.quote?.ts;
    chg = `<div class="s2-chgrow"><div class="chg ${deltaClass(c.change)} u-num">${formatPrice(c.dayChangeVal, { sign: true })} (${formatPct(c.change, { sign: true })}) ${shut ? "last session" : "today"}</div>${shut ? `<span class="s2-shut">Market closed</span>` : ""}</div>${freshLine(c)}`;
  }
  return `<div class="s2-price"><div class="big u-num">${formatPrice(c.curPrice)}</div>${chg}</div>`;
}

function chartBlock(c) {
  const k = c.chart, name = escapeHtml(c.inst.name || c.symbol);
  let body;
  if (k.loading) {
    body = `<div id="stock-chart-host" class="s2-host s2-host-wait"><div class="skeleton s2-sk-chart" aria-label="Loading chart"></div></div>`;
  } else if (k.terminated) {
    body = `<div class="s2-host s2-host-note"><div><b>Scheme wound up</b><p>No NAV has been published for this fund since ${escapeHtml(c.inst.nav_date || "it matured")}, so there is no chart to show.</p></div></div>`;
  } else if (k.none) {
    body = `<div id="stock-chart-host" class="s2-host s2-host-note"><div><b>No chart for this stock yet</b><p>The price above is real. A chart appears once enough daily closes are recorded.</p></div></div>`;
  } else {
    body = `<div id="stock-chart-host" class="s2-host">${k.svg}</div>`;
  }
  const notes = [
    k.eodDays ? `Last ${k.eodDays} trading days, NSE closing prices. There is no fuller history for this stock.` : "",
    k.lastSession ? `Showing the last session, ${escapeHtml(k.lastSession)}. NSE was closed today.` : "",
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
        ${k.zoom ? `<button type="button" class="s2-tool" id="zoom-reset-btn">Reset zoom (${escapeHtml(k.zoom)})</button>` : ""}
        ${k.canFs ? `<button type="button" class="u-tap chart-fs-btn s2-fs" id="chart-fs-btn" aria-label="Full-screen chart">${icon("expand", { size: 20 })}</button>` : ""}
        ${notes}
      </div>
    </div>`;
}

function positionBlock(c) {
  const h = c.holding;
  if (!h) return "";
  const { inst } = c;
  const fund = inst.kind === "MF";
  const worth = c.priceLoading || !(c.curPrice > 0) ? null : Math.round(h.qty * c.curPrice);
  const cost = Math.round(h.qty * h.avgCostPaise);
  const pl = worth == null ? null : worth - cost;
  const plPct = pl != null && cost > 0 ? pl / cost : null;
  return `
    <section class="s2-sec" aria-label="Your position">
      <h2>Your position</h2>
      <div class="u-grid2">
        ${cell(fund ? "Units" : "Shares", formatQty(h.qty, inst.kind))}
        ${cell(fund ? "Average NAV" : "Average price", formatPrice(h.avgCostPaise))}
        ${cell("Worth now", worth == null ? "…" : formatPrice(worth))}
        ${cell("Profit", pl == null ? "…" : `${formatPrice(pl, { sign: true })} (${formatPct(plPct, { sign: true })})`, pl == null ? "" : deltaClass(pl))}
      </div>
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
  return `
    <section class="s2-sec" aria-label="Low and high">
      <h2>Low and high</h2>
      ${span("Today's low", "Today's high", q.low, q.high, now)}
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
      <span><b>Ask Saathi</b> about ${escapeHtml(shortName(c.inst, c.symbol))}</span>${icon("next", { size: 20 })}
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
      ${c.holding ? `<p>Your ${formatQty(c.holding.qty, c.inst.kind)} ${c.inst.kind === "MF" ? "units" : "shares"} stay in your portfolio at the last traded price.</p>` : ""}
      <a href="/stocks" class="u-pb line">Browse other stocks</a>
    </div>`;
}

// What the fine print under the order button says.
function fineLine(c) {
  const { ui, ms } = c;
  const buy = ui.side === "BUY";
  if (!buy && !c.holding) return `You hold no ${escapeHtml(c.inst.symbol || c.symbol)}, so there is nothing to sell.`;
  if (!ms.open) {
    if (ui.orderType === "LIMIT") return `Queues now. Fills from the open (${escapeHtml(c.openWhen)}) once the price reaches your price.`;
    return `Fills at the first price after the open, ${escapeHtml(c.openWhen)}.${buy ? " 20% extra is set aside in case it opens higher. What is not used comes back." : ""}`;
  }
  return ui.orderType === "LIMIT"
    ? "Waits until the price reaches your price. You confirm on the next step."
    : "Fills at the market price. You confirm on the next step.";
}

function orderForm(c) {
  const { inst, ui, ms, holding } = c;
  const buy = ui.side === "BUY";
  const limit = ui.orderType === "LIMIT";
  const short = escapeHtml(shortName(inst, c.symbol));
  const total = Math.round(ui.qty * c.curPrice);
  const cash = c.cashPaise;
  const held = holding ? `You hold ${formatQty(holding.qty, inst.kind)}` : "You hold none";
  return `
    <div class="s2-head"><b>${buy ? "Buy" : "Sell"} ${short}</b><span class="u-num">${buy ? (c.isAuthed ? `Cash ${formatPrice(cash)}` : "") : held}</span></div>
    ${inst.listed === false ? `<p class="s2-note"><b>Not on StockSaathi's stock list${inst.unlistedSince ? ` since ${escapeHtml(new Date(inst.unlistedSince).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }))}` : ""}.</b> It dropped out of the NSE and BSE files the app follows. It is kept so you can see what you hold, and it trades here only while the exchange still gives a real price.</p>` : ""}
    ${c.rights ? `<p class="s2-note"><b>Rights entitlement.</b> A temporary security from a rights issue. It trades for a couple of weeks and then stops for good.</p>` : ""}
    ${!ms.open ? `<p class="s2-closed">${icon("clock", { size: 16 })}Market is closed. Opens ${escapeHtml(c.openWhen)}.</p>` : ""}
    <div class="u-seg trade-tabs s2-side-seg" role="group" aria-label="Buy or sell">
      <button type="button" class="${buy ? "on b" : ""}" data-side="BUY" aria-pressed="${buy}">Buy</button>
      <button type="button" class="${buy ? "" : "on s"}" data-side="SELL" aria-pressed="${!buy}">Sell</button>
    </div>
    <div class="u-seg" role="group" aria-label="Price">
      <button type="button" class="${limit ? "" : "on"}" data-otype="MARKET" aria-pressed="${!limit}">${ms.open ? "Market price" : "At the open"}</button>
      <button type="button" class="${limit ? "on" : ""}" data-otype="LIMIT" aria-pressed="${limit}">My price</button>
    </div>
    ${limit ? `<div class="s2-field">
      <label for="limit-price-input">My price (₹)<small class="u-num">Now ${formatPrice(c.curPrice)}</small></label>
      <input class="input u-num" id="limit-price-input" type="number" min="0.01" step="0.05" inputmode="decimal"
        placeholder="${(c.curPrice / 100).toFixed(2)}" value="${escapeAttr(ui.limitPrice || (c.curPrice / 100).toFixed(2))}" />
      <p>${!ms.open
        ? `Fills from the open once the price is ${buy ? "at or below" : "at or above"} this. It must be within 20% of the last price.`
        : buy ? "Buys when the price is at or below this." : "Sells when the price is at or above this."}</p>
    </div>` : ""}
    <div id="qty-container" data-keep></div>
    <div class="s2-sum">
      <div><span>Price per share</span><b class="u-num">${formatPrice(c.curPrice)}</b></div>
      <div><span>${buy ? "Estimated cost" : "You get about"}</span><b class="u-num" id="os-total">${formatPrice(total)}</b></div>
      ${!ms.open && !limit && buy ? `<div><span>Set aside until it fills (20% extra)</span><b class="u-num" id="os-hold">${formatPrice(Math.round(total * 1.2))}</b></div>` : ""}
    </div>
    ${c.huHtml}
    <button type="button" class="u-pb ${buy ? "buy" : "sell"}" id="place-trade-btn" data-track="s2_place_${buy ? "buy" : "sell"}"
      ${c.tradeBusy ? "disabled data-busy" : (!buy && !holding ? "disabled" : "")}>${c.tradeBusy ? escapeHtml(c.tradeBusy) : escapeHtml(c.tradeLabel)}</button>
    <p class="s2-fine">${fineLine(c)}</p>`;
}

// The Sell / Buy bar a phone keeps at the bottom of the screen.
function dock(c) {
  const { inst, ui, holding } = c;
  if (c.blockReason) return "";
  if (!c.isAuthed) {
    return `<div class="s2-dock col">
        <a class="u-pb buy" href="/register" data-track="s2_dock_signup">Create free account to trade</a>
        <p class="s2-why">A free account starts with ₹1,00,000 of virtual money. <a href="/login">Log in</a></p>
      </div>`;
  }
  if (inst.kind === "MF") {
    if (c.chart.terminated && !holding) return "";
    return `<div class="s2-dock">
        ${holding ? `<button type="button" class="u-pb sell" data-open-side="SELL" data-track="s2_dock_redeem">Redeem</button>` : ""}
        ${c.chart.terminated ? "" : `<button type="button" class="u-pb buy" data-open-side="BUY" data-track="s2_dock_invest">${holding ? "Invest more" : "Invest"}</button>`}
      </div>`;
  }
  return `<div class="s2-dock${ui.sellWhy && !holding ? " col" : ""}">
      ${ui.sellWhy && !holding ? `<p class="s2-why" role="status">You hold no ${escapeHtml(inst.symbol || c.symbol)}, so there is nothing to sell.</p>` : ""}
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
  const name = escapeHtml(fund ? inst.name || symbol : shortName(inst, symbol));
  const sub = fund
    ? ["Mutual fund", inst.category_bucket || inst.category || ""].filter(Boolean).map(escapeHtml).join(", ")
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
            <div><h1>${name}</h1><p>${sub}</p></div>
          </div>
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
            ${c.blockReason ? "" : fund ? `<div class="s2-mf">${c.mfBoxHtml}</div>` : orderForm(c)}
          </aside>
        </div>
      </div>
      ${dock(c)}
    </div>`;
}
