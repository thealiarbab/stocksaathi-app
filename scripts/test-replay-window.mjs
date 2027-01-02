// A crash replay draws real closing days only: none added, none invented.
//   node scripts/test-replay-window.mjs
import { readFileSync } from "node:fs";
import { buildScenario, generateCustomCrash, queryHash, reshape, replayWindow, CURRENT_PROMPT_VERSION } from "../js/features/customCrash.js";
import { crashRowProblem } from "../api/_crashGate.js";
let fails = 0;
const ok = (cond, name) => { console.log(cond ? "ok  " : "FAIL", name); if (!cond) fails++; };
const days = (closes) => closes.map((c, i) => ({ c, d: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10) }));
const bracket = { startIso: "2020-01-01", endIso: "2020-12-31", symbol: "^NSEI" };

const m = { totalDays: 7, troughDay: 4, keyMoments: [{ day: 0 }, { day: 30 }] };
reshape(m);
ok(m.totalDays === 7, "a moment after the last close adds no days");
ok(m.keyMoments[1].day === 6, "that moment moves to the last real day");

const short = replayWindow(days([100, 95, null, 90, 92, 93]), bracket);
ok(short.points.length === 5 && short.points.every(p => p.c > 0), "a day without a close is left out");
ok(short.bracket === bracket, "a short range keeps its dates");

const late = Array.from({ length: 300 }, (_, i) => (i <= 220 ? 300 - i : 80 + (i - 220)));
const cut = replayWindow(days(late), bracket);
ok(cut.points.length === 140, "a long range is cut to 140 days");
ok(Math.min(...cut.points.map(p => p.c)) === 80, "the cut keeps the lowest day");
ok(cut.points[cut.points.length - 1].c > 80, "and some days after it");
ok(cut.bracket.startIso === cut.points[0].d && cut.bracket.endIso === cut.points[139].d, "the dates follow the cut");

const end = Array.from({ length: 200 }, (_, i) => 300 - i);
const atEnd = replayWindow(days(end), bracket);
ok(atEnd.points.length === 140 && atEnd.points[139].c === 101, "a low on the last day still gives 140 real days");

// ---- The prices and the days back, as a cheap share has them (YES Bank, March 2020)
const yes = [36.8, 16.15, 21.25, 20.7, 18.1, 25.55, 37.1, 58.65];
const meta = (closes, more = {}) => ({
  title: "YES Bank", startLabel: "a", endLabel: "b", description: "x", totalDays: closes.length, startIndex: closes[0], indexDrop: -56.1, recoveryDays: 44,
  keyMoments: [{ day: 0, narration: "a" }, { day: 1, narration: "b" }], _realCloses: closes, _realDates: closes.map((_, i) => `2020-03-${String(5 + i).padStart(2, "0")}`), ...more,
});
const key = await queryHash("YES Bank moratorium 2020");
const bank = buildScenario(meta(yes), key);
ok(bank.frames[0].nifty === 36.8 && bank.frames[1].nifty === 16.15, `the prices are the real closes, to the paisa (${bank.frames[0].nifty}, ${bank.frames[1].nifty})`);
ok(bank.recoveryDays === 5, `the days back are counted from the closes, not taken from the coach (${bank.recoveryDays})`);
ok(buildScenario(meta(yes.slice(0, 6)), key).recoveryDays === 0, "not back in the window: no number of days");
bank._promptVersion = CURRENT_PROMPT_VERSION;
ok(await crashRowProblem({ key, display: "YES Bank moratorium 2020", payload: bank }) === null, "the shared store takes it");

