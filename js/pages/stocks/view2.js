// The Markets list in the new look (css/ui.css, on only under <html data-ui="2">).
//
// This file only draws. ../stocks.js keeps everything else: the filters, the
// search engine, which rows are on screen, the price polling and the taps.
// A row is drawn twice: first as a stub (name only), then its body is swapped
// in when it nears the screen and a real price exists.
//
// Names stocks.js looks for, kept from the old page:
//   #stocks-search  #ask-saathi-btn  #ai-search-clear  #market-mood-slot
//   #stocks-grid-host  .stocks-grid  .stock-card[data-sym]  .stock-price
//   .stock-change  .stock-sparkline  .tile-52w  [data-kind]
//   #stocks-show-more  #stocks-show-all  #stocks-loading-indicator
// New here: [data-m2-pick="sort|sector|mfcat|mfplan"]  [data-m2-mood]
//   #m2-body (the part under the tabs)  #m2-explore  [data-m2-big]
//   [data-m2-movers]  [data-m2-movers-title]  [data-m2-watch]  [data-card]
//   [data-m2-open="all|movers"]  [data-m2-sector]  [data-m2-side]
//   [data-m2-tab]  [data-m2-back]
import { icon } from "../../components/icons.js";
import { formatPrice, formatPct } from "../../money.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";
import { pin, shortName } from "../stock/view2.js";
import { fundRowName, fundRowPlan, fundRowLine } from "../../data/funds.js";

const count = (n) => Number(n).toLocaleString("en-IN");

const RISK = { low: "low risk", med: "medium risk", high: "high risk" };

// The quiet line under a name: ticker and sector; for a fund, its kind and
// risk. Its plan stands under the price, with the day the price is of.
function subLine(inst) {
  if (inst.kind === "MF") {
    return [fundRowLine(inst), RISK[inst.risk]].filter(Boolean).join(", ") || inst.amc || inst.symbol;
  }
  return inst.sector && inst.sector !== "Unknown" ? `${inst.symbol}, ${inst.sector}` : inst.symbol;
}

const rowName = (inst) => (inst.kind === "MF" ? fundRowName(inst) : shortName(inst, inst.symbol));

// "Direct, 21 Dec": a fund has one price a day, and not always today's.
function navLine(inst) {
  const d = inst.nav_date ? new Date(inst.nav_date) : null;
  const day = d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", ...(Date.now() - d > 300 * 86400000 ? { year: "numeric" } : {}) }) : "";
  return [fundRowPlan(inst), day].filter(Boolean).join(", ") || "NAV";
}

function lead(inst, o) {
  return `
    ${pin(inst, inst.symbol, o)}
    <span class="who"><b>${escapeHtml(rowName(inst))}</b><span>${escapeHtml(subLine(inst))}</span></span>`;
}

// Inside of a row that is waiting for its price. Letters only: its logo is
// asked for when the row gets its body, near the screen.
export function rowStubInner2(inst) {
  return `${lead(inst, { logo: false })}<span class="stock-sparkline m2-spark"></span><span class="amt"><i class="m2-sk w1"></i><i class="m2-sk w2"></i></span>`;
}

export function rowStub2(inst) {
  return `<div class="stock-card stock-card-stub m2-row${inst.kind === "MF" ? " fund" : ""}" data-sym="${escapeAttr(inst.symbol)}" data-stub="1" role="button" tabindex="0" aria-label="${escapeAttr(inst.name)}">${rowStubInner2(inst)}</div>`;
}

export function changeTagClass(changePct) {
  return !Number.isFinite(changePct) || Math.abs(changePct) < 0.00005 ? "flat" : changePct > 0 ? "up" : "down";
}

