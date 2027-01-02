#!/usr/bin/env node
// Saathi on a line that is dead but not broken: after 40 seconds without a byte
// the question ends ("Couldn't reach Saathi", with Try again) instead of
// thinking on. A slow answer that keeps coming is never cut, and what was
// already written stays. Runs the call in js/coach/agent.js on a made-up line,
// the clock 200 times as fast. Run: node scripts/test-chat-silence.mjs
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../js/coach/agent.js", import.meta.url), "utf8").replace(/\r/g, "");
const part = /(?:const SILENT_MS[^\n]*\n)?async function callLLM[\s\S]*?\n(?=\/\/ -+\n\/\/ Main agent loop)/.exec(src)[0];
const set = globalThis.setTimeout, FAST = 200, wait = (ms) => new Promise((r) => set(r, ms / FAST));
let line;
const fetch = (url, { signal }) => line(signal);
const callLLM = new Function("fetch", "setTimeout", "BACKEND_URL", "noteChatModel", "stripToolCallScaffolding", "console", `${part}; return callLLM;`)(fetch, (f, ms) => set(f, ms / FAST), "/api/chat", () => {}, String, { warn() {} });
const aborts = (signal, no) => signal?.addEventListener("abort", () => no(Object.assign(new Error("aborted"), { name: "AbortError" })));
/** pieces: [ms before it, text]; after the last one: silence, or the end. */
const stream = (pieces, end) => (signal) => Promise.resolve(new Response(new ReadableStream({
  async start(c) {
    aborts(signal, (e) => { try { c.error(e); } catch {} });
    for (const [ms, text] of pieces) { await wait(ms); try { c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`)); } catch { return; } }
    if (end) { c.enqueue(new TextEncoder().encode("data: [DONE]\n\n")); c.close(); }
  },
}), { headers: { "content-type": "text/event-stream" } }));
let checks = 0, bad = 0;
const is = (name, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } };
const ask = (o = {}) => Promise.race([callLLM({ system: "", messages: [], onText() {}, ...o }).then((r) => r && [r.choices[0].message.content, r.choices[0].finish_reason]), wait(180_000).then(() => "still thinking after 3 minutes")]);

line = (signal) => new Promise((_, no) => aborts(signal, no));
is("no answer at all: it ends", await ask(), null);
line = stream([]); is("the answer starts and stays empty: it ends", await ask(), null);
line = stream([[2000, "Half an"]]); is("silence in the middle: the words stay", await ask(), ["Half an", "cut"]);
line = stream([[30_000, "a"], [30_000, "b"], [25_000, "c"]], true); is("slow, but it keeps coming: never cut", await ask(), ["abc", "stop"]);
{ const stop = new AbortController(); line = (signal) => new Promise((_, no) => aborts(signal, no)); set(() => stop.abort(), 10); const t = Date.now(); await ask({ signal: stop.signal }); is("Stop still ends it at once", Date.now() - t < 120, true); }

console.log(bad ? `test-chat-silence: ${bad} of ${checks} failed` : `test-chat-silence: ok (${checks} checks)`);
process.exit(bad ? 1 : 0);
