// =============================================================================
// NEWS: the latest Indian market headlines with Saathi's note on each.
// =============================================================================

import { getNews, nameCompanies, aboutOf, touches, fmtRelativeTime, labelSentiment, withUtm, withoutUtm, findSameStory, withoutTwins } from "../data/news.js";
import { track } from "../features/track.js";
import { getState, subscribe } from "../state.js";
import { aiLang } from "../features/aiLang.js";
import { ensureUniverseLoaded, getAllInstruments } from "../data/universeLoader.js";
import { watchedEver } from "../data/watched.js";
import { icon as lineIcon } from "../components/icons.js";
import { toast } from "../components/toast.js";
import { isUi2 } from "../features/ui2.js";
import { renderNews2 } from "./news/view2.js";

// Tickers the AI names are only linked when they are real listed symbols.
let knownSymbols = null;
function hasFullList() {
  if (!knownSymbols) {
    const all = getAllInstruments();
    if (all.length < 1000) return false;   // full list not loaded yet
    knownSymbols = new Set(all.map(i => i.symbol));
  }
  return true;
}
const isKnownSymbol = (t) => hasFullList() && knownSymbols.has(t);

let filter = "all";    // all | holdings | watchlist
let newsCache = [];
// Cards rendered so far. /api/news returns a few hundred items; drawing all
// of them at once is slow on phones, so the page shows a page at a time.
const PAGE_SIZE = 30;
let shownCount = PAGE_SIZE;
let observer = null;
let loading = true;
let _newsCancel = { cancelled: false };
// AI-tag memo: { [headlineHash]: { sentiment, tldr, loading } }. Keyed on
// the headline text itself so duplicates across sources dedupe naturally.
const aiTags = new Map();
let aiTagsLang = null;
let aiQueueRunning = 0;
// Concurrency = 4. Now that we ONLY queue items the user is actually
// staring at (viewport-strict observer + 350 ms dwell debounce + abort
// on scroll-out), a typical viewport never has more than ~4-5 cards on
// screen at once — so 4 parallel fetches is plenty and leaves headroom
// against rate limits. Keeping above 4 is wasted budget.
const AI_MAX_CONCURRENT = 4;
const aiQueue = [];

// AbortController + debounce-timer plumbing per headline-key.
//   debounceTimers: cards must be visible for 350 ms before they queue,
//     so a fast scroll-past doesn't fire any API calls.
//   aborters: every queued/in-flight job has a controller; if the card
//     scrolls out of view before completion, ctrl.abort() cancels it
//     and the queue slot is freed via the existing .finally in pumpAiQueue.
const debounceTimers = new Map();
const aborters = new Map();
const VIEWPORT_DWELL_MS = 350;

// Saathi takes this browser has already seen, so a reload shows them with no
// request at all. /api/news also attaches every take stored server-side, so
// a new visitor gets them instantly too; this covers the ≤10 min before the
// CDN copy of the feed picks up a take generated a moment ago.
// v2: takes written from the articles. v1 held headline-only takes.
const TAKES_LS = "ss_news_takes_v2";
const TAKES_MAX = 800;
// The feeds hold three days: an older note is about an older story that had the
// same headline. Same limit in api/ai.js and handlers/news.py.
const TAKE_MAX_AGE_MS = 4 * 86_400_000;
try { localStorage.removeItem("ss_news_takes_v1"); } catch {}
function loadStoredTakes() {
  try { return JSON.parse(localStorage.getItem(TAKES_LS) || "{}") || {}; } catch { return {}; }
}
function storeTake(tag, hk, { sentiment, tldr, impacts, about }) {
  try {
    const all = loadStoredTakes();
    all[tag + hk] = { s: sentiment, t: tldr, i: impacts, ...(about ? { a: about } : {}), at: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > TAKES_MAX) {
      keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0));
      for (const k of keys.slice(0, keys.length - TAKES_MAX)) delete all[k];
    }
    localStorage.setItem(TAKES_LS, JSON.stringify(all));
  } catch {}
}
function langTag() { return aiLang() ? "hi:" : ""; }

