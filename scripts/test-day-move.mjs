// "Today" and "Last session" in rupees: the day of the session decides, not the
// date on the calendar; sales of that day count; a fund only on the day of its NAV.
// Run: node scripts/test-day-move.mjs
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window ??= { dispatchEvent() {}, addEventListener() {} };
let n = 0, bad = 0;
const is = (got, want, what) => { n++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; console.log(`FAIL ${what}\n  got  ${a}\n  want ${b}`); } };
// December 2026: the 25th (Friday) is a holiday, so the week before: Friday the 18th.
const t = (s) => Date.parse(`2026-12-${s}+05:30`);
let quotes = {}, funds = {};
const answer = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
globalThis.fetch = async (url) => {
  const code = /mf-history\?code=(\d+)/.exec(url);
  if (code) return answer({ ok: true, ohlc: funds[`MF_${code[1]}`]?.hist || [] });
  if (/live-quote/.test(url)) return answer({ ok: true, quotes });
  if (/mfFull/.test(url) && !/meta/.test(url)) return answer(Object.entries(funds).map(([symbol, f]) => ({ symbol, name: "A liquid fund", amc: "A house", category: "Liquid Fund", nav: f.nav, nav_date: f.on })));
  return { ok: false, status: 404, json: async () => null, text: async () => "" };
};
funds = { MF_101: { nav: 11.2451, on: "2026-12-18", hist: [{ t: Date.parse("2026-12-17"), c: 1123.49 }, { t: Date.parse("2026-12-18"), c: 1124.51 }] } };

const P = await import("../js/data/portfolioDay.js"), M = await import("../js/data/marketData.js");
const { codaText } = await import("../js/pages/stocks/coda.js");
const share = (sym, qty, price, prev) => ({ sym, h: { qty }, curPx: price * 100, priceReady: price != null, dayChange: prev ? price / prev - 1 : null, moveOn: "", fund: false });
const trade = (symbol, side, qty, price, ts) => ({ symbol, side, qty, pricePaise: price * 100, valuePaise: qty * price * 100, ts: t(ts) });
const move = (transactions, held, now) => P.dayMove({ transactions, holdings: Object.fromEntries(held.map((h) => [h.sym, h.h])) }, held, t(now));

// ---- the day of the session --------------------------------------------------
is(["18T09:14", "18T09:15", "18T16:00", "19T12:00", "20T23:59", "21T00:30", "21T09:14", "21T09:15", "25T12:00", "28T09:00"].map((s) => P.sessionDay(t(s)).slice(8)),
  ["17", "18", "18", "18", "18", "18", "18", "21", "24", "24"], "sessionDay: weekend, before 09:15, holiday");

// ---- OL 12: last close 90, bought on Friday at 100, closes at 95 ----------------
const buy = trade("X", "BUY", 1, 100, "18T11:00"), x = [share("X", 1, 95, 90)];
for (const now of ["18T15:45", "18T23:59", "19T00:01", "20T12:00", "21T09:14"]) is(move([buy], x, now)?.paise, -500, `bought on Friday, looked at on ${now}: -5.00`);
is(move([buy], [share("X", 1, 97, 95)], "21T09:20")?.paise, 200, "on Monday from Friday's close");
is(move([], [share("X", 10, 95, 90)], "19T12:00"), { paise: 5000, basePaise: 90000, sold: false, funds: "" }, "held all along");
is(move([buy], [share("X", 3, 95, 90)], "18T15:45"), { paise: 500, basePaise: 28000, sold: false, funds: "" }, "two from before, one bought");

// ---- RB 78: sold today at +2,000 ----------------------------------------------
const sale = trade("Y", "SELL", 100, 520, "18T11:00");
is(move([sale], [share("Y", 100, 500, 500)], "18T15:45"), { paise: 200000, basePaise: 10000000, sold: true, funds: "" }, "half sold at 520, close before 500: +2,000.00");
is(P.soldOut({ transactions: [sale, trade("Z", "SELL", 1, 5, "17T11:00")], holdings: {} }, t("19T12:00")), ["Y"], "sold completely in the session");
is(move([sale], [], "18T15:45"), null, "sold completely, its close before is not known: nothing is said");
quotes = { Y: { price: 490, prev_close: 500, change_pct: -2, ts_ms: t("18T15:30"), source: "nse_eod" } };
await M.getQuoteBatch(["Y"]);
is(move([sale], [], "18T15:45"), { paise: 200000, basePaise: 5000000, sold: true, funds: "" }, "sold completely: +2,000.00");
is(move([trade("Y", "BUY", 100, 510, "18T10:00"), sale], [], "18T15:45")?.paise, 100000, "bought and sold in one day: +1,000.00");
is(move([sale], [], "21T10:00"), null, "on Monday it is over");
is(move([], [share("X", 1, 95, null)], "18T15:45"), null, "a share without a known move: nothing is said");

