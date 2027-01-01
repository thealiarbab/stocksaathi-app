// The portfolio (Home) in the new look (css/ui.css, on only under <html data-ui="2">).
//
// This file only draws. ../portfolio.js works out every number, draws the
// chart and wires the listeners, then hands this file one object (c) and gets
// the page HTML back. The page redraws through morphHtml on every price poll.
//
// Names the listeners in portfolio.js and app.js look for, kept from the old
// template: #pf-chart-host  [data-pf-range]  #pf-zoom-reset  #pf-activity
//   [data-act="toggle|more|side:<key>"]  [data-act-sym]  #order-list
//   [data-cancel-order]  [data-orders-toggle]  [data-value-open]
//   [data-rm-enter]  [data-rm-toggle]  .news-item[data-nid]
import { digits } from "../../components/figures.js";
import { getInstrument } from "../../data/universe.js";
import { icon } from "../../components/icons.js";
import { formatPrice, formatPct, deltaClass, formatQty } from "../../money.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";
import { PRICE_ON_ITS_WAY, onWayWords } from "../../data/splitDay.js";
import { newName } from "../../data/newNames.js";
import { navDay } from "../../data/portfolioDay.js";
import { pin, shortName } from "../stock/view2.js";
import { sumPaise, rateWords, dayWords, sharesWords } from "../../data/dividends.js";

const RM_MARK = `<svg viewBox="0 0 24 22" width="15" height="14" aria-hidden="true"><path d="M12 1 23 21H1Z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="miter"/><path d="M12 8v6M12 16.6v1.6" stroke="currentColor" stroke-width="2.4"/></svg>`;

function realityBand(c) {
  if (!c.rm.look) return "";
  return `<div class="rm-band"><span class="rm-band-word">${RM_MARK}Reality Mode</span><span class="rm-band-fact">${c.rm.owner
    ? "Owner preview. Your balance is not changed."
    : `Started with ${formatPrice(c.startingCashPaise)}. Cash left: ${formatPrice(c.cash)}.`}</span></div>`;
}

function realityBadge(c) {
  if (c.rm.enter) return `<button type="button" class="pill rm-badge rm-off" data-rm-enter title="Plays once. After that this account stays in Reality Mode."><span class="pill-dot"></span>Enter Reality Mode</button>`;
  if (c.rm.owner) {
    return c.rm.look
      ? `<button type="button" class="pill pill-red rm-badge" data-rm-toggle aria-pressed="true" title="Reality Mode is on for you, on this device. Tap to switch it off. Only owner accounts have this button."><span class="pill-dot"></span>Reality Mode on</button>`
      : "";
  }
  return c.rm.account ? `<span class="pill pill-red rm-badge" title="This account started with ${formatPrice(c.startingCashPaise)}, not the usual ₹1,00,000."><span class="pill-dot"></span>Reality Mode</span>` : "";
}

function totalBlock(c) {
  const acts = `<div class="p2-acts">
        <a class="u-pb buy" href="/stocks" data-track="p2_invest">${icon("plus", { size: 20 })}Invest</a>
        <a class="u-pb line" href="/report-card" data-track="p2_report_card">${icon("card", { size: 20 })}Report card</a>
      </div>`;
  const n = c.unpriced;
  if (c.onWay.length) return `
    <div class="p2-total">
      <div class="big long">${PRICE_ON_ITS_WAY}</div>
      ${realityBadge(c)}
      <div class="day">${escapeHtml(onWayWords(c.onWay))}</div>
      ${c.old ? `<div class="day" role="status">${c.old}</div>` : ""}
      ${acts}
    </div>`;
  return `
    <div class="p2-total">
      <div class="big u-num${formatPrice(c.pfValue).length > 13 ? " long" : ""}" aria-label="${formatPrice(c.pfValue)}">${digits(formatPrice(c.pfValue))}</div>
      ${realityBadge(c)}
      <div class="chg u-num"><b class="${deltaClass(c.deltaPaise)}">${formatPrice(c.deltaPaise, { sign: true })} (${formatPct(c.returnPct, { sign: true })})</b> since you started</div>
      ${c.dayPaise != null ? `<div class="day u-num">${c.marketOpen ? "Today" : "Last session"} <b class="${deltaClass(c.dayPaise)}">${formatPrice(c.dayPaise, { sign: true })}</b> ${escapeHtml(c.dayWords)}</div>` : ""}
      ${c.old ? `<div class="day" role="status">${c.old}</div>` : ""}
      ${c.asideUnknown ? `<div class="day">Your waiting orders did not load. If you have any, the cash set aside for them is missing here.</div>` : ""}
      ${n ? `<div class="day">${n} holding${n === 1 ? " has" : "s have"} no live price yet and ${n === 1 ? "is" : "are"} counted at what you paid.</div>` : ""}
      ${c.outsidePaise > 100 ? `<div class="day">The return is on ${formatPrice(c.capitalPaise)} put in: your ${formatPrice(c.startingCashPaise)} start plus ${formatPrice(c.outsidePaise)} that came in outside trades. Money received is not profit.</div>` : ""}
      ${acts}
    </div>`;
}

