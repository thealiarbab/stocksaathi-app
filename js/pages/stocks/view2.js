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
import { icon } from "../../components/icons.js";
import { formatPrice, formatPct } from "../../money.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";
import { pinClass, pinText, shortName } from "../stock/view2.js";

const count = (n) => Number(n).toLocaleString("en-IN");

// The quiet line under a name: ticker and sector; for a fund, its plan and
// category (the fund house is already in the name).
function subLine(inst) {
  if (inst.kind === "MF") {
    const cat = inst.category_bucket || inst.sector;
    const bits = [inst.plan_type ? `${inst.plan_type} plan` : "", cat && cat !== "Unknown" ? cat : ""].filter(Boolean);
    return bits.length ? bits.join(", ") : (inst.amc || inst.symbol);
  }
  return inst.sector && inst.sector !== "Unknown" ? `${inst.symbol}, ${inst.sector}` : inst.symbol;
}

function lead(inst) {
  return `
    <span class="u-pin ${pinClass(inst.symbol)}" aria-hidden="true">${escapeHtml(pinText(inst, inst.symbol))}</span>
    <span class="who"><b>${escapeHtml(shortName(inst, inst.symbol))}</b><span>${escapeHtml(subLine(inst))}</span></span>`;
}

// Inside of a row that is waiting for its price.
export function rowStubInner2(inst) {
  return `${lead(inst)}<span class="stock-sparkline m2-spark"></span><span class="amt"><i class="m2-sk w1"></i><i class="m2-sk w2"></i></span>`;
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
    ? `<span class="m2-quiet">NAV</span>`
    : o.hasLive && Number.isFinite(o.changePct)
      ? `<span class="stock-change u-tag ${changeTagClass(o.changePct)}"${o.changeFp ? ` data-change-fp="${escapeAttr(o.changeFp)}"` : ""}>${formatPct(o.changePct, { sign: true })}</span>`
      : `<span class="stock-change u-tag flat">…</span>`;
  return `${lead(inst)}
    <span class="stock-sparkline m2-spark"${o.sparkFp ? ` data-spark-fp="${escapeAttr(o.sparkFp)}"` : ""}>${o.sparkSvg || (o.sparkWaiting ? `<i class="skeleton m2-sk-spark"></i>` : "")}</span>
    <span class="amt u-num">${price}${change}</span>
    ${o.wide ? `<span class="m2-vol u-num">${escapeHtml(o.volText || "")}</span><span class="m2-52">${o.bar52Html || ""}</span>` : ""}`;
}

// Column names, shown from 900 px where a row is a table line.
export function listHead2() {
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
export function mood2(mood, codaHtml, open) {
  if (!mood) {
    return `<div class="m2-mood" aria-busy="true" aria-label="Loading today's mood"><span class="top"><b>Today's mood</b></span><i class="m2-sk l1"></i><i class="m2-sk l2"></i></div>`;
  }
  const [tone, word] = MOOD[mood.temperature] || MOOD.mild;
  return `
    <button type="button" class="m2-mood${open ? " open" : ""}" data-m2-mood aria-expanded="${open ? "true" : "false"}" data-track="m2_mood">
      <span class="top"><b>Today's mood</b><span class="u-tag ${tone}">${word}</span></span>
      <span class="say">${escapeHtml(mood.narrative)}</span>
      ${codaHtml ? `<span class="you">${codaHtml}</span>` : ""}
    </button>`;
}

function pick(key, label, on) {
  return `<button type="button" class="u-chip pick${on ? " on" : ""}" data-m2-pick="${key}" aria-haspopup="dialog" data-track="m2_pick_${key}"><span>${escapeHtml(label)}</span>${icon("next", { size: 16 })}</button>`;
}

function tabs(c) {
  const tab = (kind, label, n) => `<button type="button" class="m2-tab${c.kind === kind ? " on" : ""}" data-kind="${kind}" role="tab" aria-selected="${c.kind === kind}">${label}${n != null ? `<span>${count(n)}</span>` : ""}</button>`;
  return `
    <div class="m2-tabs" role="tablist" aria-label="What to list">
      ${tab("EQUITY", "Stocks", c.counts.stocks)}${tab("ETF", "ETFs", c.counts.etfs)}${tab("MF", "Mutual funds", c.counts.funds)}${tab("watchlist", "Watchlist", c.counts.watchlist)}
    </div>`;
}

function chips(c) {
  const out = [pick("sort", c.sortLabel, c.sortOn)];
  if (c.kind === "EQUITY") out.push(pick("sector", c.sector === "all" ? "All sectors" : c.sector, c.sector !== "all"));
  if (c.kind === "MF") {
    out.push(pick("mfcat", c.mfBucket === "all" ? "All categories" : c.mfBucket, c.mfBucket !== "all"));
    out.push(pick("mfplan", c.mfPlan === "all" ? "All plans" : `${c.mfPlan} plans`, c.mfPlan !== "all"));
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

// c: { q, asking, kind, counts, sortLabel, sortOn, sector, mfBucket, mfPlan,
//      cashChip, moodHtml, ai: { query, n, why } | null, total, listHtml }
export function marketsView2(c) {
  return `
    <div class="m2">
      <h1 class="m2-h1">Markets</h1>
      ${searchBox(c)}
      ${tabs(c)}
      ${chips(c)}
      <div id="market-mood-slot">${c.moodHtml}</div>
      ${c.ai ? `
        <div class="m2-ai">
          <div class="top"><b>Saathi's filter</b><span>${count(c.ai.n)} ${c.ai.n === 1 ? "match" : "matches"} for “${escapeHtml(c.ai.query)}”</span><button type="button" class="u-chip" id="ai-search-clear">Clear</button></div>
          ${c.ai.why ? `<p>${escapeHtml(c.ai.why)}</p>` : ""}
        </div>` : ""}
      <div id="stocks-grid-host" data-total="${c.total}">${c.listHtml}</div>
    </div>`;
}

// The page before the full list of instruments has arrived: same shape, no data.
export function marketsSkeleton2(moodHtml) {
  const row = `<div class="m2-row m2-row-wait"><span class="u-pin m2-pin-wait"></span><span class="who"><i class="m2-sk w3"></i><i class="m2-sk w2"></i></span><span class="amt"><i class="m2-sk w1"></i><i class="m2-sk w2"></i></span></div>`;
  return `
    <div class="m2" aria-busy="true">
      <h1 class="m2-h1">Markets</h1>
      <div class="m2-search">${icon("search", { size: 20 })}<input type="search" placeholder="Loading the markets…" disabled /></div>
      <div class="m2-tabs"><span class="m2-tab on">Stocks</span><span class="m2-tab">ETFs</span><span class="m2-tab">Mutual funds</span><span class="m2-tab">Watchlist</span></div>
      <div class="m2-chips"><span class="u-chip">Top by size</span><span class="u-chip">All sectors</span></div>
      <div id="market-mood-slot">${moodHtml}</div>
      <div class="stocks-grid m2-list">${row.repeat(10)}</div>
    </div>`;
}
