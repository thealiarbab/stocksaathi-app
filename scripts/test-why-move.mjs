// =============================================================================
// scripts/test-why-move.mjs: "why did it move" and the news behind it.
//
// Until 26 December 2026 Saathi suggested "Why did X rise 8%?" and then said it
// could see no reason: 26 of 26 real movers of 23 and 24 December, because the
// only news it had was the day's general headlines. This keeps the parts that
// decide an answer: which stories are about the company, which belong to the
// session asked about, which session is meant, and what the model is told when
// there is no story.
//
// Run:  node scripts/test-why-move.mjs      (no network, no browser)
// CI:   .github/workflows/perf-syntax.yml
// =============================================================================
import assert from "node:assert/strict";

// The little of a browser that the site's modules touch while they load.
const nothing = () => {};
const shelf = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: () => null, length: 0 }; };
Object.assign(globalThis, {
  window: globalThis, localStorage: shelf(), sessionStorage: shelf(), location: new URL("https://example.test/chat"),
  addEventListener: nothing, removeEventListener: nothing, dispatchEvent: nothing, requestIdleCallback: nothing,
  matchMedia: () => ({ matches: false, addEventListener: nothing }), screen: { width: 390, height: 844 }, innerWidth: 390, innerHeight: 844,
  document: { addEventListener: nothing, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: { dataset: {}, classList: { contains: () => false } }, body: { classList: { contains: () => false } }, cookie: "", visibilityState: "visible" },
  fetch: async () => { throw new Error("no network in this test"); },
});
// Node 20 (GitHub) has no navigator, newer Node has a read-only one.
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "test", language: "en-IN", languages: ["en-IN"], onLine: true, maxTouchPoints: 0 }, configurable: true, writable: true });
const { keepAbout, newsForSession, latestSession, reportedMove, MOVE_RE } = await import("../js/data/companyNews.js");
const { pickSession, describeMove, closedNote } = await import("../js/coach/whyMove.js");
const { askedPrefixes } = await import("../js/coach/turnSystem.js");
const { companyNamed } = await import("../js/features/stockSearch.js");

let n = 0;
const ok = (name, got, want = true) => { assert.deepEqual(got, want, name); n++; };
const at = (s) => Date.parse(`${s}:00+05:30`);
const DAY = 86_400_000;

// ---- Which stories are about the company
const rows = [
  { symbol: "SWIGGY", name: "Swiggy Limited", kind: "EQUITY" }, { symbol: "ETERNAL", name: "Eternal Limited", kind: "EQUITY" },
  { symbol: "PRISMOYO", name: "Prism Hotels Limited", kind: "EQUITY" }, { symbol: "CGCL", name: "Capri Global Capital Limited", kind: "EQUITY" },
  { symbol: "INFY", name: "Infosys Limited", kind: "EQUITY" }, { symbol: "HDFCBANK", name: "HDFC Bank Limited", kind: "EQUITY" },
  { symbol: "MODTHREAD", name: "Modern Threads (India) Limited", kind: "EQUITY" }, { symbol: "RELIANCE", name: "Reliance Industries Limited", kind: "EQUITY" },
];
const story = (headline, ts, summary = "") => ({ headline, summary, source: "Mint", url: "", ts: at(ts) });
const stories = [
  story("Swiggy shares jump 8% after brokerage raises target", "2026-12-23T11:00"),
  story("Stock market live: Sensex rises 300 points", "2026-12-23T12:00", "Swiggy and Infosys were among the gainers."),
  story("Infosys shares slip as rupee firms", "2026-12-23T12:30"),
];
const kept = await keepAbout("SWIGGY", stories, rows);
ok("another company's story is dropped", kept.map((x) => x.headline).includes("Infosys shares slip as rupee firms"), false);
ok("named in the headline or only in the text", kept.map((x) => x.inHeadline), [true, false]);
ok("a brand the stock list does not know", (await keepAbout("PRISMOYO", [story("OYO shares surge 12% on debut week", "2026-12-23T11:00")], rows, "OYO")).length, 1);
ok("nothing about it: nothing kept", (await keepAbout("CGCL", stories, rows)).length, 0);

// ---- Which stories belong to the session
const day = "2026-12-23", prev = "2026-12-22";
const timed = ["2026-12-22T14:00", "2026-12-22T18:00", "2026-12-23T10:00", "2026-12-24T09:00", "2026-12-26T09:00"].map((t) => ({ ...story(t, t), inHeadline: true }));
ok("from the close before to the day after", newsForSession(timed, day, prev).map((x) => x.headline).sort(), ["2026-12-22T18:00", "2026-12-23T10:00", "2026-12-24T09:00"]);
ok("the story about the move comes first", newsForSession(kept, day, prev)[0].headline, stories[0].headline);
// Until 2 January 2027 the whole next trading day counted too: an arrest of Thursday explained Wednesday's move.
const wed = [story("X board approves buyback", "2026-12-23T11:00"), story("Why X shares fell", "2026-12-24T09:14"), story("X shares crash 9% as promoter is arrested", "2026-12-24T11:00")];
ok("the next session's own news explains nothing of the day before", newsForSession(wed, day, prev).map((x) => x.headline).sort(), ["Why X shares fell", "X board approves buyback"]);
ok("before a holiday: until the second midnight, as before", newsForSession([story("a", "2026-12-25T20:00"), story("b", "2026-12-26T09:00")], "2026-12-24", "2026-12-23").map((x) => x.headline), ["a"]);
ok("a price story is recognised", [MOVE_RE.test("Yes Bank shares rally on SMBC report"), MOVE_RE.test("Yes Bank opens a branch in Kochi")], [true, false]);

