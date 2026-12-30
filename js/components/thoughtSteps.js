// =============================================================================
// THOUGHT STEPS: what Saathi is doing while it works, shown in the reply
// bubble, then folded into one row above the answer.
//
// Until 30 Dec 2026 the live view showed four sentences of the model's thinking,
// a brain icon, and each lookup as two lines with a pill. The thinking already
// told the answer, so a student read it three times (owner: "too crowded"). Now:
//   - a drawing (components/thinkArt.js) whose windows light up as lookups return;
//   - ONE line that says what is happening, changing in place: the lookup that is
//     running, or the short title the model gives its own step;
//   - one row for each finished lookup with its receipt, the number it fetched.
// When the answer starts it all folds into one quiet row. A tap opens the sheet
// "How Saathi got this" with every step.
//
// Display only. Nothing here is saved into the text the model reads back.
// =============================================================================

import { icon } from "./icons.js";
import { isUi2 } from "../features/ui2.js";
import { openSheet } from "./pickSheet.js";
import { thinkArt, lightWindows } from "./thinkArt.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = (n) => "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Shown until the model names its first step. Only what is really going on: a
// "yo" is not "Reading the charts" (owner, 24 Nov).
const FIRST = { en: "Reading your question", hi: "Aapka sawaal padh raha hoon" };
const THINK = { en: "Thinking it through", hi: "Soch raha hoon" };
const WRITE = { en: "Putting it together", hi: "Jawab bana raha hoon" };
const FIRST_MS = 1600;

// The smaller line under each step.
const SUB = {
  get_stock_price: ["Fetching the latest quote", "Last traded price"],
  get_crypto_price: ["Fetching the latest quote", "Latest price"],
  get_fundamentals: ["Fetching company numbers", "Fundamentals retrieved"],
  get_user_portfolio: ["Reading your holdings", "Holdings retrieved"],
  get_trade_history: ["Reading your trade log", "Trades retrieved"],
  get_watchlist: ["Reading your watchlist", "Watchlist retrieved"],
  get_limit_orders: ["Reading your queued orders", "Orders retrieved"],
  get_market_news: ["Searching the headlines", "Headlines retrieved"],
  get_move_reason: ["Checking the news, the market and the volume", "News, market and volume of that session"],
  get_market_reason: ["Reading the indices, sectors and that day's reports", "Indices, sectors and reports of that session"],
  get_policy_news: ["Reading the reports and official notices", "Reports and official notices"],
  get_calendar: ["Loading the dates ahead", "NSE, RBI and US Fed dates"],
  search_stocks: ["Searching NSE and BSE", "Matches found"],
  read_chart: ["Loading daily closes", "Daily closes from the exchange"],
  get_index: ["Loading index levels", "Index closes from the exchange"],
  compare_stocks: ["Loading fundamentals for the group", "From the fundamentals store"],
  get_profit_and_loss: ["Adding up your trades", "From your trades and holdings"],
  get_popular_on_stocksaathi: ["Counting what students traded", "Practice trades on StockSaathi"],
  get_fii_dii: ["Loading institutional flows", "NSE's FII and DII figures"],
  get_ipo_calendar: ["Loading the IPO list", "IPOs announced on NSE"],
  estimate_charges_and_tax: ["Working out real-world costs", "FY 2026-27 charges and tax rates"],
  get_corporate_actions: ["Loading dividends and splits", "Five years of dividends and splits"],
  get_mutual_fund: ["Searching AMFI's fund list", "NAV from AMFI"],
  screen_stocks: ["Ranking about 3,800 companies", "Ranked from the fundamentals store"],
  get_market_movers: ["Reading NSE's end-of-day file", "From NSE's end-of-day file"],
  check: ["Matching every number to a lookup", "Numbers checked"],
};

export function createTrace() {
  return { t0: Date.now(), groups: [], think: "", thoughts: [], answerAt: 0, endAt: 0 };
}

function args(tc) {
  try { const a = tc?.function?.arguments; return typeof a === "string" ? JSON.parse(a || "{}") : (a || {}); } catch { return {}; }
}

