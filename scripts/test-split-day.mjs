// The morning of a split: one price in the size of today's share, and a worth that
// is the same on both sides of it (js/data/splitDay.js).
// The page itself: scripts/test-split-day-page.py.
//   node scripts/test-split-day.mjs
import assert from "node:assert/strict";
import { GIVEN_BEFORE } from "../js/data/shareEvents.js";
import { barsMayBeOld, barsNow, betterQuote, fitting, heldToday, navBefore, navToday, onWayWords, orderStop, perShareNow, priceOnWay, quoteNow, quotesNow, sharesBehind, sharesBehindBy, sharesToReadAgain, splitToday } from "../js/data/splitDay.js";

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const is = (a, b, m) => { assert.deepEqual(a, b, m); n++; };
const events = (f, day = "2026-12-28") => ({ X: [[day, f]], OLD: [["2026-11-30", 2]] });
const EV = events(5);
const t = (s) => Date.parse(`2026-12-${s}${s.length < 9 ? ":00" : ""}+05:30`);          // "28T09:20" or "28T09:15:04"
const q = (ts, gotAt, pricePaise = 100000, more = {}) => ({ pricePaise, prevClosePaise: 98000, changePct: 0.02, high: 101000, low: 97000, volume: 100, ts: t(ts), gotAt: t(gotAt), source: "yahoo", ...more });
const px = (quote, now, ev = EV) => { const x = quoteNow("X", quote, t(now), ev); return x && x.pricePaise; };
const NEW = { qty: 50, updatedAt: t("28T09:14:05") }, SAME = { qty: 10, updatedAt: t("10T10:00") };
const evening = q("24T15:30", "24T18:00"), first = q("28T09:15:04", "28T09:15:09", 20200, { prevClosePaise: 20000, sizeDay: "2026-12-28", splitDone: true });
const marked = q("24T15:30", "28T09:13", 20000, { prevClosePaise: 20000, changePct: 0, source: "nse_eod", sizeDay: "2026-12-28", splitDone: false });
const eve = q("24T15:30", "28T09:05", 100000, { sizeDay: "2026-12-27" });

// ---- the price -------------------------------------------------------------
for (const [what, quote, now, want] of [
  ["until 09:13 the old size", evening, "28T09:12:59", 100000],
  ["from 09:13 the close divided", evening, "28T09:13", 20000],
  ["and all day without a trade", evening, "28T18:00", 20000],
  ["the server's own, divided already, is not divided again", marked, "28T09:20", 20000],
  ["one the server marked as old before 09:13", eve, "28T09:13", 20000],
  ["the first trade", first, "28T09:16", 20200],
  ["a trade without the mark", q("28T09:16", "28T09:16", 20200), "28T09:16", 20200],
  ["an unmarked old price that came after the change: nobody knows", q("24T15:30", "28T09:14"), "28T09:14", null],
  ["an unmarked price of the call auction", q("28T09:07", "28T09:08"), "28T09:10", null],
  ["the day after, asked for today", q("24T15:30", "29T10:00", 20000), "29T10:00", 20000],
  ["the day after, kept in the browser from before", evening, "29T10:00", 20000],
]) is(px(quote, now), want, what);
const turned = quoteNow("X", evening, t("28T09:13"), EV);
is([turned.changePct, turned.prevClosePaise, turned.high, turned.low, turned.volume], [0, 20000, 20200, 19400, 500], "no move yet, all of it in one size");
ok(quoteNow("X", turned, t("28T09:14"), EV) === turned, "never divided twice");
ok(quoteNow("NONE", evening, t("28T09:20"), EV) === evening && quoteNow("OLD", evening, t("28T09:20"), EV) === evening, "other shares are not touched");
for (const [f, close, want] of [[2, 12345, 6173], [20, 5704000, 285200], [1.4, 100000, 71429], [2.5, 123455, 49382], [1.333333, 100000, 75000], [1.2, 100000, 83333]])
  is(px({ ...evening, pricePaise: close }, "28T09:13", events(f)), want, `factor ${f}, whole paise as the server rounds`);
is(quoteNow("X", evening, t("29T09:13"), { X: [["2026-12-28", 5], ["2026-12-29", 2]] }).pricePaise, 10000, "two events, one a day");
const page = { X: evening, Y: evening };
ok(quotesNow(page, t("28T09:12"), EV) === page, "a page's own copy stays until 09:13");
is([quotesNow(page, t("28T09:13"), EV).X.pricePaise, quotesNow(page, t("28T09:13"), EV).Y], [20000, evening], "and then only that share turns");