// One form for a note from the feed, from this browser or fresh from the server.
// about: whose news it is, by name; null in notes from before 27 Dec 2026.
const asTake = (sentiment, tldr, impacts, about) => ({ sentiment: sentiment || "neutral", tldr, impacts: impacts || [], about: Array.isArray(about) ? about : null });
// Fill aiTags from the feed's server-side takes and this browser's store. The
// story carries its note too: data/newsAbout.js reads whose news it is there.
function seedTakes(items) {
  const stored = loadStoredTakes();
  const tag = langTag();
  for (const n of items) {
    const hk = headlineKey(n.headline);
    const s = Date.now() - (stored[tag + hk]?.at || 0) < TAKE_MAX_AGE_MS ? stored[tag + hk] : null;
    let take = aiTags.get(hk);
    if (!take?.tldr) {
      take = n.take?.tldr ? asTake(n.take.sentiment, n.take.tldr, n.take.impacts, n.take.about) : s?.t ? asTake(s.s, s.t, s.i, s.a) : null;
      if (take) aiTags.set(hk, take);
    }
    if (take) n.take = take;
  }
}

// ---- For the new look (news/view2.js): the same stories, notes and links ----
const takeListeners = new Set();
/** Called after a note arrived or failed. Returns the way to stop it. */
export function onTake(fn) { takeListeners.add(fn); return () => takeListeners.delete(fn); }
const tellTakes = () => { for (const fn of [...takeListeners]) { try { fn(); } catch (e) { console.warn("[news] listener failed:", e); } } };
/** { tldr, impacts, loading } of a story, or undefined when none was asked for. */
export const takeOf = (n) => aiTags.get(headlineKey(n.headline));
/** Ask for Saathi's note on a story, once. */
export function askTake(n) { seedTakes([n]); enqueueAiTag(null, n); }
/** The latest stories, or [] when no feed answered. */
export async function fetchStories(force = false) {
  let items = [];
  try { items = await getNews({ limit: 1000, lang: aiLang() ? "hi" : "", force }); } catch (e) { console.warn("news load failed:", e); }
  if (aiTagsLang !== langTag()) { aiTags.clear(); aiTagsLang = langTag(); }
  seedTakes(items);
  if (items.length) newsCache = items;
  return items;
}
/** Open a story at its publisher, counted as read. */
export function openArticle(n) {
  const url = withUtm(n.url);
  // The headline, not the URL, is what the coach can talk about.
  track("news_click", n.headline || url, {
    host: (() => { try { return new URL(url).hostname; } catch { return null; } })(),
  });
  if (url && url !== "#") window.open(url, "_blank", "noopener");
}

export function renderNews(main) {
  if (isUi2()) { renderNews2(main); return; }
  _newsCancel.cancelled = true;
  _newsCancel = { cancelled: false };
  const myToken = _newsCancel;

  loading = true;
  render(main);
  loadNews(main, myToken);
  // Once the full stock list is in, AI-named tickers become links.
  ensureUniverseLoaded()?.then?.(() => {
    knownSymbols = null;
    if (!myToken.cancelled && !loading) render(main);
  }).catch?.(() => {});
  const unsub = subscribe(() => { if (!myToken.cancelled) render(main); });
  const onLeave = () => { myToken.cancelled = true; unsub?.(); };
  window.addEventListener("ss:navigate", onLeave, { once: true });
}