// Inside of a row with its price.
// o: { sparkSvg, sparkFp, sparkWaiting, pricePaise, changePct, hasLive, changeFp, fund, wide, volText, bar52Html }
export function rowBody2(inst, o) {
  const price = o.pricePaise != null
    ? `<b class="stock-price">${formatPrice(o.pricePaise)}</b>`
    : `<i class="m2-sk w1"></i>`;
  const change = o.fund
    ? `<span class="m2-quiet">${escapeHtml(navLine(inst))}</span>`
    : o.hasLive && Number.isFinite(o.changePct)
      ? `<span class="stock-change u-tag ${changeTagClass(o.changePct)}"${o.changeFp ? ` data-change-fp="${escapeAttr(o.changeFp)}"` : ""}>${formatPct(o.changePct, { sign: true })}</span>`
      : `<span class="stock-change u-tag flat">…</span>`;
  return `${lead(inst)}
    <span class="stock-sparkline m2-spark"${o.sparkFp ? ` data-spark-fp="${escapeAttr(o.sparkFp)}"` : ""}>${o.sparkSvg || (o.sparkWaiting ? `<i class="skeleton m2-sk-spark"></i>` : "")}</span>
    <span class="amt u-num">${price}${change}</span>
    ${o.wide ? `<span class="m2-vol u-num">${escapeHtml(o.volText || "")}</span><span class="m2-52">${o.bar52Html || ""}</span>` : ""}`;
}

// Column names, shown from 900 px where a row is a table line.
export function listHead2(kind) {
  if (kind === "MF") return `<div class="m2-head fund" aria-hidden="true"><span>Fund</span><span></span><span>Price of one unit</span><span>Plan and day</span></div>`;
  return `<div class="m2-head" aria-hidden="true"><span>Company</span><span></span><span>Price</span><span>Today</span><span>Volume</span><span>52-week range</span></div>`;
}

export function pager2(more, total) {
  return `<div class="m2-pager"><button type="button" class="u-more" id="stocks-show-more" data-track="m2_more">Show ${count(more)} more</button><button type="button" class="u-more" id="stocks-show-all" data-track="m2_all">Show all ${count(total)}</button></div>`;
}

export function loading2(n) {
  return `<p class="m2-note" id="stocks-loading-indicator">Loading ${count(n)} rows…</p>`;
}

const MOOD = {
  hot: ["up", "Up strongly"], warm: ["up", "Up a little"], mild: ["flat", "Flat"], cold: ["down", "Down"],
};

// Saathi's two lines on the day. Tapping it shows the whole note.
// codaHtml is built by stocks.js from the student's own holdings.
export function mood2(mood, codaHtml, open, title = "Today's mood") {
  if (!mood) {
    return `<div class="m2-mood" aria-busy="true" aria-label="Loading"><span class="top"><b>${title}</b></span><i class="m2-sk l1"></i><i class="m2-sk l2"></i></div>`;
  }
  const [tone, word] = MOOD[mood.temperature] || MOOD.mild;
  return `
    <button type="button" class="m2-mood${open ? " open" : ""}" data-m2-mood aria-expanded="${open ? "true" : "false"}" data-track="m2_mood">
      <span class="top"><b>${title}</b><span class="u-tag ${tone}">${word}</span>${icon("next", { size: 18 })}</span>
      <span class="say">${escapeHtml(mood.narrative)}</span>
      ${codaHtml ? `<span class="you">${codaHtml}</span>` : ""}
    </button>`;
}

function pick(key, label, on) {
  return `<button type="button" class="u-chip pick${on ? " on" : ""}" data-m2-pick="${key}" aria-haspopup="dialog" data-track="m2_pick_${key}"><span>${escapeHtml(label)}</span>${icon("next", { size: 16 })}</button>`;
}

function tabs(c) {
  const tab = (kind, label, n) => `<button type="button" class="m2-tab${c.kind === kind ? " on" : ""}" data-kind="${kind}" role="tab" aria-selected="${c.kind === kind}">${label}${n != null ? `<span>${count(n)}</span>` : ""}${c.kind === kind ? `<i class="m2-line" aria-hidden="true"></i>` : ""}</button>`;
  return `
    <div class="m2-tabs" role="tablist" aria-label="What to list">
      ${tab("EQUITY", "Stocks", c.counts.stocks)}${tab("ETF", "ETFs", c.counts.etfs)}${tab("MF", "Mutual funds", c.counts.funds)}${tab("watchlist", "Watchlist", c.counts.watchlist)}
    </div>`;
}