// ---- funds --------------------------------------------------------------------
const fund = (over) => ({ sym: "MF_101", h: { qty: 1000 }, curPx: 1124.51, priceReady: true, dayChange: 1124.51 / 1123.49 - 1, moveOn: "2026-12-18", fund: true, ...over });
is(move([], [share("X", 10, 95, 90), fund({ dayChange: null, moveOn: "" })], "18T15:45"), { paise: 5000, basePaise: 90000, sold: false, funds: "out" }, "NAV of the day not there yet: left out, and said");
is(move([], [share("X", 10, 95, 90), fund()], "19T12:00"), { paise: 6020, basePaise: 1213490, sold: false, funds: "in" }, "NAV of the session: 1,000 units, +10.20");
is(move([], [share("X", 10, 95, 90), fund()], "21T10:00")?.funds, "out", "Friday's NAV is not Monday's move");
is(move([], [share("X", 10, 95, 90), fund({ moveOn: "2026-12-20" })], "20T22:00"), { paise: 5000, basePaise: 90000, sold: false, funds: "out" }, "a liquid fund's NAV of Sunday is not Friday's move");
is(move([], [share("X", 10, 95, 90), fund(), fund({ sym: "MF_102", dayChange: null, moveOn: "" })], "19T12:00"), { paise: 5000, basePaise: 90000, sold: false, funds: "out" }, "one of two funds without its NAV: both left out, as the words say");
is(move([], [fund({ dayChange: null, moveOn: "" })], "19T12:00"), null, "only a fund without a known move: nothing is said, not 0.00");
is([{ sold: true, funds: "out" }, { sold: false, funds: "in" }, { sold: false, funds: "" }].map(P.dayMoveWords),
  ["on what you hold and sold, without your funds", "on what you hold, funds included", "on what you hold"], "the words");
{
  const st = { transactions: [], holdings: { MF_101: { qty: 1000, avgCostPaise: 1100 } } };
  await (await import("../js/data/universe.js")).ensureMfUniverseLoaded();
  await M.getQuoteBatch(["MF_101"]);
  is(P.heldNow(st)[0].dayChange, null, "the NAV before is not loaded: no move, not 0.00%");
  let told = 0;
  await P.loadFundMoves(st, () => { told++; });
  const own = P.heldNow(st);
  is([told, own[0].moveOn, (own[0].dayChange * 100).toFixed(2), P.dayMove(st, own, t("19T12:00"))?.paise], [1, "2026-12-18", "0.09", 1020], "loaded: its day and its move");
  await P.loadFundMoves(st, () => { told++; });
  is(told, 1, "asked once an hour");
}

// ---- OL 10: the line on Markets -------------------------------------------------
const row = (label, value, ch, over) => ({ label, value, ch, fund: false, moveOn: "", ...over });
const f = { fund: true };
globalThis.document ??= { createElement: () => { let v = ""; return { set textContent(s) { v = String(s); }, get innerHTML() { return v.replace(/&/g, "&amp;").replace(/</g, "&lt;"); } }; } };
is(codaText([row("Liquid", 900, null, f), row("TCS", 500, 0.012), row("INFY", 400, -0.02)], true), "Your biggest share, <strong>TCS</strong>, is +1.20% today. Of your shares: 1 up, 1 down.", "a fund without a known move: the biggest share");
is(codaText([row("Liquid", 900, 0.0009, { fund: true, moveOn: "2026-12-18" }), row("TCS", 500, 0.012)], true), "Your biggest holding, <strong>Liquid</strong>, moved +0.09% with its NAV of 18 Dec. Of your shares: 1 up.", "a fund with the day of its NAV");
is(codaText([row("Liquid", 900, null, f)], true), "", "only a fund without a known move: no line");
is(codaText([row("Liquid", 900, 0.0009, { fund: true, moveOn: "2026-12-18" })], true), "Your holding <strong>Liquid</strong> +0.09% with its NAV of 18 Dec.", "only a fund");
is(codaText([row("TCS", 500, 0.012), row("INFY", 400, -0.02)], true), "Your biggest holding, <strong>TCS</strong>, is +1.20% today. Of what you hold: 1 up, 1 down.", "shares only: as before");
is(codaText([row("TCS", 500, 0.012), row("INFY", 400, 0)], false), "Your top holding <strong>TCS</strong> +1.20% · portfolio today: 1 up, 1 flat.", "the old look: as before");

