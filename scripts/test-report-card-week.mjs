// The weekly card saved by the server (api/ai.js, op=report-card-week) and the
// report card page must give one student the same marks. The page's own input
// (js/pages/reportCard.js) and the server get the same student here. Also: all
// saved weeks come back, nothing is saved when a read failed, a link that was
// switched off stays dead, and old daily prices are not used for a note.
// No network: every address is answered below.
//
// Run: node scripts/test-report-card-week.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const say = console.log.bind(console);
console.log = console.warn = () => {};
const DAY = 86_400_000, HOUR = 3_600_000, SB = "https://db.test", SITE = "https://stocksaathi.co.in";
const UID = "00000000-0000-4000-8000-000000000001";
Object.assign(process.env, { SUPABASE_URL: SB, SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" });
for (const k of ["OPS_WATCH_URL", "OPS_WATCH_SECRET", "APP_CHECK_MODE"]) delete process.env[k];

// ---- A clock that can be set ------------------------------------------------------
const RealDate = Date;
const NOW = RealDate.parse("2026-12-24T12:00:00+05:30");       // a Thursday
let now = NOW;
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [now])); }
  static now() { return now; }
};

// ---- What the site's files need of a browser ----------------------------------------
const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear() }; };
const el = () => ({ textContent: "", innerHTML: "", style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, getAttribute: () => null, appendChild() {}, append() {}, querySelector: () => null, querySelectorAll: () => [] });
const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
put("localStorage", store()); put("sessionStorage", store());
put("navigator", { userAgent: "test", language: "en-IN", languages: ["en-IN"], onLine: true, maxTouchPoints: 0 });
put("window", globalThis); put("addEventListener", () => {}); put("removeEventListener", () => {}); put("dispatchEvent", () => true);
put("matchMedia", () => ({ matches: false, addEventListener() {}, addListener() {} }));
put("screen", { width: 1280, height: 800 }); put("innerWidth", 1280); put("innerHeight", 800); put("scrollY", 0);
put("location", new URL("http://127.0.0.1/report-card")); put("history", { replaceState() {}, pushState() {} });
put("document", { ...el(), documentElement: el(), body: el(), head: el(), createElement: el, visibilityState: "visible", readyState: "complete", cookie: "" });
put("setInterval", () => 0);

// ---- The database, Yahoo and our own addresses -----------------------------------------
const universe = JSON.parse(readFileSync(new URL("../js/data/universeFull.json", import.meta.url), "utf8"));
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
let db, fail = new Set(), saved = [], closesFrom, bars, historyAsked = 0;
// The database: `limit` and `offset` are kept, and never more than 1,000 rows in one answer.
const page = (rows, u) => { const at = Number(u.searchParams.get("offset") || 0), n = Math.min(1000, Number(u.searchParams.get("limit") || 1000)); return json(rows.slice(at, at + n)); };
globalThis.fetch = async (input, init = {}) => {
  const u = new URL(typeof input === "string" ? input : input.url || String(input), SITE), table = u.pathname.split("/").pop();
  if (u.pathname.includes("universeFull")) return json(u.pathname.endsWith("meta.json") ? {} : universe);
  if (u.pathname === "/api/history") { historyAsked++; return bars ? json({ ok: true, ohlc: bars }) : json({ ok: false, error: "yahoo_unreachable" }); }
  if (u.hostname === "query1.finance.yahoo.com") {
    closesFrom = new RealDate(Number(u.searchParams.get("period1")) * 1000).toISOString().slice(0, 10);
    if (fail.has("nifty")) return json({}, 500);
    const c = db.closes.filter((x) => x[0] >= closesFrom);
    return json({ chart: { result: [{ meta: {}, timestamp: c.map((x) => RealDate.parse(x[0] + "T03:45:00Z") / 1000), indicators: { quote: [{ close: c.map((x) => x[1]) }] } }] } });
  }
  if (u.origin !== SB) throw new Error("unexpected call: " + u);
  if (u.pathname === "/auth/v1/user") return json({ id: UID });
  if (fail.has(table)) return json({}, 500);
  if (table === "_report_card_signals") return json(db.signals);
  if (init.method === "POST" && table === "report_card_weeks") { saved.push(JSON.parse(init.body)); return json({}, 201); }
  if (table === "report_card_shares" && init.method) {
    // As the database does it: one row for a week, and a filter that does not fit changes nothing.
    const prefer = init.headers?.Prefer || "", q = u.searchParams, is = (k, v) => !q.get(k) || q.get(k).replace(/^(eq|is)\./, "") === String(v);
    const hit = init.method === "POST" ? !(db.share && prefer.includes("ignore-duplicates")) : !!db.share && is("token", db.share.token) && is("active", db.share.active);
    if (hit) db.share = { ...db.share, ...JSON.parse(init.body) };
    return prefer.includes("return=representation") ? json(hit ? [db.share] : [], 200) : new Response(null, { status: 204 });
  }
  if (table === "report_card_weeks") return u.searchParams.get("week_start") ? json(db.weeks.slice(-1)) : page([...db.weeks].reverse(), u);
  if (table === "report_card_shares") { const seen = json(db.share ? [{ ...db.share }] : []); db.afterLook?.(); return seen; }
  if (table === "transactions") return page([...db.transactions].reverse(), u);
  const rows = { profiles: [db?.profile], portfolios: [db?.portfolio], holdings: db?.holdings, limit_orders: db?.orders, quote_cache: db?.prices, mf_master: db?.navs, dividend_payouts: db?.dividends }[table];
  return json(rows || []);
};