function chips(c) {
  // A fund has no size here, and no move of today: by name, or by its risk label.
  const out = c.kind === "MF" ? [] : [pick("sort", c.sortLabel, c.sortOn)];
  if (c.kind === "EQUITY") out.push(pick("sector", c.sector === "all" ? "All sectors" : c.sector, c.sector !== "all"));
  if (c.kind === "MF") {
    out.push(pick("mfsort", c.mfSortLabel, c.mfSortOn));
    out.push(pick("mfcat", c.mfBucket === "all" ? "All categories" : c.mfWord, c.mfBucket !== "all"));
    out.push(pick("mfplan", `${c.mfPlan} plans`, c.mfPlan !== "Direct"));
  }
  if (c.cashChip) out.push(`<a class="u-chip" href="${escapeAttr(c.cashChip.href)}" title="Stocks your cash can buy one share of" data-track="m2_under_cash">${escapeHtml(c.cashChip.label)}</a>`);
  return `<div class="m2-chips">${out.join("")}</div>`;
}

function searchBox(c) {
  return `
    <div class="m2-search${c.q.trim().length >= 3 ? " has-q" : ""}">
      ${icon("search", { size: 20 })}
      <input type="search" id="stocks-search" enterkeyhint="search" autocomplete="off" placeholder="Search a name, or &quot;under ₹100&quot;" value="${escapeAttr(c.q)}" />
      <button type="button" class="m2-ask" id="ask-saathi-btn" title="Saathi reads your words and filters the list"${c.asking ? " disabled data-busy" : ""} data-track="m2_ask">${icon("saathi", { size: 18 })}<span>${c.asking ? "Asking…" : "Ask<i> Saathi</i>"}</span></button>
    </div>`;
}

// ── Explore: the Stocks tab before anything is typed or filtered ────────────
// Sections and cards, as on Groww's Explore. The full list is one tap away.
// A card or watchlist row carries data-card (its symbol) and data-fp (what it
// shows); a price poll swaps the inside of the ones whose data-fp changed and
// leaves the link itself in place, so a finger already on it still lands.
// x (one company): { inst, pricePaise, changePct }

export function cardFp2(x) {
  return `${x.pricePaise ?? ""}|${Number.isFinite(x.changePct) ? x.changePct.toFixed(4) : ""}`;
}

function move(x) {
  return Number.isFinite(x.changePct) ? `<span class="mv ${changeTagClass(x.changePct)} u-num">${formatPct(x.changePct, { sign: true })}</span>` : "";
}

// Inside of a card: mark, today's move, name, price.
export function cardInner2(x) {
  return `
    <span class="top">${pin(x.inst, x.inst.symbol, { eager: true })}${move(x)}</span>
    <b>${escapeHtml(shortName(x.inst, x.inst.symbol))}</b>
    ${x.pricePaise != null ? `<span class="px u-num">${formatPrice(x.pricePaise)}</span>` : `<i class="m2-sk w1"></i>`}`;
}

export function cards2(list, track) {
  return list.map(x => `<a class="m2-card" href="/stocks/${encodeURIComponent(x.inst.symbol)}" data-card="${escapeAttr(x.inst.symbol)}" data-fp="${escapeAttr(cardFp2(x))}" data-track="${track}">${cardInner2(x)}</a>`).join("");
}

// Inside of a watchlist row on Explore.
export function watchInner2(x) {
  const fund = x.inst.kind === "MF";
  return `${lead(x.inst)}
    <span class="amt u-num">${x.pricePaise != null ? `<b class="px">${formatPrice(x.pricePaise)}</b>` : `<i class="m2-sk w1"></i>`}${fund ? `<span class="muted">NAV</span>` : Number.isFinite(x.changePct) ? `<span class="u-tag ${changeTagClass(x.changePct)}">${formatPct(x.changePct, { sign: true })}</span>` : ""}</span>`;
}

