// Funds: one row per fund, groups, kinds and goals (js/data/funds.js).
// The cases are the Android app's own (FundTest.kt): both must answer the same.
import { readFileSync, writeFileSync } from "node:fs";
import * as F from "../js/data/funds.js";

let ok = 0, bad = 0;
const eq = (got, want, what) => {
  if (JSON.stringify(got) === JSON.stringify(want)) ok++;
  else { bad++; console.log(`FAIL ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); }
};

for (const [name, fund, version] of [
  ["Axis Focused Fund - Direct Plan - IDCW Option", "Axis Focused Fund", "Direct Plan - IDCW Option"],
  ["ANGEL ONE NIFTY 1D RATE LIQUID ETF - GROWTH - Direct Plan - Growth", "ANGEL ONE NIFTY 1D RATE LIQUID ETF", "GROWTH - Direct Plan - Growth"],
  ["ICICI Prudential Regular Savings Fund - Regular Plan - Growth", "ICICI Prudential Regular Savings Fund", "Regular Plan - Growth"],
  ["ABC Bond Fund-Direct Growth", "ABC Bond Fund", "Direct Growth"],
  ["ABC Bond Fund (Direct) - Growth", "ABC Bond Fund", "(Direct) - Growth"],
  ["ABC Liquid ETF-IDCW", "ABC Liquid ETF", "IDCW"],
  ["ABC Bond Fund - IDCW-Re-investment", "ABC Bond Fund", "IDCW-Reinvestment"],
  ["BHARAT Bond ETF - April 2032", "BHARAT Bond ETF - April 2032", ""],
  ["ABC Retirement Fund - Aggressive Plan - Direct Plan - Growth", "ABC Retirement Fund - Aggressive Plan", "Direct Plan - Growth"],
  ["ABC Overnight Fund - IDCW Up to 3 Yrs", "ABC Overnight Fund", "IDCW Up to 3 Yrs"],
  ["ABC Plan Series 113 (1228 Days)", "ABC Plan Series 113 (1228 Days)", ""],
  ["Nifty Dividend Opportunities 50", "Nifty Dividend Opportunities 50", ""],
  ["", "", ""], ["Direct Plan", "Direct Plan", ""], ["-", "", ""], ["Growth", "Growth", ""],
]) eq(F.splitFundName(name), { fund, version }, name);

const fund = (code, name, amc = "ABC Mutual Fund") => ({ symbol: `MF_${code}`, name, amc, kind: "MF", nav: 10 });
{
  const fams = F.fundFamilies([
    fund(1, "ABC Banking & PSU Fund - Regular Plan - Monthly - Income Distribution cum capital withdrawal"),
    fund(2, "ABC BANKING AND PSU FUND (Formerly known as ABC Old Fund) - Regular Plan - Growth"),
    fund(3, "ABC Banking & PSU Fund - Direct Plan - IDCW"),
    fund(4, "ABC Banking & PSU Fund - Unclaimed Redemption"),
    fund(5, "ABC Banking & PSU Fund - Direct Plan - Institutional Growth"),
    fund(6, "ABC Banking & PSU Fund - Direct Plan - Growth Option"),
    fund(7, "ABC Banking & PSU Fund - Direct Plan - Growth", "XYZ Mutual Fund"),
    fund(8, "ABC Banking & PSU Fund - Regular Plan - IDCW Option"),
    fund(9, "ABC Gilt ETF"),
  ]);
  eq(fams.all.map(f => f.name), ["ABC Banking & PSU Fund", "ABC Banking & PSU Fund", "ABC Gilt ETF"], "one row per fund");
  const f = fams.all[0], v = f.versions;
  eq(v.map(x => x.inst.symbol), [1, 2, 3, 4, 5, 6, 8].map(n => `MF_${n}`), "versions of the first");
  eq(F.opensOn(f, "Direct").inst.symbol, "MF_6", "opens on Direct growth");
  eq(F.opensOn(f, "Regular").inst.symbol, "MF_2", "opens on Regular growth");
  eq([F.inPlan(f, "Regular", v[2]), F.inPlan(f, "Direct", v[6]), F.inPlan(f, "Direct", v[0]), F.inPlan(f, "Regular", v[0])].map(x => x.inst.symbol), ["MF_8", "MF_3", "MF_6", "MF_1"], "switch of plan");
  eq(v[3].forNewMoney, false, "unclaimed money is not for new money");
  eq(F.opensOn(fams.all[2], "Direct").inst.symbol, "MF_9", "an ETF has one version");
  eq(fams.of("TCS"), null, "a share is no fund");
  // Search: each fund once; the words can ask for another version.
  eq(F.oncePerFund([v[0].inst, v[5].inst, fund(99, "x")], fams).map(i => i.symbol), ["MF_6", "MF_99"], "search shows the fund once");
  eq(F.oncePerFund([v[1].inst, v[0].inst], fams).map(i => i.symbol), ["MF_2"], "search for the Regular plan keeps it");
}
{
  const f = F.fundFamilies([
    fund(1, "ABC Fund - Direct Plan - Direct Growth"), fund(2, "ABC Fund - Direct Plan - Direct IDCW"), fund(3, "ABC Fund - Direct Plan - Monthly DCW Payout"),
    fund(4, "ABC Fund - Regular Plan - Regular Growth"), fund(5, "ABC Fund - Regular Plan - Regular IDCW"),
    fund(6, "ABC Fund - Regular Plan - Monthly Reinvestment of Income Distribution cum capital withdrawal option"), fund(7, "ABC Fund - Regular Plan - Weekly IDCW"),
    fund(8, "ABC Fund - Regular Plan - Unclaimed IDCW"),
  ]).all[0];
  eq(f.versions.map(v => F.inPlan(f, v.plan === "Direct" ? "Regular" : "Direct", v).inst.symbol), [4, 5, 6, 1, 2, 3, 1, 1].map(n => `MF_${n}`), "the switch keeps the option");
}
{
  const f = F.fundFamilies([fund(1, "ABC Overnight Fund"), fund(2, "ABC Overnight Fund - Regular Plan - Growth"), fund(3, "ABC Overnight Fund - Direct Plan - Daily IDCW")]).all;
  eq(f.length, 1, "a row without words belongs to the fund");
  eq(F.opensOn(f[0], "Regular").inst.symbol, "MF_2", "named growth before a row without words");
}

// Names and groups.
eq(F.fundGroupFor("Income/Debt Oriented Schemes - Ultra Short Term Fund"), "Debt", "AMFI's new debt words");
eq(F.fundGroupFor("Growth/Equity Oriented Schemes - ELSS"), "Equity", "AMFI's new equity words, seen first on 2 January 2027");
eq(F.fundGroupFor("Growth/Equity Oriented Schemes - Index Fund"), "Index", "an index fund under the new words stays one");
eq(F.fundCategory({ category: "Life Cycle Funds - Life Cycle Fund with Maturity of 30 Years", category_bucket: "Solution" }), "LifeCycle", "life cycle is its own category");
for (const [category, name, word] of [
  ["Equity Scheme - Flexi Cap Fund", "x", "Flexi cap"], ["Equity Scheme - Large & Mid Cap Fund", "x", "Large & mid cap"], ["Equity Schemes - Large Cap Fund", "x", "Large cap"],
  ["Income/Debt Oriented Schemes - Ultra Short Term Fund", "x", "Ultra short term debt"], ["Income/Debt Oriented Schemes - Ultra Short to Short Term Fund", "x", "Ultra short to short term debt"],
  ["Income/Debt Oriented Schemes - Short Term Fund", "x", "Short term debt"], ["Debt Scheme - Short Duration Fund", "x", "Short term debt"], ["Income", "x", "Debt"],
  ["Solution Oriented Scheme - Children’s Fund", "x", "Children's"], ["Solution Oriented Scheme - Retirement Fund", "ABC Retirement Fund", "Retirement"],
  ["Life Cycle Funds - Life Cycle Fund with Maturity of 5 Years", "x", "Life cycle"], ["Other Scheme - FoF Domestic", "ABC Gold Fund", "Gold"], ["Other Scheme - FoF Domestic", "ABC Gold and Silver Fund", "Buys other funds"],
  ["Other Scheme - Other  ETFs", "x", "ETF"], ["Debt Scheme - Banking and PSU Fund", "x", "Banking and PSU debt"], ["Equity Scheme - Sectoral/ Thematic", "x", "Sector or theme"],
]) eq(F.fundKindWord({ category, name, category_bucket: F.fundGroupFor(category) }), word, `${category} in words`);
eq(F.fundKindWord({ category: "Index Funds - Hybrid Fund", name: "HDFC Nifty LargeMidcap250 Plus 8-13 yr G-sec 70:30 Index Fund - Direct Plan - Growth", category_bucket: "Index" }), "Index of shares and bonds", "an index fund that also holds shares");
eq(F.fundRowLine({ category: "Exchange Traded Funds (ETFs) - Debt ETF", name: "UTI Nifty 1D Rate Liquid ETF - Growth - Direct Plan - Growth", category_bucket: "Index" }), "ETF", "a name that says Growth twice");

// Our own risk guess never stands on a page as the fund's level, and a share's says that it is ours.
{
  const src = (f) => readFileSync(new URL(`../js/${f}`, import.meta.url), "utf8");
  eq(["pages/stockDetail.js", "pages/stocks.js", "pages/stocks/view2.js", "pages/stocks/fundHead.js"].filter(f => /Risk-O-Meter|risk label|medium risk/i.test(src(f))), [], "no made-up risk level of a fund");
  eq([...src("pages/stockDetail.js").matchAll(/termHtml\("Risk tier"(.*?)\)/g)].map(m => m[1]), Array(2).fill(', "Our own risk guess"'), "a share's guess is called ours");
}

// A fund without a new NAV takes no new money (the server: 2027-01-02b).
{
  const now = Date.parse("2026-12-28T06:00:00Z"), nav = (nav_date) => ({ kind: "MF", nav: 12, nav_date });
  const newest = F.newestNavDay([nav("2026-12-24"), nav("2026-12-27"), nav("2027-12-27"), nav(null)], now);
  eq(newest, "2026-12-27", "the newest NAV of the list, not a day that has not come");
  eq(["2026-09-30", "2026-12-16", "2026-12-17", "2026-12-24"].map(d => F.fundQuietSince(nav(d), newest)), ["2026-09-30", "2026-12-16", "", ""], "more than 10 days behind the list");
  eq([F.fundQuietSince(nav("2026-09-30"), ""), F.fundQuietSince({ kind: "MF" }, newest)], ["", ""], "no list yet, or no day: not closed");
  eq(F.fundQuietSince(nav("2026-11-01"), F.newestNavDay([nav("2026-11-01"), nav("2026-10-30")], now)), "", "a list that stopped coming in closes no fund");
}

// AMFI's file as the list builder reads it. The server's reader gives the same
// answers for the same file (api-backup/tests/test_fund_orders.py).
{
  const { parseNavAll } = await import("./build-mf-universe.mjs");
  const read = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8");
  const got = parseNavAll(read("amfi-list.txt")).rows.map(r => [r.symbol, r.scheme_kind, r.category, r.category_bucket, r.bench]);
  if (process.argv.includes("--write")) writeFileSync(new URL("./fixtures/amfi-list.json", import.meta.url), "[\n" + got.map(r => "  " + JSON.stringify(r)).join(",\n") + "\n]\n");
  eq(got, JSON.parse(read("amfi-list.json")), "AMFI's file: heading, group and benchmark");
  const kinds = got.filter(r => r[1] === "Interval");
  eq([kinds.length > 0, kinds.every(r => r[2] === "Income" && r[3] === "Debt")], [true, true], "an interval fund stands under its own heading");
  eq(F.fundKindWord({ category: "Income", name: "Nippon India Interval Fund-Quarterly Interval Fund Serie-II", scheme_kind: "Interval" }), "Interval fund", "and is called one");
  eq(F.fundBenchFor("Equity Scheme - Large & Mid Cap Fund"), "NIFTY LargeMidcap 250 or BSE 250 LargeMidCap", "large & mid is not mid");
  eq([F.fundBenchFor("Equity Scheme - Mid Cap Fund"), F.fundBenchFor("Hybrid Schemes - Conservative Hybrid Fund")], ["NIFTY Midcap 150 or BSE Midcap 150", "NIFTY 50 Hybrid Composite Debt 15:85 or CRISIL Hybrid 85+15 Conservative"], "AMFI's own list");
  eq(["Index Funds - Equity Funds", "Other Scheme - Index Funds", "Other Scheme - Other  ETFs", "Other Scheme - FoF Domestic", "Equity Schemes - Thematic Fund", "Hybrid Scheme - Multi Asset Allocation", "Solution Oriented Scheme - Retirement Fund",
    "Income/Debt Oriented Schemes - Ultra Short to Short Term Fund", "Income", "", undefined].map(F.fundBenchFor).filter(Boolean), [], "no index known: none named");
}

// Until when an order counts for the same day (the server: 2027-01-02a).
{
  const at = (category, side) => F.fundCutoff({ category }, side) / 60;
  eq([at("Debt Scheme - Money Market Fund", "BUY"), at("Income/Debt Oriented Schemes - Money Market Fund", "SELL")], [15, 15], "a money market fund closes at 15:00");
  eq([at("Debt Scheme - Liquid Fund", "BUY"), at("Debt Scheme - Liquid Fund", "SELL")], [13.5, 15], "a liquid fund: 13:30 to buy, 15:00 to redeem");
  eq([at("Debt Scheme - Overnight Fund", "BUY"), at("Debt Scheme - Overnight Fund", "SELL")], [13.5, 19], "an overnight fund: 13:30 to buy, 19:00 to redeem");
  eq([at("Equity Scheme - Flexi Cap Fund", "BUY"), at(undefined, "SELL")], [15, 15], "every other fund: 15:00");
  const say = (category, side, minute, more) => F.fundOrderNote({ category }, side, { minute, shut: false, clock24: true, ...more });
  const REAL = " A real liquid or overnight fund usually gives the NAV of the day before.";
  eq(say("Debt Scheme - Money Market Fund", "BUY", 840), "Order before 15:00 IST today gets today's NAV (declared by 23:00 IST per SEBI).", "50,000 into a money market fund at 14:00");
  eq(say("Debt Scheme - Liquid Fund", "SELL", 840), "Order before 15:00 IST today gets today's NAV (declared by 23:00 IST per SEBI).", "a liquid fund redeemed at 14:00");
  eq(say("Debt Scheme - Liquid Fund", "BUY", 809), "Order before 13:30 IST today gets today's NAV (declared by 23:00 IST per SEBI)." + REAL, "a liquid buy says what a real one gets");
  eq(say("Debt Scheme - Overnight Fund", "BUY", 810), "After the 13:30 IST cut-off, this order gets the next day's NAV." + REAL, "an overnight buy at 13:30");
  eq(say("Debt Scheme - Overnight Fund", "SELL", 1140, { clock24: false }), "After the 7:00 PM IST cut-off, this order gets the next day's NAV.", "an overnight fund redeemed at 19:00, old look");
  eq(say("Equity Scheme - Flexi Cap Fund", "BUY", 600, { shut: true, clock24: false }), "Markets are shut today, so this order gets the next business day's NAV (declared by 11 PM IST per SEBI).", "a closed day");
  eq(say("Debt Scheme - Liquid Fund", "BUY", 600, { shut: true }), "Markets are shut today, so this order gets the next NAV this fund publishes (declared by 23:00 IST per SEBI).", "a liquid fund has a NAV for Sunday too");
  eq(say("Debt Scheme - Liquid Fund", "SELL", 600, { shut: true }), "Markets are shut today, so this order gets the next NAV this fund publishes (declared by 23:00 IST per SEBI).", "also when it is redeemed: the server's day is the same");
  eq(say("Debt Scheme - Money Market Fund", "SELL", 600, { shut: true }), "Markets are shut today, so this order gets the next business day's NAV (declared by 23:00 IST per SEBI).", "every other fund: the next business day");
  // Saturday 26 December 2026, 10:00, the page shows Sunday's NAV already.
  const sat = (minute, nav_date) => F.fundOrderNote({ category: "Debt Scheme - Liquid Fund", nav_date }, "BUY", { minute, shut: true, clock24: true, nowMs: Date.parse("2026-12-26T04:30:00Z") });
  eq(sat(600, "2026-12-27"), "Markets are shut today. This order gets this fund's first NAV of 26 Dec or later. The one of 27 Dec on this page can be it.", "the NAV on the page can be the one of the order");
  eq(sat(600, "2026-12-24").includes("next NAV this fund publishes"), true, "an older NAV on the page is not the one");
}

// A fund order cannot be cancelled once its NAV is out (cancel_limit_order).
{
  const now = Date.parse("2026-12-18T16:00:00Z"), out = (day, have, symbol = "MF_1") => F.orderNavIsOut({ symbol, nav_from_date: day }, { nav_date: have }, now);
  eq([out("2026-12-18", "2026-12-17"), out("2026-12-18", "2026-12-18"), out("2026-12-19", "2026-12-20"), out("2026-12-18", "2027-02-05"), out(null, "2026-12-18"), out("2026-12-18", "2026-12-18", "TCS"), F.orderNavIsOut({ symbol: "MF_1", nav_from_date: "2026-12-18" }, null, now)],
    [false, true, true, false, false, false, false], "the NAV of a waiting order is out");
}

// Versions for unclaimed or old money take nothing new: the page and the server say the same for every row.
{
  const sql = readFileSync(new URL("../supabase/migrations/2027-01-07d_no_money_into_unclaimed_versions.sql", import.meta.url), "utf8");
  const server = new RegExp(/m\.name ~\* '([^']+)'/.exec(sql)[1].replace(/\\[mM]/g, "\\b"), "i");
  const rows = JSON.parse(readFileSync(new URL("../js/data/mfFull.json", import.meta.url)));
  eq(rows.filter(r => server.test(r.name) === F.takesNewMoney(r)).map(r => r.name), [], "page and server agree on versions that take no new money");
  eq(F.takesNewMoney({ name: "BANDHAN LIQUID Fund - Unclaimed IDCW More than 3 years" }), false, "unclaimed money");
}

// The real list, on the day the app counted it.
{
  const now = Date.parse("2026-12-24T06:00:00Z");
  const rows = JSON.parse(readFileSync(new URL("../js/data/mfFull.json", import.meta.url)));
  const t0 = performance.now();
  const fams = F.fundFamilies(rows.map(r => ({ ...r, kind: "MF" })), now);
  const ms = performance.now() - t0;
  const n = fams.all.reduce((s, f) => s + f.versions.length, 0);
  const running = fams.all.flatMap(f => f.versions.map(v => v.inst));
  console.log(`${n} running rows, ${fams.all.length} funds, ${Math.round(ms)} ms`);
  eq(fams.all.length > 1800 && fams.all.length < 3000 && n > 3 * fams.all.length, true, "about a quarter as many funds as rows");
  eq(running.filter(i => F.fundGroupFor(i.category) === "Other").length, 0, "no running fund in Other");
  eq(fams.all.every(f => new Set(f.versions.map(v => v.inst.category)).size === 1), true, "one category per fund");
  for (const f of fams.all) {
    const v = F.opensOn(f, "Direct");
    if (v.growthRank === 3 && f.versions.some(x => x.plan === "Direct" && x.forNewMoney && x.growthRank === 0)) eq(f.name, "", "opens on a payout though it has growth");
  }
  eq(F.opensOn(fams.of("MF_122640")).inst.symbol, "MF_122639", "Parag Parikh Flexi Cap opens on Direct growth");
  for (const [s, g] of [["MF_150501", "MF_147290"], ["MF_149313", "MF_146061"], ["MF_119527", "MF_103174"]]) eq(F.opensOn(fams.of(s), "Regular").inst.symbol, g, `${s} in Regular`);
  const count = {};
  for (const f of fams.all) { const k = F.fundKind(f.versions[0].inst); count[k] = (count[k] || 0) + 1; }
  console.log(JSON.stringify(count));
  for (const g of F.FUND_GOALS) {
    const list = F.goalFunds(fams, g);
    eq(list.length > 0 && g.kinds.every(k => count[k] > 0), true, `goal ${g.id} has funds of each kind`);
  }
  if (process.argv.includes("--words")) {
    const w = {};
    for (const f of fams.all) { const k = F.fundKindWord(f.versions[0].inst); w[k] = (w[k] || 0) + 1; }
    console.log(w);
  }
}
// What Saathi says a real account would pay: fund trades are in none of the numbers.
{
  const src = readFileSync(new URL("../js/coach/agent.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const part = src.slice(src.indexOf("const REAL_COSTS = {"), src.indexOf("// ---- What other students traded"));
  const day = 86400000, now = Date.now(), trade = (symbol, side, qty, rupees, ago) => ({ symbol, side, qty, pricePaise: rupees * 100, ts: now - ago * day });
  const ask = (transactions) => new Function("getState", "getInstrument", "inTodaysShares", `${part}\nreturn execEstimateChargesAndTax({});`)(
    () => ({ isAuthed: true, transactions }), (s) => ({ symbol: s, kind: s === "MF_LATE" ? "EQUITY" : s.startsWith("MF_") ? "MF" : "EQUITY" }), (t) => t);
  const fund = [trade("MF_120197", "BUY", 100, 1000, 2), trade("MF_120197", "SELL", 100, 1050, 0)];
  const a = await ask(fund);
  eq([a.capital_gains_this_financial_year.booked_on_shares_held_up_to_1_year_inr, a.capital_gains_this_financial_year.estimated_tax_inr, a.charges.total_inr, a.mutual_fund_trades_left_out], [0, 0, 0, 2], "5,000 gained on a liquid fund: no tax on shares");
  const b = await ask([...fund, trade("TCS", "BUY", 10, 3000, 2), trade("TCS", "SELL", 10, 3500, 0)]);
  eq([b.capital_gains_this_financial_year.booked_on_shares_held_up_to_1_year_inr, b.capital_gains_this_financial_year.estimated_tax_inr, b.trades_counted], [5000, 1040, 2], "the same gain on a share still counts");
  eq((await ask([trade("MF_LATE", "BUY", 1, 10, 1)])).mutual_fund_trades_left_out, 1, "a fund whose name is not loaded yet is a fund too");
}

// A page left open overnight asks for the new list, at most once an hour.
{
  const asked = [], realFetch = globalThis.fetch, hadWindow = globalThis.window;
  let sha = "aaaaaaaa", made = "2026-12-28T02:40:00Z", nav = 11.2349, day = "2026-12-24", down = false;
  globalThis.window ??= { dispatchEvent() {}, addEventListener() {} };
  globalThis.fetch = async (url) => {
    asked.push(url.replace("/js/data/", ""));
    if (down) throw new Error("no net");
    return { ok: true, json: async () => (/meta/.test(url) ? { sha8: sha, generated_at: made } : [{ symbol: "MF_1", name: "A liquid fund", amc: "A house", category: "Debt Scheme - Liquid Fund", nav, nav_date: day }]) };
  };
  const L = await import("../js/data/universeLoader.js");
  const at = (s) => Date.parse(s), take = () => asked.splice(0).join(" ");
  await L.ensureMfUniverseLoaded();
  eq([take(), L.getInstrument("MF_1").price, L.getNewestNavDay()], ["mfFull.meta.json mfFull.aaaaaaaa.json", 1123.49, "2026-12-24"], "the list of the day");
  eq([await L.refreshFundList(at("2026-12-28T18:00:00Z")), take()], [false, ""], "the same day: nothing is asked");
  eq([await L.refreshFundList(at("2026-12-28T19:00:00Z")), take()], [false, "mfFull.meta.json"], "after midnight in India, no new list yet");
  eq([await L.refreshFundList(at("2026-12-28T19:50:00Z")), take()], [false, ""], "not twice within an hour");
  sha = "bbbbbbbb"; made = "2026-12-28T20:35:00Z"; nav = 11.2451; day = "2026-12-28";
  down = true;
  eq([await L.refreshFundList(at("2026-12-28T20:40:00Z")), take(), L.getInstrument("MF_1").price], [false, "mfFull.meta.json", 1123.49], "without a net the page keeps what it has");
  down = false;
  eq([await L.refreshFundList(at("2026-12-28T21:41:00Z")), take(), L.getInstrument("MF_1").price], [true, "mfFull.meta.json mfFull.bbbbbbbb.json", 1124.51], "the new NAV without a reload");
  eq([await L.refreshFundList(at("2026-12-29T10:00:00Z")), take()], [false, ""], "then quiet until the next day");
  globalThis.fetch = realFetch;
  if (!hadWindow) delete globalThis.window;
}
console.log(bad ? `${bad} FAILED, ${ok} passed` : `funds: ${ok} checks passed`);
process.exit(bad ? 1 : 0);