// ---- a new answer beside the old one ---------------------------------------
const better = (next, was, now) => betterQuote("X", next, was, t(now), EV).pricePaise;
is(better(q("24T15:30", "28T09:14"), evening, "28T09:14"), 20000, "an answer nobody can read does not replace a known close");
is(better(marked, evening, "28T09:14"), 20000, "the server's does");
is(better(marked, first, "28T09:20"), 20200, "a close does not replace a trade of the day");
is(better({ ...first, pricePaise: 20300, ts: t("28T09:17") }, first, "28T09:17"), 20300, "a newer trade does");

// ---- with the shares -------------------------------------------------------
const state = (h, readAt) => ({ holdings: { X: h, Y: { qty: 3 } }, holdingsAt: t(readAt) });
const worth = (h, readAt, quote, now, ev = EV) => { const [x] = fitting(state(h, readAt), "X", [quote], t(now), ev); return x ? h.qty * x.pricePaise : null; };
for (const [what, h, readAt, quote, now, want] of [
  ["the evening before", SAME, "24T18:00", evening, "24T18:01", 1000000],
  ["09:12:59", SAME, "28T09:05", evening, "28T09:12:59", 1000000],
  ["09:13, the job has not run", SAME, "28T09:05", evening, "28T09:13", 1000000],
  ["09:13, the server's divided close", SAME, "28T09:05", marked, "28T09:13:30", 1000000],
  ["09:14, new shares, the page's own old close", NEW, "28T09:14:10", evening, "28T09:14:10", 1000000],
  ["09:14, new shares, the server's close", NEW, "28T09:14:10", marked, "28T09:14:10", 1000000],
  ["the first trade, new shares", NEW, "28T09:15:10", first, "28T09:15:10", 1010000],
  ["the first trade, shares not read again yet", SAME, "28T09:05", first, "28T09:15:10", 1010000],
  ["the server is late with the shares", SAME, "28T09:20", marked, "28T09:20", 1000000],
  ["no trade all day", NEW, "28T18:00", marked, "28T18:00", 1000000],
  ["the next morning, saved page with the old number", SAME, "24T18:00", q("29T10:00", "29T10:00", 20200), "29T10:00", 1010000],
  ["when the shares were read is not known", { qty: 50 }, "28T09:20", first, "28T09:20", 1010000],
]) is(worth(h, readAt, quote, now), want, what);
for (const f of [2, 5, 20, 1.4, 2.5]) for (const now of ["28T09:12", "28T09:13", "28T09:14:30", "28T09:16"]) for (const read of ["28T09:05", "28T09:14:20"]) {
  if (t(read) > t(now)) continue;
  const h = t(read) > t("28T09:14") ? { ...NEW, qty: 10 * f } : SAME;
  ok(Math.abs(worth(h, read, evening, now, events(f)) - 1000000) <= 10 * f, `factor ${f} at ${now}, shares read ${read}: the same worth`);
}
is(sharesBehindBy(state(SAME, "28T09:05"), "X", t("28T09:14"), EV), 5, "one share on this page is five now");

// A page open since before 09:13 on which something was bought or sold after it, and a
// slow answer asked for at 09:12:59: the time of the shares themselves counts.
const bought = { qty: 5, updatedAt: t("28T09:20:03") };
is(worth(bought, "28T09:05", first, "28T09:20:04"), 101000, "bought today, never held before: 5 at 202.00");
is(worth(NEW, "28T09:12:59", marked, "28T09:14:10"), 1000000, "read just before 09:13, answered after the change");
ok(sharesBehind(state(bought, "28T09:05"), t("28T09:21"), EV).length === 0, "and there is nothing to read again");
const mine = (h, readAt, now) => heldToday(state(h, readAt), "X", t(now), EV);
is([mine({ ...SAME, avgCostPaise: 90000 }, "28T09:05", "28T09:16").qty, mine({ ...SAME, avgCostPaise: 90000 }, "28T09:05", "28T09:16").avgCostPaise], [50, 18000], "a trade is added to the shares of today");
is([mine(NEW, "28T09:14:20", "28T09:16"), mine(SAME, "28T09:05", "28T09:12"), heldToday({ holdings: {} }, "X", t("28T09:16"), EV)], [NEW, SAME, undefined], "which are the ones on the page on every other day");