// ---- A whole replay, with the site's own list of old closes and no network
const shelf = new Map();
globalThis.localStorage = { getItem: (k) => shelf.get(k) ?? null, setItem: (k, v) => shelf.set(k, v) };
const { default: api } = await import("../api/ai.js");
const story = { title: "Satyam scandal", startLabel: "", endLabel: "", description: "The chairman's letter.", totalDays: 1, startIndex: 1, troughIndex: 1, troughDay: 1, endIndex: 1, indexDrop: -1, recoveryDays: 30, panicDay: 3, keyMoments: [{ day: 0, label: "a", narration: "a" }, { day: 1, label: "b", narration: "b" }] };
let saved = null, asked = "";
globalThis.fetch = async (url) => {
  if (String(url).startsWith("/api/ai?op=cache-get")) return Response.json(saved ? { hit: true, payload: saved } : { hit: false });
  if (String(url).startsWith("/api/ai?op=history")) { asked = String(url); return api(new Request("https://stocksaathi.co.in" + url, { headers: { Origin: "https://stocksaathi.co.in" } }), { waitUntil() {} }); }
  if (String(url).startsWith("/api/chat")) return Response.json({ choices: [{ message: { content: JSON.stringify(story) } }] });
  return new Response("", { status: 404 });
};
const phrase = "Satyam scandal 2009";
const s = await generateCustomCrash(phrase);
ok(s.dates[0] === "2009-01-06" && s.frames[0].nifty === 178.95, `Satyam begins on the day before the letter (${s.dates[0]}, ${s.frames[0].nifty})`);
ok(s.heldEnd === 26153, `who held has Rs 26,153 left (${s.heldEnd})`);
// The one saved before 2 January 2027 began on 7 January, after the fall.
const old = structuredClone(s), from = 1, base = 40.25;
old.dates = s.dates.slice(from);
old.frames = s.frames.slice(from).map((f, i) => ({ day: i, nifty: f.nifty, held: Math.round(100000 * f.nifty / base), panic: 0 }));
old.frames.forEach((f, i) => { f.panic = i < 3 ? f.held : old.frames[3].held; });
old.narrations = {}; old.heldEnd = old.frames.at(-1).held; old.panicEnd = old.frames.at(-1).panic;
old.finalDelta = Math.round((old.heldEnd - old.panicEnd) / old.panicEnd * 1000) / 10;
ok(await crashRowProblem({ key: await queryHash(phrase), display: phrase, payload: old }) === "starts after the fall", "the old saved one is not served any more");
saved = old;
ok((await generateCustomCrash(phrase)).dates[0] === "2009-01-06", "nor taken, where a server still hands it out");
// Another question with that word, or the word inside another: taken, not built and paid for at every visit.
for (const [q, day] of [["Satyam and covid 2020", "2020-02-20"], ["Satyamev Jayate 2009", "2009-01-07"]]) {
  const k = await queryHash(q), p = { ...old, id: old.id.replace(/_[a-f0-9]{12}$/, "_" + k.slice(0, 12)), dates: old.dates.map(() => day), frames: old.frames.map(({ n, ...f }) => f) };
  ok(await crashRowProblem({ key: k, display: q, payload: p }) !== "starts after the fall", `${q}: not refused`);
  saved = p;
  ok((await generateCustomCrash(q)).id === p.id, `${q}: the saved one is taken`);
}
saved = old;
shelf.set("ss.customCrashes.v1", JSON.stringify({ [old.id]: old }));
saved = null;
ok((await generateCustomCrash(phrase)).dates[0] === "2009-01-06", "nor the copy in this browser");

// ---- The day before the fall is in, for the other events that had lost it
for (const [q, day, symbol] of [["election result 2024", "2024-06-03", "^NSEI"], ["Russia Ukraine war 2022", "2022-02-23", "^NSEI"], ["Nirav Modi PNB fraud", "2018-02-12", "PNB.NS"]]) {
  await generateCustomCrash(q).catch(() => {});
  const u = new URL("https://x.test" + asked);
  ok(u.searchParams.get("from") === day, `${q}: from ${day} (${u.searchParams.get("from")})`);
}
// The list for the ten ready-made ones asks for the same days and the same share.
ok(s.symbol === "SATYAMCOMP.NS", `the replay says whose closes it shows (${s.symbol})`);
ok(await crashRowProblem({ key: await queryHash(phrase), display: phrase, payload: s }) === null, "the shared store takes it with that name");
ok(await crashRowProblem({ key: await queryHash(phrase), display: phrase, payload: { ...s, symbol: "<b>x" } }) === "symbol", "but no other text in its place");

const pre = readFileSync(new URL("./pregen-crashes.mjs", import.meta.url), "utf8");
ok(/Satyam scandal 2009",\s+startIso: "2009-01-06", endIso: "2009-04-30", symbol: "SATYAMCOMP\.NS"/.test(pre), "ready-made: Satyam's shares from 6 January");

// ---- The words of the coach are put right, ours stay as they are
const page = readFileSync(new URL("../js/pages/crashReplay.js", import.meta.url), "utf8");
const fix = new Function("sc", "t", page.match(/function sanitizeNarration\([\s\S]*?\n\}/)[0] + " return sanitizeNarration.length > 1 ? sanitizeNarration(t, sc) : sanitizeNarration(t);");
const halt = "It falls so fast at the open that trading is halted for an hour.";
ok(fix({ id: "GFC_2008" }, halt) === halt, "a text of our own keeps its opening");
const fell = new Function("s", page.match(/const fellWord = [^\n]*/)[0] + " return fellWord(s);");
ok(fell({ id: "GFC_2008" }) === "The index" && fell({ isCustom: true, symbol: "^NSEI" }) === "The index", "an index is called the index, in a built replay too");
ok(fell({ isCustom: true, symbol: "SATYAMCOMP.NS" }) === "The price" && fell({ isCustom: true }) === "It", "a share is not, and an old replay names neither");
ok(fix({ isCustom: true }, "The share opens at ₹16.15.") === "The share closes at ₹16.15.", "a text of the coach speaks of closes");

console.log(fails ? `${fails} failed` : "replay window: all passed");
process.exit(fails ? 1 : 0);