/** "+₹1,082.37 (+1.08%) since 12 Oct 2026". p: the point under the finger, else the last one. */
export function readLine(l, p) {
  const v = p ? p.v : l.pts[l.pts.length - 1].v, d = Math.round(v - l.start);
  return `<b class="${deltaClass(d)}">${formatPrice(d, { sign: true })} (${formatPct(l.start ? d / l.start : 0, { sign: true })})</b> since ${escapeHtml(l.since)}`;
}

export const rangeButtons = (ranges) => ranges.map((r) => `<button type="button" class="tf-btn${r.on ? " active" : ""}" data-pf-range="${escapeAttr(r.key)}" aria-pressed="${!!r.on}">${escapeHtml(r.label)}</button>`).join("");

// The line itself is drawn by components/valueChart.js into #pf-chart-host.
// data-keep: a redraw of the page leaves it alone.
function chartBlock(c) {
  const k = c.chart;
  if (!k.has && c.hasTrades) {
    return `<section class="p2-chart none" aria-label="Value over time"><h2>Value over time</h2><div class="p2-nochart"><p>The chart could not be loaded. It returns when the page updates.</p></div></section>`;
  }
  if (!k.has) {
    return `<section class="p2-chart none" aria-label="Value over time"><h2>Value over time</h2><div class="p2-nochart"><b>Your chart starts with your first trade</b><p>Buy any stock or fund and your total is recorded from then on.</p></div></section>`;
  }
  return `
    <section class="p2-chart" aria-label="Value over time">
      <h2>Value over time</h2>
      <p class="p2-read u-num" id="pf-read">${readLine(k.line)}</p>
      <div class="p2-hostbox${k.loading ? " loading" : ""}"><div id="pf-chart-host" class="p2-host" data-keep></div></div>
      ${k.waiting ? `<p class="p2-note">The line ends at your last recorded total until every holding has a price.</p>` : ""}
      <div class="p2-ranges${k.loading ? " loading" : ""}">${rangeButtons(k.ranges)}</div>
    </section>`;
}

// A box with one number. Every box opens something: students tapped the old
// look's boxes about 1,470 times a week on phones and nothing happened.
// to: a path, or "#id" for a part of this page (portfolio.js scrolls to it).
function tile(label, value, tone, to, track, note = "") {
  const here = to.startsWith("#") ? ` data-scroll-to="${to}"` : "";
  return `<a class="p2-tile" href="${to}"${here} data-track="${track}"><span class="l">${label}</span><span class="v u-num${tone ? ` ${tone}` : ""}${value.length > 12 ? " long" : ""}">${value}</span>${note ? `<span class="n u-num">${note}</span>` : ""}</a>`;
}

function splitBlock(c) {
  const held = c.holdings.length ? "#p2-holdings" : "/stocks";
  return `
    <div class="p2-split">
      ${tile("Cash", formatPrice(c.cash), "", "/stocks", "p2_tile_cash", c.asidePaise > 0 ? `${formatPrice(c.asidePaise)} set aside` : "Ready to invest")}
      ${tile("In stocks and funds", c.onWay.length ? "…" : formatPrice(c.holdValue), "", held, "p2_tile_held", c.holdings.length ? `${c.holdings.length} holding${c.holdings.length === 1 ? "" : "s"}` : "Nothing bought yet")}
    </div>
    ${c.hasTrades ? `<div class="p2-split pl">
      ${tile("Booked by selling", formatPrice(c.bookedPaise, { sign: true }), deltaClass(c.bookedPaise), "#pf-activity", "p2_tile_booked", "Already in your cash")}
      ${tile("On paper, still holding", c.allPriced ? formatPrice(c.paperPaise, { sign: true }) : "…", c.allPriced ? deltaClass(c.paperPaise) : "", held, "p2_tile_paper", c.allPriced ? "Changes until you sell" : "Waiting for a price")}
    </div>` : ""}
    ${c.dividends?.paidPaise > 0 || c.dividends?.coming.length ? `<div class="p2-split pl">
      ${tile("Dividends received", formatPrice(c.dividends.paidPaise), "", DIVIDENDS, "p2_tile_dividends", "Already in your cash")}
      ${tile("Dividends on the way", formatPrice(sumPaise(c.dividends.coming)), "", DIVIDENDS, "p2_tile_dividends_way", c.dividends.coming.length ? `Next on ${dayWords(c.dividends.coming[0].payOn)}` : "None now")}
    </div>` : ""}`;
}