const POLICY = {
  sebi: "SEBI", rbi: "RBI", economy: "inflation and growth", budget: "the Budget", tax: "tax", oil: "crude oil", rupee: "the rupee", gold: "gold",
  trade: "trade and tariffs", results: "company results", ipo: "IPOs", foreign_investors: "foreign investors", global: "world markets",
};
function toolLabel(name, a, done) {
  const sym = String(a.symbol || a.ticker || a.coin || "").toUpperCase();
  const q = String(a.query || "").trim();
  const T = (run, fin) => (done ? fin : run);
  switch (name) {
    case "get_stock_price": return T(`Checking ${sym || "the"} price`, `Checked ${sym || "the"} price`);
    case "get_crypto_price": return T(`Checking ${sym || "the coin"} price`, `Checked ${sym || "the coin"} price`);
    case "get_fundamentals": return T(`Pulling ${sym || "company"} numbers`, `Pulled ${sym || "company"} numbers`);
    case "get_user_portfolio": return T("Opening your portfolio", "Opened your portfolio");
    case "get_trade_history": return T("Reading your trades", "Read your trades");
    case "get_watchlist": return T("Opening your watchlist", "Opened your watchlist");
    case "get_limit_orders": return T("Checking your orders", "Checked your orders");
    case "get_market_news": {
      const on = [].concat(a.symbols || []).filter(Boolean).slice(0, 3).join(", ") || String(a.topic || "").trim();
      return T(on ? `Reading news on ${on}` : "Reading the latest news", on ? `Read news on ${on}` : "Read the latest news");
    }
    case "get_move_reason": return T(`Finding out why ${sym || "it"} moved`, `Checked why ${sym || "it"} moved`);
    case "get_market_reason": {
      const day = String(a.day || "").trim();
      const on = !day || /^today$/i.test(day) ? "" : ` (${day.slice(0, 16)})`;
      return T(`Finding out what moved the market${on}`, `Checked what moved the market${on}`);
    }
    case "get_policy_news": {
      const on = POLICY[String(a.subject || "").toLowerCase()] || "the news";
      return T(`Reading the latest on ${on}`, `Read the latest on ${on}`);
    }
    case "get_calendar": return T("Looking at the dates ahead", "Looked at the dates ahead");
    case "search_stocks": return T(q ? `Searching “${q}”` : "Searching stocks", q ? `Searched “${q}”` : "Searched stocks");
    case "read_chart": return T(`Reading the ${sym || "stock"} chart`, `Read the ${sym || "stock"} chart`);
    case "screen_stocks": {
      const by = { pe: "P/E", pb: "P/B", market_cap: "size", roe: "ROE", dividend_yield: "dividend yield", debt_to_equity: "debt", eps: "EPS" }[String(a.sort || "market_cap").toLowerCase()] || "size";
      const dir = String(a.direction || "desc").toLowerCase() === "asc" ? "lowest" : "highest";
      const where = a.sector ? ` in ${a.sector}` : a.top_by_size ? ` among the ${a.top_by_size} largest` : " across the market";
      return T(`Screening for the ${dir} ${by}${where}`, `Screened the ${dir} ${by}${where}`);
    }
    case "compare_stocks": {
      const n = Array.isArray(a.symbols) ? a.symbols.length : 0;
      return T(`Comparing ${n || "the"} companies`, `Compared ${n || "the"} companies`);
    }
    case "get_profit_and_loss": return T("Working out your profit and loss", "Worked out your profit and loss");
    case "get_popular_on_stocksaathi": return T("Checking what students are buying", "Checked what students are buying");
    case "get_fii_dii": return T("Checking what big investors bought and sold", "Checked what big investors bought and sold");
    case "get_ipo_calendar": return T("Looking at the IPO list", "Looked at the IPO list");
    case "estimate_charges_and_tax": return T("Working out charges and tax", "Worked out charges and tax");
    case "get_index": {
      const names = (Array.isArray(a.indices) ? a.indices : [a.indices || a.index]).filter(Boolean).map(String);
      const what = names.length === 1 ? names[0] : names.length ? `${names.length} indices` : "the index";
      return T(`Checking ${what}`, `Checked ${what}`);
    }
    case "get_corporate_actions": return T(`Looking up ${sym || "the company"}'s dividends and splits`, `Looked up ${sym || "the company"}'s dividends and splits`);
    case "get_mutual_fund": return T(`Looking up the fund${a.query ? ` "${String(a.query).slice(0, 28)}"` : ""}`, `Looked up the fund${a.query ? ` "${String(a.query).slice(0, 28)}"` : ""}`);
    case "get_market_movers": {
      const k = String(a.kind || "gainers").toLowerCase();
      const what = k === "losers" ? "top losers" : k === "volume" ? "most traded stocks" : "top gainers";
      return T(`Finding the ${what}`, `Found the ${what}`);
    }
    default: return T("Looking that up", "Looked it up");
  }
}

