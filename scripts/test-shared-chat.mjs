// A shared chat (/share/<id>) is drawn from data another student saved, so
// every value in it must reach the page as plain text or as a number.
//
// Puts markup into each field of every card type, the picture-chart card and
// message text, one field at a time, and fails if any of it comes out raw.
// A new card type fails until it has a sample below.
//
// Run: node scripts/test-shared-chat.mjs
import { readFileSync } from "node:fs";

const store = new Map();
const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), key: () => null, length: 0 };
// As a browser does it: innerHTML of a text node escapes & < >, not quotes.
const el = () => ({ textContent: "", get innerHTML() { return String(this.textContent).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, appendChild() {}, append() {}, querySelector: () => null, querySelectorAll: () => [] });
const define = (k, v) => { if (!(k in globalThis)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); };
define("matchMedia", () => ({ matches: false, addEventListener() {}, addListener() {} }));
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
Object.defineProperty(globalThis, "sessionStorage", { value: storage, configurable: true });
// Node 20 (CI) has no navigator and newer Node has its own, so set the same one on both.
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "test", language: "en-IN", languages: ["en-IN"], onLine: true, maxTouchPoints: 0, connection: null }, configurable: true, writable: true });
define("window", globalThis);
define("addEventListener", () => {});
define("screen", { width: 1280, height: 800 });
define("innerWidth", 1280); define("innerHeight", 800); define("scrollY", 0);
define("location", new URL("http://127.0.0.1/share/x"));
define("history", { replaceState() {}, pushState() {} });
define("document", { ...el(), innerHTML: "", documentElement: el(), body: el(), head: el(), createElement: el, visibilityState: "visible", readyState: "complete", cookie: "" });
globalThis.fetch = async () => { throw new Error("offline"); };

const { cardHtml } = await import("../js/features/chatCards.js");
const { chartCard, renderMarkdown } = await import("../js/pages/chat.js");

const T = Date.now() - 9e6, D = 864e5;
const act = { t: T, d: "S", s: "TCS", n: "TCS", f: 1, q: 2, p: 10, v: 20, pl: 3, st: "filled" };
const row = { s: "TCS", n: "TCS", v: 12, v2: 9, p: 100, c: 1.5 };
const CARDS = [
  { type: "help", unknown: "/x" },
  { type: "explain", term: "P/E", def: "Price over earnings" },
  { type: "whatif", sym: "TCS", amount: 1000, value: 1500, niftyValue: 1400, fdValue: 1200, from: T - 9 * D, to: T, p0: 100, p1: 150 },
  { type: "portfolio", at: T, total: 1000, invested: 500, cash: 500, pl: 5, missing: ["ABC"], rows: [{ sym: "TCS", value: 500, pl: 5 }, { sym: "INFY", value: 1, pl: null }] },
  { type: "holdings", at: T, inv: 100, cur: 120, cash: 50, left: 1, rows: [{ s: "TCS", n: "TCS", f: 0, i: 50, c: 60, w: 50 }, { s: "MF_1", n: "Fund", f: 1, i: 50, c: 60, w: 50 }], split: [{ k: "IT", p: 60 }, { k: "Bank", p: 40 }] },
  { type: "journey", at: T, pts: [[T - 3 * D, 100, 100], [T - 2 * D, 110, 105], [T - D, 105, 102]] },
  { type: "bars", at: T, name: "x", title: "Trades", sub: "s", unit: "count", legend: ["Buys", "Sells"], rows: [{ k: "Jan", v: 2, v2: 1 }] },
  ...["rs", "inr", "pct", "m:pe", "m:market_cap", "m:volume", "m:buyers", "num"].map((unit) => ({ type: "bars", at: T, title: "x", unit, rows: [{ k: "a", v: 2 }, { k: "b", v: -2 }] })),
  { type: "activity", kind: "orders", at: T, n: 1, rows: [act] },
  { type: "activity", kind: "trades", at: T, n: 1, rows: [act] },
  { type: "about" },
  { type: "table", kind: "screen", at: T, by: "pe", dir: "asc", top: 100, sector: "IT", rows: [row, row, row] },
  { type: "table", kind: "compare", at: T, by: "pe", dir: "desc", rows: [row, row, row] },
  { type: "table", kind: "popular", at: T, by: "buyers", from: "2026-11-01", to: "2026-11-08", rows: [row, row, row] },
  { type: "table", kind: "movers", at: T, by: "gainers", session: "2026-11-08", rows: [row, row, row] },
  { type: "table", kind: "movers", at: T, by: "volume", session: "2026-11-08", rows: [row, row, row] },
  { type: "chart", sym: "TCS", range: "3mo" },
  { type: "compare", syms: ["TCS", "INFY"], range: "3mo" },
];
const CHART = { sym: "TCS", label: "3 months", last: "3,000", from: "1 Nov", to: "8 Nov", chg: 1.2, pts: [1, 2, 3] };