async function loadNews(main, token, force = false) {
  try {
    const items = await getNews({ limit: 1000, lang: aiLang() ? "hi" : "", force });
    if (token.cancelled) return;
    // Hinglish takes and English takes are different texts under the same
    // headline; drop what's held if the language changed since last load.
    if (aiTagsLang !== langTag()) { aiTags.clear(); aiTagsLang = langTag(); }
    seedTakes(items);
    // Nothing came back: keep the stories that are there and say so.
    if (items.length || !newsCache.length) { newsCache = items; shownCount = PAGE_SIZE; }
    else toast({ kind: "error", message: "Couldn't load news. Try again in a minute." });
  } catch (e) {
    if (token.cancelled) return;
    console.warn("news load failed:", e);
    if (newsCache.length) toast({ kind: "error", message: "Couldn't load news. Try again in a minute." });
  }
  if (token.cancelled) return;
  loading = false;
  render(main);
  // The stories are on screen; which companies they are about follows.
  const list = newsCache;
  await nameCompanies(list);
  namedFor = list;
  if (!token.cancelled) render(main);
}

// The list on the page: an event that several papers report stands there once.
// newsCache keeps them all, Saathi's note is written from every report. Worked out
// again when the companies are known, not when a note comes in.
let once = { of: null, named: false, list: [] };
let namedFor = null;   // the list whose companies are known
function shownNews() {
  const named = namedFor === newsCache;
  if (once.of !== newsCache || once.named !== named) once = { of: newsCache, named, list: withoutTwins(newsCache) };
  return once.list;
}
// Picked first, then each event once: the report that names the stock may be the second one.
const newsOf = (syms) => (syms.length ? withoutTwins(newsCache.filter((n) => touches(n).some((s) => syms.includes(s)))) : []);

