// Shares and ETFs with a new name on the exchange (js/data/newNames.js), and the
// lists somebody wrote by hand: none may name a share that is no longer listed.
// LTIMindtree is LTM since 27 February 2026, and until December "LTIMindtree
// shares jump 5% on Q3 profit" was linked to no company.
//
// No network. Usage: node scripts/test-new-names.mjs   (exit 1 on a fault)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const companies = JSON.parse(read("js/data/universeFull.json"));
const listed = new Set(companies.filter((r) => r.listed !== false).map((r) => r.symbol));
const nothing = () => {};
const shelf = () => ({ getItem: () => null, setItem: nothing, removeItem: nothing, key: () => null, length: 0 });
Object.assign(globalThis, {
  window: globalThis, localStorage: shelf(), sessionStorage: shelf(), location: new URL("https://example.test/stocks"),
  addEventListener: nothing, removeEventListener: nothing, dispatchEvent: nothing,
  document: { addEventListener: nothing, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: { dataset: {}, classList: { contains: () => false } }, cookie: "", visibilityState: "visible" },
  fetch: async (url) => (/universeFull\.meta/.test(url) ? { ok: false } : /universeFull/.test(url) ? { ok: true, json: async () => companies } : { ok: false }),
});

let n = 0, failed = 0;
const same = (what, got, want) => { n++; try { assert.deepEqual(got, want); } catch { failed++; console.error(`FAIL  ${what}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); } };

const { NEW_NAMES, newName, oldCompany, renamedWords } = await import("../js/data/newNames.js").catch(() => ({ NEW_NAMES: {}, newName: () => null, oldCompany: () => null, renamedWords: () => "" }));
const { ensureUniverseLoaded, getAllInstruments } = await import("../js/data/universeLoader.js");
await ensureUniverseLoaded();
const all = getAllInstruments();
const at = (s) => Date.parse(s + "+05:30"), NOW = at("2026-12-28T12:00:00");

// ---- the new name, from its day on
same("ICICIPRULI is ICICILIFE", newName("ICICIPRULI", NOW), { symbol: "ICICILIFE", day: "2026-10-23" });
same("not the evening before", newName("ICICIPRULI", at("2026-10-22T20:00:00")), null);
same("from the morning of the day", newName("ICICIPRULI", at("2026-10-23T08:50:00"))?.symbol, "ICICILIFE");
same("LTIM is LTM", newName("LTIM", NOW)?.symbol, "LTM");
same("two changes in a row", newName("A", NOW, { A: ["B", "2026-01-05"], B: ["C", "2026-03-05"] }), { symbol: "C", day: "2026-03-05" });
same("a circle ends", newName("A", NOW, { A: ["B", "2026-01-05"], B: ["A", "2026-03-05"] })?.symbol, "B");
same("a share that kept its name", newName("RELIANCE", NOW), null);
same("no word from the page's address is taken for a name", [newName("constructor", NOW), newName("", NOW), newName(null, NOW)], [null, null, null]);
same("the three ETFs that NSE's list leaves out", ["SETFGOLD", "SETFNIF50", "SETFNIFBK"].map((s) => newName(s, NOW)?.symbol), ["SBIGOLD", "SBINIFTY50", "SBIBANKNIF"]);
same("the words on the page", renamedWords("ICICIPRULI", NOW), "ICICIPRULI has a new name on the exchange since 23 October 2026: ICICILIFE. Your shares move there by themselves.");

// ---- the file: a name that is still in use never points somewhere else
for (const [old, [now, day]] of Object.entries(NEW_NAMES)) {
  same(`${old}: a name, a day`, /^20\d\d-\d\d-\d\d$/.test(day) && old !== now, true);
  if (at(day + "T09:15:00") <= NOW) same(`${old} is not listed any more`, listed.has(old), false);
}
for (const [old, was] of [["GUJGASLTD", "Gujarat Gas Limited"], ["VISASTEEL", "Visa Steel Limited"], ["TCIEXP", ""], ["RELIANCE", ""], ["constructor", ""]]) same(`${old}: the name of the company until then`, oldCompany(old), was);
same("no share stands in the lists twice, under the old and the new name", all.filter((r) => newName(r.symbol, NOW)).map((r) => r.symbol), []);
const byIsin = new Map(companies.filter((r) => r.listed !== false && r.isin && r.isin !== "NA").map((r) => [r.isin, r]));
// The company list is built at night, the names come with nse-eod at 11:00: on the day
// NSE renames a share it is missing here for some hours (TCIEXP, 30 December 2026).
const unnamed = companies.filter((r) => r.listed === false && r.exchange !== "BSE" && byIsin.has(r.isin)
  && newName(r.symbol, Date.now())?.symbol !== byIsin.get(r.isin).symbol).map((r) => `${r.symbol} > ${byIsin.get(r.isin).symbol}`);
if (unnamed.length) console.log("still without its new name (nse-eod brings it):", unnamed.join(", "));
same("every NSE share that left the list and is there under another name, but for one of today", unnamed.length > 1 ? unnamed : [], []);

// ---- the sectors and the order of the ETFs go by the name of now
const { getCanonicalCategory: sectorOf } = await import("../js/data/universeLoader.js");
same("Bajaj Nivesh and Raj Consumer Care have their sector", ["BAJAJNIV", "RAJCC"].map((s) => sectorOf(all.find((r) => r.symbol === s))), ["Financial Services", "FMCG"]);
const best = readFileSync(new URL("../js/pages/stocks.js", import.meta.url), "utf8").match(/ETF_PROMINENCE = \{([^}]+)\}/)[1].match(/[A-Z][A-Z0-9]+(?=:)/g);
same("stocks.js, the best known ETFs: read", best.length > 15, true);
same("stocks.js, the best known ETFs: none under an old name", best.filter((s) => newName(s, NOW)).map((s) => `${s}, now ${newName(s, NOW).symbol}`), []);

// ---- the search, Saathi and the news know the old name
const { search } = await import("../js/features/stockSearch.js");
const first = (q) => search(q, all).results[0]?.symbol;
same("search: LTIM", first("LTIM"), "LTM");
same("search: LTIMindtree", first("LTIMindtree"), "LTM");
same("search: ICICIPRULI", first("icicipruli"), "ICICILIFE");
same("search: the old company name", first("ICICI Prudential Life"), "ICICILIFE");
same("search: Taj GVK", first("taj gvk"), "KRISHNAGVK");
const { detectPriceQuery } = await import("../js/coach/liveData.js");
same("Saathi: LTIMindtree", detectPriceQuery("ltimindtree")?.symbol, "LTM");
same("Saathi: ltim", detectPriceQuery("ltim")?.symbol, "LTM");
same("Saathi: icicipruli", detectPriceQuery("icicipruli")?.symbol, "ICICILIFE");
const { buildMatcher } = await import("../js/data/newsMatch.js");
const HEADS = ["LTIMindtree shares jump 5% on Q3 profit", "ICICI Prudential Life shares rise after results"];
const names = await buildMatcher(all, HEADS);
same("news: the old name of LTM", names(HEADS[0]), ["LTM"]);
same("news: ICICI Prudential Life", names(HEADS[1]), ["ICICILIFE"]);

// ---- the lists written by hand
const { FEATURED_SYMBOLS, ONBOARDING_PORTFOLIOS } = await import("../js/data/curated.js");
const { ALIASES } = await import("../js/data/newsMatch.js");
const { GUIDE_SHARES } = await import("../js/data/guideShares.js");
const block = (rel, from, to) => { const t = read(rel).replace(/\r\n/g, "\n"), i = t.indexOf(from), j = t.indexOf(to, i + from.length); assert.ok(i >= 0 && j > i, `${rel}: ${from} not found`); return t.slice(i, j); };
const quoted = (text) => [...text.matchAll(/"([A-Z0-9][A-Z0-9&-]*)"/g)].map((x) => x[1]);
const LISTS = {
  "curated.js, featured": FEATURED_SYMBOLS,
  "curated.js, first portfolios": Object.values(ONBOARDING_PORTFOLIOS).flat().map((x) => x.symbol).filter((s) => !s.startsWith("MF_")),
  "newsMatch.js, ALIASES": Object.keys(ALIASES),
  "newsMatch.js, MORE_NAMES": [...block("js/data/newsMatch.js", "const MORE_NAMES = [", "\n];").matchAll(/\["([^"]+)", "/g)].map((x) => x[1]),
  "guideShares.js": Object.values(GUIDE_SHARES).flat().map((x) => x[0]),
  "news/scenes.js, OWN": block("js/pages/news/scenes.js", "const OWN = ", "}).flatMap").match(/"[^"]+"/g).flatMap((x) => x.slice(1, -1).split(" ")),
  "stockSearch.js, BRANDS": quoted(block("js/features/stockSearch.js", "const BRANDS = {", "\n};")),
  "stockSearch.js, FORMER": quoted(block("js/features/stockSearch.js", "const FORMER = {", "};")),
  "liveData.js": quoted(block("js/coach/liveData.js", "const STOCK_ALIASES_BASE = {", "\n};")),
  "agent.js": quoted(block("js/coach/agent.js", "  Object.assign(m, {", "\n  });")),
  "stocks.js, popular": quoted(block("js/pages/stocks.js", "const POPULAR_SYMBOLS = [", "]")),
  "slash.js": quoted(block("js/pages/chat/slash.js", "const BIG = [", "]")),
};
for (const [where, list] of Object.entries(LISTS)) {
  same(`${where}: read`, list.length > 0, true);
  same(`${where}: no share that is no longer listed`, [...new Set(list)].filter((s) => !listed.has(s)).map((s) => (newName(s, NOW) ? `${s}, now ${newName(s, NOW).symbol}` : s)), []);
}

if (failed) { console.error(`${failed} of ${n} checks failed`); process.exit(1); }
console.log(`test-new-names: ok (${n} checks)`);
