// The morning of a split: which price may be used with which number of shares
// (js/data/splitDay.js). The page itself: scripts/test-split-day-page.py.
//   node scripts/test-split-day.mjs
import assert from "node:assert/strict";
import { sizeFits, fitting, priceOnWay, sharesToReadAgain, onWayWords } from "../js/data/splitDay.js";

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const EV = { X: [["2026-12-28", 2]], OLD: [["2026-11-30", 2]] };
const t = (s) => Date.parse(`2026-12-${s}:00+05:30`);          // "28T09:20"
const q = (ts, gotAt, pricePaise = 100000) => ({ pricePaise, ts: t(ts), gotAt: t(gotAt), source: "yahoo" });
const fits = (sym, h, readAt, quote, now) => sizeFits(sym, h, readAt && t(readAt), quote, t(now), EV);
const NEW = { qty: 24, updatedAt: t("28T09:14") + 5000 }, SAME = { qty: 12, updatedAt: t("10T10:00") };
const lastEvening = q("24T15:30", "24T18:00"), oldGotLate = q("24T15:30", "28T09:14"), first = q("28T09:16", "28T09:16"), preopen = q("28T09:07", "28T09:08");

for (const [what, h, readAt, quote, now, want] of [
  ["the evening before", SAME, "24T18:00", lastEvening, "24T18:01", true],
  ["the morning, nothing has changed yet", SAME, "28T09:05", lastEvening, "28T09:05", true],
  ["new number, price of the evening before", NEW, "28T09:15", lastEvening, "28T09:15", false],
  ["new number, old price fetched after the change", NEW, "28T09:15", oldGotLate, "28T09:15", false],
  ["new number, price of the call auction", NEW, "28T09:15", preopen, "28T09:15", false],
  ["new number, first new price", NEW, "28T09:15", first, "28T09:16", true],
  ["page open since nine: old number, new price", SAME, "28T09:05", first, "28T09:16", false],
  ["page open since nine: old number, old price: yesterday's total", SAME, "28T09:05", lastEvening, "28T09:16", true],
  ["old number, an old price fetched after the change may be in either size", SAME, "28T09:05", oldGotLate, "28T09:15", false],
  ["old number, price of the call auction is in the new size", SAME, "28T08:00", preopen, "28T09:10", false],
  ["the server is late: read after the turn, not changed yet, new price", SAME, "28T09:20", first, "28T09:20", false],
  ["the server is late, old price", SAME, "28T09:20", lastEvening, "28T09:20", true],
  ["the next day, holding never touched by the server", SAME, "29T10:00", q("29T10:00", "29T10:00"), "29T10:00", true],
  ["the next day, a price kept in the browser from before", NEW, "29T09:00", lastEvening, "29T09:00", false],
  ["the next day, not traded since, asked for today", NEW, "29T10:00", q("24T15:30", "29T10:00"), "29T10:00", true],
  ["the next morning, saved page with the old number", SAME, "24T18:00", q("29T10:00", "29T10:00"), "29T10:00", false],
  ["when the holdings were read is not known", { qty: 24 }, null, first, "28T09:20", true],
  ["a price without the time it came", NEW, "28T09:15", { pricePaise: 1, ts: t("24T15:30") }, "28T09:15", false],
]) ok(fits("X", h, readAt, quote, now) === want, `${what}: ${want ? "may" : "may not"} be used`);
ok(fits("OLD", SAME, "28T09:05", lastEvening, "28T09:05") === true, "an event of last month is over");
ok(fits("NONE", SAME, "24T18:00", lastEvening, "28T09:20") === true, "a share without an event is never held up");
ok(sizeFits("X", SAME, undefined, first, undefined, {}) === true, "no events at all");

const state = (h, readAt) => ({ holdings: { X: h, Y: { qty: 3 } }, holdingsAt: t(readAt) });
const way = (h, readAt, quotes, now) => priceOnWay(state(h, readAt), "X", quotes, t(now), EV);
ok(way(NEW, "28T09:15", [lastEvening], "28T09:15") && way(NEW, "28T09:15", [], "28T09:15") && way(NEW, "28T09:15", [undefined], "28T09:15"), "on its way: an old price, or none");
ok(!way(NEW, "28T09:16", [lastEvening, first], "28T09:16"), "one price that fits is enough");
ok(fitting(state(NEW, "28T09:16"), "X", [lastEvening, first], t("28T09:16"), EV).join() === [first].join(), "and it is that one");
ok(way(NEW, "28T09:15", [{ source: "synthetic", pricePaise: 5, ts: t("28T09:16") }], "28T09:16"), "a drawn price is none");
ok(!way({ qty: 0 }, "28T09:15", [], "28T09:15"), "nothing held");
ok(!way(SAME, "24T18:00", [], "24T18:00"), "no price on another day is the old case: counted at cost");
ok(!priceOnWay(state(NEW, "28T09:15"), "Y", [], t("28T09:15"), EV), "the other shares are not held up");
const again = (h, readAt, now) => sharesToReadAgain(state(h, readAt), t(now), EV);
ok(!again(SAME, "28T09:05", "28T09:10") && again(SAME, "28T09:05", "28T09:15"), "read before the change: read again after it");
ok(again(SAME, "28T09:20", "28T09:20") && !again(NEW, "28T09:20", "28T09:20"), "until the server has changed it");
ok(!again(SAME, "29T10:00", "29T10:00"), "not on another day");
ok(/^X: .*its first new price\.$/.test(onWayWords(["X"])) && /their first new price/.test(onWayWords(["X", "Y"])), "the words");
console.log(`test-split-day: ok (${n} checks)`);