// ---- The session on screen
ok("before 9:15 it is still the day before", latestSession(at("2026-12-23T09:00")), "2026-12-22");
ok("from 9:15 it is today", latestSession(at("2026-12-23T09:20")), "2026-12-23");
ok("Sunday after the Christmas holiday: Thursday", latestSession(at("2026-12-27T12:00")), "2026-12-24");

// ---- Which session a question means
const days = ["2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"], moves = [0.4, -1, 2.1, 0.3, 7.95, -0.6];
const pick = (when, pct = null) => days[pickSession(days, moves, when, pct, "2026-12-26")];
ok("no day given: the latest", pick(""), "2026-12-24");
ok("a date", pick("2026-12-22"), "2026-12-22");
ok("a holiday: the session before it", pick("2026-12-25"), "2026-12-24");
ok("a weekday", pick("wednesday"), "2026-12-23");
ok("23 Dec", pick("23 Dec"), "2026-12-23");
const from = (when, today, list = days) => list[pickSession(list, list.map(() => 0), when, null, today)];
ok("a year in words", pickSession(days, moves, "1 January 2026", null, "2027-01-01"), -1);
ok("... with a month first", pickSession(["2026-01-14", "2027-01-15"], [0, 0], "January 15, 2026", null, "2027-01-20"), 0);
ok("no year: the last one there was", from("31 Dec", "2027-01-01", ["2026-12-30", "2026-12-31", "2027-01-01"]), "2026-12-31");
const xmas = ["2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30"];
ok("Friday was Christmas: the session before, not today", from("Friday", "2026-12-30", xmas), "2026-12-24");
ok("today on a Saturday: the weekend is said", /Saturday,? 2 Jan 2027 was a weekend/.test(closedNote("today", "2027-01-02", xmas)), true);
ok("... and it is said", [/Friday,? 25 Dec 2026 was a holiday/.test(closedNote("friday", "2026-12-30", xmas)), closedNote("tuesday", "2026-12-30", xmas)], [true, ""]);
ok("day before yesterday, 2 days ago", [from("day before yesterday", "2026-12-30", xmas), from("2 days ago", "2026-12-30", xmas)], ["2026-12-28", "2026-12-28"]);
ok("prices that lag a day are no holiday", closedNote("yesterday", "2026-12-30", xmas.slice(0, -2)), "");
ok("Friday asked on a Friday morning", from("friday", "2026-12-18", ["2026-12-10", "2026-12-11", "2026-12-17"]), "2026-12-11");
ok("only the size of the move", pick("", 7.9), "2026-12-23");

// ---- What the model is given
const bars = (closes, from = "2026-09-01", v = 1000) => {
  const out = []; let t = at(`${from}T09:15`);
  for (const c of closes) {
    while ([0, 6].includes(new Date(t).getUTCDay())) t += DAY;
    out.push({ t, o: c, h: c, l: c, c, v }); t += DAY;
  }
  return out;
};
const calm = Array.from({ length: 70 }, (_, i) => 10_000 + (i % 2) * 50);
const last = (list) => new Date(list.at(-1).t + 5.5 * 3_600_000).toISOString().slice(0, 10);
const jump = bars([...calm, 11_000]), now = jump.at(-1).t + 12 * 3_600_000;
const report = [{ headline: "Swiggy shares jump 9% after results", summary: "", source: "Mint", url: "", ts: jump.at(-1).t + 3_600_000, inHeadline: true }];
const base = { sym: "SWIGGY", name: "Swiggy Limited", bars: jump, now };

const withNews = describeMove({ ...base, news: report });
ok("a report: it is handed over", withNews.news_around_that_session.length, 1);
ok("... and the reply opens with the reason", /REASON/.test(withNews.how_to_answer));
ok("the move and the price are exact", [withNews.close, withNews.change_pct], ["\u20b9110.00", 9.45]);
ok("how unusual it is", /biggest one-day rise/.test(withNews.how_unusual));

const none = describeMove({ ...base, news: [] });
ok("no report: said in one clause", [none.news_around_that_session, /No report about this company was found/.test(none.how_to_answer)], [undefined, true]);
const failed = describeMove({ ...base, news: null });
ok("news not loaded is not the same as no news", /could not be loaded/.test(failed.how_to_answer) && !/No report/.test(failed.how_to_answer));
for (const r of [withNews, none, failed]) ok("a guess is never allowed, nor the News page", /Never present a guess as the cause/.test(r.how_to_answer) && /do not send the student to the News page/.test(r.how_to_answer));

