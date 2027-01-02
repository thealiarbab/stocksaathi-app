// What the guides say about the coach is what the coach does.
//   node scripts/test-guide-limits.mjs
// A note comes from a strength of NOTE_THRESHOLD on (js/coach/biasCore.js), which
// is later than the point where a pattern is first counted. Until 2 January 2027
// the guides named other limits: 55% for a sector, the 10th trade, the 3rd trip.
import { readFileSync } from "node:fs";
import * as core from "../js/coach/biasCore.js";

let fails = 0;
const ok = (cond, name) => { if (!cond) { fails++; console.log("FAIL", name); } };
const read = (f) => readFileSync(new URL(`../partials/${f}`, import.meta.url), "utf8").replace(/<!--[\s\S]*?-->/, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
const notes = (r) => !!r && r.severity >= core.NOTE_THRESHOLD;
const first = (from, to, step, test) => { for (let x = from; x <= to; x += step) if (test(x)) return x; return null; };
const DAY = 86_400_000, NOW = Date.parse("2026-10-20T10:00:00+05:30");
const buy = (symbol, qty, rupees, at) => ({ symbol, side: "BUY", qty, pricePaise: Math.round(rupees * 100), at, ts: at });
const has = (file, ...texts) => { const t = read(file); for (const x of texts) ok(t.includes(x), `${file}: "${x}" is not there`); };

// One stock: the share of everything from which a note comes.
const one = first(30, 60, 0.1, (p) => notes(core.detectConcentration({
  trade: buy("X", p, 100, NOW), kind: "STOCK", portfolio: { cashPaise: Math.round((100 - p) * 10_000), positions: { X: { qty: p, pricePaise: 10_000, kind: "STOCK" } } } })));
// Two stocks of one sector: their share of the money in stocks.
const sector = first(50, 80, 0.1, (p) => notes(core.detectSectorBias({
  trade: buy("B", p / 2, 100, NOW), kind: "STOCK", sector: "Banking", portfolio: { cashPaise: 0, positions: {
    A: { qty: p / 2, pricePaise: 10_000, kind: "STOCK", sector: "Banking" }, B: { qty: p / 2, pricePaise: 10_000, kind: "STOCK", sector: "Banking" },
    C: { qty: 100 - p, pricePaise: 10_000, kind: "STOCK", sector: "IT" } } } })));
// A calm share, so that the fixed limits count: 0.7% a day.
const bars = Array.from({ length: 60 }, (_, i) => ({ t: NOW - (61 - i) * DAY, c: i % 2 ? 10_050 : 10_000 }));
const run = first(15, 24.5, 0.1, (p) => notes(core.detectFOMO({ trade: buy("X", 10, 100 * (1 + p / 100), NOW), kind: "STOCK", bars, history: [] })));
const below = first(5, 20, 0.1, (p) => notes(core.detectAnchoring({ trade: buy("X", 10, 100 - p, NOW), kind: "STOCK", bars, holdingBefore: { qty: 10, avgCostPaise: 10_000 }, history: [] })));
const old = buy("Y", 1, 100, NOW - 9 * DAY);
const day = first(1, 60, 1, (n) => notes(core.detectOvertrading({ trade: buy("X", 1, 100, NOW), history: [old, ...Array.from({ length: n - 1 }, (_, i) => buy("X", 1, 100, NOW - 1000 - i * 1000))] })));
const trips = first(1, 12, 1, (n) => {
  const h = []; for (let i = 0; i < n; i++) { const t = NOW - (n - 1 - i) * 2 * DAY; h.push(buy("X", 1, 100, t - DAY), { ...buy("X", 1, 100, t), side: "SELL" }); }
  const last = h.pop(); return notes(core.detectChurning({ trade: last, history: h }));
});
const said = [one, sector, run, below].map((x) => Math.round(x));
console.log(`a note comes from: one stock ${one.toFixed(1)}%, a sector ${sector.toFixed(1)}%, a run-up ${run.toFixed(1)}%, below cost ${below.toFixed(1)}%, trade ${day}, round trip ${trips}`);

const th = (n) => n + (n % 10 === 1 ? "st" : n % 10 === 3 ? "rd" : "th");
has("learn/concentration-risk.html", `about ${said[0]}%`, `about ${said[1]}%`);
has("learn/most-traded-sectors-students.html", `about ${said[1]}%`);
has("learn/what-students-buy-first.html", `about ${said[0]}%`, `about ${said[1]}%`);
has("learn/fomo-investing.html", `about ${said[2]}%`);
has("learn/52-week-high-anchoring.html", `about ${said[3]}%`);
has("learn/overtrading-churning.html", `the ${th(day)} hand-placed trade`, `the ${th(day)} trade you place by hand`, `a ${th(trips)} in-and-out`, `a ${th(trips)} quick round trip`);
for (const f of ["concentration-risk", "most-traded-sectors-students", "what-students-buy-first"]) ok(!/55%/.test(read(`learn/${f}.html`)), `${f}: still says 55%`);

// Anchoring is the price he paid, not the 52-week high (biasCore.js, line 18).
for (const f of ["pages/learn-stock-market.html", "landing.html"]) ok(!/52-week high or low/.test(read(f)), `${f}: anchoring is still the 52-week high`);

// The middle one of the falls is of those that ended; the open one is not in it.
const data = JSON.parse(readFileSync(new URL("./data/learn/stock-market-crash-what-to-do.json", import.meta.url), "utf8"));
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const ended = data.falls.filter((f) => f.recovered_date);
ok(Math.abs(median(ended.map((f) => f.further_pct)) - data.median_further_pct) < 0.051, "the median in the data is the one of the falls that ended");
const crash = read("learn/stock-market-crash-what-to-do.html") + readFileSync(new URL("../partials/learn/stock-market-crash-what-to-do.html", import.meta.url), "utf8").match(/"summary": "([^"]+)"/)[1];
for (const s of crash.split(/(?<=[.?!])\s+(?=[A-Z])/).filter((x) => x.includes("6.5"))) ok(/\b(?:8|eight)\b/.test(s), `6.5 is the median of eight falls: ${s}`);