const ai = (await import("../api/ai.js")).default;
const core = await import("../js/coach/reportCardCore.js");
const W = await import("../js/coach/reportCardWeek.js");
const { v4Kit } = await import("../js/pages/reportCard.js");
const { niftyCloses } = await import("../js/data/indexCloses.js");
const state = await import("../js/state.js");
const real = await import("../js/data/realCloses.js");
const { withExactFundAverages } = await import("../js/data/tradeStats.js");
const { ensureUniverseLoaded } = await import("../js/data/universe.js");
const { getHistory } = await import("../js/data/marketData.js");

const ask = (op, body) => ai(new Request(`${SITE}/api/ai?op=${op}`, { method: "POST", headers: { Origin: SITE, "Content-Type": "application/json", Authorization: "Bearer a.b.c" }, body: JSON.stringify(body) }), { waitUntil() {} });
const call = async (op, body = {}) => { const r = await ask(op, body); return { status: r.status, body: JSON.parse((await r.text()).trim()) }; };
// The page asks our own server for the Nifty closes: here that is the real api/ai.js too.
const net = globalThis.fetch;
globalThis.fetch = (input, init) => (String(input?.url || input).startsWith("/api/ai?op=history") ? ai(new Request(SITE + input, { headers: { Origin: SITE } }), { waitUntil() {} }) : net(input, init));

// ---- One student -------------------------------------------------------------------------
const iso = (ms) => new RealDate(ms).toISOString();
const T = (daysAgo, symbol, side, qty, price, flags = []) => ({ created_at: iso(NOW - daysAgo * DAY), symbol, side, qty: String(qty), price_paise: price, value_paise: qty * price, bias_flags: flags });
const week = (i) => core.istWeekStart(NOW - i * 7 * DAY);
const SIX = [T(60, "RELIANCE", "BUY", 40, 140000), T(45, "TCS", "BUY", 20, 300000), T(30, "HDFCBANK", "BUY", 30, 160000),
  T(12, "TCS", "SELL", 10, 310000), T(5, "ITC", "BUY", 50, 40000), T(2, "INFY", "BUY", 10, 150000, [{ bias: "fomo", severity: 0.6, evidence: {} }])];
function student({ transactions = SIX, ...change } = {}) {
  now = NOW; fail = new Set(); saved = []; closesFrom = null; localStorage.clear();
  const held = {};
  for (const t of transactions) {
    const h = held[t.symbol] ||= { symbol: t.symbol, qty: 0, avg_cost_paise: t.price_paise };
    h.qty += (t.side === "BUY" ? 1 : -1) * Number(t.qty);
  }
  db = {
    profile: { id: UID, created_at: iso(RealDate.parse(transactions[0].created_at) - 20 * DAY) }, portfolio: { cash_paise: 60000000, starting_cash_paise: 100000000 },
    transactions: transactions.map((t, i) => ({ id: `t${String(i).padStart(5, "0")}`, ...t })), holdings: Object.values(held).filter((h) => h.qty > 0),
    prices: [["RELIANCE", 150000], ["TCS", 305000], ["HDFCBANK", 155000], ["ITC", 41000], ["INFY", 149000]].map(([symbol, price_paise]) => ({ symbol, price_paise })),
    orders: [{ status: "pending", side: "BUY", reserved_cash: 500000 }], weeks: [], share: null,
    closes: Array.from({ length: 900 }, (_, i) => iso(NOW - (900 - i) * DAY).slice(0, 10)).filter((d) => ![0, 6].includes(new RealDate(d).getUTCDay())).map((d, i) => [d, 20000 + i * 9]),
    // Nothing of this week yet: the visit itself is written down a little later.
    signals: { w: [[week(1), 2, 0, 1, 1], [week(3), 1, 0, 0, 0]], r: [[NOW - 45 * DAY, "TCS", 0, true, false, false], [NOW - 30 * DAY, "HDFCBANK", 1, true, false, false], [NOW - 5 * DAY, "ITC", 0, false, false, false]], cv: [] },
    ...change,
  };
}