// ---- the words, only without any close -------------------------------------
const way = (h, readAt, quotes, now) => priceOnWay(state(h, readAt), "X", quotes, t(now), EV);
const drawn = { source: "synthetic", pricePaise: 5, ts: t("28T09:16") }, unknown = q("24T15:30", "28T09:14");
ok(!way(NEW, "28T09:15", [evening], "28T09:15") && !way(NEW, "28T09:15", [marked], "28T09:15"), "a known close: no words");
ok(way(NEW, "28T09:15", [unknown], "28T09:15") && way(NEW, "28T09:15", [drawn], "28T09:16"), "a price of an unknown size, or a drawn one: the words");
ok(!way(NEW, "28T09:15", [unknown, evening], "28T09:15"), "one price that can be used is enough");
ok(!way(NEW, "28T09:15", [], "28T09:15") && !way(NEW, "28T09:15", [undefined], "28T09:15"), "nothing has come yet: loading, as on every day");
ok(!way({ qty: 0 }, "28T09:15", [unknown], "28T09:15") && !way(SAME, "24T18:00", [drawn], "24T18:00"), "not held, or another day");
ok(!priceOnWay(state(NEW, "28T09:15"), "Y", [unknown], t("28T09:15"), EV), "the other shares are not held up");
ok(/^X: .*its first new price\.$/.test(onWayWords(["X"])) && /their first new price/.test(onWayWords(["X", "Y"])), "the words");

// ---- reading the shares again ----------------------------------------------
const again = (h, readAt, now) => sharesToReadAgain(state(h, readAt), t(now), EV);
ok(!again(SAME, "28T09:05", "28T09:12") && again(SAME, "28T09:05", "28T09:14"), "read before the change: read again after it");
ok(again(SAME, "28T09:20", "28T09:20") && !again(NEW, "28T09:20", "28T09:20"), "until the server has changed it");
ok(!again(SAME, "29T10:00", "29T10:00") && again(SAME, "24T18:00", "29T10:00"), "the next day only a page from before");
is(sharesBehind(state(SAME, "28T09:05"), t("28T09:14"), EV), ["X"], "and only that share");

// ---- orders ----------------------------------------------------------------
const stop = (h, readAt, quote, madeAt, now) => orderStop(state(h, readAt), "X", quote, madeAt && t(madeAt), t(now), EV);
const done = { ...marked, splitDone: true };
is(stop(SAME, "28T09:05", evening, null, "28T09:12:59"), "", "before 09:13 the order goes in, the server changes it");
ok(/changing right now/.test(stop(SAME, "28T09:05", marked, null, "28T09:13")), "from 09:13 to the change it waits");
ok(/changing right now/.test(stop(SAME, "28T09:05", done, null, "28T09:14:30")), "also while this page has the old number of shares");
is(stop(NEW, "28T09:14:20", done, "28T09:14:25", "28T09:14:30"), "", "after the change it goes in");
is(stop({ qty: 0 }, "28T09:05", done, "28T09:14:25", "28T09:14:30"), "", "a share not held needs no reading again");
ok(/Check the number/.test(stop(NEW, "28T09:14:20", done, "28T09:12", "28T09:14:30")) && /Check the number/.test(stop(NEW, "28T09:14:20", first, "28T09:12", "28T11:00")), "numbers chosen before 09:13 are not sent after it");
is(orderStop(state(NEW, "28T09:14:20"), "Y", marked, t("28T09:12"), t("28T09:13"), EV), "", "other shares are not held up");
ok(!splitToday("X", t("28T09:12"), EV) && splitToday("X", t("28T09:13"), EV) && !splitToday("X", t("29T09:13"), EV), "the day itself");