function render(main) {
  const state = getState();
  const newsList = shownNews();
  const holdings = Object.keys(state.holdings || {});
  const wl = watchedEver(state.watchlist);

  const ofHoldings = newsOf(holdings), ofWatchlist = newsOf(wl);
  const visible = filter === "holdings" ? ofHoldings : filter === "watchlist" ? ofWatchlist : newsList;

  const countAll = newsList.length;
  const countHoldings = ofHoldings.length;
  const countWatchlist = ofWatchlist.length;

  main.innerHTML = `
    <div style="margin-bottom: var(--sp-5);">
      <div class="flex items-center gap-3 wrap">
        <h1>Market News</h1>
        <span class="data-badge"><span class="dot ${loading ? "offline" : ""}"></span> ${loading ? "Loading…" : "Live from RSS"}</span>
        <button class="btn btn-ghost btn-sm" id="refresh-btn">↻ Refresh</button>
      </div>
      <p class="muted">Headlines from Economic Times, LiveMint, Business Standard, BusinessLine, CNBC-TV18, NDTV Profit, Business Today, The Hindu and Indian Express. Each Saathi take is written from the full article and the same story from other publishers. Click a story to open the original article.</p>
    </div>

    <div class="flex gap-2 wrap" style="margin-bottom: var(--sp-4);">
      <div class="lb-tabs">
        <button class="lb-tab ${filter === "all" ? "active" : ""}" data-filter="all">All news (${countAll})</button>
        <button class="lb-tab ${filter === "holdings" ? "active" : ""}" data-filter="holdings">My holdings (${countHoldings})</button>
        <button class="lb-tab ${filter === "watchlist" ? "active" : ""}" data-filter="watchlist">Watchlist (${countWatchlist})</button>
      </div>
    </div>

    ${loading && !newsCache.length
      ? `<div class="news-grid compact">${[1,2,3,4].map(() => `<div class="news-item"><div class="skeleton" style="height: 18px; width: 80%;"></div><div class="skeleton" style="height: 14px; width: 100%; margin-top: 12px;"></div><div class="skeleton" style="height: 14px; width: 60%; margin-top: 8px;"></div></div>`).join("")}</div>`
      : (visible.length === 0
        ? `<div class="empty-state"><span class="emoji">${lineIcon("news", { size: 48 })}</span><h3>${filter === "all" ? "Couldn't load news" : filter === "holdings" ? "No news about your holdings" : "No news about your watchlist"}</h3><p>${filter === "all" ? "Market news feeds are temporarily unreachable. Try refreshing in a minute." : filter === "holdings" ? (holdings.length ? "None of your holdings are in the latest news cycle." : "Buy some stocks first — news will filter here automatically.") : (wl.length ? "None of your watchlist stocks are in the latest news cycle." : "Add stocks to your watchlist (★ icon) — news will filter here automatically.")}</p></div>`
        : `<div class="news-grid compact">${visible.slice(0, shownCount).map(renderNewsItem).join("")}</div>
           ${visible.length > shownCount
             ? `<div style="text-align: center; margin-top: var(--sp-4);"><button class="btn btn-ghost" id="news-more-btn">Show more (${visible.length - shownCount} left)</button></div>`
             : ""}`)
    }
  `;

  main.querySelectorAll("[data-filter]").forEach(btn => {
    btn.addEventListener("click", () => { filter = btn.dataset.filter; shownCount = PAGE_SIZE; render(main); });
  });
  main.querySelector("#news-more-btn")?.addEventListener("click", () => {
    shownCount += PAGE_SIZE;
    render(main);
  });
  main.querySelector("#refresh-btn")?.addEventListener("click", () => {
    loading = true;
    render(main);
    loadNews(main, _newsCancel, true);
  });

  main.querySelectorAll("[data-newsurl]").forEach(el => {
    el.addEventListener("click", (e) => {
      // A stock chip inside the card goes to our stock page, not the article.
      if (e.target.closest("[data-stock-link]")) return;
      e.preventDefault();
      const url = withUtm(el.dataset.newsurl);
      // The headline, not the URL, is what the coach can talk about.
      track("news_click", el.getAttribute("aria-label") || url, {
        host: (() => { try { return new URL(url).hostname; } catch { return null; } })(),
      });
      // noopener, not noreferrer: the publisher also gets our origin as the
      // Referer (the site-wide policy sends only https://stocksaathi.co.in/).
      if (url && url !== "#") window.open(url, "_blank", "noopener");
    });
  });

  // Strict viewport-aware AI tagging.
  //   - rootMargin: "0px" so we never pre-fire items below the fold.
  //   - threshold: [0, 0.25, 0.5] so a card needs to be at least 25 %
  //     visible before it counts (handles tall mobile cards in tight
  //     viewports without false-firing on a sliver entering the screen).
  //   - 350 ms dwell debounce — a card has to STAY visible long enough
  //     to imply the user is reading it, not just scrolling past.
  //   - on isIntersecting=false: cancel the dwell timer, splice from the
  //     queue if not yet running, abort the fetch if already in flight.
  //   - cards remain observed until their fetch SUCCEEDS, so a scroll-
  //     back-up triggers a fresh queue.
  const visibleMap = new Map(visible.slice(0, shownCount).map(n => [headlineKey(n.headline), n]));
  // Each render replaces the cards, so the old observer only watches
  // detached nodes; drop it rather than letting them pile up.
  if (observer) observer.disconnect();
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const el = entry.target;
      const hk = el.dataset.aiHk;
      if (!hk) continue;
      const n = visibleMap.get(hk);
      if (!n) continue;
      const isVisible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
      if (isVisible) {
        // Already tagged or in flight? Skip.
        const existing = aiTags.get(hk);
        if (existing && (existing.tldr || existing.loading)) continue;
        // Start the dwell timer.
        if (debounceTimers.has(hk)) continue;
        const t = setTimeout(() => {
          debounceTimers.delete(hk);
          enqueueAiTag(main, n);
        }, VIEWPORT_DWELL_MS);
        debounceTimers.set(hk, t);
      } else {
        // Cancel anything pending for this card.
        const t = debounceTimers.get(hk);
        if (t) { clearTimeout(t); debounceTimers.delete(hk); }
        // Splice from the queue if it's still waiting.
        const qIdx = aiQueue.findIndex(j => j.hk === hk);
        if (qIdx >= 0) {
          aiQueue.splice(qIdx, 1);
          // Forget it was asked for, or the card says "Analysing…" for good.
          aiTags.delete(hk);
          aborters.delete(hk);
        }
        // A take already being written is left to finish (1 Dec 2026): the
        // server keeps generating after a browser abort and bills it, and
        // scrolling back re-queued the same article, so one card could pay
        // twice (~170 duplicate takes a week). It is stored when it lands.
      }
    }
  }, { rootMargin: "0px", threshold: [0, 0.25, 0.5] });
  main.querySelectorAll("[data-ai-hk]").forEach(el => observer.observe(el));
}