// The number the step fetched, from the tool's own result. Format only.
function receipt(name, facts) {
  if (!facts || typeof facts !== "object") return null;
  const pct = (v) => (Number.isFinite(v) ? { v: `${v > 0 ? "+" : ""}${v.toFixed(2)}%`, dir: v > 0 ? "up" : v < 0 ? "down" : "" } : null);
  const count = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  switch (name) {
    case "get_stock_price":
    case "get_crypto_price": {
      if (!Number.isFinite(facts.price_inr)) return null;
      const p = pct(facts.day_change_pct);
      return { text: inr(facts.price_inr), extra: p?.v, dir: p?.dir };
    }
    case "get_user_portfolio":
      return Number.isFinite(facts.holdings_count) ? { text: count(facts.holdings_count, "holding") } : null;
    case "get_trade_history": {
      const n = Array.isArray(facts.trades) ? facts.trades.length : facts.count;
      return Number.isFinite(n) ? { text: count(n, "trade") } : null;
    }
    case "get_watchlist": {
      const n = Array.isArray(facts.items) ? facts.items.length : Array.isArray(facts.watchlist) ? facts.watchlist.length : facts.count;
      return Number.isFinite(n) ? { text: count(n, "stock") } : null;
    }
    case "get_limit_orders": {
      const n = Array.isArray(facts.orders) ? facts.orders.length : facts.count;
      return Number.isFinite(n) ? { text: count(n, "order") } : null;
    }
    case "get_market_news": {
      const n = Array.isArray(facts.headlines) ? facts.headlines.length : facts.count;
      return Number.isFinite(n) ? { text: count(n, "headline") } : null;
    }
    case "get_move_reason": {
      const p = pct(facts.change_pct);
      const n = (facts.news_around_that_session || []).length;
      return p ? { text: n ? count(n, "report") : "No reports", extra: p.v, dir: p.dir } : null;
    }
    case "get_market_reason": {
      const n = Array.isArray(facts.indices) ? facts.indices[0] : null;
      const p = n ? pct(Number(n.change_pct)) : null;
      return p ? { text: n.name, extra: p.v, dir: p.dir } : null;
    }
    case "get_policy_news":
      return Number.isFinite(facts.count) ? { text: count(facts.count, "report") } : null;
    case "get_calendar": {
      const n = ["market_dates", "company_meetings", "ipos_opening", "splits_and_bonuses"].reduce((a, k) => a + (Array.isArray(facts[k]) ? facts[k].length : 0), 0);
      return { text: count(n, "date") };
    }
    case "search_stocks":
      return Number.isFinite(facts.count) ? { text: `${facts.count} match${facts.count === 1 ? "" : "es"}` } : null;
    case "read_chart": {
      const v = Number(facts.change_pct);
      return Number.isFinite(+facts.price_inr) ? { text: inr(+facts.price_inr), extra: Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(2)}%` : "", dir: v > 0 ? "up" : v < 0 ? "down" : "" } : null;
    }
    case "screen_stocks": {
      const top = Array.isArray(facts.results) ? facts.results[0] : null;
      if (!top) return null;
      const n = facts.results.length;
      return { text: `${n} compan${n === 1 ? "y" : "ies"}`, extra: `${top.symbol} first` };
    }
    case "compare_stocks": {
      const n = Array.isArray(facts.results) ? facts.results.length : 0;
      return n ? { text: `${n} compan${n === 1 ? "y" : "ies"}`, extra: facts.results[0]?.symbol ? `${facts.results[0].symbol} first` : "" } : null;
    }
    case "get_profit_and_loss": {
      const v = Number(facts.booked_profit_inr);
      return Number.isFinite(v) ? { text: `${v < 0 ? "−" : "+"}${inr(Math.abs(v))} booked`, dir: v > 0 ? "up" : v < 0 ? "down" : "" } : null;
    }
    case "get_popular_on_stocksaathi": {
      const top = Array.isArray(facts.results) ? facts.results[0] : null;
      return top ? { text: top.symbol, extra: `${top.buyers} buyers` } : null;
    }
    case "get_fii_dii": {
      const d = Array.isArray(facts.days) ? facts.days[0] : null;
      const v = d ? Number(d.foreign_net_cr) : NaN;
      return Number.isFinite(v) ? { text: `Foreign ${v < 0 ? "−" : "+"}₹${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`, dir: v > 0 ? "up" : v < 0 ? "down" : "" } : null;
    }
    case "get_ipo_calendar": {
      const open = Array.isArray(facts.open_now) ? facts.open_now.length : 0;
      const soon = Array.isArray(facts.opening_soon) ? facts.opening_soon.length : 0;
      return { text: `${open} open`, extra: `${soon} soon` };
    }
    case "estimate_charges_and_tax": {
      const v = Number(facts.charges ? facts.charges.total_inr : facts.total_charges_inr);
      return Number.isFinite(v) ? { text: `${inr(v)} in charges` } : null;
    }
    case "get_index": {
      const top = Array.isArray(facts.results) ? facts.results.find((r) => !r.error) : null;
      if (!top) return null;
      const v = Number(top.change_pct);
      return { text: `${top.name} ${Number(top.level).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, extra: Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(2)}%` : "", dir: v > 0 ? "up" : v < 0 ? "down" : "" };
    }
    case "get_corporate_actions": {
      const d = Array.isArray(facts.dividends) ? facts.dividends.length : 0;
      const sp = Array.isArray(facts.splits_or_bonuses) ? facts.splits_or_bonuses.length : 0;
      return { text: `${d} dividend${d === 1 ? "" : "s"}`, extra: sp ? `${sp} split${sp === 1 ? "" : "s"}` : "" };
    }
    case "get_mutual_fund": {
      const top = Array.isArray(facts.results) ? facts.results[0] : null;
      return top && Number.isFinite(Number(top.nav_inr)) ? { text: `NAV ${inr(Number(top.nav_inr))}`, extra: top.nav_date ? String(top.nav_date) : "" } : null;
    }
    case "get_market_movers": {
      const top = Array.isArray(facts.results) ? facts.results[0] : null;
      if (!top) return null;
      const v = Number(top.change_pct);
      return { text: top.symbol, extra: Number.isFinite(v) ? `${v > 0 ? "+" : ""}${v.toFixed(2)}%` : "", dir: v > 0 ? "up" : v < 0 ? "down" : "" };
    }
    case "get_fundamentals": {
      const pe = facts.pe ?? facts.pe_ratio ?? facts.trailingPE;
      return Number.isFinite(pe) ? { text: `P/E ${Number(pe).toFixed(1)}` } : null;
    }
    default: return null;
  }
}

// Feed an agent onStep event into the trace.
export function traceStep(trace, st) {
  if (!trace || !st) return;
  const last = trace.groups[trace.groups.length - 1];
  if (st.action !== "figure_check") {
    for (const g of trace.groups) for (const x of g.steps) {
      if (x.name === "check" && x.state === "run") { x.state = "done"; x.label = "Double-checked the numbers"; x.ms = Date.now() - x.t; }
    }
  }
  if (st.action === "narration" && st.text) {
    trace.groups.push({ text: clip(st.text, 220), steps: [] });
  } else if (st.action === "tool_calls") {
    const g = last && !last.steps.length ? last : (trace.groups.push({ text: "", steps: [] }), trace.groups[trace.groups.length - 1]);
    for (const tc of st.calls || []) {
      const name = tc?.function?.name || "";
      const a = args(tc);
      g.steps.push({ name, a, state: "run", label: toolLabel(name, a, false), t: Date.now() });
    }
  } else if (st.action === "tool_results") {
    const running = trace.groups.flatMap((g) => g.steps).filter((s) => s.state === "run");
    (st.lookups || []).forEach((lk, i) => {
      const s = running[i];
      if (!s) return;
      s.state = lk?.status === "returned" ? "done" : "fail";
      s.label = s.state === "done" ? toolLabel(s.name, s.a, true) : `Couldn't get ${toolLabel(s.name, s.a, false).replace(/^\w+\s/, "")}`;
      s.r = s.state === "done" ? receipt(s.name, lk.facts) : null;
      s.ms = Date.now() - s.t;
    });
  } else if (st.action === "figure_check") {
    trace.groups.push({ text: "", steps: [{ name: "check", a: {}, state: "run", label: "Double-checking the numbers", t: Date.now() }] });
  }
}