// ---- the line --------------------------------------------------------------
const bar = (day, c) => ({ t: t(`${day}T09:15`), o: c, h: c, l: c, c, v: 10 });
const old = [bar("22", 96000), bar("23", 98000), bar("24", 100000)], cut = [bar("22", 19200), bar("23", 19600), bar("24", 20000)];
const line = (bars, quote, now, ev = EV) => barsNow("X", bars, quote, t(now), ev);
ok(line(old, evening, "28T09:12") === old, "until 09:13 as it was");
is(line(old, evening, "28T09:13").map((k) => k.c), [19200, 19600, 20000], "then it ends at the divided close: no jump");
ok(line(old, evening, "28T09:13") === line(old, evening, "28T09:14"), "the same line, not drawn anew each time");
ok(line(cut, marked, "28T09:13") === cut, "a source that has divided it already");
is(line(old, first, "28T09:16").at(-1).c, 20000, "and with the first trade, while the line still ends before it");
const withDay = [...cut, bar("28", 20200)];
ok(line(withDay, first, "28T10:00") === withDay, "a line that reaches into the day is adjustBars' work");
for (const f of [1.333333, 1.2]) is(line(old, evening, "28T09:13", events(f)).at(-1).c, Math.round(100000 / f), `a bonus of ${f}`);
ok(line(old, null, "28T09:13") === old, "no price to tell it by: left alone");
ok(barsMayBeOld("X", old, t("28T09:13"), EV) && !barsMayBeOld("X", old, t("28T09:12"), EV) && !barsMayBeOld("Y", old, t("28T09:13"), EV), "asked only when it matters");
// ---- the figures for one share: 52 weeks, averages, profit per share --------
const facts = { fifty_two_week_low: 800, fifty_two_week_high: 1200, fifty_day_average: 950, two_hundred_day_average: 900, eps: 50, pe_ratio: 20, market_cap: 7 };
const five = { fifty_two_week_low: 160, fifty_two_week_high: 240, fifty_day_average: 190, two_hundred_day_average: 180, eps: 10, pe_ratio: 20, market_cap: 7 };
const per = (f, price, now, ev = EV) => perShareNow("X", f, price, t(now), ev);
ok(per(facts, 100000, "28T09:12") === facts, "until 09:13 as they were");
is([per(facts, 20000, "28T09:13"), per(facts, 20200, "29T10:00")], [five, five], "then in the size of the price, while the source is late");
ok(per(five, 20000, "28T09:13") === five && per(five, 20200, "29T10:00") === five, "ones the source has divided already stay");
is(per({ ...five, eps: 50 }, 20000, "29T10:00"), five, "each by its own: only the profit was still old");
is(per(facts, 50000, "28T10:00", events(2)).fifty_two_week_high, 600, "a price inside both ranges, on the day itself: divided");
ok(per(facts, 20000, "28T10:00", { X: [["2026-11-30", 5]] }) === facts && per(facts, null, "28T10:00") === facts && per(null, 20000, "28T10:00") === null, "weeks later, without a price or without figures: left alone");

// ---- a unit split of an ETF in the fund list: one NAV a day, in the evening ----
// The gold ETF: 154.9612 and 152.3813 before the day, 15.3425 on it. Here 1 to 10 on the 28th.
{
  const F = { MF_1: [["2026-12-28", 10]] }, row = { symbol: "MF_1", nav: 152.3813, nav_date: "2026-12-24" };
  const navs = [["23", 1549612], ["24", 1523813]].map(([d, c]) => ({ t: Date.parse(`2026-12-${d}`), c: c / 100 }));      // as /api/mf-history sends them
  is([navToday(row, t("28T09:12"), F), navToday(row, t("28T09:13"), F)], [{ nav: 152.3813, sizeDay: "2026-12-24" }, { nav: 15.2381, sizeDay: "2026-12-28" }], "the NAV of the evening before, in the units of now");
  is(navToday({ ...row, nav: 15.3425, nav_date: "2026-12-28" }, t("29T10:00"), F), { nav: 15.3425, sizeDay: "2026-12-28" }, "the NAV of the day itself is in new units already");
  is(navToday({ ...row, symbol: "TCS" }, t("29T10:00"), F), { nav: 152.3813, sizeDay: "" }, "a fund without a split");
  const q = { symbol: "MF_1", source: "mf-static", pricePaise: 15238.13, prevClosePaise: 15496.12, changePct: -0.016649, changeOn: "2026-12-24", sizeDay: "2026-12-24", ts: t("28T09:20") };
  const now = quoteNow("MF_1", q, t("28T09:20"), F);
  ok(now.pricePaise === 1523.81 && now.prevClosePaise === 1549.61 && now.changePct === q.changePct && now.sizeDay === "2026-12-28", "a page left open: divided, the move of the 24th stays");
  ok(quoteNow("MF_1", q, t("28T09:12"), F) === q, "until 09:13 as it was");
  // The NAV before, whichever of the two lists is ahead.
  is(navBefore("MF_1", navs, "2026-12-24", "2026-12-24", F), 15496.12, "both old");
  is(navBefore("MF_1", navs, "2026-12-24", "2026-12-28", F), 1549.612, "the list read again after 09:13, the history still old");
  is(Math.round(navBefore("MF_1", [...navs, { t: Date.parse("2026-12-28"), c: 1534.25 }], "2026-12-28", "2026-12-28", F) * 100), 152381, "both new, the step still in the history");
  const cutNavs = [...navs.map((k) => ({ ...k, c: k.c / 10 })), { t: Date.parse("2026-12-28"), c: 1534.25 }];
  is(Math.round(navBefore("MF_1", cutNavs, "2026-12-28", "2026-12-28", F) * 1000), 1523813, "both new, the history divided");
  is(Math.round(navBefore("MF_1", cutNavs, "2026-12-24", "2026-12-24", F) * 100), 1549612, "the history a day ahead of a page left open");
  is(barsNow("MF_1", navs, now, t("28T09:20"), F).map((k) => k.c), [1549.61, 1523.81], "the line on the morning");
  is(navBefore("MF_1", [], "2026-12-24", "2026-12-24", F), null, "no history");
}

