// How an answer is written out and what stands on screen while Saathi thinks
// (js/components/reveal.js, thoughtSteps.js). Run: node scripts/test-chat-view.mjs
globalThis.navigator ||= { userAgent: "" };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.document ||= { documentElement: { dataset: {} }, addEventListener() {}, removeEventListener() {}, hidden: false, querySelector: () => null };
let bad = 0;
const check = (name, ok, got) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  got ${JSON.stringify(got)?.slice(0, 260)}`}`); if (!ok) bad++; };

const frames = []; let clock = 0;
globalThis.requestAnimationFrame = (f) => frames.push(f);
globalThis.cancelAnimationFrame = () => { frames.length = 0; };
globalThis.matchMedia = () => ({ matches: false });
const { step, atWord, tidyPartial, createReveal } = await import("../js/components/reveal.js");
const run = (ms, every = 16) => { for (let t = 0; t < ms && frames.length; t += every) { clock += every; frames.splice(0).forEach((f) => f(clock)); } };

const words = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");
let seen = [], whole = 0;
let r = createReveal((t, w) => { seen.push(t); if (w) whole++; });
r.set(words); run(1200);
check("the first word waits for the end of the text, or a moment", seen.length === 0, seen.length);
run(600);
check("half a second in: some of it, not all", seen.at(-1).length > 200 && seen.at(-1).length < words.length, seen.at(-1)?.length);
check("never a cut word", seen.every((t) => words.startsWith(t) && (t.length === words.length || words[t.length] === " ")));
check("it only grows", seen.every((t, i) => !i || t.length > seen[i - 1].length));
let ended = false; r.done().then(() => { ended = true; });
run(4000); await 0; await 0;
check("a long answer stands within about four seconds", seen.at(-1) === words && whole === 1 && ended, seen.at(-1)?.length);
check("a frame a second (covered window) catches up", (() => { let n = 0; for (let i = 0; i < 4; i++) n = step(words, n, 1000); return n >= words.length; })());
check("a short answer is quick", step("Hello there", 0, 100) >= 11);
check("no word yet: nothing is cut", atWord("Supercalifragilistic word", 5) === 0);
seen = []; r = createReveal((t) => seen.push(t));
r.set("First draft with a wrong number in it"); run(2000); r.set("Another text entirely, from the start"); run(2000);
check("a replaced text starts over", seen.at(-1) === "Another text entirely, from the start" && seen.some((t) => t === "Another"), seen.slice(-4));
seen = []; r = createReveal((t) => seen.push(t));
r.set("A draft with a wrong"); run(300); r.set("A draft with a wrong number in it."); run(300); r.set(""); run(5000);
r.set("Another text entirely"); run(100); r.done(); run(2000);
check("a draft that fails its check is never seen", seen.at(-1) === "Another text entirely" && !seen.some((t) => /draft/.test(t)), seen.slice(0, 4));
document.hidden = true; seen = []; r = createReveal((t) => seen.push(t)); r.set(words); await r.done();
check("a hidden tab gets all of it at once", seen.at(-1) === words); document.hidden = false;

check("open bold is closed", tidyPartial("The **Nifty fell") === "The **Nifty fell**");
check("closed bold is left alone", tidyPartial("The **Nifty** fell") === "The **Nifty** fell");
check("a lone bullet waits", tidyPartial("Reasons:\n\n- ") === "Reasons:\n\n" && tidyPartial("a\n\n- **") === "a\n\n" && tidyPartial("a\n2.") === "a\n");
check("a table shows whole rows only", tidyPartial("x\n\n| A | B |\n|---|---|\n| 1 | 2 |\n| 3") === "x\n\n| A | B |\n|---|---|\n| 1 | 2 |");
check("a table head waits for its rule", tidyPartial("x\n\n| A | B |\n|--") === "x\n");

const { createTrace, traceStep, traceReasoning, nowLine, doneRows, foldedTraceHtml } = await import("../js/components/thoughtSteps.js");
const call = (name, a = {}) => ({ function: { name, arguments: JSON.stringify(a) } });
const t = createTrace(); t.t0 = 1000;
check("first words", nowLine(t, { now: 1500 }) === "Reading your question" && nowLine(t, { now: 9000 }) === "Thinking it through");
traceReasoning(t, "Weighing how higher rates affect share valuations.\n");
check("the model's title, without its full stop", nowLine(t) === "Weighing how higher rates affect share valuations", nowLine(t));
traceReasoning(t, "Checking what the system prompt says.\n"); traceReasoning(t, "The Nifty is down 0.9% and the reasons are bond yields, crude oil and selling by foreign funds.\n");
check("setup talk and long sentences never become the line", nowLine(t) === "Weighing how higher rates affect share valuations", nowLine(t));
traceReasoning(t, "Describing the bullet and label formatting plan.\nDrafting the closing question about holding through a fall.\n");
check("how the answer will look is not the line", nowLine(t) === "Weighing how higher rates affect share valuations", nowLine(t));
traceReasoning(t, "📈 Comparing the two banks.\n");
check("no emoji", nowLine(t) === "Comparing the two banks", nowLine(t));
traceStep(t, { action: "tool_calls", calls: [call("get_market_reason")] });
check("a running lookup is the line", nowLine(t) === "Finding out what moved the market", nowLine(t));
traceStep(t, { action: "tool_results", lookups: [{ status: "returned", facts: { indices: [{ name: "Nifty 50", level: "25,033.10", change_pct: -0.96 }] } }] });
check("its receipt", doneRows(t)[0].r.text === "Nifty 50" && doneRows(t)[0].r.extra === "-0.96%" && doneRows(t)[0].r.dir === "down", doneRows(t));
check("then it is putting it together", nowLine(t) === "Putting it together", nowLine(t));
traceStep(t, { action: "tool_calls", calls: "ABCDEFGH".split("").map((s) => call("get_stock_price", { symbol: s })) });
check("many at once are one line and one row", nowLine(t) === "Checking 8 prices" && doneRows(t).length === 1, [nowLine(t), doneRows(t).length]);
for (let i = 0; i < 6; i++) { traceStep(t, { action: "tool_results", lookups: [] }); t.groups.push({ text: "", steps: [{ name: "get_calendar", a: {}, state: "done", label: `L${i}`, t: 1, ms: 1 }] }); }
check("a long list keeps the newest rows", doneRows(t).length === 4 && /earlier lookups/.test(doneRows(t)[0].label), doneRows(t).map((x) => x.label));
check("nothing looked up: no row above the answer", foldedTraceHtml(createTrace(), "1") === "");
if (bad) { console.log(`${bad} FAILED`); process.exit(1); }
console.log("chat view: ok");