function watchRows(list) {
  return list.map(x => `<a class="u-row m2-wrow" href="/stocks/${encodeURIComponent(x.inst.symbol)}" data-card="${escapeAttr(x.inst.symbol)}" data-fp="${escapeAttr(cardFp2(x))}" data-track="m2_watch">${watchInner2(x)}</a>`).join("");
}

// m: { side: "gainers" | "losers", list, pool, open }
export function moversTitle2(m) {
  return m.open ? "Top movers today" : "Top movers, last session";
}
export function moversInner2(m) {
  if (!m.list.length) {
    return `<p class="m2-none">None of the ${m.pool} biggest companies ${m.open ? "is" : "closed"} ${m.side === "losers" ? "down" : "up"}${m.open ? " today" : ""}.</p>`;
  }
  return cards2(m.list, m.side === "losers" ? "m2_loser" : "m2_gainer");
}

function sideChips(side) {
  const chip = (v, label) => `<button type="button" class="u-chip${side === v ? " on" : ""}" data-m2-side="${v}" aria-pressed="${side === v}" data-track="m2_side_${v}">${label}</button>`;
  return `${chip("gainers", "Gainers")}${chip("losers", "Losers")}`;
}

// e: { stocks, big: [x], sectors: [name], movers: m, moodHtml, watch: { list: [x], total } }
function explore2(e) {
  const all = `All ${count(e.stocks)} stocks`;
  return `
    <div class="m2-x" id="m2-explore">
      <section class="m2-sec" aria-label="Big names">
        <h2>Big names<a href="/stocks" data-m2-open="all" data-track="m2_all_stocks">${all}${icon("next", { size: 16 })}</a></h2>
        <div class="m2-cards big" data-m2-big>${cards2(e.big, "m2_big")}</div>
      </section>
      <section class="m2-sec" aria-label="Sectors">
        <h2>Sectors</h2>
        <div class="m2-sectors">${e.sectors.map(s => `<button type="button" class="u-chip" data-m2-sector="${escapeAttr(s)}" data-track="m2_sector">${escapeHtml(s)}</button>`).join("")}${pick("sector", "All sectors", false)}</div>
      </section>
      <section class="m2-sec" aria-label="Top movers">
        <h2><span data-m2-movers-title>${moversTitle2(e.movers)}</span><a href="/stocks" data-m2-open="movers" data-track="m2_all_movers">See all${icon("next", { size: 16 })}</a></h2>
        <div class="m2-side">${sideChips(e.movers.side)}<span>Among the ${e.movers.pool} biggest</span></div>
        <div class="m2-cards" data-m2-movers>${moversInner2(e.movers)}</div>
      </section>
      <div id="market-mood-slot">${e.moodHtml}</div>
      ${e.watch.total ? `
        <section class="m2-sec" aria-label="Your watchlist">
          <h2>Your watchlist<a href="/stocks" data-m2-tab="watchlist" data-track="m2_all_watch"${e.watch.total > e.watch.list.length ? "" : " hidden"}>See all ${count(e.watch.total)}${icon("next", { size: 16 })}</a></h2>
          <div data-m2-watch>${watchRows(e.watch.list)}</div>
        </section>` : ""}
      <button type="button" class="u-more m2-all" data-m2-open="all" data-track="m2_all_stocks_foot">${all}</button>
    </div>`;
}