// ---- a split that was moved after students had got it ------------------------
// 10 at 1,000.00 became 50 on the 21st, then the exchange said the 28th. The server does
// not change them again, so 50 at 200.00 are 10,000.00 and not 50,000.00.
{
  const got = { qty: 50, updatedAt: t("21T09:14:05"), firstBoughtAt: t("01T11:00") };          // on the old day
  const between = { qty: 5, updatedAt: t("22T11:00"), firstBoughtAt: t("22T11:00") };           // bought after it: gets it today
  const live = q("28T10:00", "28T10:00", 20000, { sizeDay: "2026-12-28" });
  GIVEN_BEFORE.X = { "2026-12-28": ["2026-12-21"] };
  for (const now of ["28T09:13", "28T09:14:30", "28T09:20", "28T18:00"]) is(worth(got, "28T09:05", marked, now), 1000000, `got it on the old day, ${now}: 10,000.00`);
  is([worth(got, "28T09:59", live, "28T10:00"), worth(got, "27T10:00", live, "28T10:00")], [1000000, 1000000], "10:00, and a page left open from the day before");
  is(heldToday(state(got, "28T09:05"), "X", t("28T10:00"), EV).qty, 50, "50 are held");
  is([sharesBehind(state(got, "28T09:05"), t("28T10:00"), EV), sharesBehind(state(between, "28T09:05"), t("28T09:13"), EV)], [[], ["X"]], "only who bought since is waited for");
  is(worth(between, "28T09:05", marked, "28T09:13"), 500000, "5 bought at 1,000.00 after the old day: 5,000.00");
  is(worth({ qty: 25, updatedAt: t("28T09:14:05"), firstBoughtAt: t("22T11:00") }, "28T09:20", live, "28T10:00"), 500000, "and as 25 after the change");
  is(orderStop(state(got, "28T09:05"), "X", { splitDone: true }, null, t("28T09:14:30"), EV), "", "he need not wait for a change that does not come");
  delete GIVEN_BEFORE.X;
  is(worth(SAME, "28T09:05", marked, "28T09:13"), 1000000, "a split that was not moved, as before");
}

// ---- the 1D line of the portfolio, still of the session before -------------
// 10 bought at 1,000.00 on the 24th at 11:00, worth 1,000.00 all day: a flat line.
{
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  const RealDate = Date;
  let now = t("28T09:14:30");
  globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };
  const answer = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
  const bars = Array.from({ length: 75 }, (_, i) => ({ t: t("24T09:15") + i * 300000, o: 100000, h: 100000, l: 100000, c: 100000, v: 1 }));
  globalThis.fetch = async (url) => (/api\/live-quote/.test(url) ? answer({ ok: true, quotes: { X: { price: 200, prev_close: 200, change_pct: 0, ts_ms: t("24T15:30"), source: "nse_eod", size_day: "2026-12-28", split_done: true } } })
    : /api\/history/.test(url) ? answer({ ok: true, ohlc: bars, host: "test" }) : { ok: false, status: 404, json: async () => null, text: async () => "" });
  const { SHARE_EVENTS } = await import("../js/data/shareEvents.js");
  SHARE_EVENTS.X = EV.X;
  const { heldNow, loadPfDay, pfDayWindow } = await import("../js/data/portfolioDay.js");
  const buy = { symbol: "X", side: "BUY", qty: 10, pricePaise: 100000, valuePaise: 1000000, ts: t("24T11:00") };
  for (const [what, h, readAt] of [["the new number of shares", NEW, "28T09:14:20"], ["the old number still on the page", { ...SAME, updatedAt: t("24T11:00") }, "28T09:05"]]) {
    const st = { holdings: { X: { ...h, avgCostPaise: 1000000 / h.qty } }, holdingsAt: t(readAt), transactions: [buy], portfolio: { cashPaise: 500000 } };
    await loadPfDay(st, () => {});
    const own = heldNow(st), all = pfDayWindow(st, own, own[0].value + 500000, true);
    is([...new Set(all.pts.map((p) => p.v))], [1500000], `the line of the 24th with ${what}: no step at the buy`);
  }
  globalThis.Date = RealDate;
}
console.log(`test-split-day: ok (${n} checks)`);
