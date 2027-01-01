#!/usr/bin/env node
/**
 * What the Markets search box and Ask Saathi make of a student's words:
 * js/features/figureWords.js, stockSearch.js and sortedAsk.js, on today's list
 * of companies with made-up figures. No network.
 *
 * Usage: node scripts/test-share-search.mjs   (exit 1 on a fault)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const companies = JSON.parse(read("js/data/universeFull.json"));

// Large, mid and small as the daily build puts them in.
const { KEPT, sizer } = await import("./company-sizes.mjs");
const size = sizer(JSON.parse(readFileSync(KEPT, "utf8")));
for (const r of companies) if (r.kind === "EQUITY") Object.assign(r, size(r, r.mc));

// Figures that depend on nothing but the place in the list, so every limit cuts some.
const listed = companies.filter((r) => r.kind === "EQUITY" && r.listed !== false);
const COLS = ["s", "p", "d", "r2w", "mc", "pe", "dy", "roe", "de", "b", "hi", "lo", "sk"];
const figures = listed.map((r, i) => [r.symbol, 5 + (i * 37) % 3000, (i % 41) - 20, (i % 29) - 14, r.mc || null, 3 + (i * 7) % 90, (i % 80) / 10,
  (i * 11) % 160 - 20, ((i * 3) % 200) / 100, ((i * 13) % 250) / 100, (5 + (i * 37) % 3000) * 1.2, (5 + (i * 37) % 3000) * 0.8, "0z"]);

const nothing = () => {};
const shelf = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: () => null, length: 0 }; };
Object.assign(globalThis, {
  window: globalThis, localStorage: shelf(), sessionStorage: shelf(), location: new URL("https://example.test/stocks"),
  addEventListener: nothing, removeEventListener: nothing, dispatchEvent: nothing,
  document: { addEventListener: nothing, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: { dataset: {}, classList: { contains: () => false } }, cookie: "", visibilityState: "visible" },
  fetch: async (url) => /universeFull\.meta/.test(url) ? { ok: false }
    : /universeFull/.test(url) ? { ok: true, json: async () => companies }
    : /search-snapshot/.test(url) ? { ok: true, json: async () => ({ asOf: "2026-12-24", cols: COLS, rows: figures }) } : { ok: false },
});
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "test", language: "en-IN", languages: ["en-IN"], onLine: true, maxTouchPoints: 0 }, configurable: true, writable: true });

const { ensureUniverseLoaded, getAllInstruments } = await import("../js/data/universeLoader.js");
const { loadSearchSnapshot, snapOf, search } = await import("../js/features/stockSearch.js");
const { sortedAsk, screenerUrl } = await import("../js/features/sortedAsk.js").catch(() => ({ sortedAsk: () => null, screenerUrl: () => "" }));
await ensureUniverseLoaded();
await loadSearchSnapshot();

let n = 0, failed = 0;
const check = (name, fn) => { n++; try { fn(); } catch (e) { failed++; console.error(`FAIL  ${name}\n      ${String(e.message).split("\n").slice(0, 6).join("\n      ")}`); } };
const all = getAllInstruments();
const find = (q) => search(q, all);
const labels = (q) => find(q).chips.map((c) => c.label);
const shares = (q) => find(q).results.map((r) => r.symbol);

// ---- A number after P/E, dividend, ROE or debt belongs to that word
const FIGURES = [
  ["pe under 15", ["P/E under 15"], (s) => s.pe <= 15], ["p/e below 20", ["P/E under 20"], (s) => s.pe <= 20],
  ["P/E ratio less than 12.5", ["P/E under 12.5"], (s) => s.pe <= 12.5], ["under 15 pe", ["P/E under 15"], (s) => s.pe <= 15],
  ["pe between 10 and 20", ["P/E 10 to 20"], (s) => s.pe >= 10 && s.pe <= 20],
  ["dividend above 3%", ["Dividend above 3% a year"], (s) => s.dy >= 3], ["dividend above 3", ["Dividend above 3% a year"], (s) => s.dy >= 3],
  ["stocks with more than 4% dividend", ["Dividend above 4% a year"], (s) => s.dy >= 4],
  ["roe above 20", ["Return on equity above 20%"], (s) => s.roe >= 20], ["return on equity more than 15 percent", ["Return on equity above 15%"], (s) => s.roe >= 15],
  ["debt under 0.5", ["Debt to equity under 0.5"], (s) => s.de <= 0.5], ["d/e < 1", ["Debt to equity under 1"], (s) => s.de <= 1],
  ["beta below 1", ["Beta under 1"], (s) => s.b <= 1],
  ["pe under 20 and roe above 15", ["P/E under 20", "Return on equity above 15%"], (s) => s.pe <= 20 && s.roe >= 15],
  ["roe not less than 15", ["Return on equity above 15%"], (s) => s.roe >= 15], ["pe not more than 20", ["P/E under 20"], (s) => s.pe <= 20],
  ["companies without debt", ["Almost no debt"], (s) => s.de <= 0.05], ["stocks not in debt", ["Almost no debt"], (s) => s.de <= 0.05],
  ["shares at most 100", ["Price under ₹100"], (s) => s.p <= 100], ["shares at least 500", ["Price over ₹500"], (s) => s.p >= 500], ["price not less than 500", ["Price over ₹500"], (s) => s.p >= 500],
  ["market cap above 1 lakh crore", ["Company worth over ₹1 lakh crore"], (s) => s.mc >= 100000],
  ["companies under 500 crore", ["Company worth under ₹500 crore"], (s) => s.mc <= 500],
  ["pe under 20 price below 500", ["P/E under 20", "Price under ₹500"], (s) => s.pe <= 20 && s.p <= 500],
];
for (const [q, want, fits] of FIGURES) {
  check(`search: ${q}`, () => {
    assert.deepEqual(labels(q).filter((l) => l !== "Bigger companies only"), want);
    const got = shares(q);
    assert.ok(got.length > 0, "nothing found");
    assert.deepEqual(got.filter((x) => !fits(snapOf(x))).slice(0, 3), []);
  });
}
// ---- Above a sensible size it is a price, and a price stays a price
for (const [q, want] of [
  ["high dividend under 500", ["Price under ₹500", "Dividend 2%+ a year"]], ["low pe under 500", ["Price under ₹500", "P/E under 18"]],
  ["high dividend stocks under 20", ["Price under ₹20", "Dividend 2%+ a year"]], ["under 100", ["Price under ₹100"]],
  ["dividend stocks under 200", ["Price under ₹200", "Dividend 2%+ a year"]], ["bank stocks under ₹500", ["Price under ₹500", "Banking"]],
  ["under 2 lakh", ["Price under ₹2,00,000"]], ["under 1 crore", ["Price under ₹1,00,00,000"]], ["under 5k", ["Price under ₹5,000"]],
  ["between 100 and 200", ["Price ₹100–₹200"]],
]) check(`search: ${q}`, () => assert.deepEqual(labels(q).filter((l) => l !== "Bigger companies only"), want));
check("under 1 crore is no price of 1 rupee", () => assert.ok(shares("under 1 crore").length > 3000));

// ---- No share costs more than 1 crore: in crores it is the size of the company
const sized = (q) => labels(q).filter((l) => l !== "Bigger companies only");
for (const [q, want, min, max] of [
  ["stocks between 100 and 200 crore", "Company worth ₹100 crore to ₹200 crore", 100, 200], ["between 100 crore and 200 crore", "Company worth ₹100 crore to ₹200 crore", 100, 200],
  ["shares from rs 1,000 to 5,000 cr", "Company worth ₹1,000 crore to ₹5,000 crore", 1000, 5000], ["stocks between 1 and 2 lakh crore", "Company worth ₹1 lakh crore to ₹2 lakh crore", 1e5, 2e5],
  ["companies between 500 and 1000 crore", "Company worth ₹500 crore to ₹1,000 crore", 500, 1000], ["stocks between 200 and 100 crore", "Company worth ₹100 crore to ₹200 crore", 100, 200], ["100 to 200 crore companies", "Company worth ₹100 crore to ₹200 crore", 100, 200],
  ["between 1.5 lakh and 2 lakh crore", "Company worth ₹1.5 lakh crore to ₹2 lakh crore", 1.5e5, 2e5], ["stocks between 50k and 90000 crore", "Company worth ₹50,000 crore to ₹90,000 crore", 5e4, 9e4],
  ["stocks under 500 crore", "Company worth under ₹500 crore", 0, 500], ["shares above 5000 crore", "Company worth over ₹5,000 crore", 5000, Infinity],
]) check(`search: ${q}`, () => { assert.deepEqual(sized(q), [want]); const got = shares(q); assert.ok(got.length > 15, `${got.length} found`); assert.deepEqual(got.filter((x) => !(snapOf(x).mc >= min && snapOf(x).mc <= max)).slice(0, 3), []); });
for (const [q, want] of [["zero debt stocks above 500 crore", ["Company worth over ₹500 crore", "Almost no debt"]], ["no debt above 500 crore", ["Company worth over ₹500 crore", "Almost no debt"]], ["stocks under 500 crore debt free", ["Company worth under ₹500 crore", "Almost no debt"]], ["low debt stocks under 500 crore", ["Company worth under ₹500 crore", "Low debt"]]])
  check(`search: ${q}, both are read`, () => { assert.deepEqual(sized(q), want); assert.ok(shares(q).length > 15); assert.equal(find(q).note, null); });
for (const [q, want] of [["between 50 lakh and 2 crore", "Price ₹50,00,000–₹2,00,00,000"], ["stocks between 100 and 200", "Price ₹100–₹200"], ["between 50 lakh and 1 crore", "Price ₹50,00,000–₹1,00,00,000"], ["stocks between 500 and 1 crore", "Price ₹500–₹1,00,00,000"], ["between 1 lakh and 2 lakh", "Price ₹1,00,000–₹2,00,000"]])
  check(`search: ${q} is a price`, () => assert.deepEqual(sized(q), [want]));
check("search: debt between 100 and 200 crore", () => { const r = find("stocks with debt between 100 and 200 crore"); assert.ok(!r.chips.some((c) => /Price|worth/.test(c.label))); assert.match(r.note, /not in rupees/); });
for (const q of ["stocks with profit between 100 and 200 crore", "companies with profit between 100 and 200 crore", "companies with sales above 500 crore", "stocks above 500 crore in sales", "funds above 500 crore"]) check(`search: ${q} is not the size of a company`, () => assert.ok(!sized(q).some((l) => /worth/.test(l))));

// ---- "P/E" with a slash, beta
check("low p/e stocks", () => { assert.deepEqual(labels("low p/e stocks"), ["P/E under 18"]); assert.deepEqual(labels("low p/e stocks"), labels("low pe stocks")); });
check("highest p/e", () => assert.ok(labels("highest p/e").includes("Highest P/E first")));
check("low beta", () => assert.deepEqual(labels("low beta stocks"), ["Moves less than the market"]));
check("high beta", () => assert.deepEqual(labels("high beta stocks"), ["Moves more than the market"]));

// ---- Say what is shown
check("sensex", () => { const r = find("sensex"); assert.deepEqual(r.chips.map((c) => c.label), ["Nifty 50 companies"]); assert.match(r.note, /no list of the 30 Sensex companies/); });
check("nifty 50 has no such note", () => assert.equal(find("nifty 50").note, null));
check("all time high", () => assert.match(find("all time high").note, /last year, not of all time/));
check("52 week high", () => assert.equal(find("52 week high").note, null));
check("profit per share", () => { const r = find("eps above 50"); assert.deepEqual(r.chips, []); assert.match(r.note, /no profit per share/); });
check("debt in crore", () => { const r = find("debt under 500 crore"); assert.ok(!r.chips.some((c) => /Price/.test(c.label))); assert.match(r.note, /not in rupees/); });

// ---- Jio is listed itself
for (const q of ["jio", "reliance jio", "jio platforms"]) check(q, () => assert.equal(shares(q)[0], "JPL"));
check("jio financial", () => assert.equal(shares("jio financial")[0], "JIOFIN"));
check("reliance", () => assert.equal(shares("reliance")[0], "RELIANCE"));

// ---- Large, mid and small are the size of the company, not the Nifty list it is on
const big = ["JPL", "NSE", "LICI", "RELIANCE"];
check("small cap stocks", () => { const got = shares("small cap stocks"); assert.ok(got.length > 3000); for (const s of big) assert.ok(!got.includes(s), s); });
check("mid cap stocks", () => { const got = shares("mid cap stocks"); assert.ok(got.length > 120 && got.length < 190, String(got.length)); assert.ok(!got.includes("LICI")); });
check("large cap stocks", () => { const got = shares("large cap stocks"); assert.deepEqual(labels("large cap stocks"), ["Large companies"]); for (const s of big) assert.ok(got.includes(s), s); });

// ---- Ask Saathi: which end comes first, and the limits
const LIMITS = (a) => Object.fromEntries((a?.limits || []).map((l) => [l.key, [l.min, l.max]]));
for (const [q, metric, order, limits = {}, near = false] of [
  ["low pe stocks", "pe_ratio", "asc"], ["low p/e stocks", "pe_ratio", "asc"], ["highest pe stocks", "pe_ratio", "desc"], ["top 10 low pe stocks", "pe_ratio", "asc"],
  ["pe under 20", "pe_ratio", "asc", { pe: [null, 20] }], ["p/e over 40", "pe_ratio", "desc", { pe: [40, null] }],
  ["low beta stocks", "beta", "asc"], ["high beta", "beta", "desc"], ["less beta", "beta", "asc"],
  ["debt free companies", "debt_to_equity", "asc", { de: [null, 0.05] }], ["no debt stocks", "debt_to_equity", "asc", { de: [null, 0.05] }],
  ["companies with zero debt", "debt_to_equity", "asc", { de: [null, 0.05] }], ["low debt", "debt_to_equity", "asc"],
  ["company with most debt", "debt_to_equity", "desc"], ["highest debt to equity", "debt_to_equity", "desc"], ["debt under 0.5", "debt_to_equity", "asc", { de: [null, 0.5] }],
  ["price below 50", "price", "asc", { p: [null, 50] }], ["price between 100 and 200", "price", "asc", { p: [100, 200] }],
  ["highest price", "price", "desc"], ["most expensive share", "price", "desc"], ["lowest price stocks", "price", "asc"], ["low price stocks", "price", "asc"],
  ["highest dividend yield", "dividend_yield", "desc"], ["dividend above 3%", "dividend_yield", "desc", { dy: [3, null] }], ["high dividend under 500", "dividend_yield", "desc", { p: [null, 500] }],
  ["highest roe", "roe", "desc"], ["roe above 20 and pe under 25", "pe_ratio", "asc", { pe: [null, 25], roe: [20, null] }],
  ["highest eps", "eps", "desc"], ["lowest price to book", "pb_ratio", "asc"], ["biggest market cap", "market_cap", "desc"],
  ["near 52 week low", "fifty_two_week_low", "asc", {}, true], ["stocks at 52 week high", "fifty_two_week_high", "asc", {}, true],
  ["highest 52 week high", "fifty_two_week_high", "desc"], ["lowest 52w low", "fifty_two_week_low", "asc"],
  ["cheapest etf", "expense_ratio", "asc"], ["cheap etf", "expense_ratio", "asc"], ["biggest etf aum", "aum", "desc"], ["lowest tracking error", "tracking_error", "asc"],
  ["stocks worth over 1 lakh crore", "market_cap", "desc", { mc: [100000, null] }], ["companies above 500 crore", "market_cap", "desc", { mc: [500, null] }],
  ["roe at least 15", "roe", "desc", { roe: [15, null] }], ["roe not less than 15", "roe", "desc", { roe: [15, null] }], ["pe not more than 20", "pe_ratio", "asc", { pe: [null, 20] }], ["price not less than 500", "price", "desc", { p: [500, null] }],
  ["stocks not in debt", "debt_to_equity", "asc", { de: [null, 0.05] }], ["companies that do not have any debt", "debt_to_equity", "asc", { de: [null, 0.05] }],
  ["stocks between 100 and 200 crore", "market_cap", "asc", { mc: [100, 200] }], ["stocks above 500 crore", "market_cap", "desc", { mc: [500, null] }], ["lowest pb", "pb_ratio", "asc"], ["pb under 2", "pb_ratio", "asc", { pb: [null, 2] }],
  ["debt under 100 crore", "debt_to_equity", "asc"], ["debt over 5000 crore", "debt_to_equity", "desc"],
  ["highest nav mutual fund", "nav", "desc"], ["lowest nav mutual fund", "nav", "asc"],
]) check(`ask: ${q}`, () => {
  const a = sortedAsk(q);
  assert.ok(a, "not read as a sorted question");
  assert.deepEqual([a.metric, a.order, a.near, LIMITS(a)], [metric, order, near, limits]);
});
for (const [q, said] of [["debt under 100 crore", true], ["debt under 0.5", false]]) check(`ask: ${q}, not in rupees`, () => assert.equal(/not in rupees/.test(sortedAsk(q).note || ""), said));
for (const q of ["bank companies above 500 crore", "companies that make phones", "companies that profit from rain", "bank stocks", "tata", "pb fintech", "PB Fintech share", "P/B Fintech", "best stocks for beginners"]) check(`ask: ${q} is for the AI`, () => assert.equal(sortedAsk(q), null));
check("the kind", () => assert.deepEqual(["highest eps", "highest return on equity", "low pe stocks", "cheapest etf", "highest nav mutual fund"].map((q) => sortedAsk(q)?.kind), [null, null, "STOCK", "ETF", "MF"]));
check("the address", () => assert.equal(screenerUrl(sortedAsk("pe under 20 stocks")), "/api/screener?metric=pe_ratio&order=asc&limit=12&kind=STOCK&max_pe=20"));

// ---- Industries: an own list for defence, whole words only
const { hintsIn } = await import("../js/features/askHints.js").catch(() => ({ hintsIn: () => () => false }));
const sectors = [...new Set(all.map((i) => i.sector))];
const allowed = (q) => { const fits = hintsIn(q, sectors); return fits && all.filter((i) => i.kind !== "MF" && fits(i)); };
check("defence stocks", () => {
  const r = find("defence stocks"), got = r.results.map((x) => x.symbol);
  assert.deepEqual(r.chips.map((c) => c.label), ["Defence"]);
  for (const s of ["HAL", "BEL", "BDL", "MAZDOCK", "GRSE", "COCHINSHIP"]) assert.ok(got.slice(0, 15).includes(s), `${s} is missing`);
  for (const s of ["ADANIPORTS", "LT", "RVNL"]) assert.ok(!got.includes(s), `${s} makes no weapons`);
  assert.ok(got.length > 15 && got.length < 45, String(got.length));
});
check("defence shares for the AI", () => { const got = allowed("which defence companies export the most").map((i) => i.symbol); assert.ok(got.includes("HAL") && !got.includes("ADANIPORTS")); });
for (const q of ["companies that profit from rain", "is it good to have a credit card company", "companies that make toys", "unsafe products", "supportive management", "who exports the most"]) {
  check(`no industry in: ${q}`, () => assert.equal(allowed(q)?.length ?? null, null));
}
for (const [q, sym, not] of [["it stocks", "TCS", "HDFCBANK"], ["indian it companies", "INFY", "RELIANCE"], ["hospitals with many beds", "APOLLOHOSP", "TCS"], ["banks for farmers", "SBIN", "TCS"],
  ["electric vehicles", "MARUTI", "TCS"], ["large cap companies", "JPL", "GAEL"], ["small cap companies with high returns", "GAEL", "JPL"], ["nifty 50 shares", "TCS", "JPL"], ["airlines", "INDIGO", "TCS"], ["safe banks", "HDFCBANK", "TCS"]]) {
  check(`industry in: ${q}`, () => { const got = allowed(q)?.map((i) => i.symbol) || []; assert.ok(got.includes(sym), `${sym} is missing`); assert.ok(!got.includes(not), `${not} is there`); });
}

console.log(failed ? `\n${failed} of ${n} failed.` : `All ${n} questions are read right.`);
process.exit(failed ? 1 : 0);