/** The page's marks for the student in `db`, from the page's own code. */
async function pageMarks() {
  const transactions = db.transactions.map((t) => ({ id: t.id, ts: RealDate.parse(t.created_at), symbol: t.symbol, side: t.side, qty: Number(t.qty), pricePaise: t.price_paise, valuePaise: t.value_paise, biasFlags: t.bias_flags }));
  const st = {
    ...state.getState(), user: { id: UID, createdAt: db.profile.created_at }, transactions,
    // As js/db/sync.js reads them.
    holdings: withExactFundAverages(Object.fromEntries(db.holdings.map((h) => [h.symbol, { qty: h.qty, avgCostPaise: h.avg_cost_paise }])), transactions),
    portfolio: { cashPaise: db.portfolio.cash_paise, startingCashPaise: db.portfolio.starting_cash_paise, reservedCashPaise: 500000 },
  };
  const input = v4Kit.buildInput(st, { universeReady: true, pricesReady: true, nifty: await niftyCloses(transactions[0].ts), activity: { weeks: db.signals.w, research: db.signals.r, curve: db.signals.cv } });
  // The page has live prices; here they are the server's own, so that only the rules can differ.
  const px = Object.fromEntries([...db.prices.map((p) => [p.symbol, p.price_paise]), ...(db.navs || []).map((m) => [m.symbol, Math.round(m.nav * 10000) / 100])]);
  for (const p of input.portfolio.positions) p.valuePaise = Math.round(st.holdings[p.symbol].qty * px[p.symbol]);
  const divs = (db.dividends || []).reduce((s, d) => s + d.value_paise, 0), pl = input.stats.realisedPaise + db.holdings.reduce((s, h) => s + Math.round((px[h.symbol] - st.holdings[h.symbol].avgCostPaise) * h.qty), 0);
  input.profit = { plPaise: pl + divs, scorePlPaise: pl + divs };
  if (input.market) input.market.userPlPaise = pl;
  return core.scoreReportCard(input);
}

let good = 0, bad = 0;
const check = async (name, fn) => { try { await fn(); good++; } catch (e) { bad++; say(`FAIL ${name}: ${String(e.message).replace(/\s+/g, " ").slice(0, 300)}`); } };
async function sameMarks() {
  const mine = await pageMarks(), r = await call("report-card-week");
  assert.equal(r.status, 200); assert.equal(r.body.state, "saved");
  assert.deepEqual(saved[0].parts, W.partsOf(mine));
  assert.equal(saved[0].score, mine.overall.score); assert.equal(saved[0].raw_grade, mine.overall.grade);
  return mine;
}
await ensureUniverseLoaded();

// ---- 1. One mark for one week -------------------------------------------------------------
await check("page and saved card agree, with nothing written down this week yet", async () => {
  student();
  const mine = await sameMarks();
  assert.equal(mine.overall.state, "graded");
  for (const k of W.PART_KEYS) assert.equal(mine.pillars[k].state, "scored", k);
  assert.equal(mine.pillars.learning.detail.showed, 3, "this week counts as opened");
});
await check("first trade more than two years ago: both have the mark against the Nifty", async () => {
  student({ transactions: [T(790, "ITC", "BUY", 10, 30000), ...SIX] });
  const mine = await sameMarks();
  assert.equal(mine.pillars.market.state, "scored");
  assert.ok(NOW - RealDate.parse(closesFrom) < 730 * DAY, "asked from " + closesFrom);
});
await check("first buy on Sunday the 1st: both start from the close before it", async () => {
  const sunday = Math.round((NOW - RealDate.parse("2026-11-01T12:00:00+05:30")) / DAY);
  student({ transactions: [T(sunday, "RELIANCE", "BUY", 40, 140000), ...SIX.slice(1)] });
  db.closes = db.closes.map(([d, c]) => [d, d < "2026-11-01" ? c : c * 1.2]);
  await sameMarks();
});
await check("a fund bought at 1.0049: no profit on the card that the page does not have", async () => {
  // The database keeps 1.00 as the average: 90,00,000.00 in it would be a profit of 44,099.99 at once.
  const buy = { ...T(5, "MF_1", "BUY", 8956114.7378, 100), value_paise: 900000000 };
  student({ transactions: [...SIX, buy], navs: [{ symbol: "MF_1", nav: 1.0049 }] });
  await sameMarks();
});
await check("dividends: in the profit, not in the comparison with the Nifty, and no card without them", async () => {
  student(); const without = await sameMarks();
  student({ dividends: [{ value_paise: 3000000 }, { value_paise: 1000000 }], portfolio: { cash_paise: 64000000, starting_cash_paise: 100000000 } });
  const mine = await sameMarks();
  assert.ok(mine.pillars.results.score > without.pillars.results.score); assert.equal(mine.pillars.market.score, without.pillars.market.score);
  student(); fail.add("dividend_payouts");
  await call("report-card-week"); assert.equal(saved.length, 0);
});
await check("2,300 trades: every one is counted", async () => {
  student({ transactions: Array.from({ length: 2300 }, (_, i) => T(300 - i * 0.12, ["RELIANCE", "TCS", "ITC"][i % 3], i % 6 < 3 ? "BUY" : "SELL", 5, 100000 + i * 20)) });
  db.holdings = [{ symbol: "ITC", qty: 5, avg_cost_paise: 100000 }];
  const mine = await sameMarks();
  assert.equal(mine.pillars.discipline.detail.trades, 2300);
});