const DIVIDENDS = "/portfolio?view=trades&show=dividends";

// From the ex-date the price is without the dividend: said here until the money is in.
function dividendsBlock(c) {
  const list = c.dividends?.coming || [];
  if (!list.length) return "";
  const n = list.length, d = list[0];
  return `
    <section class="p2-sec p2-queue" id="p2-dividends" aria-label="Dividends on the way">
      <a class="u-row p2-queued" href="${DIVIDENDS}" data-track="p2_dividends">
        <span class="u-ico">${icon("bank", { size: 20 })}</span>
        <span class="who"><b>${formatPrice(sumPaise(list))} of ${n === 1 ? "dividend" : "dividends"} is on its way</b><span class="u-num">${n === 1 ? `${escapeHtml(d.name)}, ${rateWords(d.rupees)} a share. In` : `${n} dividends. The next one is in`} your cash on ${dayWords(d.payOn)}.</span></span>
        <span class="chev">${icon("next", { size: 20 })}</span>
      </a>
    </section>`;
}

// One holding. The whole row is the link to the stock; "Trade" is drawn as a
// button inside it because students use that button (1,556 phone taps a week
// on the old look) and a button inside a link cannot be its own control.
function holdingRow(h, marketOpen) {
  const fund = h.inst.kind === "MF";
  const name = h.isBareStub && h.isMf ? "Loading fund details…" : escapeHtml(fund ? h.inst.name || h.sym : shortName(h.inst, h.sym));
  const qty = `${formatQty(h.h.qty, h.inst.kind)} ${fund ? "units" : h.h.qty === 1 ? "share" : "shares"}`;
  const renamed = h.inst.listed === false && newName(h.sym);
  const right = h.priceReady
    ? `<b>${formatPrice(h.value)}</b><span class="${deltaClass(h.pl)}">${formatPrice(h.pl, { sign: true })} (${formatPct(h.plPct, { sign: true })})</span>`
    : `<b>${formatPrice(h.value)}</b><span class="dim">at what you paid</span>`;
  const move = Number.isFinite(h.dayChange)
    ? `<i class="${deltaClass(h.dayChange)}">${formatPct(h.dayChange, { sign: true })} ${fund ? `on ${navDay(h.moveOn)}` : marketOpen ? "today" : "last session"}</i>`
    : "";
  const now = h.priceReady ? `<em${fund || marketOpen ? "" : ' class="opt"'}>${fund ? "NAV" : "Price"}</em><b>${formatPrice(h.curPx)}</b>${move}` : `<i>No live price yet</i>`;
  return `
    <a class="u-row p2-hold" href="/stocks/${encodeURIComponent(h.sym)}" data-track="p2_holding">
      ${pin(h.inst, h.sym)}
      <span class="who"><b>${name}</b><span class="u-num">${qty}, avg ${formatPrice(h.h.avgCostPaise)}${h.inst.listed === false ? (renamed ? `, now ${escapeHtml(renamed.symbol)}` : ", not listed now") : ""}</span></span>
      <span class="amt u-num">${right}</span>
      <span class="foot"><span class="now u-num">${now}</span><span class="p2-tb" data-track="p2_trade">Trade</span></span>
    </a>`;
}

function holdingsBlock(c) {
  if (!c.holdings.length) {
    return `
      <section class="p2-sec" aria-label="Holdings">
        <div class="p2-empty">
          <h2>No holdings yet</h2>
          <p>Pick a stock or a fund you know. You buy it with virtual money and watch what the real price does.</p>
          <a class="u-pb buy" href="/stocks" data-track="p2_browse">Browse the markets</a>
        </div>
      </section>`;
  }
  return `
    <section class="p2-sec" id="p2-holdings" aria-label="Holdings">
      <h2>Holdings<span>${c.holdings.length}</span></h2>
      <div class="p2-rows">${c.holdings.map((h) => holdingRow(h, c.marketOpen)).join("")}</div>
    </section>`;
}

