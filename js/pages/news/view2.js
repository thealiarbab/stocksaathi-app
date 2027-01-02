// =============================================================================
// News, new look: five stories first, as cards with a picture. The student's own
// stocks come first, then the watchlist, then the rest, never two about the same
// company. A button opens all the others below them, each event once. One story is
// a sheet with Saathi's note.
//
// The feed, the outbound links, the count of reads and Saathi's notes are the
// ones of js/pages/news.js. A note is asked for when a story is opened, not
// for every card. Drawn after the app's own page (handover/news.md).
// =============================================================================

import { getState, subscribe, accountKnown } from "../../state.js";
import { currentUser } from "../../auth/accounts.js";
import { getInstrument } from "../../data/universe.js";
import { ensureUniverseLoaded } from "../../data/universeLoader.js";
import { getQuoteBatch } from "../../data/marketData.js";
import { quoteNow } from "../../data/splitDay.js";
import { watchedAs, watchedEver } from "../../data/watched.js";
import { aboutOf, fmtRelativeTime, nameCompanies, touches, withoutTwins } from "../../data/news.js";
import { formatPct, formatPrice, formatQty, deltaClass } from "../../money.js";
import { icon } from "../../components/icons.js";
import { morphHtml } from "../../components/morph.js";
import { openSheet } from "../../components/pickSheet.js";
import { toast } from "../../components/toast.js";
import { go } from "../../navigation.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";
import { pin, shortName } from "../stock/view2.js";
import { askTake, fetchStories, onTake, openArticle, takeOf } from "../news.js";
import { kindOf, sceneHtml, scenesHtml } from "./scenes.js";

const PAGE = 30;
const FIVE = 5;

// Kept while the student is on another page, so Back finds the same list.
let stories = [];
let savedAt = 0;
let pick = "";               // one company, or "" for all
let all = false;             // the stories below the five are open
let shown = PAGE;
let quotes = {};
const places = new Map();    // history entry -> scroll place

const known = (sym) => { const i = getInstrument(sym); return i && !i._stub ? i : null; };
const nameOf = (sym) => shortName(getInstrument(sym), sym);
const held = () => Object.keys(getState().holdings || {}).filter((s) => !s.startsWith("MF_"));
const watched = () => watchedEver(getState().watchlist);
// Which companies a story is about (data/newsAbout.js). Until the company list is
// here the answer is none, and the page waits for it before it sorts.
const lookedUp = new Set();    // lists that have been asked about
async function lookUp(list) {
  // A slow company list holds nothing up: this is asked again when it is here.
  if (!list.length || !known("RELIANCE")) return;
  try { await nameCompanies(list); } catch (e) { console.warn("[news] company names:", e); }
  lookedUp.add(list[0].id);
}
const names = (n) => aboutOf(n).filter(known);
// And the ones it matters for: Saathi's note knows more than the names in it.
const reach = (n) => touches(n).filter(known);
const quoteOf = (sym) => { const q = quoteNow(sym, quotes[sym]); return q && q.source !== "synthetic" && q.pricePaise > 0 ? q : null; };
const changeOf = (sym) => { const c = quoteOf(sym)?.changePct; return Number.isFinite(c) ? c : null; };

/** For Home: the stock whose logo stands beside a story, or "". */
export const storySymbol = (n) => { const mine = held(); return reach(n).find((s) => mine.includes(s)) || names(n)[0] || ""; };

// ---- Which stories, and in which order --------------------------------------------
// Worked out once for each list. Saathi's note can name more companies in a story
// later on, and nothing on the page may change its place because of that.
let sorted = { key: null, top: [], rest: [], sym: new Map(), lead: "" };
let kept = null;   // a list shown before everything was here: its order stays
function sortOut() {
  if (kept === stories && sorted.of === stories) return sorted;
  const mine = held();
  const seen = watched();
  const key = [stories.length, stories[0]?.id, stories[stories.length - 1]?.id, savedAt, mine.join(), seen.join(), !!known("RELIANCE"), lookedUp.has(stories[0]?.id)].join("|");
  if (sorted.key === key) return sorted;
  const sym = new Map();
  for (const n of stories) {
    const list = reach(n);
    sym.set(n, list.find((s) => mine.includes(s)) || list.find((s) => seen.includes(s)) || names(n)[0] || "");
  }
  const news = [...stories].sort((a, b) => b.ts - a.ts);
  const rank = (n) => { const s = sym.get(n); return mine.includes(s) ? 0 : seen.includes(s) ? 1 : 2; };
  const used = new Set();
  const top = [0, 1, 2].flatMap((g) => news.filter((n) => rank(n) === g)).filter((n) => !used.has(sym.get(n)) && used.add(sym.get(n))).slice(0, FIVE);
  // Without the company list nothing is known about any story: the newest five.
  if (!known("RELIANCE")) top.splice(0, top.length, ...news.slice(0, FIVE));
  const lead = !top.length || rank(top[0]) === 2 ? "Buy a stock and its news comes first here" : rank(top[0]) === 0 ? "Your own stocks first" : "Your watchlist first";
  sorted = { key, of: stories, top, rest: withoutTwins(news.filter((n) => !top.includes(n)), top), sym, lead };
  return sorted;
}
const about = (sym) => withoutTwins(stories.filter((n) => reach(n).includes(sym)).sort((a, b) => b.ts - a.ts));

