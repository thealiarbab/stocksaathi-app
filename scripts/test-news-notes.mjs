#!/usr/bin/env node
/**
 * Saathi's note on a story, and which stories are shown side by side.
 *
 * A note is kept under the words of its headline. "HDFC Bank shares dip around
 * 2%" can be written again in March for another reason: a note older than four
 * days belongs to an older story (the feeds hold three days).
 *
 * No network, no model: both are stand-ins.
 * Usage: node scripts/test-news-notes.mjs   (exit 1 on a fault)
 */
import assert from "node:assert/strict";

const SB = "https://db.test", DAY = 86_400_000;
Object.assign(process.env, { GEMINI_API_KEY: "test", SUPABASE_URL: SB, SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" });
for (const k of ["MESSAGES_API_KEY", "OPENAI_API_KEY", "GEMINI_VERTEX_PROJECT", "VERTEX_MESSAGES"]) delete process.env[k];
const nothing = () => {};
const shelf = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: () => null, length: 0 }; };

let row = null, asked = 0, written = null, n = 0;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const NOTE = { sentiment: "bearish", tldr: "The bank fell after its March update.", impacts: [], about: ["HDFC Bank"] };
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url, method = (init.method || "GET").toUpperCase();
  if (url.startsWith(SB)) {
    if (!url.includes("ai_response_cache")) return method === "GET" ? json([]) : new Response(null, { status: 201 });
    if (method === "GET") return json(row ? [row] : []);
    written = JSON.parse(init.body);
    // As the database does it: a column that is not sent keeps its old value.
    row = { ...(row || { created_at: new Date().toISOString() }), ...written };
    return new Response(null, { status: 201 });
  }
  if (url.includes("googleapis.com")) { asked++; return json({ choices: [{ message: { content: JSON.stringify(NOTE) }, finish_reason: "stop" }], usage: {} }); }
  return new Response("", { status: 404 });
};
const say = console.log;
console.log = nothing;
const { default: handler } = await import("../api/ai.js");

const ok = (name, got, want = true) => { assert.deepEqual(got, want, name); n++; };
const OLD = { sentiment: "bullish", tldr: "The bank rose on its December update.", impacts: [] };
async function note() {
  const r = await handler(new Request("https://stocksaathi.co.in/api/ai?op=news-tldr", {
    method: "POST", headers: { Origin: "https://stocksaathi.co.in", "Content-Type": "application/json" },
    body: JSON.stringify({ headline: "HDFC Bank shares dip around 2%", source: "BusinessLine", summary: "x", url: "https://www.thehindubusinessline.com/a.ece" }),
  }), { waitUntil: nothing });
  return r.json();
}

// ---- The server's copy
row = { payload: OLD, display_key: "x", created_at: new Date(Date.now() - 2 * DAY).toISOString() };
ok("a note of this week is used again", [(await note()).tldr, asked], [OLD.tldr, 0]);
row = { payload: OLD, display_key: "x", created_at: new Date(Date.now() - 80 * DAY).toISOString() };
ok("a note of December is not the reason in March", [(await note()).tldr, asked], [NOTE.tldr, 1]);
ok("the new one is kept in its place", written?.payload?.tldr, NOTE.tldr);
ok("and carries its own date: the next reader costs nothing", [(await note()).tldr, asked], [NOTE.tldr, 1]);

// ---- This browser's copy
Object.assign(globalThis, {
  window: globalThis, localStorage: shelf(), sessionStorage: shelf(), location: new URL("https://example.test/news"),
  addEventListener: nothing, removeEventListener: nothing, dispatchEvent: nothing, requestIdleCallback: nothing,
  matchMedia: () => ({ matches: false, addEventListener: nothing }), screen: { width: 390, height: 844 }, innerWidth: 390, innerHeight: 844,
  document: { addEventListener: nothing, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, documentElement: { dataset: {}, classList: { contains: () => false } }, body: { classList: { contains: () => false } }, cookie: "", visibilityState: "visible" },
});
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "test", language: "en-IN", languages: ["en-IN"], onLine: true, maxTouchPoints: 0 }, configurable: true, writable: true });
const kept = (age) => ({ s: "bullish", t: OLD.tldr, i: [], at: Date.now() - age });
localStorage.setItem("ss_news_takes_v2", JSON.stringify({ "story of today": kept(DAY), "story of december": kept(80 * DAY) }));
const { fetchStories } = await import("../js/pages/news.js");
const feed = ["Story of today", "Story of December"].map((h, i) => ({ h, s: "", src: "Mint", u: `https://example.test/${i}`, ts: Date.now() - i * 1000 }));
globalThis.fetch = async (url) => (String(url).startsWith("/api/news") ? json({ ok: true, items: feed }) : new Response("", { status: 404 }));
ok("only the note of this week comes from the browser", (await fetchStories()).map((x) => x.take?.tldr || null), [OLD.tldr, null]);

// ---- The same event once
const { homeStories, withoutTwins, findSameStory } = await import("../js/data/news.js");
const at = (h, source, ago, syms = []) => ({ headline: h, source, url: `https://example.test/${ago}`, ts: Date.now() - ago * 3_600_000, take: { impacts: syms.map((ticker) => ({ ticker })) } });
const outage = [["ICICI Bank outage leaves customers unable to log in", "Mint"], ["ICICI Bank customers face outage, unable to open app", "The Hindu"],
  ["ICICI Bank app outage: customers complain", "Business Today"], ["ICICI Bank says outage is over, customers can log in", "CNBC-TV18"]].map(([h, s], i) => at(h, s, 20 + i, ["ICICIBANK"]));
const reliance = at("Reliance opens a battery plant in Jamnagar", "Mint", 30, ["RELIANCE"]);
const others = [at("Rupee closes at a new low against the dollar", "Mint", 1), at("Rupee closes at new low versus the dollar", "The Hindu", 2), at("Monsoon deficit narrows to four percent", "Mint", 3),
  at("Cabinet clears a new port in Kerala", "Mint", 4), at("Steel output rises in December", "Mint", 5)];
const all = [...others, ...outage, reliance];
ok("Home: one story per company, then others, no event twice", homeStories(all, [...outage, reliance], ["ICICIBANK", "RELIANCE"]).map((x) => all.indexOf(x)), [5, 9, 0, 2, 3]);
ok("Home: a story alone stays alone", homeStories(all, [reliance], ["RELIANCE"]), [reliance]);
ok("Home: nothing held, the newest without twins", homeStories(all, [], []).map((x) => all.indexOf(x)), [0, 2, 3, 4, 5]);
ok("the long list: a story and its twins at other papers once", withoutTwins([...outage, reliance]), [outage[0], reliance]);
ok("nor one that stands above the list", withoutTwins(outage.slice(1), [outage[0]]), []);
ok("the same paper's own follow-up stays", withoutTwins([outage[0], { ...outage[1], source: "Mint" }]).length, 2);
// The fast way finds what findSameStory finds.
const slow = []; for (const x of all) if (!findSameStory(x, slow).length) slow.push(x);
ok("same answer as findSameStory", withoutTwins(all), slow);

say(`Saathi's notes on stories: ${n} checks passed`);
process.exit(0);