function renderNewsItem(n) {
  const hk = headlineKey(n.headline);
  const ai = aiTags.get(hk);
  const aiBlock = ai && ai.tldr
    ? `<div class="news-ai-take sentiment-${escapeAttr(ai.sentiment)}" data-ai-hk="${escapeAttr(hk)}">${takeInner(ai)}</div>`
    : `<div class="news-ai-take loading" data-ai-hk="${escapeAttr(hk)}"><span class="news-ai-label">Saathi take</span><span class="news-ai-body dim">Analysing…</span></div>`;
  const about = aboutOf(n);
  return `
    <article class="news-item" data-newsurl="${escapeAttr(n.url)}" tabindex="0" role="link" aria-label="${escapeAttr(n.headline)}">
      <div class="meta">
        <span class="news-source">${escapeHtml(n.source)} · ${fmtRelativeTime(n.ts)}</span>
        ${ai?.sentiment ? `<span class="sentiment ${ai.sentiment}" data-verdict>${labelSentiment(ai.sentiment)}</span>` : `<span data-verdict></span>`}
      </div>
      <div class="headline">${escapeHtml(n.headline)}</div>
      ${n.summary ? `<div class="summary">${escapeHtml(n.summary)}</div>` : ""}
      ${aiBlock}
      <div class="flex gap-1 wrap items-center justify-between" style="margin-top: 6px;">
        ${about.length ? `<div class="flex gap-1 wrap">${about.slice(0, 4).map(s => `<span class="pill pill-neutral" style="font-size: 10px;">${s}</span>`).join("")}</div>` : `<span></span>`}
        ${n.url && n.url !== "#" ? `<span class="text-xs brand">Read →</span>` : ""}
      </div>
    </article>
  `;
}

// Take text plus one chip per listed company the AI judged: ▲ good for that
// stock, ▼ bad, • no clear effect; hover shows its one-line reason. Real
// tickers link to their stock page.
function takeInner(ai) {
  // The model sometimes writes a code no company has ("CARLSBERG").
  const chips = (ai.impacts || []).filter(x => !hasFullList() || isKnownSymbol(x.ticker)).map(x => {
    const eff = ["bullish", "bearish"].includes(x.effect) ? x.effect : "neutral";
    const label = `${escapeHtml(x.ticker)} ${eff === "bullish" ? "▲" : eff === "bearish" ? "▼" : "•"}`;
    const title = escapeAttr(x.why || labelSentiment(eff));
    return isKnownSymbol(x.ticker)
      ? `<a class="sentiment ${eff}" data-stock-link href="/stocks/${encodeURIComponent(x.ticker)}" title="${title}" style="text-decoration: none;">${label}</a>`
      : `<span class="sentiment ${eff}" title="${title}">${label}</span>`;
  }).join("");
  return `<span class="news-ai-label">Saathi take</span><span class="news-ai-body">${escapeHtml(ai.tldr)}${
    chips ? `<span class="news-ai-impacts" style="display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px;">${chips}</span>` : ""}</span>`;
}