// 1,03,933 against 97,106 is 7.0% more, and 6.8 points of the 1,00,000.
ok(!/7\.0 percentage points/.test(read("learn/demonetisation-stock-market.html")), "demonetisation: 7.0 is no number of points");
// A replay is one line: there is nothing to keep, sell or buy in it.
ok(!/what you would keep and what you would sell|or to buy, when the news|in the trade note/.test(read("learn/warren-buffett-investing-lessons.html")), "Buffett: asks for something the site does not have");

// ---- "Ask yourself": questions for a student, not for his parents, and not about the site
const nothing = () => {};
const shelf = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: () => null, length: 0 }; };
Object.assign(globalThis, {
  window: globalThis, localStorage: shelf(), sessionStorage: shelf(), location: new URL("https://example.test/learn"),
  addEventListener: nothing, removeEventListener: nothing, dispatchEvent: nothing, requestIdleCallback: nothing, fetch: async () => { throw new Error("no network"); },
  matchMedia: () => ({ matches: false, addEventListener: nothing }), screen: { width: 390, height: 844 }, innerWidth: 390, innerHeight: 844,
  document: { addEventListener: nothing, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: { dataset: {}, classList: { contains: () => false } }, body: { classList: { contains: () => false } }, cookie: "", visibilityState: "visible" },
});
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "test", language: "en-IN", languages: ["en-IN"], onLine: true, maxTouchPoints: 0 }, configurable: true, writable: true });
const { mark } = await import("../js/pages/learn/store.js");
const { questions } = await import("../js/pages/learn/parts.js");
for (const slug of ["learn-stock-market", "teach-teenager-stock-market", "panic-selling"]) mark(slug, 1);
const faq = { "learn-stock-market": ["Can someone under 18 buy real shares in India?", "Does StockSaathi teach through lessons or quizzes?"], "teach-teenager-stock-market": ["Can my 15-year-old buy shares?"], "panic-selling": ["What is panic selling?"] };
const asked = (await questions(async (slug) => ({ faq: faq[slug].map((q) => ({ q, a: "x" })) }))).map((x) => x.q);
ok(JSON.stringify(asked.sort()) === JSON.stringify(["Can someone under 18 buy real shares in India?", "What is panic selling?"]), `questions for a student only, got ${JSON.stringify(asked)}`);

console.log(fails ? `${fails} failed` : "the guides and the coach agree");
process.exit(fails ? 1 : 0);