// ---- 2. A read that failed is not saved ---------------------------------------------------
for (const table of ["transactions", "holdings", "profiles", "portfolios", "limit_orders", "quote_cache", "_report_card_signals"]) {
  await check(`${table} could not be read: nothing is saved, the old weeks still come`, async () => {
    student({ weeks: [{ week_start: week(1), score: 70, grade: "B", parts: { results: 60 }, scored_at: iso(NOW - 7 * DAY) }] });
    fail.add(table);
    const r = await call("report-card-week");
    assert.equal(r.status, 200); assert.equal(saved.length, 0); assert.equal(r.body.state, "score_failed"); assert.equal(r.body.weeks.length, 1);
  });
}
const thisWeek = (market) => ({ week_start: week(0), score: 70, grade: "B", parts: { results: 60, market }, scored_at: iso(NOW - HOUR) });
await check("no Nifty closes: a card that has a Nifty mark is not replaced by one without", async () => {
  student({ weeks: [thisWeek(55)] }); fail.add("nifty");
  const r = await call("report-card-week");
  assert.equal(saved.length, 0); assert.equal(r.body.state, "kept"); assert.equal(r.body.weeks[0].parts.market, 55);
});
await check("no Nifty closes and no card yet: page and card are both without that mark", async () => {
  student(); fail.add("nifty");
  const mine = await sameMarks();
  assert.equal(mine.pillars.market.state, "pending"); assert.equal(saved[0].parts.market, null);
});

// ---- 3. All weeks --------------------------------------------------------------------------
const past = (n) => Array.from({ length: n }, (_, i) => ({ week_start: week(n - i), score: i === 2 ? 91 : 60 + (i % 9), grade: i === 2 ? "A+" : "B", parts: { results: 50 + (i % 9) }, scored_at: iso(NOW - (n - i) * 7 * DAY) }));
for (const n of [15, 40, 1100]) {
  await check(`${n} saved weeks: all come back, oldest first, and the best one is found`, async () => {
    student({ weeks: past(n) });
    const { body } = await call("report-card-week");
    assert.equal(body.weeks.length, n + 1);
    assert.deepEqual(body.weeks.map((w) => w.week), body.weeks.map((w) => w.week).sort());
    assert.equal(W.road(70, "B", body.weeks).find((r) => r.grade === "A+").since, week(n - 2));
    const all = W.allWeeks(body.weeks, { score: 70, grade: "B", parts: { results: 1 } }, week(0));
    assert.equal(all.length, n + 1, "this week stands there once"); assert.equal(all.at(-1).score, 70); assert.equal(all.at(-1).now, true);
    assert.equal(Math.max(...all.map((w) => w.score)), 91);
  });
}

// ---- 4. A link that was switched off --------------------------------------------------------
await check("sharing again after switching the link off makes a new link", async () => {
  student({ weeks: [{ ...thisWeek(50), platings: {} }] });
  const a = await call("report-card-share", { action: "on" }), again = await call("report-card-share", { action: "on" });
  assert.equal(a.status, 200); assert.equal(again.body.token, a.body.token, "while it is on it stays the same");
  await call("report-card-share", { action: "off" });
  const b = await call("report-card-share", { action: "on" });
  assert.equal(b.status, 200); assert.notEqual(b.body.token, a.body.token);
});