// Everything under the tabs. stocks.js swaps this part alone when Explore
// gives way to the list (a search, a sector, "All stocks") and back, so the
// search box above it is never rebuilt under the keyboard.
// c.explore: the Explore page (e above), or null for the list.
// c.bar: { title, n } when the list was opened from Explore: a Back line.
export function marketsBody2(c) {
  if (c.explore) return explore2(c.explore);
  return `
    ${c.bar ? `<div class="m2-bar"><button type="button" class="u-tap" data-m2-back aria-label="Back to Markets" data-track="m2_back">${icon("back", { size: 22 })}</button><b>${escapeHtml(c.bar.title)}</b>${c.bar.n == null ? "" : `<span class="u-num">${count(c.bar.n)}</span>`}</div>` : ""}
    ${c.fundHead != null ? `<div class="m2-fundhead" id="fund-head">${c.fundHead}</div>` : ""}
    ${c.goalOpen ? "" : chips(c)}
    <div id="market-mood-slot"${c.bar || c.fundHead ? " hidden" : ""}>${c.bar || c.fundHead ? "" : c.moodHtml}</div>
    ${c.ai ? `
      <div class="m2-ai">
        <div class="top"><b>Saathi's filter</b><span>${count(c.ai.n)} ${c.ai.n === 1 ? "match" : "matches"} for “${escapeHtml(c.ai.query)}”</span><button type="button" class="u-chip" id="ai-search-clear">Clear</button></div>
        ${c.ai.why ? `<p>${escapeHtml(c.ai.why)}</p>` : ""}
      </div>` : ""}
    <div id="stocks-grid-host" data-total="${c.total}">${c.listHtml}</div>`;
}

// c: { q, asking, kind, counts, sortLabel, sortOn, sector, mfBucket, mfPlan,
//      cashChip, moodHtml, ai: { query, n, why } | null, total, listHtml,
//      explore, bar }
export function marketsView2(c) {
  return `
    <div class="m2">
      <h1 class="m2-h1">Markets</h1>
      ${searchBox(c)}
      ${tabs(c)}
      <div class="m2-body" id="m2-body">${marketsBody2(c)}</div>
    </div>`;
}

// The page before the full list of instruments has arrived: same shape, no data.
export function marketsSkeleton2(moodHtml, explore) {
  const row = `<div class="m2-row m2-row-wait"><span class="u-pin m2-pin-wait"></span><span class="who"><i class="m2-sk w3"></i><i class="m2-sk w2"></i></span><span class="amt"><i class="m2-sk w1"></i><i class="m2-sk w2"></i></span></div>`;
  const card = `<span class="m2-card m2-card-wait"><span class="top"><span class="u-pin m2-pin-wait"></span></span><i class="m2-sk w3"></i><i class="m2-sk w1"></i></span>`;
  return `
    <div class="m2" aria-busy="true">
      <h1 class="m2-h1">Markets</h1>
      <div class="m2-search">${icon("search", { size: 20 })}<input type="search" placeholder="Loading the markets…" disabled /></div>
      <div class="m2-tabs"><span class="m2-tab on">Stocks</span><span class="m2-tab">ETFs</span><span class="m2-tab">Mutual funds</span><span class="m2-tab">Watchlist</span></div>
      <div class="m2-body">${explore ? `
        <div class="m2-x">
          <section class="m2-sec"><h2>Big names</h2><div class="m2-cards big">${card.repeat(6)}</div></section>
          <section class="m2-sec"><h2>Sectors</h2><div class="m2-sectors"><span class="u-chip">Auto</span><span class="u-chip">Banking</span><span class="u-chip">IT</span><span class="u-chip">All sectors</span></div></section>
          <div id="market-mood-slot">${moodHtml}</div>
        </div>` : `
        <div class="m2-chips"><span class="u-chip">Top by size</span><span class="u-chip">All sectors</span></div>
        <div id="market-mood-slot">${moodHtml}</div>
        <div class="stocks-grid m2-list">${row.repeat(10)}</div>`}
      </div>
    </div>`;
}

/** One match in the search box: the same row as in the lists. `change` is in percent. */
export function searchHit2(inst, price, change) {
  const has = change != null && Number.isFinite(change);
  return `${lead(inst, { eager: true })}
    <span class="amt u-num">${price > 0 ? `<b>${formatPrice(Math.round(price * 100))}</b>` : ""}${has ? `<span class="${change > 0 ? "up" : change < 0 ? "down" : "dim"}">${formatPct(change / 100, { sign: true })}</span>` : ""}</span>`;
}

export const recentIcon2 = icon("clock", { size: 18 });
