// /api/chat's streamed reply, as the ops watcher counts it.
//
// The real handler (api/chat.js) runs against a mocked model that streams its
// reply over about 0.4 s. Before the fix the watcher counted every streamed
// chat as ok the moment the first words went out, so a reply that broke
// halfway was never reported.
//
// Checks (each request counted exactly once):
//   1. a reply that finishes: ok, with the full time, not the first-byte time
//   2. the model sends an error halfway: failed, reported with its message
//   3. the stream stops before the model's end mark: failed
//   4. the connection drops halfway: failed
//   5. the browser leaves halfway: ok (nothing broke), counted once
//   6. the Gemini fallback's stream: ok, with the full time
// And the usage log (llm_usage) gets exactly one row for each of them, with
// the tokens seen so far: before the fix 2, 4 and 5 wrote no row at all.
// (5 is how Node behaves. On Vercel a browser that leaves does not cancel the
// stream: the reply runs to its end and is logged ok. See docs/agents/ops.md.)
//
// Run: node scripts/test-chat-stream-count.mjs

import assert from "node:assert/strict";

const SB = "https://db.test";
const OPS = "https://ops.test";
Object.assign(process.env, {
  MESSAGES_API_KEY: "test", GEMINI_API_KEY: "test",
  SUPABASE_URL: SB, SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service",
  OPS_WATCH_URL: OPS, OPS_WATCH_SECRET: "secret",
});
delete process.env.GEMINI_VERTEX_PROJECT;
delete process.env.VERTEX_MESSAGES;
delete process.env.OPENAI_API_KEY;
delete process.env.CEREBRAS_API_KEY;

const GAP_MS = 80;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sse = (ev) => `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`;

const START = [
  { type: "message_start", message: { id: "msg_test", usage: { input_tokens: 12, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
];
const words = (n) => Array.from({ length: n }, (_, i) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `word${i} ` } }));
const END = [
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 6 } },
  { type: "message_stop" },
];
// What the model sends in each scene: a list of SSE strings, then how it ends.
const SCENES = {
  ok:    { parts: [...START, ...words(5), ...END].map(sse), end: "close" },
  error: { parts: [...START, ...words(2), { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }].map(sse), end: "close" },
  cut:   { parts: [...START, ...words(2)].map(sse), end: "close" },
  drop:  { parts: [...START, ...words(2)].map(sse), end: "drop" },
  leave: { parts: [...START, ...words(8), ...END].map(sse), end: "close" },
};
const geminiParts = [
  ...["Hel", "lo ", "the", "re"].map((t) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: t } }] })}\n\n`),
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 4 } })}\n\n`,
  "data: [DONE]\n\n",
];

function slowBody(parts, end) {
  const enc = new TextEncoder();
  let i = 0;
  return new ReadableStream({
    async pull(controller) {
      await sleep(GAP_MS);
      if (i < parts.length) { controller.enqueue(enc.encode(parts[i++])); return; }
      if (end === "drop") controller.error(new TypeError("network connection lost"));
      else controller.close();
    },
  });
}

