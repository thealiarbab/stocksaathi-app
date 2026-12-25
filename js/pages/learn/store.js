// New look: what this phone remembers about the guides until he logs out
// (js/auth/deviceData.js clears it): how far each guide was read, kept lines, answers to the guides' own
// questions, and the size and page colour of the text. Nothing of it is sent anywhere.
import { GUIDES, GUIDE_TOPICS } from "../../data/guideList.js";

const KEY = "ss.guides.v1";
/** Six text sizes: classes n-s0 to n-s5 in css/ui.css. */
export const SIZES = 6;
/** The page's colour while reading: [class in css/ui.css, name]. */
export const PAPERS = [["", "App"], ["n-paper", "Paper"], ["n-dusk", "Night"]];
const DAY = 864e5, WAIT = { yes: 7, no: 1 };
let held = null;
globalThis.addEventListener?.("ss:device-cleared", () => { held = null; });     // logged out: the next one starts empty

export function own() {
  if (held) return held;
  let x = null;
  try { x = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { /* starts empty */ }
  held = { seen: {}, kept: [], said: {}, size: 2, words: true, paper: "", ...(x && typeof x === "object" ? x : {}) };
  if (!(held.size >= 0 && held.size < SIZES)) held.size = 2;
  if (!PAPERS.some((p) => p[0] === held.paper)) held.paper = "";
  return held;
}
export function save() { try { localStorage.setItem(KEY, JSON.stringify(own())); } catch { /* full or blocked: only this visit */ } }

export const topicName = (i) => GUIDE_TOPICS[i];
export const get = (slug) => GUIDES.find((g) => g.slug === slug);
export const inTopic = (i) => GUIDES.filter((g) => g.cat === i);
export const hrefOf = (slug) => (slug === "learn-stock-market" ? "/learn-stock-market" : `/learn/${slug}`);
export const slugOf = (path) => path.replace(/\/+$/, "").split("/").pop();

const seen = (g) => own().seen[g.slug];
/** Read: he got to its last part once. It stays read. */
export const isRead = (g) => !!seen(g)?.done;
export const half = (g) => !isRead(g) && (seen(g)?.place || 0) > 0.04;
export const place = (g) => seen(g)?.place || 0;
export const left = (g) => Math.max(1, Math.round(g.min * (1 - place(g))));
export const doneIn = (list) => list.filter(isRead).length;
export const lately = () => GUIDES.filter(seen).sort((a, b) => seen(b).t - seen(a).t);
/** more: the paragraph at the top of his screen (p, off) and the part he is in (part, of). */
export function mark(slug, at, more) {
  const o = own(), was = o.seen[slug] || {};
  o.seen[slug] = { ...was, ...more, place: at == null ? was.place || 0 : Math.round(at * 1000) / 1000, t: Date.now() };
  if (at >= 0.92) o.seen[slug].done = 1;
}

/** A kept line is found again by its words, so it survives a changed guide. */
export const isKept = (slug, text) => own().kept.some((k) => k.slug === slug && k.text === text);
export function keep(slug, text, at = 0) {
  const o = own(), i = o.kept.findIndex((k) => k.slug === slug && k.text === text);
  if (i >= 0) o.kept.splice(i, 1); else o.kept.splice(at, 0, { slug, text });
  save();
  return i < 0;
}

export function said(key, how) { own().said[key] = { t: Date.now(), said: how }; save(); }
/** "Not yet" comes back the next day, "Knew it" after 7 days. */
export const isDue = (key) => { const m = own().said[key]; return !m || Date.now() - m.t >= (WAIT[m.said] || 1) * DAY; };

// ---- the road: which guide comes when ---------------------------------------------------------------------------
/** The first eight, the shortest way through the basics. */
const ORDER = ["learn-stock-market", "what-is-a-share", "nifty-sensex-explained", "market-limit-amo-orders", "what-is-a-demat-account", "panic-selling", "sip-explained-nifty-backtest", "mutual-funds-for-beginners-india"];
export const stopped = (g) => own().seen[g.slug] || {};
export const minutes = (list) => list.reduce((n, g) => n + g.min, 0);
/** The guide he is in the middle of. */
export const begun = () => lately().find(half);
/** The road he is on: the first eight, and once those are read what is left of one topic after another. `read` can say it otherwise, for the road as it was or as it will be. */
export function stretch(read = isRead) {
  const basics = ORDER.map(get).filter(Boolean), open = (l) => l.filter((g) => !read(g));
  if (open(basics).length) return { basics: true, list: basics };
  const i = GUIDE_TOPICS.findIndex((_, k) => open(inTopic(k)).length);
  if (i < 0) return null;
  const rest = open(inTopic(i));
  return { cat: i, list: rest.slice(0, 8), more: rest.length };
}
/** The stone with "Next" on it: the first one that is not read. The one he began has its own flag. */
export const nextStone = (list, read, on) => list.findIndex((g) => !read(g) && g !== on);
/** What to read after m, and why. On the road: the stone that has "Next" on it once m is read. Off the road: first a guide he began, then one the site ties to m, then the next in the topic. */
export function nextFor(m, related) {
  const open = (x) => x !== m && !isRead(x), on = lately().find((x) => x !== m && half(x)), topic = inTopic(m.cat);
  const was = stretch((g) => g !== m && isRead(g));
  if (was?.list.includes(m)) {
    const read = (g) => g === m || isRead(g), road = stretch(read), i = road ? nextStone(road.list, read, on) : -1;
    if (i >= 0) return [road.list[i], road.basics ? `Next on the road, ${i + 1} of ${road.list.length}` : `Next on the road: ${topicName(road.cat)}`];
  }
  if (on) return [on, "Finish the one you began"];
  const near = related.find(open);
  if (near) return [near, "Next, close to this one"];
  const later = topic.slice(topic.indexOf(m) + 1).concat(topic).find(open);
  if (later) return [later, `Next in ${topicName(later.cat)}`];
  const rest = [...ORDER.map(get), ...GUIDES].find((x) => x && open(x));
  return rest ? [rest, "Not read yet"] : [topic[(topic.indexOf(m) + 1) % topic.length], "Read again"];
}
