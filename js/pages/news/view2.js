// =============================================================================
// News, new look: a quick list. A rail of round pictures (All, My stocks,
// Watchlist, then each stock of the student's that is in the news), stories
// under their days, and one story as a sheet with Saathi's note.
//
// The feed, the outbound links, the count of reads and Saathi's notes are the
// ones of js/pages/news.js. A note is asked for when a story is opened, not
// for every row. Drawn after the app's own page (handover/news.md).
// =============================================================================

import { getState, subscribe } from "../../state.js";
import { currentUser } from "../../auth/accounts.js";
import { getInstrument } from "../../data/universe.js";
import { ensureUniverseLoaded } from "../../data/universeLoader.js";
import { getCachedQuotes, subscribeToQuotes, getQuoteBatch } from "../../data/marketData.js";
import { fmtRelativeTime } from "../../data/news.js";
import { formatPct, formatPrice, formatQty, deltaClass } from "../../money.js";
import { icon } from "../../components/icons.js";
import { morphHtml } from "../../components/morph.js";
import { openSheet } from "../../components/pickSheet.js";
import { toast } from "../../components/toast.js";
import { go } from "../../navigation.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";
import { pin, shortName } from "../stock/view2.js";
import { askTake, fetchStories, onTake, openArticle, storyTickers, takeOf } from "../news.js";

const PAGE = 30;
const DAY = 86_400_000;
const istDay = (ms) => new Date(ms + 19_800_000).toISOString().slice(0, 10);

// Kept while the student is on another page, so Back finds the same list.
let stories = [];
let savedAt = 0;
let pick = "all";            // all | mine | watch | a symbol
let shown = PAGE;
let quotes = {};
const places = new Map();    // history entry -> scroll place

const known = (sym) => { const i = getInstrument(sym); return i && !i._stub ? i : null; };
const nameOf = (sym) => shortName(getInstrument(sym), sym);
function railName(sym) {
  const w = nameOf(sym).split(/\s+/);
  const two = w.slice(0, 2).join(" ");
  return two.length <= 13 ? two : w[0];
}
const held = () => Object.keys(getState().holdings || {}).filter((s) => !s.startsWith("MF_"));
const watched = () => getState().watchlist || [];
const names = (n) => [...new Set(storyTickers(n))].filter(known);
const quoteOf = (sym) => { const q = quotes[sym]; return q && q.source !== "synthetic" && q.pricePaise > 0 ? q : null; };
const changeOf = (sym) => { const c = quoteOf(sym)?.changePct; return Number.isFinite(c) ? c : null; };

/** For Home: the stock whose logo stands beside a story, or "". */
export const storySymbol = (n) => { const all = names(n); const mine = held(); return all.find((s) => mine.includes(s)) || all[0] || ""; };

/** The stock that stands beside a story that names several. */
function beside(n) {
  const all = names(n);
  const mine = held();
  const seen = watched();
  return (all.includes(pick) && pick) || all.find((s) => mine.includes(s)) || all.find((s) => seen.includes(s)) || all[0] || "";
}

function visible() {
  if (pick === "all") return stories;
  const want = pick === "mine" ? held() : pick === "watch" ? watched() : [pick];
  return stories.filter((n) => storyTickers(n).some((s) => want.includes(s)));
}