function ordersBlock(c) {
  if (c.ordersUnavailable && !c.orders.length) {
    return `
      <section class="p2-sec" id="order-list" aria-label="Waiting orders">
        <h2>Waiting orders</h2>
        <p class="p2-note">Your waiting orders could not be loaded just now. Nothing has been cancelled, and any waiting order will still go through. Try again in a moment.</p>
      </section>`;
  }
  if (!c.orders.length) return "";
  // One row, so the holdings stay on the first screen. A tap opens the list.
  const n = c.orders.length, them = n === 1 ? "it" : "them";
  const head = `
      <button type="button" class="u-row p2-queued" data-orders-toggle aria-expanded="${c.ordersOpen}" data-track="p2_orders">
        <span class="u-ico">${icon("hourglass", { size: 20 })}</span>
        <span class="who"><b>${n === 1 ? "1 order is waiting" : `${n} orders are waiting`}</b><span class="u-num">${c.asidePaise > 0 ? `${formatPrice(c.asidePaise)} is set aside for ${them}.` : `Nothing is set aside for ${them}.`}</span></span>
        <span class="chev">${icon("next", { size: 20 })}</span>
      </button>`;
  if (!c.ordersOpen) return `<section class="p2-sec p2-queue" id="order-list" aria-label="Waiting orders">${head}</section>`;
  return `
    <section class="p2-sec p2-queue open" id="order-list" aria-label="Waiting orders">${head}
      <p class="p2-note">${escapeHtml(c.ordersWhen)}</p>
      <div class="p2-rows">
        ${c.orders.map((o) => `
          <div class="u-row p2-order">
            <span class="who"><b><i class="${o.side === "BUY" ? "up" : "down"}">${escapeHtml(o.label)}</i> ${escapeHtml(o.name)}</b><span class="u-num">${escapeHtml(o.what)}</span></span>
            <button type="button" class="p2-cancel" data-cancel-order="${escapeAttr(o.id)}" data-track="p2_cancel_order"${o.busy ? " disabled data-busy" : ""}>${o.busy ? "Cancelling…" : "Cancel"}</button>
          </div>`).join("")}
      </div>
    </section>`;
}