is(["19T12:00", "21T09:00", "25T12:00", "18T09:15", "18T21:00"].map((s) => P.sessionIsToday(t(s))), [false, false, false, true, true], "is the session today's?");
is(codaText([row("TCS", 500, 0.012), row("INFY", 400, -0.02)], true, false), "Your biggest holding, <strong>TCS</strong>, moved +1.20% in the last session. Of what you hold: 1 up, 1 down.", "on a Sunday no share moved today");
is(codaText([row("TCS", 500, 0.012), row("INFY", 400, 0)], false, false), "Your top holding <strong>TCS</strong> +1.20% \u00b7 portfolio, last session: 1 up, 1 flat.", "the old look on a Sunday");

// ---- a saved price of an earlier day says its day (TCS on 29 December, 18:29: the price of the 28th) ----
{
  const { readFileSync } = await import("node:fs");
  const saved = t("28T15:39:51"), friday = t("18T15:29:00");
  is([["28T18:29", saved], ["29T00:10", saved], ["29T18:29", saved], ["19T12:00", friday], ["29T18:29", null]].map(([now, ts]) => P.priceDay?.(ts, t(now))), ["", "28 Dec", "28 Dec", "18 Dec", ""], "the day of a price that is not from today");
  is([["28T18:29", saved], ["29T09:00", saved], ["29T09:20", saved], ["29T18:29", saved], ["20T12:00", friday], ["29T18:29", null]].map(([now, ts]) => P.beforeSession?.(ts, t(now))), ["", "", "28 Dec", "28 Dec", "", ""], "the day of a price from before the last session");
  document.addEventListener ??= () => {};
  const V = await import("../js/pages/stock/view2.js");
  const text = (html) => String(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const c = (open, moveDay) => ({ inst: { kind: "EQUITY" }, ms: { open }, quote: { ts: saved, stale: true, source: "yahoo" }, moveDay, refresh: {}, curPrice: 320000, change: 0.01, dayChangeVal: 3200 });
  is([text(V.freshLine?.(c(true, "28 Dec"))), text(V.freshLine?.(c(true, "")))], ["Price at 15:39 on 28 Dec, delayed", "Price at 15:39, delayed"], "new look, market open");
  const early = c(true, "28 Dec"); early.quote.stale = false;      // it came before the market opened
  is(text(V.freshLine?.(early)), "Price at 15:39 on 28 Dec, delayed", "a price of another day is never 15 minutes behind");
  is([/\(\+1\.00%\) on 28 Dec Market closed/.test(text(V.priceBlock?.(c(false, "28 Dec")))), /\(\+1\.00%\) last session Market closed/.test(text(V.priceBlock?.(c(false, ""))))], [true, true], "new look, market closed: the move has the day of its price");
  // The old look's line, and the small mark on the cards: the code of the page with a clock.
  const fn = (file, name) => { const src = readFileSync(new URL(`../js/pages/${file}`, import.meta.url), "utf8"); return src.slice(src.indexOf(`function ${name}(`)).split(/\r?\n\}\r?\n/)[0] + "\n}"; };
  const at = (now) => (ts) => P.priceDay?.(ts, t(now));
  const line = (now, open) => text(new Function("priceDay", "escapeHtml", "marketStatus", "_refresh", `${fn("stockDetail.js", "renderPriceFreshness")}; return renderPriceFreshness;`)(at(now), String, () => ({ open }), {})({ ts: saved, source: "nse_eod", stale: true }));
  is([line("29T18:29", false), line("28T18:29", false)], ["As of 03:39:51 pm on 28 Dec \u00b7 NSE close \u00b7 stale \u00b7 market closed", "As of 03:39:51 pm \u00b7 NSE close \u00b7 stale \u00b7 market closed"], "old look: the day of an older price, none for today's");
  const mark = (now, low) => new Function("priceDay", "escapeAttr", "_isLowVolumeStock", `${fn("stocks.js", "_stalenessBadge")}; return _stalenessBadge;`)(at(now), String, () => low)({ ts: saved }, {});
  is([mark("29T09:20", true), mark("29T09:20", false), mark("28T15:45", false)].map(text), ["LAST 28 Dec", "LAGGING 28 Dec", "LAGGING 15:39"], "the mark on a card");
  is(/Last tick at 15:39 IST on 28 Dec\./.test(mark("29T09:20", false)), true, "the mark's own words have both");
}

console.log(bad ? `test-day-move: ${bad} of ${n} FAILED` : `test-day-move: ok (${n} checks)`);
process.exit(bad ? 1 : 0);