function dayName(key) {
  const today = istDay(Date.now());
  if (key >= today) return "Today";
  if (key === istDay(Date.now() - DAY)) return "Yesterday";
  return new Date(`${key}T06:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

// ---- Drawing ------------------------------------------------------------------
function railHtml() {
  const count = (list) => stories.filter((n) => storyTickers(n).some((s) => list.includes(s))).length;
  const order = [];
  for (const list of [held(), watched()]) for (const n of stories) for (const s of storyTickers(n)) if (list.includes(s) && known(s) && !order.includes(s)) order.push(s);
  if (!["all", "mine", "watch"].includes(pick) && !order.includes(pick)) order.unshift(pick);
  const spot = (key, face, word, say, n) => `
    <button type="button" class="n2-spot${pick === key ? " on" : ""}" data-spot="${escapeAttr(key)}" aria-pressed="${pick === key}" aria-label="${escapeAttr(`${say}, ${n} ${n === 1 ? "story" : "stories"}`)}">
      <span class="n2-ring">${face}</span><span class="n2-word">${escapeHtml(word)}</span>
    </button>`;
  const round = (name) => `<span class="n2-ico">${icon(name, { size: 22 })}</span>`;
  return spot("all", round("news"), "All", "All news", stories.length)
    + (currentUser() ? spot("mine", round("pie"), "My stocks", "My stocks", count(held())) + spot("watch", round("save"), "Watchlist", "Watchlist", count(watched())) : "")
    + order.map((s) => spot(s, pin(known(s) || { name: s }, s), railName(s), nameOf(s), count([s]))).join("");
}

function rowHtml(n) {
  const sym = beside(n);
  const h = sym && getState().holdings?.[sym];
  const tag = h ? `<b class="up">You hold ${formatQty(h.qty)}</b>` : sym && watched().includes(sym) ? `<b class="seen">Watchlist</b>` : "";
  const c = sym ? changeOf(sym) : null;
  return `
    <button type="button" class="n2-row" data-story="${escapeAttr(String(n.id))}" data-track="n2_story">
      <span class="n2-t"><b class="n2-head">${escapeHtml(n.headline)}</b><span class="n2-from">${tag}<span>${escapeHtml(n.source)}, ${fmtRelativeTime(n.ts)}</span></span></span>
      <span class="n2-side">${sym ? pin(known(sym), sym) : `<span class="n2-ico small">${icon("news", { size: 20 })}</span>`}${c == null ? "" : `<span class="u-num ${deltaClass(c)}">${formatPct(c, { sign: true })}</span>`}</span>
    </button>`;
}

const emptyHtml = (title, text, button = "") => `<div class="n2-none" role="status"><p><b>${escapeHtml(title)}</b></p>${text ? `<p>${escapeHtml(text)}</p>` : ""}${button}</div>`;
const WAIT = `<div class="n2-wait" role="status" aria-label="Loading news">${`<i class="skeleton"></i>`.repeat(6)}</div>`;

function listHtml(loading) {
  if (!stories.length) {
    if (loading) return WAIT;
    return emptyHtml("Couldn't load news", "Market news feeds are temporarily unreachable. Try refreshing in a minute.", `<button type="button" class="u-pb line" data-refresh>Try again</button>`);
  }
  const list = visible();
  if (!list.length) {
    if (pick === "mine") return held().length ? emptyHtml("No news about your holdings", "None of your holdings are in the latest news cycle.") : emptyHtml("No news about your holdings", "Buy some stocks first. News about them is listed here.");
    if (pick === "watch") return emptyHtml("No news about your watchlist", watched().length ? "None of your watchlist stocks are in the latest news cycle." : "Add stocks to your watchlist with the bookmark on a stock's page. News about them is listed here.");
    return emptyHtml(`No news about ${nameOf(pick)}`, "", `<button type="button" class="u-pb line" data-spot="all">See all news</button>`);
  }
  let out = "";
  let day = "";
  for (const n of list.slice(0, shown)) {
    const d = dayName(istDay(n.ts));
    if (d !== day) { out += `${day ? "</section>" : ""}<section class="n2-day"><h2>${d}</h2>`; day = d; }
    out += rowHtml(n);
  }
  out += "</section>";
  const left = list.length - shown;
  if (left > 0) out += `<button type="button" class="u-pb line n2-more" data-more data-track="n2_more">Show more (${left} left)</button>`;
  return `${out}<p class="n2-end">Headlines from Economic Times, LiveMint, Business Standard, BusinessLine, CNBC-TV18, NDTV Profit, Business Today, The Hindu and Indian Express.</p>`;
}

function oneHtml() {
  if (["all", "mine", "watch"].includes(pick)) return "";
  return stockRow(pick);
}
function stockRow(sym) {
  const i = known(sym);
  if (!i) return "";
  const q = quoteOf(sym);
  const c = changeOf(sym);
  return `<a class="u-row n2-stock" href="/stocks/${encodeURIComponent(sym)}">${pin(i, sym)}<span class="who"><b>${escapeHtml(nameOf(sym))}</b><span>${escapeHtml(sym)}${i.sector && i.sector !== "Unknown" ? `, ${escapeHtml(i.sector)}` : ""}</span></span>${q ? `<span class="amt u-num"><b>${formatPrice(q.pricePaise)}</b>${c == null ? "" : `<span class="${deltaClass(c)}">${formatPct(c, { sign: true })}</span>`}</span>` : ""}</a>`;
}

// ---- One story ------------------------------------------------------------------
let open = null;
/** A story as a sheet. Home opens its headlines with this too. */
export function openStory(n) {
  if (open || !n) return;
  const link = n.url && n.url !== "#";
  const noteHtml = () => {
    const t = takeOf(n);
    if (t?.tldr) return `<div class="n2-note"><b>Saathi's note</b><p>${escapeHtml(t.tldr)}</p></div>`;
    return t?.loading ? `<div class="n2-note" role="status"><b>Saathi's note</b><p>Analysing...</p><i class="skeleton"></i><i class="skeleton"></i></div>` : "";
  };
  const stocksHtml = () => {
    const list = names(n).slice(0, 4);
    return list.length ? `<h3>Named in this story</h3>${list.map(stockRow).join("")}` : "";
  };
  askTake(n);
  const sheet = openSheet({
    title: "Story", className: "n2-sheet",
    html: `<p class="n2-src">${escapeHtml(n.source)}, ${fmtRelativeTime(n.ts)}</p>
      <p class="n2-big" role="heading" aria-level="3">${escapeHtml(n.headline)}</p>
      ${n.summary ? `<p class="n2-sum">${escapeHtml(n.summary)}</p>` : ""}
      <div data-note>${noteHtml()}</div><div class="n2-named" data-named>${stocksHtml()}</div>
      ${link ? `<div class="n2-foot"><button type="button" class="u-pb plain" data-read data-track="n2_read">Read at ${escapeHtml(n.source)}</button></div>` : ""}`,
  });
  open = sheet;
  const patch = () => {
    if (open !== sheet) return;
    morphHtml(sheet.card.querySelector("[data-note]"), noteHtml());
    morphHtml(sheet.card.querySelector("[data-named]"), stocksHtml());
  };
  const off = onTake(patch);
  const need = names(n).slice(0, 4).filter((s) => !quoteOf(s));
  if (need.length) getQuoteBatch(need).then((q) => { quotes = { ...quotes, ...q }; patch(); }).catch(() => {});
  sheet.card.addEventListener("click", (e) => {
    if (e.target.closest("[data-read]")) { openArticle(n); return; }
    const a = e.target.closest("a.n2-stock");
    if (a) { e.preventDefault(); sheet.close(); go(a.getAttribute("href")); }
  });
  const leave = () => sheet.close();
  window.addEventListener("ss:navigate", leave, { once: true });
  sheet.closed.then(() => { open = null; off(); window.removeEventListener("ss:navigate", leave); });
}

