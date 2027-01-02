// =============================================================================
// THE LATEST HEADLINES. /api/news (handlers/news.py) reads the market feeds on the
// server, CDN-cached, and returns up to 1,000 headlines, each with Saathi's note
// when one was written. Pages take this through js/data/news.js.
//
// Nothing here decides which company a story is about (data/newsAbout.js) or
// whether it is good or bad: only Saathi's note says that. Until 27 December 2026
// a list of 43 names and a count of words like "up" did both, and "up" was also
// found in "group".
// =============================================================================

import { isTip } from "./newsTips.js";

/** The verdict of Saathi's note in words. */
export function labelSentiment(s) {
  return s === "bullish" ? "Bullish" : s === "bearish" ? "Bearish" : "Neutral";
}

// Every outbound news link carries our UTM tags so publishers see the visit
// came from us. A publisher's own tag in its feed links (Business Today puts
// utm_source=rssfeed on all of them) is replaced; ours is never added twice.
// Works with or without a query string or #fragment, and returns non-http
// values ("#") untouched.
export function withUtm(url) {
  if (!url || !/^https?:\/\//i.test(url)) return url;
  try {
    const u = new URL(url);
    if (u.searchParams.get("utm_source") === "stocksaathi.co.in") return url;
    u.searchParams.set("utm_source", "stocksaathi.co.in");
    u.searchParams.set("utm_medium", "referral");
    return u.toString();
  } catch { return url; }
}
export function fmtRelativeTime(ms) {
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

// Our UTM tags removed again: links handed to the server for reading the
// article must not show up in the publisher's stats as visits we sent.
export function withoutUtm(url) {
  if (!url || !/^https?:\/\//i.test(url)) return url;
  try {
    const u = new URL(url);
    if (u.searchParams.get("utm_source") !== "stocksaathi.co.in") return url;
    u.searchParams.delete("utm_source");
    u.searchParams.delete("utm_medium");
    return u.toString();
  } catch { return url; }
}

// The same story as reported by other publishers in `items`: headlines that
// share enough distinctive words, from a different source, published within
// two days. Up to `max`, best match first, one per publisher.
const STORY_STOP = new Set(("the a an and or of to in on for with at by from as is are was were be been it its this that these those " +
  "after before over under into amid says said say will may can could would should has have had not no new now up down " +
  "india indian indias stock stocks share shares market markets price prices today week year crore lakh rs per cent percent " +
  "q1 q2 q3 q4 fy26 fy27 results result news check here what why how all more than about against").split(" "));
function storyWords(h) {
  return new Set(String(h || "").toLowerCase().replace(/[’']/g, "").split(/[^a-z0-9]+/)
    .filter(w => w.length >= 3 && !STORY_STOP.has(w)));
}
/** Is it the same event, near enough to leave one out? Stricter than findSameStory,
 *  which only looks for more to read: "Tata Motors' December sales" and "TVS Motor's
 *  December sales" share three words and are two stories. a and b: the companies
 *  each one is about; k: shared words, of n in the shorter headline. */
function isSameEvent(k, n, a, b) {
  const part = k / n;
  if (a.length && b.length) return a.some((s) => b.includes(s)) && ((k >= 3 && part >= 0.5) || (k >= 4 && part >= 0.4));
  return a.length || b.length ? k >= 5 && part >= 0.4 : k >= 4 && part >= 0.5;
}
/** These stories in their order, without one that another paper has already told
 *  in this list or in `above`. about(story): the companies it is about. Quick
 *  enough for the whole feed. */
export function dropTwins(stories, above, about) {
  const wordsOf = (n) => new Set([...storyWords(n.headline)].filter((w) => !/^20\d\d$/.test(w)));   // every story has its year
  const byWord = new Map();   // word -> the shown stories with it in the headline
  const show = (n, w) => { const x = { n, size: w.size || 1 }; for (const word of w) { if (!byWord.has(word)) byWord.set(word, []); byWord.get(word).push(x); } };
  const isTold = (n, w) => {
    if (w.size < 2) return false;
    const shared = new Map();
    for (const word of w) for (const x of byWord.get(word) || []) shared.set(x, (shared.get(x) || 0) + 1);
    for (const [x, k] of shared) {
      if (k >= 3 && x.n.source !== n.source && isSameEvent(k, Math.min(w.size, x.size), about(n), about(x.n)) && Math.abs((x.n.ts || 0) - (n.ts || 0)) <= 48 * 3_600_000) return true;
    }
    return false;
  };
  for (const n of above) show(n, wordsOf(n));
  return stories.filter((n) => { const w = wordsOf(n); if (isTold(n, w)) return false; show(n, w); return true; });
}
export function findSameStory(item, items, max = 4) {
  const mine = storyWords(item.headline);
  if (mine.size < 2) return [];
  const scored = [];
  for (const o of items) {
    if (o === item || o.source === item.source || !o.url || o.url === "#") continue;
    if (Math.abs((o.ts || 0) - (item.ts || 0)) > 48 * 3_600_000) continue;
    const theirs = storyWords(o.headline);
    let shared = 0;
    for (const w of mine) if (theirs.has(w)) shared++;
    const score = shared / Math.min(mine.size, theirs.size || 1);
    if (shared >= 3 && score >= 0.4) scored.push({ o, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const out = [], seenSrc = new Set();
  for (const { o } of scored) {
    if (seenSrc.has(o.source)) continue;
    seenSrc.add(o.source);
    out.push(o);
    if (out.length >= max) break;
  }
  return out;
}

// Cache feed results briefly so navigating doesn't re-hammer RSS. One slot
// per language, because /api/news attaches that language's Saathi takes.
const _cache = new Map();   // "<lang>:full" / "<lang>:small" -> { ts, items }
const CACHE_TTL_MS = 90_000;

function toItem({ headline, summary, source, url, ts, thumbnail, take = null }, i) {
  return {
    id: `${source}_${i}_${ts}`,
    headline,
    summary,
    source,
    url: withUtm(url || "#"),
    ts,
    hoursAgo: Math.round((Date.now() - ts) / 3_600_000),
    body: summary,
    thumbnail: thumbnail || null,
    take,                                // Saathi's note { sentiment, tldr, impacts, about }, or null
    sentiment: take?.sentiment || null,  // its verdict; no note, no verdict
  };
}

async function fetchServerNews(lang, force, small) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const qs = [lang === "hi" ? "lang=hi" : "", small ? "n=60" : ""].filter(Boolean).join("&");
    const r = await fetch("/api/news" + (qs ? "?" + qs : ""), {
      signal: ctrl.signal,
      // Refresh skips the browser's 2-minute copy; the CDN copy (≤10 min)
      // still answers, so the feeds aren't re-read per click.
      cache: force ? "no-cache" : "default",
    });
    // Always read the body, even on an error: Chrome keeps an unread
    // response open, which held the page "busy" forever.
    const text = await r.text();
    if (!r.ok) return [];
    const j = JSON.parse(text);
    if (!j?.ok || !Array.isArray(j.items)) return [];
    return j.items.map((it, i) => toItem({
      headline: it.h, summary: it.s || "", source: it.src, url: it.u,
      ts: it.ts, thumbnail: it.img, take: it.take || null,
    }, i)).filter(x => x.headline);
  } catch { return []; }
  finally { clearTimeout(t); }
}

/**
 * Return a list of news items, most-recent first, deduplicated by headline.
 * An empty list when no feed answers: the pages say so. Never made-up stories.
 *   lang:  "hi" to get Hinglish Saathi takes attached (News page only).
 *   force: skip the in-memory and browser caches (Refresh button).
 */
export async function getNews({ limit = 40, lang = "", force = false } = {}) {
  // A short list (coach panel, portfolio card) only needs the
  // newest 60, ~12 KB instead of the full ~190 KB. A full list in memory
  // serves either kind of call.
  const small = limit <= 60;
  const hot = _cache.get(lang + ":full") || (small ? _cache.get(lang + ":small") : null);
  if (!force && hot && Date.now() - hot.ts < CACHE_TTL_MS && hot.items.length) {
    return hot.items.slice(0, limit);
  }
  let items = await fetchServerNews(lang, force, small);
  // The long and the short list are two copies at the CDN: one can still be
  // there when the other is not.
  const isShort = small || !items.length;
  if (!items.length && !small) items = await fetchServerNews(lang, force, true);
  // The server drops stock tips already. This is for a copy of its reply from
  // before a rule was added.
  items = items.filter((it) => !isTip(it.headline, it.summary, it.url));
  // Dedupe by headline
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const k = it.headline.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  out.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  _cache.set(lang + (isShort ? ":small" : ":full"), { ts: Date.now(), items: out });
  return out.slice(0, limit);
}