const BAD = `zq"zq'><zqx onzq=1>`;
// Attributes are written with double quotes (checked below), so a lone ' is harmless.
const raw = (html) => /zq"|<zqx/.test(html);
const fails = [];
let tried = 0;

// Every place in the sample, objects and lists included, takes the markup in turn.
function* places(node, path = []) {
  if (path.length) yield path;
  if (node && typeof node === "object") for (const k of Object.keys(node)) yield* places(node[k], [...path, k]);
}
function put(sample, path, value) {
  const copy = structuredClone(sample);
  let at = copy;
  for (const k of path.slice(0, -1)) at = at[k];
  at[path.at(-1)] = value;
  return copy;
}
function sweep(name, sample, draw) {
  let plain = "";
  try { plain = draw(sample); } catch (e) { fails.push(`${name}: the plain sample does not draw (${e.message})`); return; }
  if (!plain) fails.push(`${name}: the plain sample draws nothing`);
  if (/<[^>]*\s[\w-]+='/.test(plain)) fails.push(`${name}: an attribute is written with single quotes`);
  for (const path of places(sample)) {
    for (const bad of [BAD, [BAD], [BAD, BAD], { length: 2, 0: BAD }]) {
      tried++;
      let html = "";
      try { html = String(draw(put(sample, path, bad))); } catch { continue; }   // nothing is drawn
      if (raw(html)) { fails.push(`${name}: ${path.join(".")} reaches the page as markup`); break; }
    }
  }
}

for (const c of CARDS) sweep(`${c.type}${c.kind ? "/" + c.kind : ""}${c.unit ? "/" + c.unit : ""}`, c, cardHtml);
sweep("picture chart", CHART, chartCard);

const src = readFileSync(new URL("../js/features/chatCards.js", import.meta.url), "utf8");
const body = src.slice(src.indexOf("export function cardHtml"), src.indexOf("\n}\n", src.indexOf("export function cardHtml")));
for (const [, type] of body.matchAll(/card\.type === "(\w+)"/g))
  if (!CARDS.some((c) => c.type === type)) fails.push(`card type "${type}" has no sample in this test`);

for (const t of [BAD, `**${BAD}**`, `*${BAD}*`, `\`${BAD}\``, `- ${BAD}`, `1. ${BAD}`, `|${BAD}|b|\n|---|---|\n|${BAD}|2|`,
  `see https://example.com/${BAD}`, `https://example.com/zq"onzq="1`, `**https://example.com/zq'**`]) {
  tried++;
  if (raw(renderMarkdown(t))) fails.push(`message text reaches the page as markup: ${t.slice(0, 40)}`);
}
if (!renderMarkdown("see https://nseindia.com/a?b=1&c=2 now").includes('<a href="https://nseindia.com/a?b=1&amp;c=2" target="_blank"')) fails.push("an ordinary link no longer works");

if (fails.length) { console.log("test-shared-chat: FAIL\n  " + fails.join("\n  ")); process.exit(1); }
console.log(`test-shared-chat: ok (${CARDS.length} card samples, ${tried} values tried)`);
process.exit(0);
