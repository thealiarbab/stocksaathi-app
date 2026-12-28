#!/usr/bin/env node
/**
 * "Top gainers today" ranks by today's prices of all shares the server has one
 * for, and says "last session" when it has not. The case: at 11:00 a share is
 * up 15% and was flat yesterday.
 *
 * The real handler (api/ai.js) and the real search, with a made-up database.
 * No network. Usage: node scripts/test-day-moves.mjs   (exit 1 on a fault)
 */
import assert from "node:assert/strict";

Object.assign(process.env, { SUPABASE_URL: "https://db.invalid", SUPABASE_SERVICE_ROLE_KEY: "service-test" });
const RealDate = Date;
let clock = RealDate.parse("2026-12-28T11:00:00+05:30");   // a Monday
globalThis.Date = class extends RealDate { constructor(...a) { a.length ? super(...a) : super(clock); } static now() { return clock; } };
globalThis.window ||= { dispatchEvent: () => true, addEventListener: () => {} };

const all = Array.from({ length: 1500 }, (_, i) => ({ symbol: `S${String(i).padStart(4, "0")}`, name: `Firm ${i} Limited`, kind: "EQUITY", sector: "Metals", idx: 4, listed: true }));
const COLS = ["s", "p", "d", "mc"];
const lastNight = all.map((x, i) => [x.symbol, 100, i === 7 ? 9 : i === 8 ? -9 : i === 9 ? 0 : 0.5, 20000]);
const today = Date.now() - 5 * 60_000, friday = Date.parse("2026-12-25T15:29:00+05:30");
// S0009 was flat and is up 15% today; S0007 was up 9% and is down 1%; S0008 has no price of today.
let cache = all.map((x, i) => ({ symbol: x.symbol, price_paise: i === 9 ? 11500 : i === 7 ? 9900 : 10100, prev_close_paise: 10000, ts_ms: i === 8 ? friday : today }));
let asked = [], broken = false;
globalThis.fetch = async (u) => {
  const url = new URL(String(u?.url || u), "https://stocksaathi.co.in");
  asked.push(url.pathname);
  if (url.pathname.endsWith("/quote_cache")) {
    if (broken) return new Response("{}", { status: 500 });
    const since = Number(url.searchParams.get("ts_ms").replace("gte.", "")), from = Number(url.searchParams.get("offset"));
    return new Response(JSON.stringify(cache.filter((r) => r.ts_ms >= since).slice(from, from + 1000)));
  }
  if (url.searchParams.get("op") === "search-snapshot") return new Response(JSON.stringify({ asOf: "2026-12-24", cols: COLS, rows: lastNight }));
  if (url.searchParams.get("op") === "day-moves") return answer();
  return new Response("{}", { status: 404 });
};
const ai = (await import("../api/ai.js")).default;
const answer = () => ai(new Request("https://stocksaathi.co.in/api/ai?op=day-moves"), { waitUntil() {} });

// ---- the server: every share with a price of today, over more than one page of 1,000
const r = await answer();
assert.equal(r.status, 200);
assert.match(r.headers.get("CDN-Cache-Control"), /s-maxage=60/);
const body = await r.json();
assert.equal(body.day, "2026-12-28");
assert.equal(body.rows.length, 1499);
assert.deepEqual(body.rows.find((x) => x[0] === "S0009"), ["S0009", 11500, 10000]);
assert.ok(!body.rows.some((x) => x[0] === "S0008"), "a price of Friday is not a price of today");
broken = true;
assert.equal((await answer()).status, 502);
broken = false;

// ---- the search box, before and after today's prices have come
const { search, loadSearchSnapshot } = await import("../js/features/stockSearch.js");
await loadSearchSnapshot();
const list = (q, live = {}) => { const x = search(q, all, { changeOf: (s) => live[s] ?? null }); return { first: x.results[0]?.symbol, has: (s) => x.results.some((y) => y.symbol === s), label: x.sortLabel }; };
let g = list("top gainers today", { S0100: 3 });
assert.deepEqual([g.first, g.label], ["S0007", "Up the most, last session"]);   // one day for all, and said
const { dayMovesVersion, dayRule, loadDayMoves, ofDay, onDayMoves, takeDayMoves } = await import("../js/data/dayMoves.js");
let told = 0;
onDayMoves(() => told++);
await loadDayMoves();
assert.deepEqual([told, dayMovesVersion()], [1, 1]);
g = list("top gainers today");
assert.deepEqual([g.first, g.label], ["S0009", "Up the most today"]);
assert.ok(!g.has("S0008"), "a share without a price of today is not ranked for today");
g = list("top losers today");
assert.deepEqual([g.first, g.label], ["S0007", "Down the most today"]);
assert.equal(list("top gainers today", { S0100: 16 }).first, "S0100");             // the row's own live price counts first
assert.deepEqual(dayRule("2026-12-24").quote("S0009").p, 115);

// ---- asked again after two minutes, not at every tap
const n = asked.length;
await loadDayMoves(); assert.equal(asked.length, n);
clock += 121_000;
await loadDayMoves(); assert.ok(asked.length > n);

// ---- a page left open: on Tuesday at 11:00 Monday's prices are no prices of today
clock = RealDate.parse("2026-12-29T11:00:00+05:30");
{
  const old = dayRule("2026-12-24");
  assert.equal(old.word, "last session");
  assert.equal(old.of("S0009", null, 0), old.quote("S0009").d);
  assert.equal(old.of("S0009", -4, 0), old.quote("S0009").d);                          // one day for all
  assert.equal(old.day, "2026-12-28");
}
// ---- closed: the last session; the next morning nothing of a new day yet
clock = RealDate.parse("2026-12-28T17:00:00+05:30");
assert.equal(dayRule("2026-12-24").word, "last session");
assert.ok(dayRule("2026-12-24").of("S0009", null, 0) > 14.9, "today's prices, until tonight's file is here");
assert.equal(dayRule("2026-12-28").of("S0009", null, 14.8), 14.8);                   // tonight's file is the official close
takeDayMoves({ day: "2026-12-29", rows: [] });
assert.ok(dayRule("2026-12-24").of("S0009", null, 0) > 14.9);
// ---- too few prices of today: the first minutes
takeDayMoves({ day: "2026-12-29", rows: [["S0001", 200, 100]] });
assert.equal(dayRule("2026-12-28", true).of("S0001", 5, 0.5), 0.5);
assert.equal(dayRule("2026-12-28", true).of("S0001", 5, null), null);
// ---- a split day: yesterday's close is brought to today's share size
takeDayMoves({ day: "2026-12-23", rows: [["BOSCHLTD", 180000, 3600000], ...Array.from({ length: 200 }, (_, i) => [`X${i}`, 100, 100])] });
assert.ok(Math.abs(dayRule("2026-12-22").of("BOSCHLTD", null, null)) < 0.01);
assert.deepEqual([ofDay("Top gainers", "today"), ofDay("Top gainers", "last session")], ["Top gainers today", "Top gainers, last session"]);
console.log("Top gainers and losers: ranked by today's prices, or called the last session.");
process.exit(0);
