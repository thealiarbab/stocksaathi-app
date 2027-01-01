// Why the whole market moved (js/coach/marketDay.js): the right session, its own
// reports, and no cause made up. Run: node scripts/test-market-day.mjs
globalThis.navigator ||= { userAgent: "" };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const { describeDay, describeWeek, breadth, storiesOf, SUBJECTS } = await import("../js/coach/marketDay.js");
import { readFileSync } from "node:fs";

let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  got ${JSON.stringify(got)?.slice(0, 300)}`}`); if (!ok) bad++; };
const T = (s) => Date.parse(`${s}+05:30`);
const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30"];
const line = (name, closes) => ({ name, list: closes.map((c, i) => ({ day: days[i], t: T(`${days[i]}T15:30:00`), o: c * 100, h: c * 101, l: c * 99, c: c * 100, v: 1 })) });
const flat = [25000, 25050, 25000, 25060, 25010, 25060, 25000, 25050, 24800, 25230, 25274.85, 25033.1];
const nifty = line("Nifty 50", flat), it = line("IT", flat.map((x, i) => (i === 11 ? 25400 : x)));
const story = (h, at, b = "") => ({ h, s: "", src: "Mint", u: "https://x.in/" + h, ts: T(at), ...(b ? { b } : {}) });
const topic = {
  items: [story("Markets rise 700 points", "2026-12-30T10:01:00"), story("Why is the market crashing today?", "2026-12-30T14:39:00", "Bond yields rose. " + "word ".repeat(100)),
    story("Sensex settles lower", "2026-12-29T12:05:00"), story("Closing bell of the 29th", "2026-12-29T21:18:00")],
  world: [{ name: "Brent crude oil", level: 86.01, change_pct: -3.76, unit: "US dollars a barrel", ts: T("2026-12-30T14:00:00") }],
};
const flows = { days: [{ date: "Tue, 29 Dec 2026", foreign_net_cr: 4731.02 }, { date: "Thu, 24 Dec 2026", foreign_net_cr: -1855.15 }] };
const now = T("2026-12-30T15:10:00");
const base = { main: [nifty], sectors: [it, line("Metal", flat)], flows, topic, now };

const a = describeDay({ ...base, open: true });
check("today's session", a.ok && a.session_date === "2026-12-30", a.session_date);
check("the fall against the close before", a.indices[0].change_pct === -0.96 && a.indices[0].level === "25,033.10", a.indices);
check("an open market is said to be open", /still change/.test(a.state) && "now" in a.nifty_that_day, a.state);
check("the story with an article comes first", a.reports_of_that_session[0].headline.startsWith("Why is the market crashing") && /Bond yields/.test(a.reports_of_that_session[0].article_says), a.reports_of_that_session);
check("a story from before the last close is not of this session", !a.reports_of_that_session.some((r) => r.headline === "Sensex settles lower"), a.reports_of_that_session);
check("sectors, the worst first", a.sectors_worst_first[0].name === "Metal" && a.sectors_worst_first[1].change_pct > 0, a.sectors_worst_first);
check("yesterday's institutions are not today's", !a.institutions_that_day_crore && a.institutions_latest.date === "Tue, 29 Dec 2026", a.institutions_latest);
const b = describeDay({ ...base, when: "Thursday" });
check("a day by its name", b.session_date === "2026-12-24" && b.institutions_that_day_crore.foreign_net_cr === -1855.15, b.session_date);
check("world prices of now are not of that day", !b.world_now, b.world_now);
check("no report: it says so and gives no list of causes", !b.reports_of_that_session && /No report about this session/.test(b.how_to_answer), b.how_to_answer);
check("no index, no answer", describeDay({ main: [] }).ok === false);
check("an ordinary day is called ordinary", /ordinary/i.test(describeDay({ ...base, when: "2026-12-29" }).how_unusual), describeDay({ ...base, when: "2026-12-29" }).how_unusual);

const w = describeWeek({ ...base, open: true });
check("the week against the close before it", w.ok && w.whole_week[0].change_pct === 0.94 && /24 Dec/.test(w.compared_with_the_close_of) && w.sessions_counted === 3, [w.whole_week?.[0], w.compared_with_the_close_of, w.sessions_counted]);
check("every day with its own reports", w.days.length === 3 && w.days[1].reports.some((r) => r.headline === "Sensex settles lower") && !w.days[0].reports.length && /not over/.test(w.state), w.days?.map((d) => d.reports.length));
const lw = describeWeek({ ...base, last: true });
check("last week", /21 Dec/.test(lw.week) && /24 Dec/.test(lw.week) && /finished/.test(lw.state), lw.week);
check("just after the close a report may have the final level", /final closing level/.test(describeDay({ ...base, now: T("2026-12-30T15:50:00") }).how_to_answer) && !/final closing level/.test(describeDay({ ...base, now: T("2026-12-30T19:00:00") }).how_to_answer) && !/final closing level/.test(a.how_to_answer));

