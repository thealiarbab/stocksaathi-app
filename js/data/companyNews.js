// =============================================================================
// NEWS ABOUT ONE COMPANY: /api/news?sym= (a news search for that company, see
// handlers/news.py), cut down to the stories that really name it.
//
// The one place Saathi gets company news from: its "why did it move" lookup
// (coach/whyMove.js), its news lookup, and the question it suggests on an
// empty chat. The search returns loosely related stories too (a rival's
// launch, the day's live blog); the headline matcher decides what stays.
// =============================================================================

import { getAllInstruments, ensureUniverseLoaded } from "./universeLoader.js";
import { storyReader } from "./newsAbout.js";
import { getNews } from "./newsFeed.js";
import { isTip } from "./newsTips.js";
import { isNseTradingDay } from "./nseCalendar.js";

const TTL_MS = 10 * 60_000;
const _cache = new Map();     // symbol -> { ts, p }

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// "7 per cent" and "7 percent" as "7%", so a figure reads the same everywhere.
const tidy = (s) => String(s || "").replace(/(\d)\s*(?:per\s?cent|percent)\b/gi, "$1%").trim();

/**
 * Keep the stories about `sym`. Each comes back with `inHeadline`: the
 * headline itself names the company (else only the summary does).
 */
export async function keepAbout(sym, items, rows, brand = "") {
  const read = await storyReader(rows, items);
  // A brand the papers use and the stock list does not know ("OYO").
  const re = brand ? new RegExp(`(?<![\\p{L}\\p{N}])${esc(brand)}(?![\\p{L}\\p{N}])`, "u") : null;
  const out = [];
  for (const n of items) {
    const own = read(n).find((c) => c.sym === sym);
    const inHeadline = !!own?.inHeadline || !!re?.test(n.headline);
    // "Capri Global shares rebound": the summary has the full name, the
    // headline its beginning.
    if (own || inHeadline || re?.test(n.summary || "")) out.push({ ...n, inHeadline: inHeadline || !!own?.isBegun });
  }
  return out;
}

const asItems = (list) => list.filter((n) => !isTip(n.h, n.s, n.u))
  .map((n) => ({ headline: tidy(n.h), summary: tidy(n.s), source: n.src, url: n.u, ts: n.ts }));
const rowsOf = async () => { try { await ensureUniverseLoaded(); } catch { /* the hand-picked names still match */ } return getAllInstruments(); };

async function load(sym, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  let items = null, brand = "", searched = false;
  try {
    const r = await fetch(`/api/news?sym=${encodeURIComponent(sym)}`, { signal: ctrl.signal });
    const j = await r.json();
    if (r.ok && j?.ok) {
      brand = j.brand || "";
      searched = true;
      items = asItems(j.items);
    }
  } catch { /* the general feed below */ }
  finally { clearTimeout(t); }
  if (!items) {
    // The search did not answer: the general feed names about half of the
    // day's biggest movers.
    items = (await getNews({ limit: 400 }).catch(() => []))
      .map((n) => ({ headline: tidy(n.headline), summary: tidy(n.summary), source: n.source, url: n.url, ts: n.ts }));
    if (!items.length) return null;
  }
  const kept = await keepAbout(sym, items, await rowsOf(), brand);
  // Nothing in three days of general headlines is not "no news": say unknown.
  return kept.length || searched ? kept : null;
}

/** News about one listed company, newest first: [{headline, summary, source,
 *  url, ts, inHeadline}]. [] = nothing found, null = could not be loaded. */
export function getCompanyNews(sym, { timeoutMs = 9000 } = {}) {
  const hit = _cache.get(sym);
  if (hit && Date.now() - hit.ts < TTL_MS) return hit.p;
  const p = load(sym, timeoutMs).catch(() => null);
  _cache.set(sym, { ts: Date.now(), p });
  p.then((v) => { if (!v && _cache.get(sym)?.p === p) _cache.delete(sym); });
  return p;
}

/**
 * The stories around one finished session, from the server's own store: it keeps
 * a day for good, while the search forgets it after about 45 days. Asking is
 * also what saves the day. [] when nothing is known or it is too early to ask.
 */
