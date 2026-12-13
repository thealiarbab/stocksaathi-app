// /api/ai market-mood, portfolio-digest and report-card on a slow model day
// (issues #52/#53).
//
// The real handler (api/ai.js) runs against a mocked network on a virtual
// clock: the lead model hangs until its 14 s cap, then the Gemini fallback
// answers 9 s later, 23 s after the request. Before the fix the handler
// answered 504 at its 22 s deadline and the fallback's answer was lost.
//
// Checks:
//   1. mood, digest and report card: headers at once, a space first, the answer at ~23 s;
//      the usage rows are the same as on the old path (lead timeout, Gemini ok)
//   2. every provider fails: 200 with {error}, which both callers treat as a
//      failure, and the watcher still gets the 502
//   3. a provider that never answers: the stream ends at the hard bound with
//      {error:"timeout"}, a deadline usage row and a timeout report
//   4. a cached answer: plain JSON, no leading space, no wait
//   5. another op (command) keeps its 22 s deadline and 504
// In every case the watcher counts the request once (ok or failed) with its
// full duration, not the moment the first space went out.
//
// Run: node scripts/test-ai-stream.mjs

import assert from "node:assert/strict";

// ---- virtual clock ---------------------------------------------------------
const real = { setImmediate: globalThis.setImmediate, setTimeout: globalThis.setTimeout };
let vt = 0;
const BASE = Date.now();
Date.now = () => BASE + vt;       // durations the watcher measures follow the virtual clock
let seq = 0;
const timers = new Map();
function handle(id) {
  const h = { id, unref() { return h; }, ref() { return h; }, hasRef() { return true; }, [Symbol.toPrimitive]() { return id; } };
  return h;
}
globalThis.setTimeout = (fn, ms = 0, ...a) => { const h = handle(++seq); timers.set(h, { at: vt + Math.max(0, Number(ms) || 0), fn, a }); return h; };
globalThis.setInterval = (fn, ms = 0, ...a) => { const every = Math.max(1, Number(ms) || 0); const h = handle(++seq); timers.set(h, { at: vt + every, fn, a, every }); return h; };
globalThis.clearTimeout = globalThis.clearInterval = (h) => { if (h) timers.delete(h); };

async function flush(n = 8) { for (let i = 0; i < n; i++) await new Promise((r) => real.setImmediate(r)); }
async function advanceTo(target) {
  for (;;) {
    await flush();
    let next = null;
    for (const [h, t] of timers) if (t.at <= target && (!next || t.at < next[1].at)) next = [h, t];
    if (!next) { vt = target; await flush(); return; }
    const [h, t] = next;
    vt = t.at;
    if (t.every) t.at += t.every; else timers.delete(h);
    t.fn(...t.a);
  }
}
// Drive the clock until the promise settles (or the limit passes): jump to the
// next due timer. Work off the main thread (crypto.subtle hashes the digest
// key) gets a few real milliseconds before any jump of over a second, so the
// clock does not run ahead of it.
const realTick = () => new Promise((r) => real.setTimeout(r, 1));
function nextDue() {
  let at = null;
  for (const t of timers.values()) if (at == null || t.at < at) at = t.at;
  return at;
}
async function until(promise, limitMs = 120_000) {
  let state = null;
  promise.then((v) => { state = { ok: true, v }; }, (e) => { state = { ok: false, e }; });
  const stop = vt + limitMs;
  while (!state && vt < stop) {
    await flush();
    if (state) break;
    const next = nextDue();
    if (next == null || next - vt > 1_000) {
      for (let k = 0; k < 3 && !state; k++) { await realTick(); await flush(); }
      if (state) break;
    }
    await advanceTo(next == null ? vt + 50 : Math.min(Math.max(next, vt), stop));
  }
  await flush();
  if (!state) throw new Error(`still pending after ${limitMs} ms of virtual time`);
  if (!state.ok) throw state.e;
  return { value: state.v, at: vt };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- mocked network --------------------------------------------------------
const SB = "https://db.test";
const OPS = "https://ops.test";
Object.assign(process.env, {
  MESSAGES_API_KEY: "test", GEMINI_API_KEY: "test",
  SUPABASE_URL: SB, SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service",
  OPS_WATCH_URL: OPS, OPS_WATCH_SECRET: "secret",
});
delete process.env.GEMINI_VERTEX_PROJECT;
delete process.env.VERTEX_MESSAGES;

let scene = {};
let usage = [];
let reports = [];
let tallies = [];
let pending = [];
const ANSWER = JSON.stringify({ narrative: "Banks rose and metals slipped in the session.", temperature: "warm", mood: "up" });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const hang = (signal) => new Promise((_, reject) => {
  signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
});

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
    if (url.includes("/rest/v1/ai_response_cache") && method === "GET") return json(scene.cached ? [{ payload: scene.cached }] : []);
    if (method === "POST") return new Response(null, { status: 201 });
    return json([]);
  }
  if (url === "https://api.anthropic.com/v1/messages") return hang(init.signal);   // the lead: hangs to its cap
  if (url.includes("generativelanguage.googleapis.com")) {
    if (scene.gemini === "fail") return json({ error: "boom" }, 500);
    if (scene.gemini === "hang") return hang(init.signal);
    await sleep(9_000);
    return json({ choices: [{ message: { content: ANSWER }, finish_reason: "stop" }], usage: { prompt_tokens: 50, completion_tokens: 40 } });
  }
  throw new Error(`unexpected fetch ${method} ${url}`);
};