const syms = Array.from({ length: 50 }, (_, i) => `S${i}`);
const quotes = Object.fromEntries(syms.map((s, i) => [s, { pricePaise: 10000 + (i - 30) * 10, prevClosePaise: 10000, source: "live" }]));
const br = breadth(syms, quotes);
check("fell and rose are counted", br.fell === 30 && br.rose === 19 && br.fell_most[0].symbol === "S0" && br.rose_most[0].symbol === "S49", br);
check("too few prices: no count", breadth(syms, { S1: quotes.S1 }) === null);
const dated = Object.fromEntries(Object.entries(quotes).map(([s, q]) => [s, { ...q, ts: T("2026-12-30T11:00:00") }]));
check("companies of another day than the index are not counted", breadth(syms, dated, undefined, "2026-12-29") === null && breadth(syms, dated, undefined, "2026-12-30").fell === 30);
const shut = describeDay({ ...base, when: "friday" });
check("a weekday that was a holiday", shut.session_date === "2026-12-24" && /was a holiday/.test(shut.day_they_asked_for) && /^Start with day_they_asked_for/.test(shut.how_to_answer), shut.day_they_asked_for);
check("stories of a session: same day before the evening before", storiesOf(topic.items, "2026-12-30", "2026-12-29").at(-1).h === "Closing bell of the 29th");

const py = readFileSync(new URL("../handlers/_news_topics.py", import.meta.url), "utf8");
const keys = [...py.matchAll(/^ {4}"([a-z_]+)": \(\[/gm)].map((m) => m[1]);
check("every subject exists on the server", Object.keys(SUBJECTS).every((k) => keys.includes(k)) && keys.includes("market"), keys);
// Prices of today in rankings and movers, before NSE's evening file (js/coach/agent.js).
const agent = readFileSync(new URL("../js/coach/agent.js", import.meta.url), "utf8").replace(/\r/g, "");
const cut = (from, to) => agent.slice(agent.indexOf(from), agent.indexOf(to));
const today = "2026-12-30", stocks = Array.from({ length: 100 }, (_, i) => ({ symbol: `S${i}`, name: `Co ${i}`, idx: 1, kind: "EQ" }));
const lookups = (quotes, open = false) => new Function("getQuoteBatch", "marketStatus", "getAllInstruments", "istDay", "splitToday", "onSplitDay", "Date",
  `${cut("async function pricesNow", "async function execMarketMovers")}; return { pricesNow, moversNow };`)(async () => quotes, () => ({ open }), () => stocks,
  (ms) => new Date(ms + 19800000).toISOString().slice(0, 10), () => false, async (d) => d, { now: () => T(`${today}T16:00:00`) });
const priced = (day, source = "live") => Object.fromEntries(stocks.map((s, i) => [s.symbol, { pricePaise: 10000 + (i - 60) * 10, prevClosePaise: 10000, changePct: (i - 60) / 1000, ts: T(`${day}T15:29:00`), source }]));
const up = await lookups(priced(today)).moversNow("gainers", 5, "2026-12-29");
check("today's gainers, the largest move first", up.results.length === 5 && up.results[0].symbol === "S99" && up.results[0].change_pct === 3.9 && up.session === today, up);
check("today's losers", (await lookups(priced(today)).moversNow("losers", 3, "2026-12-29")).results[0].symbol === "S0");
check("prices of the day before are not today's movers", (await lookups(priced("2026-12-29")).moversNow("gainers", 5, "2026-12-29")) === null);
check("made-up prices never make a list", (await lookups(priced(today, "synthetic")).moversNow("gainers", 5, "2026-12-29")) === null);
check("a ranking by volume waits for the file", (await lookups(priced(today)).moversNow("volume", 5, "2026-12-29")) === null);
const row = { results: [{ symbol: "S99", price_inr: 90, change_pct: -1, pe: 12 }, { symbol: "NOPE", price_inr: 5, change_pct: 1 }] };
const fresh = await lookups(priced(today)).pricesNow(row);
check("a comparison has the price every page shows", fresh.results[0].price_inr === 103.9 && fresh.results[0].change_pct === 3.9 && fresh.results[0].pe === 12 && fresh.results[1].price_inr === 5, fresh.results);
check("no live price: the stored rows stay", (await lookups({}).pricesNow(row)) === row);

if (bad) { console.log(`${bad} FAILED`); process.exit(1); }
console.log("market day: ok");
