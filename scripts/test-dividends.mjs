// Dividends on the site: the money that came from a share counts as profit and
// never as money put in, what is on its way is shown with its amount and its
// day, and every place that names a profit says the same. A share falls by its
// dividend on the ex-date; without this the student saw only the fall.
//
// Run: node scripts/test-dividends.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };
const el = () => ({ innerHTML: "", set textContent(v) { this.innerHTML = String(v); }, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, getAttribute: () => null, append() {}, appendChild() {}, querySelector: () => null, querySelectorAll: () => [] });
const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
put("localStorage", store()); put("sessionStorage", store()); put("window", globalThis); put("addEventListener", () => {}); put("removeEventListener", () => {}); put("dispatchEvent", () => true);
put("matchMedia", () => ({ matches: false, addEventListener() {}, addListener() {} })); put("location", new URL("http://127.0.0.1/portfolio")); put("history", { replaceState() {}, pushState() {} });
put("document", { ...el(), documentElement: el(), body: el(), head: el(), createElement: el, visibilityState: "visible", readyState: "complete", cookie: "" });
put("setInterval", () => 0); put("fetch", async () => new Response("{}", { status: 500 }));
const RealDate = Date, NOW = RealDate.parse("2026-12-30T12:00:00+05:30");
globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };

const src = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8").replace(/\r\n/g, "\n");
let n = 0;
const same = (what, got, want) => { n++; assert.deepEqual(got, want, what); };
const has = (what, text, ...parts) => { n++; for (const p of parts) assert.ok(text.includes(p), `${what}: "${p}" is not in\n${text}`); };
const no = (what, text, part) => { n++; assert.ok(!text.includes(part), `${what}: "${part}" is in\n${text}`); };

// ---- The sums -----------------------------------------------------------------------
const { returnSummary, computeTradeStats } = await import("../js/data/tradeStats.js");
const L = 10000000, DAY = 86_400_000;
const stats = computeTradeStats([{ id: "1", ts: NOW - 40 * DAY, symbol: "X", side: "BUY", qty: 100, pricePaise: 10000, valuePaise: 1000000 }]);
// 100 shares at Rs 100.00, now Rs 90.00 because Rs 10.00 a share went out.
const before = returnSummary({ cashPaise: L - 1000000, startingCashPaise: L, stats, paperPaise: -100000 });
const after = returnSummary({ cashPaise: L - 1000000 + 100000, startingCashPaise: L, stats, paperPaise: -100000, dividendPaise: 100000 });
same("the fall alone", [before.plPaise, before.capitalPaise, before.outsidePaise], [-100000, L, 0]);
same("paid: no loss, and no money from outside", [after.plPaise, after.pct, after.capitalPaise, after.outsidePaise], [0, 0, L, 0]);
same("the profit of the trades alone is still there", [after.tradePlPaise, after.dividendPaise, before.tradePlPaise], [-100000, 100000, -100000]);
const all = returnSummary({ cashPaise: L + 100000 + 100000, startingCashPaise: L, dividendPaise: 100000,
  stats: computeTradeStats([{ id: "1", ts: 1, symbol: "X", side: "BUY", qty: 100, pricePaise: 10000, valuePaise: 1000000 }, { id: "2", ts: 2, symbol: "X", side: "SELL", qty: 100, pricePaise: 11000, valuePaise: 1100000 }]) });
same("everything sold", [all.plPaise, all.outsidePaise], [200000, 0]);

// ---- The rows ------------------------------------------------------------------------
const D = await import("../js/data/dividends.js");
const row = (o) => D.fromRow({ id: "a", symbol: "CANFINHOME", ex_date: "2026-12-29", kind: "interim", nr: 1, qty: "10.000000", rupees: "8.500000", value_paise: 8500, pay_on: "2027-01-28", status: "coming", paid_at: null, ...o });
const c1 = row(), c2 = row({ id: "b", symbol: "IOC", ex_date: "2026-12-30", rupees: "3.000000", value_paise: 3000, pay_on: "2027-01-29" }), p1 = row({ id: "c", symbol: "AARTECH", ex_date: "2026-11-22", pay_on: "2026-12-22", rupees: "0.125000", qty: "8.000000", value_paise: 100, status: "paid", paid_at: "2026-12-22T03:46:10Z" });
same("what is paid", [D.paidPaise([c1, p1]), D.paidPaise(undefined)], [100, 0]);
same("what is on its way, the next one first", D.coming([c2, p1, c1]).map((d) => d.symbol), ["CANFINHOME", "IOC"]);
same("rupees a share: two decimals, more only where there are more", [D.rateWords(8.5), D.rateWords(160), D.rateWords(0.125), D.rateWords(0.006)], ["₹8.50", "₹160.00", "₹0.125", "₹0.006"]);
same("the days", [D.dayWords("2026-12-29"), D.dayWords("2027-01-28")], ["29 Dec", "28 Jan 2027"]);
same("said on the share's page", D.comingWords(c1), "Since 29 Dec the price is without a dividend of ₹8.50 a share. You held 10 before that day, so ₹85.00 comes into your cash on 28 Jan 2027.");
same("one share's own", [D.ofShare([c1, c2, p1], "IOC").coming.length, D.ofShare([c1, c2, p1], "AARTECH").paidPaise, D.ofShare([c1], "ZZZ")], [1, 100, null]);