export async function getNewsOfDay(sym, day, { timeoutMs = 7000, now = Date.now() } = {}) {
  if (now < Date.parse(`${day}T00:00:00+05:30`) + 36 * HOUR) return [];
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`/api/news?sym=${encodeURIComponent(sym)}&day=${day}`, { signal: ctrl.signal });
    const j = await r.json();
    if (!r.ok || !j?.ok) return [];
    return await keepAbout(sym, asItems(j.items), await rowsOf(), j.brand || "");
  } catch { return []; }
  finally { clearTimeout(t); }
}

const HOUR = 3_600_000;
const istDay = (ms) => new Date(ms + 5.5 * HOUR).toISOString().slice(0, 10);
export const MOVE_RE = /\b(shares?|stock|scrip)\b.*\b(up|down|rise|rises|rose|rising|fall|falls|fell|falling|jump|jumps|jumped|surge|surges|surged|soar|soars|soared|zoom|zooms|rally|rallies|rallied|gain|gains|gained|climb|climbs|drop|drops|dropped|slip|slips|slipped|slump|slumps|sink|sinks|tank|tanks|tumble|tumbles|tumbled|crash|crashes|crashed|plunge|plunges|plunged|slide|slides|decline|declines|hits?|rebound|rebounds|rebounded|list|lists|listed|debut|why)\b/i;

/**
 * The stories that belong to one trading session: published after the session
 * before it closed (15:30) and before the next one opens (9:15), at most 48
 * hours after the day began. Best first. What comes out while the next session
 * runs is that session's news. day and prevDay are "YYYY-MM-DD" in India.
 */
export function newsForSession(items, day, prevDay = null) {
  const from = prevDay ? Date.parse(`${prevDay}T15:30:00+05:30`) : Date.parse(`${day}T00:00:00+05:30`) - 72 * HOUR;
  const isNextOpen = isSession(Date.parse(`${day}T12:00:00+05:30`) + 24 * HOUR);
  const to = Date.parse(`${day}T00:00:00+05:30`) + (isNextOpen ? 33.25 : 48) * HOUR;   // 33.25: 9:15 the day after
  const score = (n) => (n.inHeadline ? 2 : 0) + (MOVE_RE.test(n.headline) ? 2 : MOVE_RE.test(n.summary || "") ? 1 : 0)
    + (istDay(n.ts) === day ? 1 : 0);
  return (items || []).filter((n) => n.ts >= from && n.ts < to)
    .map((n) => ({ n, s: score(n) }))
    .sort((a, b) => b.s - a.s || b.n.ts - a.n.ts)
    .map((x) => x.n);
}

const isSession = (ms) => isNseTradingDay(istDay(ms), new Date(ms + 5.5 * HOUR).toUTCString().slice(0, 3));
/** The session on screen now: today from 9:15 on a trading day, else the last one before. */
export function latestSession(now = Date.now()) {
  let t = now - (9 * HOUR + 15 * 60_000);      // before 9:15 this is still yesterday
  t = Date.parse(`${istDay(t)}T12:00:00+05:30`);
  while (!isSession(t)) t -= 24 * HOUR;
  return istDay(t);
}
function sessionBefore(day) {
  let t = Date.parse(`${day}T12:00:00+05:30`) - 24 * HOUR;
  while (!isSession(t)) t -= 24 * HOUR;
  return istDay(t);
}

/**
 * The first of these shares whose move on `day` the papers wrote about, or
 * null. "Why did X rise?" is only suggested for that one: until 26 December
 * 2026 the empty chat offered it for the day's biggest movers whatever was
 * known, and nearly every answer was "I can't see a reason".
 */
export async function reportedMove(syms, day, { timeoutMs = 5000 } = {}) {
  const prev = sessionBefore(day);
  const found = await Promise.all(syms.map(async (sym) => {
    const items = await Promise.race([getCompanyNews(sym), new Promise((r) => setTimeout(() => r(null), timeoutMs))]);
    return newsForSession(items, day, prev).some((n) => n.inHeadline && MOVE_RE.test(n.headline));
  }));
  return syms.find((_, i) => found[i]) || null;
}