// ---- Drawing ------------------------------------------------------------------
function cardHtml(n, big, sym) {
  const h = sym && getState().holdings?.[sym];
  const tag = h?.qty > 0 ? `<b class="up">You hold ${formatQty(h.qty)}</b>` : sym && watched().includes(sym) ? `<b class="seen">Watchlist</b>` : "";
  return `<li><button type="button" class="n2-card ${big ? "big" : "small"}" data-story="${escapeAttr(String(n.id))}" data-track="n2_story">${sceneHtml(kindOf(sym), !big)}<span class="n2-ct"><b class="n2-head">${escapeHtml(n.headline)}</b><span class="n2-from">${tag}<span>${escapeHtml(n.source)}, ${fmtRelativeTime(n.ts)}</span></span></span></button></li>`;
}
const helloHtml = (title, text, more = "") => `<div class="n2-hello"${more}><h2>${escapeHtml(title)}</h2>${text ? `<p>${escapeHtml(text)}</p>` : ""}</div>`;
const count = (n) => (n === 1 ? "1 story" : `${n} stories`);
const moreHtml = (left) => (left > 0 ? `<button type="button" class="u-pb line n2-more" data-more data-track="n2_more">Show ${Math.min(PAGE, left)} more</button>` : "");

const emptyHtml = (title, text, button = "") => `<div class="n2-none" role="status"><p><b>${escapeHtml(title)}</b></p>${text ? `<p>${escapeHtml(text)}</p>` : ""}${button}</div>`;
const WAIT = `<div class="n2-wait" role="status" aria-label="Loading news"><div class="n2-hello"><i class="skeleton"></i><i class="skeleton"></i></div><div class="n2-five">${`<i class="skeleton"></i>`.repeat(5)}</div></div>`;
const END = `<p class="n2-end">Headlines from Economic Times, LiveMint, Business Standard, BusinessLine, CNBC-TV18, NDTV Profit, Business Today, The Hindu and Indian Express.</p>`;