// ---- The page ------------------------------------------------------------------
export function renderNews2(main) {
  let gone = false;
  let loading = false;
  let busy = false;
  const asked = new URLSearchParams(location.search).get("symbol");
  let entry = history.state?.n2;
  if (!entry) {
    entry = `${Date.now()}`;
    pick = asked ? asked.toUpperCase() : "all";
    shown = PAGE;
    try { history.replaceState({ ...(history.state || {}), n2: entry }, ""); } catch { /* the place is not kept */ }
  }
  document.documentElement.setAttribute("data-u2page", "news");
  main.innerHTML = `<div class="n2">
      <header class="t2-bar"><a class="u-tap" href="${currentUser() ? "/portfolio" : "/"}" data-back aria-label="Back">${icon("back")}</a><h1>News</h1>
        <button type="button" class="u-tap n2-refresh" data-refresh aria-label="Refresh">${icon("refresh")}</button></header>
      <p class="n2-off" data-off role="status" hidden></p>
      <div class="n2-rail" data-rail role="group" aria-label="Which news"></div>
      <div data-one></div><div data-list></div>
    </div>`;
  const page = main.firstElementChild;
  const q = (s) => page.querySelector(s);
  const patch = (el, html) => { if (el.__html !== html) { if (el.__html == null) el.innerHTML = html; else morphHtml(el, html); el.__html = html; } };
  let first = !stories.length;

  function draw() {
    if (gone) return;
    const off = navigator.onLine === false && stories.length;
    q("[data-off]").hidden = !off;
    if (off) q("[data-off]").innerHTML = `${icon("info", { size: 16 })}<span>No internet. This is the list saved at ${new Date(savedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}.</span>`;
    patch(q("[data-rail]"), railHtml());
    patch(q("[data-one]"), oneHtml());
    const list = q("[data-list]");
    patch(list, listHtml(loading));
    if (first && stories.length) { first = false; list.classList.add("n2-in"); setTimeout(() => list.classList.remove("n2-in"), 1200); }
  }

  async function load(force) {
    if (busy) return;
    busy = true;
    loading = !stories.length;
    const btn = q(".n2-refresh");
    if (force) btn.setAttribute("data-busy", "");
    draw();
    const got = await fetchStories(force);
    busy = false; loading = false;
    if (gone) return;
    btn.removeAttribute("data-busy");
    if (got.length) { stories = got; savedAt = Date.now(); }
    if (force) {
      if (got.length) toast({ message: "The list is up to date." });
      else if (stories.length) toast({ kind: "error", message: navigator.onLine === false ? "No internet. The saved list is still shown." : "Couldn't load news. Try again in a minute." });
    }
    draw();
  }

  const onScreen = () => {
    const want = new Set(["all", "mine", "watch"].includes(pick) ? [] : [pick]);
    for (const n of visible().slice(0, shown)) { const s = beside(n); if (s) want.add(s); }
    return [...want];
  };
  page.addEventListener("click", (e) => {
    const b = e.target.closest("button, a");
    if (!b) return;
    if (b.matches("[data-back]")) {
      if (window.navigation?.canGoBack) { e.preventDefault(); history.back(); }
    } else if (b.matches("[data-spot]")) {
      const next = b.dataset.spot;
      if (next !== pick) { pick = next; shown = PAGE; draw(); prices(); }
      window.scrollTo({ top: 0 });
      const on = q(".n2-spot.on");
      const rail = q("[data-rail]");
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (on) rail.scrollTo({ left: on.offsetLeft - (rail.clientWidth - on.offsetWidth) / 2, behavior: calm ? "auto" : "smooth" });
    } else if (b.matches("[data-more]")) {
      shown += PAGE; draw(); prices();
    } else if (b.matches("[data-refresh]")) load(true);
    else if (b.matches("[data-story]")) openStory(stories.find((n) => String(n.id) === b.dataset.story));
  });

  function prices() {
    const need = onScreen().filter((s) => !quotes[s]);
    if (!need.length) return;
    quotes = { ...quotes, ...getCachedQuotes(need) };
    getQuoteBatch(need).then((got) => { quotes = { ...quotes, ...got }; draw(); }).catch(() => {});
  }
  const offPoll = subscribeToQuotes(onScreen, (got) => { quotes = { ...quotes, ...got }; draw(); }, 30_000);
  const offState = subscribe(draw);
  const offTake = onTake(draw);
  const onLine = () => draw();
  window.addEventListener("online", onLine);
  window.addEventListener("offline", onLine);
  const onScroll = () => { if (!gone) places.set(entry, window.scrollY); };
  window.addEventListener("scroll", onScroll, { passive: true });
  ensureUniverseLoaded()?.then?.(() => { draw(); prices(); }).catch?.(() => {});

  draw();
  // Now, so nothing jumps, and once more: the router ends every page change with a scroll to the top.
  const back = stories.length ? places.get(entry) : 0;
  if (back) {
    window.scrollTo(0, back);
    setTimeout(() => { if (!gone) window.scrollTo({ top: back, behavior: "instant" }); }, 60);
  }
  load(false).then(prices);
  window.addEventListener("ss:navigate", () => {
    gone = true;
    offPoll?.(); offState?.(); offTake();
    window.removeEventListener("online", onLine);
    window.removeEventListener("offline", onLine);
    window.removeEventListener("scroll", onScroll);
    if (!/^\/news\/?$/.test(location.pathname)) document.documentElement.removeAttribute("data-u2page");
  }, { once: true });
}