await check("two taps at once: both get the same link, and it works", async () => {
  for (const before of [null, { token: "aaaaaaaaaaaa", active: false }]) {
    student({ weeks: [{ ...thisWeek(50), platings: {} }], share: before });
    const [a, b] = await Promise.all([call("report-card-share", { action: "on" }), call("report-card-share", { action: "on" })]);
    assert.equal(a.status, 200); assert.equal(b.status, 200);
    assert.equal(a.body.token, b.body.token); assert.equal(db.share.token, a.body.token); assert.equal(db.share.active, true);
    assert.notEqual(a.body.token, "aaaaaaaaaaaa");
  }
});
await check("switched off while a second tab asks for the link: the old link does not come back", async () => {
  student({ weeks: [{ ...thisWeek(50), platings: {} }], share: { token: "aaaaaaaaaaaa", active: true } });
  db.afterLook = () => { db.share.active = false; db.afterLook = null; };
  const r = await call("report-card-share", { action: "on" });
  assert.equal(r.status, 200); assert.notEqual(r.body.token, "aaaaaaaaaaaa"); assert.equal(db.share.token, r.body.token);
});
await check("a link kept in the tab is not used for another student, another week or too long", () => {
  const s = { uid: "a", wk: week(0), url: "u", at: NOW };
  assert.equal(W.keptLink(s, "a", week(0), 600_000, NOW + 599_000), s); assert.equal(W.keptLink(s, "a", week(0), 600_000, NOW + 600_000), null);
  assert.equal(W.keptLink(s, "b", week(0)), null); assert.equal(W.keptLink(s, "a", week(1)), null); assert.equal(W.keptLink(s, null, week(0)), null); assert.equal(W.keptLink(null, "a", week(0)), null);
});

// ---- 5. Old daily prices ---------------------------------------------------------------------
const at = (s) => RealDate.parse(s + ":00+05:30");
const barsTo = (day) => Array.from({ length: 30 }, (_, i) => ({ t: at(day + "T09:15") - (29 - i) * DAY, o: 100, h: 100, l: 100, c: 10000 + i, v: 5 }));
await check("daily prices are dropped once a newer trading day has closed", async () => {
  now = at("2026-12-22T11:00"); bars = barsTo("2026-12-22");
  await real.primeRealCloses("ITC");
  assert.ok(real.realBars("ITC"), "fresh");
  now = at("2026-12-22T15:29"); assert.ok(real.realBars("ITC"), "the same day before the close");
  now = at("2026-12-22T15:30"); assert.equal(real.realBars("ITC"), null); assert.deepEqual(real.realCloses("ITC"), []); assert.equal(real.real52w("ITC"), null);
  now = at("2026-12-22T17:00"); bars = null; await real.primeRealCloses("ITC");
  assert.equal(real.realBars("ITC"), null, "a failed refresh does not bring them back");
});
await check("a holiday and a weekend are no newer trading day", async () => {
  now = at("2026-12-24T17:00"); bars = barsTo("2026-12-24"); await real.primeRealCloses("INFY");
  now = at("2026-12-28T15:29"); assert.ok(real.realBars("INFY"), "Christmas, then a weekend");
  now = at("2026-12-28T15:30"); assert.equal(real.realBars("INFY"), null);
});
await check("right after the close the chart's copy from before it is not taken", async () => {
  now = at("2026-12-22T15:25"); bars = barsTo("2026-12-22"); await getHistory("TCS", "1y", "1d");
  now = at("2026-12-22T15:32"); historyAsked = 0; await real.primeRealCloses("TCS");
  assert.equal(historyAsked, 1);
});

await check("prices asked for before the close do not count as newer than it", async () => {
  now = at("2026-12-22T15:29"); bars = barsTo("2026-12-22");
  const asking = real.primeRealCloses("HDFCBANK");
  now = at("2026-12-22T15:31"); await asking;
  assert.equal(real.realBars("HDFCBANK"), null);
});
await check("a page left open overnight loads the prices again at the next touch of the trade box", async () => {
  let painted = 0;
  now = at("2026-12-21T11:00"); bars = barsTo("2026-12-21");
  const touch = real.primeOnTouch("RELIANCE", () => { painted++; });
  await touch(); assert.ok(real.realBars("RELIANCE")); assert.equal(painted, 1);
  historyAsked = 0; await touch(); assert.equal(historyAsked, 0); assert.equal(painted, 1, "no second draw while they are good");
  now = at("2026-12-22T10:00"); assert.equal(real.realBars("RELIANCE"), null);
  bars = barsTo("2026-12-22"); await touch(); assert.ok(real.realBars("RELIANCE")); assert.equal(painted, 2);
});

say(`${good} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