function listHtml(loading) {
  if (loading) return WAIT;
  if (!stories.length) return emptyHtml("Couldn't load news", "Market news feeds are temporarily unreachable. Try refreshing in a minute.", `<button type="button" class="u-pb line" data-refresh>Try again</button>`);
  const s = sortOut();
  if (pick) {
    const list = about(pick);
    const back = `<button type="button" class="u-pb line n2-more" data-every>See all news</button>`;
    if (!list.length) return emptyHtml(`No news about ${nameOf(pick)}`, "It is not in the latest news cycle.", `<button type="button" class="u-pb line" data-every>See all news</button>`);
    return `${helloHtml(nameOf(pick), count(list.length))}<ol class="n2-five">${list.slice(0, FIVE).map((n, i) => cardHtml(n, !i, pick)).join("")}</ol>${list.length > FIVE ? `<ol class="n2-rest">${list.slice(FIVE, FIVE + shown).map((n) => cardHtml(n, false, pick)).join("")}</ol>` : ""}${moreHtml(list.length - FIVE - shown)}${back}${END}`;
  }
  let out = `${helloHtml(`${count(s.top.length)} for you`, s.lead)}<ol class="n2-five">${s.top.map((n, i) => cardHtml(n, !i, s.sym.get(n))).join("")}</ol>`;
  const left = s.rest.length - shown;
  if (!s.rest.length) out += `<p class="n2-done">${icon("check", { size: 22 })}<b>That is all for now</b></p>`;
  else if (!all) out += `<button type="button" class="u-pb line n2-more" data-open data-track="n2_open">Show ${Math.min(PAGE, s.rest.length)} more</button>`;
  else out += `${helloHtml("More news", "", ` tabindex="-1" data-rest`)}<ol class="n2-rest">${s.rest.slice(0, shown).map((n) => cardHtml(n, false, s.sym.get(n))).join("")}</ol>${left > 0 ? moreHtml(left) : `<p class="n2-done">${icon("check", { size: 22 })}<b>That is all for now</b></p>`}`;
  return out + END;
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
  const named = (x) => names(x).slice(0, 4);
  const stocksHtml = () => {
    const list = named(n);
    // The student's own stock can be here because the note says the news reaches it.
    const own = reach(n).filter((s) => !names(n).includes(s) && (held().includes(s) || watched().includes(s))).slice(0, 2);
    return (list.length ? `<h3>Named in this story</h3>${list.map(stockRow).join("")}` : "") + (own.length ? `<h3>This news also affects</h3>${own.map(stockRow).join("")}` : "");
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
  const prices = () => {
    const need = [...new Set([...named(n), ...reach(n).filter((s) => held().includes(s) || watched().includes(s))])].slice(0, 6).filter((s) => !quoteOf(s));
    if (need.length) getQuoteBatch(need).then((q) => { quotes = { ...quotes, ...q }; patch(); }).catch(() => {});
  };
  // The note can bring another company, and that one needs its price too.
  const off = onTake(() => { patch(); prices(); });
  prices();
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
    pick = asked ? watchedAs(asked.toUpperCase()) : "";      // an old name finds the news of the new one
    shown = PAGE;
    all = false;
    try { history.replaceState({ ...(history.state || {}), n2: entry }, ""); } catch { /* the place is not kept */ }
  }
  document.documentElement.setAttribute("data-u2page", "news");
  main.innerHTML = `<div class="n2">
      <header class="t2-bar"><a class="u-tap" href="${currentUser() ? "/portfolio" : "/"}" data-back aria-label="Back">${icon("back")}</a><h1>News</h1>
        <button type="button" class="u-tap n2-refresh" data-refresh aria-label="Refresh">${icon("refresh")}</button></header>
      <p class="n2-off" data-off role="status" hidden></p>
      ${scenesHtml()}<div data-list></div>
    </div>`;
  const page = main.firstElementChild;
  const q = (s) => page.querySelector(s);
  const patch = (el, html) => { if (el.__html !== html) { if (el.__html == null) el.innerHTML = html; else morphHtml(el, html); el.__html = html; } };
  let first = !stories.length;
  // The five are chosen from what the student holds and from the companies in
  // the headlines. Until both are known the grey shapes stay, at most four seconds.
  let names2 = !!known("RELIANCE") && (!stories.length || lookedUp.has(stories[0].id));
  let late = false;
  const settled = () => late || (names2 && (!currentUser() || accountKnown(getState())));
  kept = null;
  const lateTimer = setTimeout(() => {
    if (!settled() && stories.length) { late = true; draw(); kept = stories; } else late = true;
  }, 4000);

  function draw() {
    if (gone) return;
    const off = navigator.onLine === false && stories.length;
    q("[data-off]").hidden = !off;
    if (off) q("[data-off]").innerHTML = `${icon("info", { size: 16 })}<span>No internet. This is the list saved at ${new Date(savedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}.</span>`;
    const list = q("[data-list]");
    const wait = loading || (stories.length > 0 && !settled());
    patch(list, listHtml(wait));
    if (first && stories.length && !wait) { first = false; list.classList.add("n2-in"); setTimeout(() => list.classList.remove("n2-in"), 1200); }
  }

  async function load(force) {
    if (busy) return;
    busy = true;
    loading = !stories.length;
    const btn = q(".n2-refresh");
    if (force) btn.setAttribute("data-busy", "");
    draw();
    const got = await fetchStories(force);
    await lookUp(got);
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

  page.addEventListener("click", (e) => {
    const b = e.target.closest("button, a");
    if (!b) return;
    if (b.matches("[data-back]")) {
      if (window.navigation?.canGoBack) { e.preventDefault(); history.back(); }
    } else if (b.matches("[data-every]")) {
      pick = ""; shown = PAGE; all = false;
      history.replaceState(history.state, "", "/news");
      draw();
      window.scrollTo({ top: 0, behavior: "instant" });
    } else if (b.matches("[data-open]")) {
      all = true; draw();
      q("[data-rest]")?.focus({ preventScroll: true });
    } else if (b.matches("[data-more]")) {
      shown += PAGE; draw();
    } else if (b.matches("[data-refresh]")) load(true);
    else if (b.matches("[data-story]")) openStory(stories.find((n) => String(n.id) === b.dataset.story));
  });

  const offState = subscribe(draw);
  const onLine = () => draw();
  window.addEventListener("online", onLine);
  window.addEventListener("offline", onLine);
  const onScroll = () => { if (!gone) places.set(entry, window.scrollY); };
  window.addEventListener("scroll", onScroll, { passive: true });
  const named = async () => { await lookUp(stories); names2 = true; draw(); };
  Promise.resolve(ensureUniverseLoaded()).then(named, named);

  draw();
  // Now, so nothing jumps, and once more: the router ends every page change with a scroll to the top.
  const back = stories.length ? places.get(entry) : 0;
  if (back) {
    window.scrollTo(0, back);
    setTimeout(() => { if (!gone) window.scrollTo({ top: back, behavior: "instant" }); }, 60);
  }
  load(false);
  window.addEventListener("ss:navigate", () => {
    gone = true;
    offState?.(); clearTimeout(lateTimer);
    window.removeEventListener("online", onLine);
    window.removeEventListener("offline", onLine);
    window.removeEventListener("scroll", onScroll);
    if (!/^\/news\/?$/.test(location.pathname)) document.documentElement.removeAttribute("data-u2page");
  }, { once: true });
}