function headlineKey(headline) {
  return String(headline || "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 200);
}

function enqueueAiTag(main, n) {
  const hk = headlineKey(n.headline);
  if (!hk) return;
  const existing = aiTags.get(hk);
  if (existing && (existing.tldr || existing.loading)) return;
  aiTags.set(hk, { loading: true });
  // Create the AbortController NOW (not inside fetchAiTag) so the
  // observer can find and abort it the instant the card scrolls out
  // of view, even before the queue slot opens up.
  const ctrl = new AbortController();
  aborters.set(hk, ctrl);
  aiQueue.push({ main, n, hk, ctrl });
  pumpAiQueue();
}

async function pumpAiQueue() {
  while (aiQueueRunning < AI_MAX_CONCURRENT && aiQueue.length) {
    const job = aiQueue.shift();
    aiQueueRunning++;
    fetchAiTag(job).finally(() => {
      aiQueueRunning--;
      pumpAiQueue();
    });
  }
}

async function fetchAiTag({ main, n, hk, ctrl }) {
  // The student can switch the language before the take is here. It is kept
  // under the one it was asked in, and shown only while `asked` still waits:
  // a list loaded in the other language has thrown that out.
  const tag = langTag();
  const asked = aiTags.get(hk);
  // The AbortController was created in enqueueAiTag and stored in the
  // aborters Map so the IntersectionObserver can find and abort it the
  // moment the card scrolls out of view. We layer on a 25 s timeout so
  // a hung endpoint can't leave a stuck skeleton even for a card the
  // user is still looking at. (A first-time take reads up to five articles
  // before writing, so it needs longer than the old headline-only one.)
  const timer = setTimeout(() => { try { ctrl.abort(); } catch {} }, 25000);
  try {
    // The server reads the article and the same story from up to four other
    // publishers in our list. Links go without our UTM tags: those fetches
    // are not readers we sent.
    const related = findSameStory(n, newsCache, 4).map(o => ({
      headline: o.headline, source: o.source, summary: o.summary || "", url: withoutUtm(o.url),
    }));
    const r = await fetch("/api/ai?op=news-tldr" + aiLang(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        headline: n.headline, source: n.source, symbols: aboutOf(n),
        summary: n.summary || "", url: withoutUtm(n.url), related,
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!r.ok) throw new Error("http_" + r.status);
    const j = await r.json();
    if (!j?.tldr) throw new Error("no_tldr");
    const take = asTake(j.sentiment, j.tldr, j.impacts, j.about);
    storeTake(tag, hk, take);
    if (aiTags.get(hk) !== asked) return;
    aiTags.set(hk, take);
    n.take = take;
    await nameCompanies([n]);   // the note may know better whose news it is
    patchNewsItem(main, hk);
    tellTakes();
  } catch (e) {
    clearTimeout(timer);
    const isAbort = e?.name === "AbortError";
    if (!isAbort) console.warn("[news-tldr] failed for", n.headline?.slice(0, 40), "·", e?.name || e?.message || e);
    if (aiTags.get(hk) !== asked) return;
    // For abort: just clear loading, leave the skeleton in place — if the
    // user scrolls back the observer will re-queue. For real errors:
    // remove the skeleton so the card falls back to headline-only.
    aiTags.set(hk, isAbort ? {} : { loading: false });
    if (!isAbort) {
      const el = main?.querySelector(`[data-ai-hk="${cssEscape(hk)}"]`);
      if (el) el.remove();
    }
    tellTakes();
  } finally {
    aborters.delete(hk);
  }
}

function patchNewsItem(main, hk) {
  const ai = aiTags.get(hk);
  if (!ai || !ai.tldr) return;
  const el = main?.querySelector(`[data-ai-hk="${cssEscape(hk)}"]`);
  if (!el) return;
  el.className = `news-ai-take sentiment-${ai.sentiment}`;
  el.innerHTML = takeInner(ai);
  // The good/bad label at the top right comes with the note.
  const sentPill = el.closest(".news-item")?.querySelector("[data-verdict]");
  if (sentPill) {
    sentPill.className = `sentiment ${ai.sentiment}`;
    sentPill.textContent = labelSentiment(ai.sentiment);
  }
}

function cssEscape(s) {
  if (window.CSS && window.CSS.escape) return window.CSS.escape(s);
  return String(s).replace(/"/g, '\\"');
}

function escapeHtml(s) { const d = document.createElement("div"); d.textContent = String(s ?? ""); return d.innerHTML; }
function escapeAttr(s) { return String(s ?? "").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }
