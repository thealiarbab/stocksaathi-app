#!/usr/bin/env node
/**
 * The Watchlist tab (js/data/watched.js, js/pages/stocks.js): a watched share
 * that left the exchange and a fund that left the fund list stand there as "No
 * longer listed", last in every order, and no price is asked for them. A share
 * with a new name stands there once, under that name. The numbers beside
 * "Watchlist" count the same rows. Made-up lists, no network.
 *
 * Usage: node scripts/test-watchlist-rows.mjs   (exit 1 on a fault)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const share = (symbol, name, more = {}) => ({ symbol, name, kind: "EQUITY", sector: "IT", idx: 0, ...more });
const companies = [share("TCS", "Tata Consultancy Services Limited", { mc: 900000, idx: 7 }), share("INFY", "Infosys Limited", { mc: 500000, idx: 7 }), share("ETERNAL", "Eternal Limited", { mc: 200000, idx: 7 }),
  share("ZOMATO", "Zomato Limited", { listed: false }), share("AGONE", "A Gone Company Limited", { listed: false, mc: 9999999, idx: 7 })];
const funds = [{ symbol: "MF_1", name: "Here Flexi Cap Fund - Direct Plan - Growth", amc: "Here", category: "Flexi Cap", nav: 12.34, nav_date: "2027-01-01" }];

const nothing = () => {};
const shelf = (kept = {}) => ({ getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v); }, removeItem: (k) => { delete kept[k]; }, key: () => null, length: 0 });
const node = () => ({ style: {}, dataset: {}, classList: { add: nothing, remove: nothing, toggle: nothing, contains: () => false }, setAttribute: nothing, getAttribute: () => null, append: nothing, appendChild: nothing, addEventListener: nothing, querySelector: () => null, querySelectorAll: () => [],
  set textContent(t) { this.innerHTML = String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;"); }, innerHTML: "" });
Object.assign(globalThis, {
  window: globalThis, localStorage: shelf({ "ss.accounts.v1": JSON.stringify([{ id: "u1", username: "x", displayName: "X" }]), "ss.session.v1": JSON.stringify({ userId: "u1" }) }), sessionStorage: shelf(), location: new URL("https://example.test/stocks"), setInterval: () => 0,
  addEventListener: nothing, removeEventListener: nothing, dispatchEvent: nothing, matchMedia: () => ({ matches: false, addEventListener: nothing }), innerWidth: 400, innerHeight: 800, screen: { width: 400, height: 800 },
  document: { addEventListener: nothing, removeEventListener: nothing, createElement: node, head: node(), body: node(), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: node(), cookie: "", visibilityState: "visible" },
  fetch: async (url) => (/\.meta/.test(url) ? { ok: false } : /universeFull/.test(url) ? { ok: true, json: async () => companies } : /mfFull/.test(url) ? { ok: true, json: async () => funds } : { ok: false, status: 503, json: async () => ({}) }),
});

Object.defineProperty(globalThis, "navigator", { value: { userAgent: "test", onLine: true }, configurable: true });      // Node 20 has none
let n = 0, failed = 0;
const check = (name, fn) => { n++; try { fn(); } catch (e) { failed++; console.error(`FAIL  ${name}\n      ${String(e.message).split("\n").slice(0, 8).join("\n      ")}`); } };

const loader = await import("../js/data/universeLoader.js");
const { applyFilters } = await import("../js/pages/stocks.js");
const watchlist = ["AGONE", "VANISHED", "MF_999", "ZOMATO", "MF_1", "TCS", "ETERNAL", "INFY"];
const list = (sort = "marketCap", q = "", wl = watchlist) => applyFilters(loader.getAllInstruments(), { q, sector: "all", kind: "watchlist", sort, mfBucket: "all", mfPlan: "Direct" }, { watchlist: wl }, {}).map((i) => i.symbol);

await loader.ensureUniverseLoaded();
check("before the fund list has come no fund is called gone", () => { assert.ok(!list().some((s) => s.startsWith("MF_"))); assert.deepEqual(list().slice(-2), ["AGONE", "VANISHED"]); });
await loader.ensureMfUniverseLoaded();

for (const sort of ["marketCap", "name", "gainers", "losers"]) check(`sorted by ${sort}: every watched share once, the ones that are gone last`, () => {
  assert.deepEqual(list(sort).slice(-3), ["AGONE", "VANISHED", "MF_999"]);
  assert.deepEqual(list(sort).slice(0, -3).sort(), ["ETERNAL", "INFY", "MF_1", "TCS"]);
});
check("only the old name is watched: the share stands under the new one", () => assert.deepEqual(list("name", "", ["ZOMATO"]), ["ETERNAL"]));
check("the search in the tab finds it by name and ticker, and nothing else does", () => {
  assert.deepEqual(list("name", "gone comp"), ["AGONE"]);
  assert.deepEqual(list("name", "vanished"), ["VANISHED"]);
  assert.deepEqual(list("name", "infosys"), ["INFY"]);
});
{
  const { FEATURED_MFS } = await import("../js/data/curated.js"), was = FEATURED_MFS[0].symbol;
  check("a fund known from the start that left the fund list stands once, with its name", () => {
    assert.deepEqual(list("name", "", [was, "TCS"]), ["TCS", was]);
    assert.equal(loader.getInstrument(was).name, FEATURED_MFS[0].name);
  });
}
check("the other tabs do not show it", () => assert.ok(!applyFilters(loader.getAllInstruments(), { q: "", sector: "all", kind: "EQUITY", sort: "name" }, { watchlist }, {}).some((i) => i.symbol === "AGONE")));

const { watchedEver, watchedNames, watchedRows, watchedSet } = await import("../js/data/watched.js");
check("the number beside Watchlist is the number of rows", () => { assert.equal(watchedSet(watchlist).size, 7); assert.equal(watchedRows(watchlist).length, 7); assert.equal(list().length, 7); });
check("the star of a renamed share takes off both names", () => assert.deepEqual(watchedNames(watchlist, "ETERNAL"), ["ZOMATO", "ETERNAL"]));

check("the star on the page of the old name goes by both names", () => { assert.deepEqual(watchedNames(["ETERNAL"], "ZOMATO"), ["ETERNAL"]); assert.deepEqual(watchedNames(watchlist, "ZOMATO"), ["ZOMATO", "ETERNAL"]); });
check("news and the chart's list go by the name of today", () => {
  assert.deepEqual(watchedEver(["ZOMATO", "TCS"]), ["ZOMATO", "TCS", "ETERNAL"]);
  for (const f of ["js/pages/news.js", "js/pages/news/view2.js", "js/pages/stock/fullChart.js"]) { assert.match(src(f), /watched(?:Ever|Rows)\((?:getState\(\)|state)\.watchlist\)/); assert.doesNotMatch(src(f), /watchlist \|\| \[\]/); }
});

const { goneRow } = await import("../js/pages/stocks/goneRow.js");
const { watchInner2, cardFp2, marketsView2 } = await import("../js/pages/stocks/view2.js");
for (const mode of ["cards", "tiles", "rows"]) check(`${mode}: the name, the words and the star, no price and no grey bar`, () => {
  const inst = loader.getInstrument("AGONE"), html = goneRow(inst, mode, inst.name, inst.symbol);
  assert.match(html, /A Gone Company/); assert.match(html, />Not listed</);
  assert.match(html, /<button[^>]*class="watchlist-toggle [^>]*data-sym="AGONE"/); assert.match(html, /data-gone="1"/);
  assert.doesNotMatch(html, /skeleton|m2-sk|₹|data-stub|data-rendered|stock-price/);
});
check("a fund without a name on file has its number", () => assert.equal(watchedRows(["MF_999"])[0].inst.name, "Fund 999"));
check("Explore's watchlist says it too", () => { const html = watchInner2({ inst: loader.getInstrument("AGONE"), pricePaise: null, changePct: null, gone: true }); assert.match(html, />Not listed</); assert.doesNotMatch(html, /m2-sk/); });

// ---- What the page does with the rows
const page = src("js/pages/stocks.js"), more = src("js/pages/more.js");
check("Explore draws its watchlist anew when other rows belong there", () => assert.match(page, /rows = root\.querySelector\("\[data-m2-watch\]"\);\s+sync\(rows, e\.watch\.list,/));
check("no count goes by the raw list", () => { for (const s of [page, more]) assert.doesNotMatch(s, /watchlist(?: \|\| \[\]\))?\)?\.length \|\| ""|Watchlist \(\$\{state\.watchlist\.length|watchlist: state\.watchlist\.length|total: state\.watchlist\.length/); });
check("no observer and no price for a row that is gone", () => {
  assert.doesNotMatch(page, /querySelectorAll\("\.stock-card\[data-sym\]"\)/);
  assert.match(page, /card\?\.dataset\?\.sym && !card\.dataset\.gone/);
  assert.match(page, /function hasPrices\(sym\) \{ return [^\n]*!leftTheList\(sym\); \}/);
  assert.match(page.slice(page.indexOf("function symbolsToPoll()")).slice(0, 1400), /filter\(hasPrices\)[\s\S]*filter\(hasPrices\)/);
  assert.match(page, /const seed = top\.filter\(i => hasPrices\(i\.symbol\)/);
});
{
  const { setState } = await import("../js/state.js"), { EXECUTORS } = await import("../js/coach/agent.js");
  setState((s) => ({ ...s, watchlist }));
  const asked = [], kept = globalThis.fetch;
  globalThis.fetch = async (url, o) => { asked.push(`${decodeURIComponent(url)} ${o?.body || ""}`); return kept(url); };
  const got = await EXECUTORS.get_watchlist({});
  check("Saathi is told what left the exchange and asks no price for it", () => {
    assert.equal(got.count, 7);
    assert.deepEqual(got.watchlist.filter((r) => r.no_longer_listed).map((r) => r.symbol), ["AGONE", "VANISHED", "MF_999"]);
    assert.ok(asked.some((u) => /TCS/.test(u)), "no price was asked at all");
    assert.ok(!asked.some((u) => /AGONE|VANISHED|ZOMATO/.test(u)), asked.join("; "));
  });
}

if (failed) console.error(`\n${failed} of ${n} failed.`); else console.log(`All ${n} checks of the watchlist are right.`);
process.exit(failed ? 1 : 0);