// A fall that is the dividend: 50 rupees of 1,000.
const fell = bars([...calm.map((c) => c * 10), 95_100]);
const paid = describeMove({ ...base, bars: fell, now: fell.at(-1).t + 12 * 3_600_000, news: [], dividends: [{ t: fell.at(-1).t, amount: 50 }] });
ok("the dividend comes first", /^The dividend comes first/.test(paid.how_to_answer) && /30 days later/.test(paid.dividend_that_day));
ok("... and no biggest fall is named", [paid.change_without_the_dividend_pct, paid.how_unusual], [-0.4, "an ordinary day's move for this share, with the dividend left out"]);
ok("without a dividend nothing is said of one", /dividend/i.test(none.how_to_answer), false);

const nifty = { name: "Nifty 50", bars: bars([...calm.map(() => 2_500_000), 2_550_000]) };
ok("the market in the same session", describeMove({ ...base, news: [], nifty }).market_same_session, { index: "Nifty 50", change_pct: 2 });
// The same line of business: BSE fell 6.3% on 30 Dec 2026, no report said why, and Angel One, CDSL and MCX had fallen too.
const near = (day) => ({ industry: "Stock Exchanges & Ratings", rows: [["MCX", -1.53], ["CDSL", -2.61], ["CRISIL", 0.4]].map(([name, change_pct]) => ({ name, change_pct, day })) });
const day0 = describeMove({ ...base, news: [] }).session_date;
const beside = describeMove({ ...base, news: [], peers: near(day0) });
ok("companies of the same business, the largest fall first", [beside.same_business_that_session.fell, beside.same_business_that_session.rose, beside.same_business_that_session.companies[0].name], [2, 1, "CDSL"]);
ok("... and the reply is told to use them", /line of business/.test(beside.how_to_answer));
ok("prices of another day are not beside it", !describeMove({ ...base, news: [], peers: near("2020-01-01") }).same_business_that_session);
ok("a daily limit is explained", /usual daily limit/.test(describeMove({ ...base, bars: bars([...calm.slice(0, 69), 10_000, 12_000]), news: [] }).price_limit));
ok("a split that day is a paper change", /Each share became 5 shares/.test(describeMove({ ...base, news: [], splits: [[last(jump), 5]] }).share_split_or_bonus_that_day));
ok("a dividend that day", /\u20b912\.50 a share/.test(describeMove({ ...base, news: [], dividends: [{ t: jump.at(-1).t, amount: 12.5 }] }).dividend_that_day));

const fresh = bars([50_380], last(jump));
const debut = describeMove({ sym: "CARLINDIA", name: "Carlsberg India Limited", bars: fresh, quote: { pricePaise: 50_380, prevClosePaise: 45_000, ts: fresh[0].t }, news: [], now });
ok("a first trading day", [debut.first_trading_day, /issue price/.test(debut.note_on_change), debut.change_pct], [true, true, 11.96]);

// ---- "Why did it move" is only suggested with a report
globalThis.fetch = async (url) => {
  if (!/\/api\/news\?sym=/.test(String(url))) throw new Error("no network in this test");
  const sym = decodeURIComponent(/sym=([^&]+)/.exec(String(url))?.[1] || "");
  const items = sym === "INFY" ? [{ h: "Infosys shares slip 4% after weak guidance", s: "", src: "Mint", u: "https://example.com", ts: at("2026-12-23T11:00") }] : [];
  return { ok: true, status: 200, json: async () => ({ ok: true, sym, brand: "", items }) };
};
ok("the first of the movers with a report", await reportedMove(["TCS", "INFY", "RELIANCE"], "2026-12-23"), "INFY");
ok("no report: no suggestion", await reportedMove(["TCS", "RELIANCE"], "2026-12-23"), null);
ok("a report about another day does not count", await reportedMove(["INFY"], "2026-12-17"), null);

// ---- Names people type after a command
const named = (t) => companyNamed(t, rows);
ok("a typo", named("relaince").sym, "RELIANCE");
ok("half a name", named("mod thread").sym, "MODTHREAD");
ok("a brand", named("zomato").sym, "ETERNAL");
ok("a made-up company is not matched by one common word", named("zzqqx bank"), {});
ok("an emoji is no name", named("\u{1F4C8}"), {});

// ---- When a question was asked
const q = (ts, role = "user") => ({ role, ts: at(ts) });
ok("a chat of a few minutes carries no times", askedPrefixes([q("2026-12-23T10:00"), q("2026-12-23T10:01", "assistant"), q("2026-12-23T10:05")]), ["", "", ""]);
const long = askedPrefixes([q("2026-12-22T22:00"), q("2026-12-22T22:01", "assistant"), q("2026-12-23T10:05")]);
ok("a chat that went on the next day does", [/^\[asked .*22 Dec.*\] $/.test(long[0]), long[1], /23 Dec/.test(long[2])], [true, "", true]);

console.log(`why did it move: ${n} checks passed`);
process.exit(0);