let scene = "ok";
let usage = [];
let reports = [];
let tallies = [];
let pending = [];

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url;
  const method = (init.method || "GET").toUpperCase();
  if (url.startsWith(OPS)) {
    try {
      const pl = JSON.parse(init.body);
      reports.push(...(pl.events || []).filter((e) => e.kind !== "canary"));
      if (pl.tally) tallies.push(pl.tally);
    } catch {}
    return json({ ok: true });
  }
  if (url.startsWith(SB)) {
    if (url.includes("/rest/v1/llm_usage")) { usage.push(JSON.parse(init.body)); return new Response(null, { status: 201 }); }
    if (method === "POST") return new Response(null, { status: 201 });
    return json([]);
  }
  if (url.startsWith("https://api.anthropic.com/v1/messages")) {
    if (scene === "gemini") return json({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, 529);
    const s = SCENES[scene];
    return new Response(slowBody(s.parts, s.end), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  }
  if (url.includes("generativelanguage.googleapis.com")) {
    return new Response(slowBody(geminiParts, "close"), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  }
  throw new Error(`unexpected fetch ${method} ${url}`);
};

const quiet = console.log;
console.log = () => {};
const { default: handler } = await import("../api/chat.js");
const { opsCanary } = await import("../api/_ops.js");

let ipN = 0;
async function run(name, { leaveAfter = 0 } = {}) {
  scene = name;
  usage = []; reports = []; tallies = []; pending = [];
  const req = new Request("https://stocksaathi.co.in/api/chat", {
    method: "POST",
    headers: { Origin: "https://stocksaathi.co.in", "Content-Type": "application/json", "x-forwarded-for": `10.0.0.${++ipN}` },
    body: JSON.stringify({ profile: "chat", stream: true, messages: [{ role: "user", content: "What moved banks today?" }] }),
  });
  const ctx = { waitUntil: (p) => { pending.push(p); } };
  const t0 = Date.now();
  const res = await handler(req, ctx);
  const headersMs = Date.now() - t0;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = "", broke = null, chunks = 0;
  for (;;) {
    let r;
    try { r = await reader.read(); } catch (e) { broke = e; break; }
    if (r.done) break;
    text += dec.decode(r.value, { stream: true });
    if (leaveAfter && ++chunks >= leaveAfter) { await reader.cancel("tab closed"); break; }
  }
  const bodyMs = Date.now() - t0;
  // What the watcher was told about this request.
  for (let i = 0; i < 5; i++) { await Promise.allSettled(pending); await sleep(5); }
  await opsCanary();
  const row = [0, 0, 0];
  for (const t of tallies) for (const [route, v] of Object.entries(t)) {
    if (route !== "/api/chat") continue;
    row[0] += v[0]; row[1] += v[1]; row[2] += v[2];
  }
  return { status: res.status, headersMs, bodyMs, text, broke, tally: row, reports: [...reports], usage: [...usage] };
}

// The one usage row a streamed chat must leave.
function oneRow(r, status, ok) {
  const rows = r.usage.filter((u) => u.route === "chat" && u.stream === true);
  assert.equal(rows.length, 1, `one usage row, got ${JSON.stringify(rows.map((u) => u.status))}`);
  assert.equal(rows[0].status, status);
  assert.equal(rows[0].ok, ok);
  return rows[0];
}

let failed = 0;
async function check(name, fn) {
  try { await fn(); quiet(`ok   ${name}`); }
  catch (e) { failed++; quiet(`FAIL ${name}\n     ${e.message.split("\n")[0]}`); }
}

await check("a reply that finishes is ok, timed to its end", async () => {
  const r = await run("ok");
  assert.equal(r.status, 200);
  assert.ok(r.text.includes("word4") && r.text.includes("[DONE]"), "the whole reply arrives");
  assert.deepEqual(r.tally.slice(0, 2), [1, 0], `counted once as ok, got ${JSON.stringify(r.tally)}`);
  assert.ok(r.tally[2] >= r.bodyMs - 60, `timed to the end of the body (${r.bodyMs} ms), got ${r.tally[2]} ms`);
  assert.ok(r.tally[2] > r.headersMs + 300, `not the first-byte time (${r.headersMs} ms), got ${r.tally[2]} ms`);
  assert.equal(r.reports.length, 0, "no failure report");
  assert.equal(oneRow(r, "ok", true).output_tokens, 6, "final token count");
});

await check("the model's error halfway is a failure, with its message", async () => {
  const r = await run("error");
  assert.ok(r.broke, "the browser sees the stream break");
  assert.deepEqual(r.tally.slice(0, 2), [0, 1], `counted once as failed, got ${JSON.stringify(r.tally)}`);
  assert.equal(r.reports.length, 1, "one report");
  assert.equal(r.reports[0].route, "/api/chat");
  assert.match(r.reports[0].msg, /Overloaded/);
  assert.equal(oneRow(r, "stream_error", false).input_tokens, 12, "tokens sent are kept");
});

await check("a stream cut before the end mark is a failure", async () => {
  const r = await run("cut");
  assert.ok(r.broke, "the browser sees the stream break");
  assert.deepEqual(r.tally.slice(0, 2), [0, 1], `counted once as failed, got ${JSON.stringify(r.tally)}`);
  assert.equal(r.reports.length, 1, "one report");
  assert.match(r.reports[0].msg, /truncated/);
  oneRow(r, "stream_error", false);
});

await check("a dropped connection halfway is a failure", async () => {
  const r = await run("drop");
  assert.ok(r.broke, "the browser sees the stream break");
  assert.deepEqual(r.tally.slice(0, 2), [0, 1], `counted once as failed, got ${JSON.stringify(r.tally)}`);
  assert.equal(r.reports.length, 1, "one report");
  assert.match(r.reports[0].msg, /network connection lost/);
  assert.equal(oneRow(r, "stream_error", false).input_tokens, 12, "tokens sent are kept");
});

await check("the browser leaving halfway is ok, counted once", async () => {
  const r = await run("leave", { leaveAfter: 4 });
  assert.deepEqual(r.tally.slice(0, 2), [1, 0], `counted once as ok, got ${JSON.stringify(r.tally)}`);
  assert.ok(r.tally[2] > r.headersMs + 150, `timed to when it left, got ${r.tally[2]} ms`);
  assert.equal(r.reports.length, 0, "no failure report");
  assert.equal(oneRow(r, "client_left", true).input_tokens, 12, "tokens sent are kept");
});

await check("the Gemini fallback's stream is ok, timed to its end", async () => {
  const r = await run("gemini");
  assert.equal(r.status, 200);
  assert.ok(r.text.includes("[DONE]"), "the whole reply arrives");
  assert.deepEqual(r.tally.slice(0, 2), [1, 0], `counted once as ok, got ${JSON.stringify(r.tally)}`);
  assert.ok(r.tally[2] > r.headersMs + 300, `not the first-byte time (${r.headersMs} ms), got ${r.tally[2]} ms`);
  const rows = r.usage.filter((u) => u.stream === true && u.upstream !== "messages");
  assert.deepEqual(rows.map((u) => u.status), ["ok"], "one ok row for the fallback");
  assert.equal(rows[0].output_tokens, 4, "final token count");
});

await check("the browser leaving the Gemini fallback's stream leaves one row", async () => {
  const r = await run("gemini", { leaveAfter: 2 });
  const rows = r.usage.filter((u) => u.stream === true && u.upstream !== "messages");
  assert.deepEqual(rows.map((u) => u.status), ["client_left"], "one client_left row");
});

console.log = quiet;
if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall chat stream counting checks passed");
