#!/usr/bin/env node
/**
 * Names in the Markets search (js/features/stockSearch.js): a company and a fund
 * are found by their own name, a guess never opens a page, and new words drop
 * the answer Ask Saathi gave to the old ones. On today's lists of companies and
 * funds with made-up prices. No network.
 *
 * Usage: node scripts/test-search-names.mjs   (exit 1 on a fault)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const companies = JSON.parse(read("js/data/universeFull.json")), funds = JSON.parse(read("js/data/mfFull.json"));
const { KEPT, sizer } = await import("./company-sizes.mjs");
const size = sizer(JSON.parse(readFileSync(KEPT, "utf8")));
for (const r of companies) if (r.kind === "EQUITY") Object.assign(r, size(r, r.mc));
const listed = companies.filter((r) => r.kind === "EQUITY" && r.listed !== false);
const figures = listed.map((r, i) => [r.symbol, 5 + (i * 37) % 3000, (i % 41) - 20, (i % 29) - 14, r.mc || null, 3 + (i * 7) % 90]);

const nothing = () => {};
const shelf = () => ({ getItem: () => null, setItem: nothing, removeItem: nothing, key: () => null, length: 0 });
Object.assign(globalThis, {
  window: globalThis, localStorage: shelf(), sessionStorage: shelf(), location: new URL("https://example.test/stocks"), setInterval: () => 0,
  addEventListener: nothing, removeEventListener: nothing, dispatchEvent: nothing,
  document: { addEventListener: nothing, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: { dataset: {}, classList: { contains: () => false } }, cookie: "", visibilityState: "visible" },
  fetch: async (url) => /\.meta/.test(url) ? { ok: false }
    : /universeFull/.test(url) ? { ok: true, json: async () => companies } : /mfFull/.test(url) ? { ok: true, json: async () => funds }
    : /search-snapshot/.test(url) ? { ok: true, json: async () => ({ asOf: "2026-12-24", cols: ["s", "p", "d", "r2w", "mc", "pe"], rows: figures }) } : { ok: false },
});
const { ensureUniverseLoaded, ensureMfUniverseLoaded, getAllInstruments } = await import("../js/data/universeLoader.js");
const { fundHasEnded } = await import("../js/data/funds.js");
const { loadSearchSnapshot, snapOf, search, priceAskedOf, removeChipFromQuery } = await import("../js/features/stockSearch.js");
const { sortedAsk } = await import("../js/features/sortedAsk.js");
await ensureUniverseLoaded();
const shares = getAllInstruments().filter((r) => r.kind !== "MF");

let n = 0, failed = 0;
const check = (name, fn) => { n++; try { fn(); } catch (e) { failed++; console.error(`FAIL  ${name}\n      ${String(e.message).split("\n").slice(0, 8).join("\n      ")}`); } };

// ---- The biggest companies by their own name and ticker, among the shares
await loadSearchSnapshot();
{
  const big = listed.filter((r) => r.mc).sort((a, b) => b.mc - a.mc).slice(0, 500), not = [];
  // "Apollo" alone is Apollo Hospitals.
  for (const r of big) for (const q of [r.name, r.name.replace(/[ ,.]*(limited|ltd\.?)$/i, ""), r.symbol]) {
    const first = search(q, shares).results[0];
    if (first?.symbol !== r.symbol) not.push(`${q}: ${first?.symbol}`);
  }
  check("the 500 biggest companies come first for their own name and ticker", () => assert.ok(not.filter((x) => !x.startsWith("APOLLO:")).length <= 2, not.join("; ")));
}

await ensureMfUniverseLoaded();
const all = getAllInstruments();
const find = (q) => search(q, all, { filter: (it) => !fundHasEnded(it) });
const first = (q) => find(q).results[0]?.symbol;
const labels = (q) => find(q).chips.map((c) => c.label);

// ---- A company by its whole name, with words that mean something else alone
for (const [q, sym] of [["nse", "NSE"], ["nse share price", "NSE"], ["bse", "BSE"], ["bse share price", "BSE"], ["max healthcare", "MAXHEALTH"], ["indian bank", "INDIANB"], ["bank of india", "BANKINDIA"],
  ["oil india", "OIL"], ["max financial services", "MFSL"], ["indian energy exchange", "IEX"], ["aster dm quality care", "ASTERDM"], ["indian bank share price", "INDIANB"], ["what is the price of bank of india", "BANKINDIA"],
  ["inox india", "INOXINDIA"], ["urban company", "URBANCO"], ["are&m", "ARE&M"], ["d-link india", "DLINKINDIA"], ["taj", "INDHOTEL"], ["taj hotels", "INDHOTEL"],
  ["gujarat gas", "GUJENERGY"], ["visa steel", "VISACHROME"], ["swan energy", "SWANCORP"], ["suven pharma", "COHANCE"], ["maharashtra scooters", "BAJAJNIV"], ["gujgasltd", "GUJENERGY"],
  ["infosys limited", "INFY"], ["itc ltd", "ITC"], ["borosil limited", "BOROLTD"], ["alembic limited", "ALEMBICLTD"], ["share india securities share price", "SHAREINDIA"]])
  check(`${q} is ${sym}`, () => { assert.equal(first(q), sym); assert.ok(find(q).strong, "Enter does not open it"); });
check("jain irrigation systems is the ordinary share", () => assert.equal(first("jain irrigation systems"), "JISLJALEQS"));
check("icici prudential life", () => assert.equal(first("icici prudential life"), "ICICILIFE"));
check("taj gvk keeps its page", () => assert.equal(first("taj gvk"), "KRISHNAGVK"));
check("oil is the ticker of one company and an industry", () => { const r = find("oil"); assert.equal(r.results[0].symbol, "OIL"); assert.equal(r.strong, false); assert.deepEqual(r.chips.map((c) => c.label), ["Oil & Gas"]); assert.ok(r.results.length > 30); });
for (const [q, chip] of [["oil stocks", "Oil & Gas"], ["indian bank stocks", "Banking"], ["nse stocks", "Biggest companies first"], ["retail", "Retail"], ["safe", "Big, established companies"]])
  check(`${q} stays a list`, () => { const r = find(q); assert.deepEqual(r.chips.map((c) => c.label), [chip]); assert.equal(r.strong, false); });
for (const q of ["green infra", "united hospital", "green realty"]) check(`${q} is no company with one old and one new word`, () => { assert.equal(find(q).strong, false); assert.ok(find(q).results.length > 5); });
for (const [q, sym] of [["excel realty", "LANDSMILL"], ["landsmill green", "LANDSMILL"], ["gujarat gas share price", "GUJENERGY"], ["taj gvk hotels", "KRISHNAGVK"]]) check(`${q} is ${sym}`, () => assert.equal(first(q), sym));
check("a name that still starts another name opens that one first", () => assert.equal(first("career point"), "CPEDU"));

// ---- Funds with a size or a figure in the name
for (const [q, want] of [["small cap fund", /small ?cap/i], ["sbi small cap fund", /^sbi.*small ?cap/i], ["nippon india small cap fund", /^nippon.*small ?cap/i], ["hdfc mid cap fund", /^hdfc.*mid ?cap/i],
  ["mirae asset large cap fund", /^mirae.*large cap/i], ["axis bluechip fund", /^axis large cap/i], ["sbi small cap", /small ?cap.*|sbi/i], ["mid cap fund", /mid ?cap/i], ["icici prudential large cap", /^icici.*large cap/i],
  ["quality fund", /quality/i], ["dividend yield fund", /dividend yield/i], ["low volatility fund", /low[ -]volatility/i], ["momentum fund", /momentum/i], ["midcap etf", /mid ?cap/i], ["best small cap mutual funds", /small ?cap/i], ["nifty 100 index fund", /100/],
  ["uti nifty 50", /nifty 50/i], ["uti sensex", /sensex/i]])
  check(`${q} lists funds`, () => { const r = find(q).results.slice(0, 12); assert.ok(r.length, "nothing found"); assert.deepEqual(r.filter((i) => i.kind === "EQUITY" || !want.test(`${i.name} ${i.symbol}`)).map((i) => i.name), []); });
check("the fund house comes first", () => { assert.match(find("uti nifty 50").results[0].name, /^UTI Nifty 50 Index/); assert.match(find("sbi small cap").results[0].name, /^SBI Small Cap/i); });
for (const q of ["small cap", "tata mid cap stocks", "small cap pharma", "momentum stocks", "quality stocks", "nifty 50"]) check(`${q} lists companies`, () => assert.ok(labels(q).length && find(q).results.every((i) => i.kind === "EQUITY")));

// ---- Enter opens a page only when it is sure
for (const q of ["uti nifty 50", "gaadi", "chandi", "mid cap fund", "midcap etf", "momentum etf", "aditya birla sun life fund", "nifty next 50"]) check(`${q}: Enter shows the list`, () => assert.equal(find(q).strong, false));
for (const [q, sym] of [["relaince", "RELIANCE"], ["infosis", "INFY"], ["hdcf bank", "HDFCBANK"], ["zomatto", "ETERNAL"], ["maruthi", "MARUTI"], ["britania", "BRITANNIA"], ["adani pawer", "ADANIPOWER"], ["bharti airtle", "BHARTIARTL"], ["tata consultency", "TCS"],
  ["m&m", "M&M"], ["l&t", "LT"], ["tata motors", "TMCV"], ["ltim", "LTM"], ["zomato", "ETERNAL"], ["jio", "JPL"], ["oyo", "PRISMOYO"]]) check(`${q} is ${sym}, as before`, () => assert.equal(first(q), sym));
for (const q of ["infosis", "zomatto", "britania", "adani pawer", "oyo", "J&K bank"]) check(`${q}: Enter still opens it`, () => assert.ok(find(q).strong));

// ---- Letters we cannot read are not every share
for (const q of ["रिलायंस", "टाटा", "बैंक", "???", "टाटा share"]) check(q, () => { const r = find(q); assert.equal(r.results.length, 0); assert.match(r.note, /English letters/); });
check("a name beside them is read", () => assert.equal(first("TCS शेयर"), "TCS"));
check("an empty box still lists all", () => assert.ok(find(" ").results.length > 5000));

// ---- Prices in Hinglish, and how many
for (const [q, want] of [["100 se kam", "Price under ₹100"], ["100 rupaye se kam", "Price under ₹100"], ["200 se kam wale share", "Price under ₹200"], ["saste shares 100 se kam", "Price under ₹100"], ["100 ke andar", "Price under ₹100"], ["100 ke niche", "Price under ₹100"],
  ["100 se niche", "Price under ₹100"], ["50 rupaye wale share", "Price under ₹50"], ["top 10 stocks under 100", "Price under ₹100"], ["50 to 100", "Price ₹50–₹100"], ["50-100", "Price ₹50–₹100"], ["cheap stocks under 100", "Price under ₹100"], ["under 50 stocks", "Price under ₹50"]])
  check(q, () => {
    assert.deepEqual(labels(q), [want]);
    const got = find(q).results, max = +want.match(/\d+$/)[0];
    assert.ok(got.length > 20, `${got.length} found`);
    assert.deepEqual(got.filter((i) => !(snapOf(i.symbol)?.p <= max)).map((i) => i.symbol), []);
  });
// ---- "Today" is no name beside other words, "100 se sasta" is a price, a Nifty index with a rule is a fund
for (const q of ["stocks under 100 today", "today's stocks under 100", "under 100 today", "aaj 100 se kam wale share", "100 se sasta", "100 se saste share", "100 rupaye se sasti share"])
  check(`${q} reads like under 100`, () => { const want = find("stocks under 100").results.map((i) => i.symbol), got = find(q).results.filter((i) => i.kind === "EQUITY").map((i) => i.symbol); assert.deepEqual(labels(q), ["Price under ₹100"]); assert.ok(want.length); assert.deepEqual(got, want); });
check("bank stocks today are the banks", () => assert.deepEqual(labels("bank stocks today"), ["Banking"]));
check("which stock to buy today is no name", () => assert.ok(find("which stock to buy today").results.length > 1000));
for (const q of ["tv today", "today", "tv today share price"]) check(`${q} is TV Today`, () => assert.equal(first(q), "TVTODAY"));
check("sabse sasta share keeps its own reading", () => assert.deepEqual(labels("sabse sasta share"), ["Price under ₹500"]));
for (const q of ["m&m finance", "m and m finance", "m&m financial", "m&m financial services", "m&m fin", "mahindra finance", "mahindra financial"]) check(`${q} is M&M Financial`, () => assert.equal(first(q), "M&MFIN"));
for (const [q, rule] of [["nifty 100 quality 30", /100 quality 30/i], ["nifty100 quality 30", /100 quality 30/i], ["nifty 100 quality", /quality/i], ["nifty 200 momentum 30", /200 momentum 30/i], ["nifty 100 low volatility 30", /low[ -]volatility/i]])
  check(`${q} lists its funds`, () => { const r = find(q).results; assert.ok(r.length && r.every((i) => i.kind !== "EQUITY" && rule.test(i.name)), r.slice(0, 3).map((i) => i.name).join("; ")); });
for (const [q, rule] of [["nifty midcap 150", /mid ?cap ?150/i], ["nifty smallcap 250", /small ?cap ?250/i], ["nifty midcap 150 today", /mid ?cap ?150/i], ["nifty 100 quality 30 today", /100 quality 30/i], ["uti nifty 50 today", /^uti nifty 50/i], ["sbi small cap today", /^sbi small cap/i]])
  check(`${q} lists its funds too`, () => { const r = find(q).results; assert.ok(r.length, "nothing found"); assert.ok(r.every((i) => i.kind !== "EQUITY")); assert.ok(r.some((i) => rule.test(i.name)), r.slice(0, 3).map((i) => i.name).join("; ")); });
for (const q of ["india today", "today tv"]) check(`${q} is TV Today`, () => assert.equal(first(q), "TVTODAY"));
check("best stocks in india today is no name", () => assert.ok(find("best stocks in india today").results.length > 1000));
check("nifty 100 stays the big companies", () => assert.deepEqual(labels("nifty 100"), ["Big, established companies"]));
check("pe 20 se kam is the P/E", () => assert.deepEqual(labels("pe 20 se kam"), ["P/E under 20"]));
check("top 5 banks", () => { assert.deepEqual(labels("top 5 banks"), ["Banking"]); assert.equal(first("top 5 banks"), "HDFCBANK"); });
check("nifty 50 stocks", () => assert.deepEqual(labels("nifty 50 stocks"), ["Nifty 50 companies"]));
check("an index with a number keeps it", () => assert.ok(find("BSE Top 10 Banks").results.every((i) => i.kind !== "EQUITY")));
check("a chip comes off a question with a number", () => { const c = find("top 10 gainers").chips[0]; assert.ok(!/gainers/.test(removeChipFromQuery("top 10 gainers", c))); });

// ---- A figure keeps its number, an index its list, and a size is no tiny company
for (const [q, want] of [["dividend yield above 3% etf", ["Dividend above 3% a year", "ETFs", "Bigger companies only"]], ["10 to 20 pe", ["P/E 10 to 20"]], ["between 10 and 20 pe", ["P/E 10 to 20"]], ["10 to 20 dividend stocks", ["Price ₹10–₹20", "Dividend 2%+ a year"]],
  ["5 to 10k", ["Price ₹5,000–₹10,000"]], ["1 to 2 lakh", ["Price ₹1,00,000–₹2,00,000"]], ["fy 25-26", []], ["blue chip", ["Big, established companies"]], ["sensex 30 stocks", ["Nifty 50 companies"]], ["sensex 30", ["Nifty 50 companies"]]])
  check(`${q}: ${want.join(", ") || "no price"}`, () => assert.deepEqual(labels(q), want));
check("blue chip: Enter shows the list", () => assert.equal(find("blue chip").strong, false));
check("1 share of mrf is MRF", () => { assert.equal(first("1 share of mrf"), "MRF"); assert.ok(find("1 share of mrf").strong); });
check("nifty 500 stocks lists its ETFs", () => { const r = find("nifty 500 stocks"); assert.ok(r.results.length && r.results.every((i) => i.kind !== "EQUITY" && /500/.test(i.name))); assert.equal(r.strong, false); });
for (const [q, want] of [["pharma etf", /pharma/i], ["it etf", /\bit\b/i], ["bank etf", /bank/i], ["pharma mutual funds", /pharma/i]])
  check(`${q}: funds with the industry in their name`, () => { const r = find(q); assert.ok(r.results.length, "nothing found"); assert.ok(r.results.slice(0, 2).every((i) => i.kind !== "EQUITY" && want.test(`${i.name} ${i.symbol}`))); assert.equal(r.strong, false); });
for (const q of ["-", "..."]) check(`${q} is not every share`, () => assert.equal(find(q).results.length, 0));

// ---- "Did you mean" asks nothing silly
for (const q of ["sunfarma", "oyo", "amul", "britannia"]) check(`${q}: no other word is offered`, () => assert.equal(find(q).didYouMean, null));
for (const [q, want] of [["infosis", "infosys"], ["hdcf", "hdfc"]]) check(`${q}: offers ${want}`, () => assert.equal(find(q).didYouMean, want));

// ---- "TCS share price" asks for one price, not for a sorted list
for (const [q, sym] of [["tcs share price", "TCS"], ["what is the price of tcs", "TCS"], ["max healthcare share price", "MAXHEALTH"], ["nse share price", "NSE"], ["tcs price today", "TCS"]])
  check(`ask: ${q}`, () => { assert.equal(sortedAsk(q), null); assert.equal(priceAskedOf(q, all)?.symbol, sym); });
for (const [q, order] of [["share price", "desc"], ["highest share price", "desc"], ["lowest price stocks", "asc"], ["price below 50", "asc"], ["most expensive share", "desc"], ["cheapest share by price", "asc"]])
  check(`ask: ${q} is sorted`, () => { assert.deepEqual([sortedAsk(q)?.metric, sortedAsk(q)?.order], ["price", order]); assert.equal(priceAskedOf(q, all), null); });

for (const q of ["repo rate", "interest rate", "fair price stock"]) check(`ask: ${q} is no company`, () => assert.equal(priceAskedOf(q, all), null));
for (const [q, sym] of [["price of zomato share today", "ETERNAL"], ["jio share price", "JPL"], ["asian paints share price", "ASIANPAINT"], ["price of 10 shares of tcs", "TCS"], ["m&m share price", "M&M"]]) check(`ask: ${q}`, () => assert.equal(priceAskedOf(q, all)?.symbol, sym));

// ---- The Markets page: other words drop Saathi's answer, a late one too
{
  const page = read("js/pages/stocks.js").replace(/\r\n/g, "\n");
  const fn = page.match(/\n {2}function dropAnswer\(q\) \{[\s\S]*?\n {2}\}\n/)?.[0] || "function dropAnswer() { return false; }";
  const run = new Function("s", `let { aiSearch, aiSearchLoading, aiSearchQuery, aiSearchAbort } = s;${fn}const r = dropAnswer(s.q); return { r, aiSearch, aiSearchLoading, aiSearchQuery };`);
  let stopped = 0;
  const abort = { abort: () => stopped++ }, answer = { matches: ["INFY"] };
  check("other words drop the answer", () => assert.deepEqual(run({ aiSearch: answer, aiSearchLoading: false, aiSearchQuery: "companies that make phones", aiSearchAbort: null, q: "tata steel" }), { r: true, aiSearch: null, aiSearchLoading: false, aiSearchQuery: "" }));
  check("the same words keep it", () => assert.equal(run({ aiSearch: answer, aiSearchLoading: false, aiSearchQuery: "phones", aiSearchAbort: null, q: "phones " }).aiSearch, answer));
  check("an answer on its way is stopped", () => { assert.deepEqual(run({ aiSearch: null, aiSearchLoading: true, aiSearchQuery: "phones", aiSearchAbort: abort, q: "tata" }), { r: true, aiSearch: null, aiSearchLoading: false, aiSearchQuery: "" }); assert.equal(stopped, 1); });
  const typing = page.slice(page.indexOf('searchEl.addEventListener("input"'));
  check("typing goes through it", () => assert.match(typing.slice(0, 3000), /dropped = dropAnswer\(newQ\)[\s\S]*if \(dropped\) \{/));
  check("a link with other words comes without the last answer", () => { const open = page.match(/\n {2}if \(aiSearch && filter\.q[^\n]+/)?.[0] || ""; const go = (q) => new Function("filter", "aiSearchQuery", `let aiSearch = 1;${open}\nreturn aiSearch;`)({ q }, "phones"); assert.equal(go("under 500"), null); assert.equal(go("phones "), 1); });
  // The best known ETFs stand near the top under a ticker that is still listed.
  const known = page.match(/ETF_PROMINENCE = \{([^}]+)\}/)[1].match(/[A-Z][A-Z0-9]+(?=:)/g), etfs = new Set(shares.filter((r) => r.kind === "ETF").map((r) => r.symbol));
  check("the best known ETFs are listed", () => assert.deepEqual(known.filter((s) => !etfs.has(s)), []));
}

if (failed) console.error(`\n${failed} of ${n} failed.`); else console.log(`All ${n} names are found.`);
process.exit(failed ? 1 : 0);