const quiet = console.log;
console.log = () => {};
const { default: handler } = await import("../api/ai.js");
const { opsCanary } = await import("../api/_ops.js");

// ---- helpers ---------------------------------------------------------------
const ORIGIN = "https://stocksaathi.co.in";
const BODIES = {
  "market-mood": { sectors: [
    { name: "Banks", avgPct: 1.2, count: 12, topUp: "HDFCBANK +2.1%", topDown: "PNB -0.4%" },
    { name: "Metals", avgPct: -0.8, count: 8, topUp: "HINDALCO +0.3%", topDown: "TATASTEEL -1.9%" },
  ], asOf: Date.now() },
  "portfolio-digest": { totalRupees: 101234.5, deltaPct: 1.23, cashRupees: 40000, holdings: [
    { symbol: "TCS", name: "Tata Consultancy", sector: "IT", qty: 3, avgRupees: 3900, curRupees: 4010.5, dayPct: 0.42, plPct: 0.028 },
  ] },
  "report-card": { totalTrades: 14, winRate: 0.5, wins: 3, losses: 3, evens: 0, biggestWin: 900, biggestLoss: 400, avgHoldDays: 6,
    portfolioReturnPct: 2.4, topSectors: ["IT"], biasFlags: [], startedAt: "01/11/2026", card: ["Grade: B (71 of 100)"] },
  "command": { query: "what is a stock" },
};
let n = 0;
function call(op) {
  n += 1;
  // A fresh portfolio each time so no earlier run's cache key matters.
  const body = op === "portfolio-digest" ? { ...BODIES[op], totalRupees: BODIES[op].totalRupees + n * 1000 } : BODIES[op];
  const req = new Request(`${ORIGIN}/api/ai?op=${op}`, {
    method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return handler(req, { waitUntil(p) { pending.push(p); } });
}
// Reads the body chunk by chunk on the virtual clock.
async function readAll(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const chunks = [];
  for (;;) {
    const { value: r, at } = await until(reader.read());
    if (r.done) return { chunks, text: chunks.map((c) => c.text).join(""), endAt: at };
    chunks.push({ text: dec.decode(r.value, { stream: true }), at });
  }
}
// What the callers do with an answer (js/pages/stocks.js fetchMarketMood,
// js/features/portfolioDigest.js fetchDigest, js/pages/reportCard.js
// fetchAiCard): a non-2xx or no narrative is a failure.
const callerSees = (status, data) => (status >= 200 && status < 300 && data?.narrative ? "answer" : "failure");
// The watcher's count for one op in this check: [ok, failed, total ms]. The
// canary sends the tally at once instead of after ten minutes.
async function counted(op) {
  await until(Promise.all(pending));
  tallies = [];
  await until(opsCanary());
  const row = [0, 0, 0];
  for (const t of tallies) {
    const r = t[`/api/ai?op=${op}`];
    if (r) { row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; }
  }
  return row;
}

let failed = 0;
async function check(name, fn) {
  await until(opsCanary());       // empty the tally so each check counts only its own request
  scene = {}; usage = []; reports = []; tallies = []; pending = []; vt = 0; timers.clear();
  try { await fn(); process.stdout.write(`ok   ${name}\n`); }
  catch (e) { failed += 1; process.stdout.write(`FAIL ${name}\n     ${e.message.split("\n").join("\n     ")}\n`); }
}

// ---- 1. slow fallback finishes -------------------------------------------------
for (const op of ["market-mood", "portfolio-digest", "report-card"]) {
  await check(`${op}: lead hits its 14 s cap, fallback answers at 23 s, the student gets it`, async () => {
    const { value: res, at: headersAt } = await until(call(op));
    assert.equal(res.status, 200, `status ${res.status} at ${headersAt} ms (the old path answered 504 at 22 s)`);
    assert.ok(headersAt < 1_000, `headers only at ${headersAt} ms`);
    const { chunks, text, endAt } = await readAll(res);
    assert.ok(chunks.length >= 2 && chunks[0].text.trim() === "" && chunks[0].text.length > 0 && chunks[0].at < 1_000,
      `first byte must be whitespace sent at once, got ${JSON.stringify(chunks[0])}`);
    assert.ok(endAt > 22_000 && endAt < 30_000, `answer at ${endAt} ms`);
    const data = JSON.parse(text);
    assert.equal(callerSees(res.status, data), "answer", `body ${text.trim().slice(0, 120)}`);
    const rows = usage.map((r) => `${r.upstream}:${r.status}`);
    assert.ok(rows.includes("messages:timeout") && rows.includes("gemini_json:ok"), `usage rows ${rows}`);
    assert.ok(!rows.some((r) => r.endsWith(":deadline")), `no deadline row expected, got ${rows}`);
    assert.equal(reports.filter((e) => e.status >= 500).length, 0, "nothing reported as broken");
    const [ok, bad, ms] = await counted(op);
    assert.deepEqual([ok, bad], [1, 0], `watcher count ok/failed ${ok}/${bad}`);
    assert.ok(ms > 22_000, `counted with ${ms} ms: the moment the first space went out, not when the answer did`);
  });
}

// ---- 2. every provider fails ---------------------------------------------------
for (const op of ["market-mood", "portfolio-digest", "report-card"]) {
  await check(`${op}: every provider fails, the body says so and the watcher hears a 502`, async () => {
    scene.gemini = "fail";
    const { value: res } = await until(call(op));
    const { text } = await readAll(res);
    const data = JSON.parse(text);
    assert.equal(data.error, "generation_failed", text.trim());
    assert.equal(callerSees(res.status, data), "failure");
    const ev = reports.find((e) => e.status === 502);
    assert.ok(ev && ev.route === `/api/ai?op=${op}` && ev.ms >= 14_000, `report ${JSON.stringify(reports)}`);
    const [ok, bad] = await counted(op);
    assert.deepEqual([ok, bad], [0, 1], `watcher count ok/failed ${ok}/${bad}: one request, one failure`);
  });
}

// ---- 3. a provider that never answers ------------------------------------------
await check("market-mood: a hung fallback still ends at the hard bound, reported as a timeout", async () => {
  scene.gemini = "hang";
  const { value: res } = await until(call("market-mood"));
  const { text, endAt } = await readAll(res);
  const data = JSON.parse(text);
  assert.deepEqual({ error: data.error, retry: data.retry }, { error: "timeout", retry: true }, text.trim());
  assert.equal(callerSees(res.status, data), "failure");
  assert.ok(endAt >= 45_000 && endAt < 47_000, `ended at ${endAt} ms`);
  assert.ok(usage.some((r) => r.status === "deadline"), `usage ${usage.map((r) => r.status)}`);
  const ev = reports.find((e) => e.status === 504);
  assert.ok(ev && ev.kind === "timeout" && ev.route === "/api/ai?op=market-mood", `report ${JSON.stringify(reports)}`);
  const [ok, bad, ms] = await counted("market-mood");
  assert.deepEqual([ok, bad], [0, 1], `watcher count ok/failed ${ok}/${bad}`);
  assert.ok(ms >= 45_000, `counted with ${ms} ms`);
});

// ---- 4. cached answer ------------------------------------------------------------
for (const op of ["market-mood", "portfolio-digest", "report-card"]) {
  await check(`${op}: a cached answer is plain JSON at once`, async () => {
    scene.cached = { narrative: "Saved paragraph.", temperature: "mild", mood: "flat" };
    const { value: res, at } = await until(call(op));
    const text = await res.text();
    assert.equal(res.status, 200);
    // No timer is waited on: the stream's first keep-alive would come at 5 s.
    assert.ok(at < 1_000, `took ${at} ms`);
    assert.equal(text[0], "{", `must not stream: ${JSON.stringify(text.slice(0, 20))}`);
    assert.equal(JSON.parse(text).source, "cache");
    const [ok, bad, ms] = await counted(op);
    assert.deepEqual([ok, bad], [1, 0], `watcher count ok/failed ${ok}/${bad}`);
    assert.ok(ms < 1_000, `counted with ${ms} ms`);
  });
}

// ---- 5. other ops keep their deadline ----------------------------------------------
await check("command: still answers 504 timeout at the 22 s deadline", async () => {
  scene.gemini = "hang";
  const { value: res, at } = await until(call("command"));
  assert.equal(res.status, 504);
  assert.ok(at >= 22_000 && at < 23_000, `answered at ${at} ms`);
  assert.equal((await res.json()).error, "timeout");
  const [ok, bad, ms] = await counted("command");
  assert.deepEqual([ok, bad], [0, 1], `watcher count ok/failed ${ok}/${bad}`);
  assert.ok(ms >= 22_000, `counted with ${ms} ms`);
});

console.log = quiet;
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
