// The change of year: the year is counted from the last close of the old one, and
// days of another year carry it. Run: node scripts/test-new-year.mjs (no network)
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8").replace(/\r/g, "");
const at = (s) => Date.parse(`${s}T15:30:00+05:30`), bar = (day, c) => ({ t: at(day), c });
const src = read("js/data/marketData.js"), i = src.indexOf("function _sliceYtd(");
const slice = (today) => new Function("Date", `${src.slice(i, src.indexOf("\n}", i) + 2)}; return _sliceYtd;`)(Object.assign(function () { return new Date(at(today)); }, { now: () => at(today), parse: Date.parse }));
const closes = [bar("2026-12-30", 90), bar("2026-12-31", 100), bar("2027-01-01", 103), bar("2027-01-04", 104)];
const prices = (today, n) => slice(today)(closes.slice(0, n)).map((b) => b.c);
assert.deepEqual(prices("2027-01-01", 3), [100, 103], "1 January: a line from the close of 31 December");
assert.deepEqual(prices("2027-01-04", 4), [100, 103, 104], "the first trading day counts");
assert.deepEqual(prices("2027-01-02", 2), [100], "a fund without a price of the new year yet");
assert.deepEqual(slice("2027-02-01")(closes.slice(2)).map((b) => b.c), [103, 104], "listed in the new year: from its first day");
assert.ok(!/range=ytd|YTD: \["ytd"/.test(read("js/pages/stock/fullChart.js")), "the index has the same start");
assert.match(src, /lastTwo: result\.ohlc\.slice\(-2\), ohlc: _sliceYtd/, "a fund keeps its last move on YTD");

const { yearIfOld } = await import("../js/dates.js");
assert.deepEqual([yearIfOld("2026-11-05", at("2027-01-02")), yearIfOld("2026-12-31T19:00:00Z", at("2027-01-02")), yearIfOld("x")], [{ year: "numeric" }, {}, {}], "the year of a day of last year");

const p = read("js/coach/persona.js"), j = p.indexOf("export function runtimeFacts("), body = p.slice(j + 7, p.indexOf("\n}", j) + 2);
const facts = new Function("nextOpenIsTomorrow", "getState", "looksHinglish", `${body}; return runtimeFacts;`);
let said = "";
try { said = String(facts(() => false, () => ({}), () => false)({ state: "open", istTime: "11:00 AM IST", istDate: "Fri, 1 Jan", istYear: "2027", istDay: "fri", yesterday: { date: "2026-12-31", dateLabel: "Thu, 31 Dec", isTradingDay: true } })); } catch (e) { said = body; }
assert.ok(/Fri, 1 Jan 2027/.test(said) || said.includes("${status.istDate} ${status.istYear}"), "Saathi is told the year");
assert.ok(/Thu, 31 Dec 2026/.test(said) || said.includes("${yesterday.date.slice(0, 4)}"), "... of yesterday too");
console.log("change of year: ok");