// ---- Kept in the app -------------------------------------------------------------------
const state = src("js/state.js"), sync = src("js/db/sync.js");
same("named in both lists of the store", [/dividends: us\.dividends \|\| \[\]/.test(state), /dividends: full\.dividends \?\? _userState\.dividends \?\? \[\]/.test(state)], [true, true]);
has("the return counts them", state.slice(state.indexOf("export function getReturnSummary")), "dividendPaise: paidPaise(state.dividends)");
has("read for this student only, and kept when the read fails", sync, 'client.from("dividend_payouts")', "divs.error ? state.dividends");

// ---- Home, new look -------------------------------------------------------------------------
const { portfolioView2 } = await import("../js/pages/portfolio/view2.js");
const page = (o = {}) => portfolioView2({
  rm: {}, startingCashPaise: L, cash: 1, asidePaise: 0, holdValue: 0, pfValue: 1, deltaPaise: 0, returnPct: 0, unpriced: 0, dayPaise: null, dayWords: "", onWay: [], marketOpen: true, outsidePaise: 0, capitalPaise: L,
  hasTrades: true, bookedPaise: 0, paperPaise: 0, allPriced: true, holdings: [], orders: [], ordersOpen: false, ordersWhen: "", chart: { has: false }, digestHtml: "", newsAsked: true, news: [], activity: { total: 1, rows: [] }, ...o });
const quiet = page({ dividends: { paidPaise: 0, coming: [] } });
no("without a dividend the page says nothing of it", quiet, "ividend");
same("nor when there is no answer about them", page(), quiet);
const one = page({ dividends: { paidPaise: 0, coming: [{ ...c1, name: "Can Fin Homes" }] } });
has("one on its way", one, "₹85.00 of dividend is on its way", "Can Fin Homes, ₹8.50 a share. In your cash on 28 Jan 2027.", "Dividends received", "₹0.00", "Dividends on the way");
const two = page({ dividends: { paidPaise: 100, coming: [{ ...c1, name: "Can Fin Homes" }, { ...c2, name: "IOC" }] } });
has("two on their way", two, "₹115.00 of dividends is on its way", "2 dividends. The next one is in your cash on 28 Jan 2027.", "₹1.00");
has("a line in the recent trades", page({ activity: { total: 1, rows: [{ dividend: true, sym: "AARTECH", name: "Aartech Solonics", qty: 8, rupees: 0.125, valuePaise: 100, when: "22 Dec, 09:16" }] } }), "Dividend</i>", "22 Dec, 09:16, ₹0.125 a share on 8 shares", "+₹1.00", "in your cash");
// The last reading of the account failed: from when the numbers are, also without a total.
for (const onWay of [[], ["AARTECH"]]) has(`the account could not be read${onWay.length ? ", on the morning of a split" : ""}`, page({ onWay, old: "Your account as of 31 Dec, 15:40. Trying again." }), "Your account as of 31 Dec, 15:40. Trying again.");

// The month picker of the history: also a month in which only a dividend came.
put("screen", { width: 390, height: 800 }); put("navigator", { userAgent: "test", onLine: true });
const { monthsOf } = await import("../js/pages/portfolio/trades.js");
same("the months of the picker", monthsOf([{ ts: RealDate.parse("2026-12-10T10:00:00+05:30") }, { ts: RealDate.parse("2026-10-10T10:00:00+05:30") }], [p1, c1, row({ id: "j", status: "paid", paid_at: "2027-01-29T03:46:10Z" })]).map((m) => [m.value, m.meta]),
  [["2027-01", "1 dividend"], ["2026-12", "1 trade, 1 dividend"], ["2026-10", "1 trade"]]);

// ---- Every other place ------------------------------------------------------------------
has("the share's page, both looks", src("js/pages/stock/view2.js") + src("js/pages/stockDetail.js"), "Dividends received", "comingWords(");
has("the history page", src("js/pages/portfolio/trades.js"), '["divs", "Dividends"]');
has("the download of one's data", src("js/pages/settings.js"), '["dividend_payouts", "user_id", "id"]', 'dividend_payouts: "dividends"');
has("the inbox", src("js/pages/inbox.js"), "dividend: [");
has("the list under More", src("js/pages/more.js"), "Dividend from ");
for (const f of ["js/pages/reportCard.js", "api/ai.js"]) has(`${f}: against the market the price alone counts`, src(f), "tradePlPaise");
has("Saathi's facts", src("js/coach/dossier.js"), "Dividends received so far", "on the way");
has("Saathi's lookup", src("js/coach/agent.js"), "dividends_received_inr", "dividends_on_the_way");
has("... and the one of profit and loss, whose return has them in it", src("js/coach/agent.js").split("async function execGetProfitAndLoss")[1].split("\nasync function ")[0], "dividends_received_inr: pf.dividends_received_inr");
for (const part of src("js/coach/persona.js").split("export const SYSTEM_PROMPT_LEAN").slice(0, 2)) has("Saathi knows how dividends work here", part, "30 days after the ex-date", "10%");
console.log(`test-dividends: ok (${n} checks)`);
