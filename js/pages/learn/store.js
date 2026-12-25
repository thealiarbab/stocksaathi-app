// New look: what this phone remembers about the guides until he logs out
// (js/auth/deviceData.js clears it): how far each guide was read, kept lines, answers to the guides' own
// questions, and the size of the text. Nothing of it is sent anywhere.
import { GUIDES, GUIDE_TOPICS } from "../../data/guideList.js";

const KEY = "ss.guides.v1";
/** Six text sizes: classes n-s0 to n-s5 in css/ui.css. */
export const SIZES = 6;
const DAY = 864e5, WAIT = { yes: 7, no: 1 };
let held = null;

export function own() {
  if (held) return held;
  let x = null;
  try { x = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { /* starts empty */ }
  held = { seen: {}, kept: [], said: {}, size: 2, words: true, ...(x && typeof x === "object" ? x : {}) };
  if (!(held.size >= 0 && held.size < SIZES)) held.size = 2;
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
export function mark(slug, at) {
  const o = own(), was = o.seen[slug] || {};
  o.seen[slug] = { ...was, place: at == null ? was.place || 0 : Math.round(at * 1000) / 1000, t: Date.now() };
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