// Summaries can mention the instructions; those lines are never shown.
// ("marker" and "calls ... in parallel" were added 24 Nov 2026: "the last line
// being the ask marker" showed in the breakdown sheet.)
const HIDE_RE = /\b(system prompt|system message|the system|instructions?|the rules?|tools?|function call|app context|context block|dossier|runtime|the brief|stocksaathi_|json|the user|the student|lookup record|markers?|in parallel|calls? (?:are|is|can)|bullets?|bold|label(?:s|ling)?|format(?:s|ting)?|layout|headings?|word(?:ing| count)|columns?|draft(?:s|ing)?|closing question|follow-?up)\b|<\/?\w+>|\b[a-z]+(?:_[a-z]+)+\b|\[\[/i;
// What the model says about its own thinking. Since 30 Dec 2026 that is a short
// title for each step ("Comparing the two banks"), one a line, which becomes the
// line on screen. A backup model still sends sentences: those stay in the sheet.
// Lines that talk about the setup are dropped, and so is any emoji.
const TITLE_MAX = 80;
export function traceReasoning(trace, delta) {
  if (!trace || !delta) return;
  trace.think += delta;
  const parts = trace.think.split(/(?<=[.!?])\s+|\n+/);
  trace.think = parts.pop() || "";                     // the unfinished tail
  for (let p of parts) {
    p = p.replace(/\*\*/g, "").replace(/^[-*•#\s]+/, "").replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").trim();
    if (p.length < 6 || p.length > 240 || HIDE_RE.test(p)) continue;
    // A title: "Weighing how higher rates affect share valuations."
    if (p.length <= TITLE_MAX && (/^\p{Lu}[\p{L}-]*ing\b/u.test(p) || !/[.!?:]$/.test(p))) {
      p = p.replace(/\.$/, "");
      trace.title = p; trace.titleAt = Date.now();
    } else if (p.length < 12) continue;
    if (trace.thoughts[trace.thoughts.length - 1] !== p) trace.thoughts.push(p);
    if (trace.thoughts.length > 40) trace.thoughts.shift();
  }
}

function clip(s, n) { s = String(s || "").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; }

const candle = `<span class="ts-candle" aria-hidden="true"><i></i><i></i><i></i></span>`;
const tick = `<svg class="ts-tick" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.2 8.3l2 2 3.8-4.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const cross = `<svg class="ts-tick ts-x" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

function subLine(s) {
  if (s.state === "fail") return "Couldn't get it this time";
  const pair = SUB[s.name] || ["Looking it up", "Retrieved"];
  return s.state === "run" ? pair[0] : pair[1];
}
function stepInner(s) {
  const right = s.state === "run"
    ? `<span class="ts-pill is-run">Running</span>`
    : s.state === "fail"
      ? `<span class="ts-pill is-fail">Missed</span>`
      : s.r
        ? `<span class="ts-rcpt">${esc(s.r.text)}${s.r.extra ? `<b class="${s.r.dir === "up" ? "positive" : s.r.dir === "down" ? "negative" : ""}">${esc(s.r.extra)}</b>` : ""}</span>`
        : `<span class="ts-pill is-done">Done</span>`;
  const t = s.ms ? `, ${(s.ms / 1000).toFixed(1)}s` : "";
  return `<span class="ts-ico">${s.state === "run" ? candle : s.state === "done" ? tick : cross}</span><span class="ts-text"><span class="ts-label">${esc(s.label)}</span><span class="ts-sub">${esc(subLine(s))}${t}</span></span><span class="ts-right">${right}</span>`;
}
// A batch: more than BATCH_AT steps in one round fold into one row with a
// small market tape (owner, 24 Nov: 20 price rows cluttered the chat).
const BATCH_AT = 3;
const NOUN = {
  get_stock_price: ["price", "prices"], get_crypto_price: ["price", "prices"],
  get_fundamentals: ["company", "companies"], get_market_news: ["news search", "news searches"], get_move_reason: ["move", "moves"],
  search_stocks: ["search", "searches"],
};
function batchLabel(g) {
  const steps = g.steps;
  const done = steps.filter((x) => x.state !== "run").length;
  const names = new Set(steps.map((x) => x.name));
  const n = steps.length;
  const noun = names.size === 1 && NOUN[[...names][0]] ? NOUN[[...names][0]][n === 1 ? 0 : 1] : (n === 1 ? "lookup" : "lookups");
  const running = done < n;
  const verb = names.size === 1 && [...names][0] === "get_fundamentals" ? (running ? "Pulling" : "Pulled") : (running ? "Checking" : "Checked");
  return { text: `${verb} ${n} ${noun}`, sub: running ? `${done} of ${n} back` : `${(Math.max(...steps.map((x) => x.ms || 0)) / 1000).toFixed(1)}s`, running };
}
function stepSym(st) {
  const a = st.a || {};
  const sym = String(a.symbol || a.ticker || a.coin || "").toUpperCase();
  if (sym) return sym;
  const m = String(st.label || "").match(/\b([A-Z][A-Z0-9&-]{1,14})\b/);
  return m ? m[1] : "";
}
function tapeHtml(g) {
  const done = g.steps.filter((x) => x.state !== "run");
  const shown = done.slice(0, 5);
  const chips = shown.map((x) => {
    const sym = stepSym(x) || "·";
    const dir = x.state === "fail" ? "is-fail" : x.r?.dir === "up" ? "is-up" : x.r?.dir === "down" ? "is-down" : "";
    return `<span class="ts-tape-i ${dir}">${esc(sym)}</span>`;
  }).join("");
  const more = g.steps.length - shown.length;
  return `<span class="ts-tape" aria-hidden="true">${chips}${more > 0 ? `<span class="ts-tape-more">+${more}</span>` : ""}</span>`;
}
function batchHeadInner(g) {
  const b = batchLabel(g);
  return `<span class="ts-ico">${b.running ? candle : tick}</span><span class="ts-text"><span class="ts-label">${esc(b.text)}</span><span class="ts-sub">${esc(b.sub)}</span></span>${tapeHtml(g)}<svg class="ts-chev2" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function stepsHtml(groups) {
  return groups.map((g) => `
    <div class="ts-group">
      ${g.text ? `<p class="ts-narr">${esc(g.text)}</p>` : ""}
      ${g.steps.length > BATCH_AT
        ? `<div class="ts-batch"><button type="button" class="ts-batch-head" aria-expanded="false">${batchHeadInner(g)}</button><div class="ts-batch-body"><div class="ts-batch-in"><ul class="ts-steps">${g.steps.map((s) => `<li class="ts-step is-${s.state}">${stepInner(s)}</li>`).join("")}</ul></div></div></div>`
        : g.steps.length ? `<ul class="ts-steps">${g.steps.map((s) => `<li class="ts-step is-${s.state}">${stepInner(s)}</li>`).join("")}</ul>` : ""}
    </div>`).join("");
}

function secs(trace) {
  const end = trace.answerAt || trace.endAt || Date.now();
  return Math.max(1, Math.round((end - trace.t0) / 1000));
}
function lookups(trace) { return trace.groups.flatMap((g) => g.steps).filter((s) => s.state === "done" && s.name !== "check").length; }

// The line on screen: a running lookup, else the model's newest title, else a
// plain word for the moment.
export function nowLine(trace, { hinglish = false, now = Date.now() } = {}) {
  const lang = hinglish ? "hi" : "en";
  const steps = trace.groups.flatMap((g) => g.steps);
  const run = steps.filter((s) => s.state === "run");
  if (run.length === 1) return run[0].label;
  if (run.length) {
    const g = trace.groups.find((x) => x.steps.includes(run[0]));
    return g && g.steps.length === run.length ? batchLabel(g).text : `Checking ${run.length} more`;
  }
  const back = Math.max(0, ...steps.map((s) => s.t + (s.ms || 0)));
  if (trace.title && trace.titleAt > back) return trace.title;
  if (steps.length) return WRITE[lang];
  return now - trace.t0 < FIRST_MS ? FIRST[lang] : THINK[lang];
}

// Finished lookups, one short row each: a round of many is one row, and of a
// long list only the newest stay.
const LIVE_ROWS = 4;
export function doneRows(trace) {
  const rows = [];
  for (const g of trace.groups) {
    const steps = g.steps.filter((s) => s.state !== "run");
    if (g.steps.length > BATCH_AT) {
      if (steps.length) rows.push({ state: "done", label: steps.length === g.steps.length ? batchLabel(g).text : `Checked ${steps.length} of ${g.steps.length}`, r: null });
    } else rows.push(...steps);
  }
  const more = rows.length - LIVE_ROWS;
  return more > 0 ? [{ state: "done", label: `${more + 1} earlier lookups`, r: null }, ...rows.slice(more + 1)] : rows;
}
function rowHtml(s) {
  const r = s.state === "fail" ? "" : s.r;
  return `<span class="ts-ico">${s.state === "fail" ? cross : tick}</span><span class="ts-dlabel">${esc(s.label)}</span>${r ? `<span class="ts-dres">${esc(r.text)}${r.extra ? ` <b class="${r.dir === "up" ? "positive" : r.dir === "down" ? "negative" : ""}">${esc(r.extra)}</b>` : ""}</span>` : ""}`;
}

// The empty live block. paintLiveTrace() fills it and then patches only what
// changed: redrawing it whole twice a second restarted every animation and
// made it flicker (owner, 24 Nov).
export function liveTraceHtml(trace = null, { hinglish = false } = {}) {
  const line = trace ? nowLine(trace, { hinglish }) : FIRST[hinglish ? "hi" : "en"];
  return `<div class="ts-live">${thinkArt()}<div class="ts-head"><span class="ts-word" role="status">${esc(line)}</span><span class="ts-secs" aria-hidden="true"></span></div><ul class="ts-done"></ul></div>`;
}

export function paintLiveTrace(host, trace, { hinglish = false } = {}) {
  if (!host || !trace) return;
  let root = host.querySelector(".ts-live");
  if (!root) { host.innerHTML = liveTraceHtml(trace, { hinglish }); root = host.querySelector(".ts-live"); }
  const line = nowLine(trace, { hinglish });
  const w = root.querySelector(".ts-word");
  if (w.textContent !== line) {
    w.textContent = line;
    w.classList.remove("ts-swap"); void w.offsetWidth; w.classList.add("ts-swap");
  }
  // Seconds only once the wait is worth counting.
  const n = secs(trace), sec = n >= 4 ? `${n}s` : "";
  const se = root.querySelector(".ts-secs");
  if (se.textContent !== sec) se.textContent = sec;

  // Rows by position; a row changes only if its words changed.
  const ul = root.querySelector(".ts-done");
  const rows = doneRows(trace);
  rows.forEach((s, i) => {
    let li = ul.children[i];
    if (!li) { li = document.createElement("li"); ul.appendChild(li); }
    const cls = `is-${s.state}`, html = rowHtml(s);
    if (li.className !== cls) li.className = cls;
    if (li._h !== html) { li.innerHTML = html; li._h = html; }
  });
  while (ul.children.length > rows.length) ul.lastElementChild.remove();
  lightWindows(root, trace.groups.flatMap((g) => g.steps).filter((x) => x.state !== "run").length);
}

// The folded row above a finished answer. `idx` lets the page find the trace.
// New look (the Android app's drawing): under the question stands the box
// "Looked up", closed to one line; a tap opens one row for each lookup. (It stood
// open for the newest reply until 30 Dec 2026 and pushed the answer off a phone.)
// More than BOX_ROWS: the rest is in the sheet.
const BOX_ROWS = 4;
const TOOL_ICON = {
  get_user_portfolio: "bag", get_trade_history: "bag", get_limit_orders: "clock", get_watchlist: "save", get_market_news: "news", get_move_reason: "news", get_market_reason: "news", get_policy_news: "news", get_calendar: "calendar",
  search_stocks: "search", screen_stocks: "tune", estimate_charges_and_tax: "card", get_fundamentals: "book", get_ipo_calendar: "calendar",
  get_corporate_actions: "calendar", get_profit_and_loss: "bag", get_market_status: "clock", get_current_time: "clock",
};
function boxHtml(trace, idx, open) {
  const steps = trace.groups.flatMap((g) => g.steps).filter((s) => s.name !== "check");
  const shown = steps.length > BOX_ROWS ? steps.slice(0, BOX_ROWS - 1) : steps;
  const line = steps.length === 1 ? steps[0].label : `Checked ${steps.length} things`;
  return `<div class="ts-box${open ? " is-open" : ""}">
    <div class="ts-bhead"><button type="button" class="ts-btog" data-box-tog="${idx}" aria-expanded="${open}"><span class="ts-btick">${tick}</span><b class="ts-bopen">Looked up</b><b class="ts-bshut">${esc(line)}</b></button><button type="button" class="ts-binfo" data-trace="${idx}" aria-haspopup="dialog" aria-label="How Saathi got this">${icon("info", { size: 18 })}</button><button type="button" class="ts-barrow" data-box-tog="${idx}" tabindex="-1" aria-hidden="true">${icon("next", { size: 18 })}</button></div>
    <div class="ts-bbody"><ul>${shown.map((s) => `<li class="is-${s.state}"><span class="ts-bico">${icon(TOOL_ICON[s.name] || "rise", { size: 18 })}<i>${s.state === "fail" ? "!" : tick}</i></span><span class="ts-btext"><b>${esc(s.label)}</b><small>${esc(s.state === "fail" ? "Couldn't get it this time" : s.r?.extra && !s.r.dir ? s.r.extra : "")}${s.ms ? `${s.state === "fail" || (s.r?.extra && !s.r.dir) ? ", " : ""}${(s.ms / 1000).toFixed(1)}s` : ""}</small></span>${s.state !== "fail" && s.r ? `<span class="ts-bres">${esc(s.r.text)}${s.r.dir && s.r.extra ? `<small class="${s.r.dir}">${esc(s.r.extra)}</small>` : ""}</span>` : ""}</li>`).join("")}</ul>${steps.length > BOX_ROWS ? `<button type="button" class="ts-ball" data-trace="${idx}" aria-haspopup="dialog">Show all ${steps.length}</button>` : ""}</div>
  </div>`;
}

export function foldedTraceHtml(trace, idx, open = false) {
  if (!trace || (!trace.groups?.length && !trace.thoughts?.length)) return "";
  const n = lookups(trace);
  if (isUi2() && trace.groups.some((g) => g.steps.some((s) => s.name !== "check"))) return boxHtml(trace, idx, open);
  // Nothing was looked up: there is nothing to show for it.
  if (!n) return "";
  const label = `Checked ${n} thing${n === 1 ? "" : "s"}`;
  return `<button type="button" class="ts-fold" data-trace="${idx}" aria-haspopup="dialog">${tick}<span>${esc(label)}</span><span class="ts-chev" aria-hidden="true">›</span></button>`;
}

// "How Saathi got this": the whole breakdown, like GR-1's "Chain of thought"
// sheet: every thought line, then each narration with its ticked steps.
export function openTraceSheet(trace) {
  if (!trace) return;
  const all = trace.thoughts || [];
  const KEEP = 4;
  const thoughts = all.length
    ? `<ol class="ts-thoughts ts-all${all.length > KEEP ? " is-clipped" : ""}">${all.map((t, i) => `<li${i >= KEEP ? ' class="ts-extra"' : ""}>${esc(t)}</li>`).join("")}</ol>${all.length > KEEP ? `<button type="button" class="ts-more" aria-expanded="false">Show all ${all.length} steps</button>` : ""}` : "";
  const steps = trace.groups.length ? stepsHtml(trace.groups) : "";
  const n = lookups(trace);
  const meta = `<p class="ts-meta">${n ? `${n} lookup${n === 1 ? "" : "s"}` : "No lookups"}, ${secs(trace)} seconds</p>`;
  const note = `<div class="ts-note">${icon("info", { size: 18 })}<p><strong>Where these numbers come from.</strong> Your portfolio, the time and market status come from StockSaathi itself; every other figure comes from the lookups above. A step gets a tick only after its lookup came back.</p></div>`;
  openSheet({
    title: "How Saathi got this", className: "ts-sheet",
    html: `${meta}<div class="ts-replay">${thoughts}${steps}</div>${note}`,
    onMount(card) {
      card.addEventListener("click", (e) => {
        const more = e.target.closest(".ts-more");
        if (more) {
          const list = card.querySelector(".ts-thoughts.ts-all");
          const open = list.classList.toggle("is-clipped") === false;
          more.setAttribute("aria-expanded", String(open));
          more.textContent = open ? "Show fewer" : `Show all ${list.children.length} steps`;
          return;
        }
        const head = e.target.closest(".ts-batch-head");
        if (!head) return;
        const b = head.closest(".ts-batch");
        const open = !b.classList.contains("is-open");
        b.classList.toggle("is-open", open);
        head.setAttribute("aria-expanded", String(open));
      });
    },
  });
}

// A compact copy for saving on the message (display only).
export function freezeTrace(trace) {
  if (!trace) return null;
  const now = Date.now();
  return {
    t0: trace.t0, answerAt: trace.answerAt || now, endAt: now, think: "", thoughts: (trace.thoughts || []).slice(-24),
    groups: trace.groups.map((g) => ({ text: g.text, steps: g.steps.map((s) => ({ name: s.name, a: {}, state: s.state === "run" ? "done" : s.state, label: s.label, r: s.r || null, ms: s.ms || 0 })) })),
  };
}