function newsBlock(c) {
  return `
    <section class="p2-sec" aria-label="News">
      <h2>In the news<a href="/news" data-track="p2_news_all">See all${icon("next", { size: 16 })}</a></h2>
      ${c.news.length ? `<div class="p2-rows">${c.news.map((n) => `
        <a href="/news" class="news-item p2-news" data-nid="${escapeAttr(n.id)}">
          ${n.symbol ? pin(getInstrument(n.symbol), n.symbol) : `<span class="u-ico">${icon("news", { size: 20 })}</span>`}
          <span class="who"><span class="headline">${escapeHtml(n.headline)}</span><span class="meta">${escapeHtml(n.source)}, ${escapeHtml(n.when)}</span></span>
        </a>`).join("")}</div>` : !c.newsAsked
        ? `<p class="p2-note">Loading market news…</p><div class="p2-newswait" aria-hidden="true"><i class="skeleton"></i><i class="skeleton"></i><i class="skeleton"></i></div>`
        : c.newsFailed
          ? `<div class="p2-newsfail"><p><b>Couldn't load news</b></p><p>Market news feeds are temporarily unreachable. Try refreshing in a minute.</p><button type="button" class="u-pb line" data-news-retry data-track="home_news_retry">Try again</button></div>`
          : `<p class="p2-note">No stories right now.</p>`}
    </section>`;
}

// What the price did after a trade, in the student's own rupees.
function afterBlock(t) {
  if (t.nowPaise == null) return "";
  const pct = (t.nowPaise - t.ownPaise) / t.ownPaise;
  const diff = Math.round((t.nowPaise - t.ownPaise) * t.ownQty);
  const flat = Math.abs(pct) < 0.0005;
  const units = t.fund ? "units" : t.qty === 1 ? "share" : "shares";
  let tone = "flat";
  let say = "";
  if (!flat && t.side === "BUY") {
    tone = pct > 0 ? "good" : "bad";
    say = ` ${formatPrice(diff, { sign: true })} on the ${formatQty(t.qty, t.kind)} ${units} you bought.`;
  } else if (!flat) {
    // A sale looks good afterwards when the price fell.
    tone = pct < 0 ? "good" : "bad";
    say = pct > 0 ? ` Kept, they would be worth ${formatPrice(diff)} more.` : ` You got ${formatPrice(-diff)} more than they are worth now.`;
  }
  const move = flat ? "about the same" : `${pct > 0 ? "up" : "down"} ${formatPct(Math.abs(pct))}`;
  return `<div class="p2-after ${tone}"><b>Since you ${t.side === "BUY" ? "bought" : "sold"}: ${move} ${escapeHtml(t.ago)}</b><span class="u-num">Now ${formatPrice(t.nowPaise)}.${say}</span></div>`;
}

function dividendRow(d) {
  return `
    <div class="p2-trade">
      <div class="u-row">
        <span class="who">
          <b><i class="up">Dividend</i> <a href="/stocks/${encodeURIComponent(d.sym)}">${escapeHtml(shortName({ name: d.name }, d.sym))}</a></b>
          <span class="u-num">${escapeHtml(d.when)}, ${rateWords(d.rupees)} a share on ${sharesWords(d.qty)}</span>
        </span>
        <span class="amt u-num"><b class="up">${formatPrice(d.valuePaise, { sign: true })}</b><span class="muted">in your cash</span></span>
      </div>
    </div>`;
}

function tradeRow(t) {
  if (t.dividend) return dividendRow(t);
  const units = t.fund ? "units" : t.qty === 1 ? "share" : "shares";
  const sold = t.plPaise != null;
  const amount = sold ? formatPrice(t.plPaise, { sign: true }) : formatPrice(t.valuePaise);
  const label = sold ? (t.plPaise > 0 ? "profit" : t.plPaise < 0 ? "loss" : "no gain") : t.side === "SELL" ? "to cash" : "invested";
  return `
    <div class="p2-trade">
      <div class="u-row">
        <span class="who">
          <b><i class="${t.side === "BUY" ? "up" : "down"}">${t.side === "BUY" ? "Buy" : "Sell"}</i> <a href="/stocks/${encodeURIComponent(t.sym)}">${escapeHtml(shortName({ name: t.name }, t.sym))}</a></b>
          <span class="u-num">${escapeHtml(t.when)}, ${formatQty(t.qty, t.kind)} ${units} at ${formatPrice(t.pricePaise)}</span>
          ${sold ? `<span class="u-num">${formatPrice(t.valuePaise)} back to cash, average cost ${formatPrice(t.avgCostPaise)}</span>` : ""}
        </span>
        <span class="amt u-num"><b class="${sold ? deltaClass(t.plPaise) : ""}">${amount}</b><span class="muted">${label}</span></span>
      </div>
      ${afterBlock(t)}
    </div>`;
}

function tradesBlock(c) {
  const a = c.activity;
  if (!a.total) return "";
  return `
    <section class="p2-sec p2-act" id="pf-activity" aria-label="Trades">
      <h2>Recent trades</h2>
      <div class="p2-rows">${a.rows.map(tradeRow).join("")}</div>
      <button type="button" class="u-more" data-act="toggle" data-track="p2_trades_all">${a.total > 5 ? `Show all ${a.total} trades` : "Trade history"}</button>
    </section>`;
}

/** Before the first answer about this account: shapes, never the ₹1,00,000 every state starts from. */
export function portfolioWait2(late) {
  if (late) {
    return `
    <div class="p2 wait"><div class="i2-mid" role="alert"><b>Your portfolio did not load</b><p>Check your connection, then try again.</p><button type="button" class="u-pb line" data-pf-again data-track="p2_load_again">Try again</button></div></div>`;
  }
  const row = (w) => `<div class="r"><i class="dot"></i><span><i class="w${w}"></i><i class="s"></i></span><span class="e"><i></i><i class="s"></i></span></div>`;
  return `
    <div class="p2 wait" role="status" aria-label="Loading your portfolio">
      <div class="p2-main p2-wait" aria-hidden="true">
        <i class="big"></i><i class="line"></i>
        <div class="two"><i></i><i></i></div><div class="two tall"><i></i><i></i></div>
        <i class="head"></i>
        ${[2, 1, 3, 1, 2].map(row).join("")}
      </div>
    </div>`;
}

export function portfolioView2(c) {
  return `
    <div class="p2">
      <div class="p2-main">
        ${realityBand(c)}
        ${totalBlock(c)}
        ${chartBlock(c)}
        ${ordersBlock(c)}
        ${dividendsBlock(c)}
        ${holdingsBlock(c)}
        ${tradesBlock(c)}
      </div>
      <div class="p2-aside">
        <div class="p2-splits">${splitBlock(c)}</div>
        ${c.digestHtml ? `<div class="p2-digest">${c.digestHtml}</div>` : ""}
        ${newsBlock(c)}
      </div>
    </div>`;
}
