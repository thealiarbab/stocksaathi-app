#!/usr/bin/env node
/**
 * pregen-crashes.mjs — pre-generate the top-10 crash-replay scenarios.
 *
 * Run when:
 *   1. After initial deploy of the perf/03-pregen-top10 PR (one-shot).
 *   2. Any time CURRENT_PROMPT_VERSION bumps in customCrash.js (re-run).
 *   3. After Supabase ai_response_cache table is wiped or migrated.
 *
 * What it does:
 *   For each of the top-10 well-known Indian market events, runs the
 *   identical three-phase generation flow that customCrash.js runs in
 *   the browser, and writes the result to the shared crash_replay
 *   bucket via /api/ai?op=cache-put. The next user who types any of
 *   these phrasings hits the cache instead of paying for a 5–6 s LLM
 *   round-trip. See PERF_AUDIT §1 (item #1) and §4.
 *
 * Why a Node script (not a button in admin.js):
 *   - Reproducible: CI can run it, no manual click-through.
 *   - Fail-fast: any single event that errors gets reported; partial
 *     progress is preserved in cache.
 *   - Service-role-safe: hits the live /api/ai?op=cache-put which uses
 *     SUPABASE_SERVICE_ROLE_KEY server-side, bypassing RLS.
 *
 * The instructions, the version, the key and the shape of a replay come from
 * js/features/customCrash.js, so a replay made here is the one a student's
 * own browser would make.
 *
 * Run:
 *   node scripts/pregen-crashes.mjs                    # against prod
 *   node scripts/pregen-crashes.mjs --base http://localhost:7348
 *   node scripts/pregen-crashes.mjs --only "covid"      # one event
 *   node scripts/pregen-crashes.mjs --dry-run           # don't cache-put
 *
 * No external deps. Node 22 (customCrash.js is an ES module without a type).
 */

import { CURRENT_PROMPT_VERSION, SYSTEM_PROMPT, buildScenario, queryHash, replayWindow, reshape } from "../js/features/customCrash.js";

// Top 10 — canonical phrasings + their date brackets. The script trusts
// these brackets directly and skips the Phase A LLM call (the audit's
// item #2 codifies this for the live path; here we hardcode for pregen
// determinism).
const EVENTS = [
  { phrase: "Harshad Mehta 1992",            startIso: "1992-04-01", endIso: "1992-08-31", symbol: "^BSESN" },
  { phrase: "Dot Com 2000",                  startIso: "2000-03-13", endIso: "2000-06-30", symbol: "^NSEI"  },
  { phrase: "Global Financial Crisis 2008",  startIso: "2008-09-15", endIso: "2009-03-31", symbol: "^NSEI"  },
  { phrase: "Satyam scandal 2009",           startIso: "2009-01-06", endIso: "2009-04-30", symbol: "SATYAMCOMP.NS" },
  { phrase: "IL&FS collapse 2018",           startIso: "2018-09-04", endIso: "2019-01-31", symbol: "^NSEI"  },
  { phrase: "DHFL crisis 2019",              startIso: "2019-06-04", endIso: "2019-12-31", symbol: "DHFL.NS" },
  { phrase: "YES Bank moratorium 2020",      startIso: "2020-03-05", endIso: "2020-07-31", symbol: "YESBANK.NS" },
  { phrase: "COVID March 2020",              startIso: "2020-02-20", endIso: "2020-08-31", symbol: "^NSEI"  },
  { phrase: "Paytm IPO Nov 2021",            startIso: "2021-11-18", endIso: "2022-04-30", symbol: "PAYTM.NS" },
  { phrase: "Adani Hindenburg Jan 2023",     startIso: "2023-01-24", endIso: "2023-06-30", symbol: "ADANIENT.NS" },
];

function formatIsoToLabel(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  } catch { return iso; }
}

function parseJsonLoose(text) {
  if (typeof text !== "string") return null;
  try { return JSON.parse(text); } catch {}
  const m = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (m) { try { return JSON.parse(m[1]); } catch {} }
  const f = text.indexOf("{"), l = text.lastIndexOf("}");
  if (f >= 0 && l > f) { try { return JSON.parse(text.slice(f, l + 1)); } catch {} }
  return null;
}

// CLI
const args = process.argv.slice(2);
function flag(name, def = null) {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return def;
  return args[i + 1] ?? true;
}
const BASE = String(flag("base", "https://stocksaathi.co.in")).replace(/\/$/, "");
// cache-put only accepts a signed-in user or the admin token.
const ADMIN_TOKEN = String(process.env.ADMIN_TOKEN || "").trim();
const ONLY = flag("only", null);
const DRY  = flag("dry-run", false) === true || flag("dry-run", false) === "true";
if (!DRY && !ADMIN_TOKEN) {
  console.error("Set ADMIN_TOKEN (same value as on Vercel) to write the cache, or pass --dry-run.");
  process.exit(1);
}

console.log(`Pre-generating crash replays against ${BASE} (version ${CURRENT_PROMPT_VERSION})`);
if (DRY) console.log("DRY RUN — will not write to cache");

let okCount = 0;
let skipCount = 0;
let errCount = 0;

for (const ev of EVENTS) {
  if (ONLY && !ev.phrase.toLowerCase().includes(String(ONLY).toLowerCase())) continue;

  const hash = await queryHash(ev.phrase);
  process.stdout.write(`  [${ev.phrase.padEnd(38)}] hash=${hash.slice(0, 12)}… `);

  // Skip if already cached at this version.
  try {
    const r = await fetch(`${BASE}/api/ai?op=cache-get&bucket=crash_replay&key=${encodeURIComponent(hash)}`);
    if (r.ok) {
      const data = await r.json();
      if (data?.hit && data?.payload?._promptVersion === CURRENT_PROMPT_VERSION) {
        console.log("ALREADY-CACHED");
        skipCount++;
        continue;
      }
    }
  } catch {}

  // Phase B: fetch real history (skip Phase A — we already know the dates).
  let history;
  try {
    const qs = `symbol=${encodeURIComponent(ev.symbol)}&from=${encodeURIComponent(ev.startIso)}&to=${encodeURIComponent(ev.endIso)}`;
    const hr = await fetch(`${BASE}/api/ai?op=history&${qs}`);
    if (!hr.ok) throw new Error(`history_${hr.status}`);
    history = await hr.json();
    if (!history?.points?.length || history.points.length < 5) {
      // Fallback to ^NSEI for delisted/missing tickers (e.g. SATYAMCOMP).
      const qs2 = `symbol=^NSEI&from=${encodeURIComponent(ev.startIso)}&to=${encodeURIComponent(ev.endIso)}`;
      const hr2 = await fetch(`${BASE}/api/ai?op=history&${qs2}`);
      if (!hr2.ok) throw new Error(`history_fallback_${hr2.status}`);
      history = await hr2.json();
      ev.symbol = "^NSEI";
    }
    // Real closes only, at most 140 days: the same window the website draws.
    const cut = replayWindow(history?.points, ev);
    if (cut.points.length < 5) throw new Error("no_history");
    history.points = cut.points;
    Object.assign(ev, cut.bracket);   // the dates follow the cut
  } catch (e) {
    console.log(`HISTORY-FAIL (${e.message})`);
    errCount++;
    continue;
  }

  const closes = history.points.map(p => p.c);
  const dates = history.points.map(p => p.d);
  const startIdx = closes[0];
  const troughIdx = Math.min(...closes);
  const endIdx = closes[closes.length - 1];
  const troughDayIdx = closes.indexOf(troughIdx);
  const realDropPct = ((troughIdx - startIdx) / startIdx) * 100;

  if (realDropPct >= -2) {
    console.log(`NOT-A-CRASH (real move ${realDropPct.toFixed(1)}%)`);
    errCount++;
    continue;
  }

  // Phase C: narrative
  const step = Math.max(1, Math.floor(closes.length / 30));
  const sample = [];
  for (let i = 0; i < closes.length; i += step) {
    sample.push(`${i}=${dates[i]}@${Math.round(closes[i] * 100) / 100}`);
  }
  const factsBlock = [
    `SYMBOL: ${history.symbol}`,
    `DATE RANGE: ${dates[0]} to ${dates[dates.length - 1]}`,
    `TOTAL TRADING DAYS: ${closes.length}`,
    `START CLOSE: ${Math.round(startIdx * 100) / 100} (day 0)`,
    `TROUGH CLOSE: ${Math.round(troughIdx * 100) / 100} (day ${troughDayIdx}, ${dates[troughDayIdx]})`,
    `END CLOSE: ${Math.round(endIdx * 100) / 100} (day ${closes.length - 1})`,
    `REAL DROP: ${realDropPct.toFixed(2)}% from start to trough`,
    `SAMPLED CLOSES (day=date@price): ${sample.join(", ")}`,
  ].join("\n");
  const userMsg = `Event description from user: "${ev.phrase}"\n\nREAL MARKET DATA (use these exact numbers, not your memory):\n${factsBlock}`;

  let meta = null;
  for (const temperature of [0.2, 0.55]) {
    try {
      const cr = await fetch(`${BASE}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Origin": "https://stocksaathi.co.in" },
        body: JSON.stringify({
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userMsg },
          ],
          temperature,
          max_tokens: 2000,
          response_format: { type: "json_object" },
          profile: "json",
        }),
      });
      if (!cr.ok) continue;
      const body = await cr.json();
      const text = body?.choices?.[0]?.message?.content;
      const parsed = parseJsonLoose(text);
      if (parsed && !parsed.error) { meta = parsed; break; }
    } catch {}
  }
  if (!meta) {
    console.log("PHASE-C-FAIL");
    errCount++;
    continue;
  }

  // Overwrite hallucinated numbers with real ones (same as customCrash.js).
  meta.startIndex = Math.round(startIdx * 100) / 100;
  meta.troughIndex = Math.round(troughIdx * 100) / 100;
  meta.endIndex = Math.round(endIdx * 100) / 100;
  meta.troughDay = troughDayIdx;
  meta.totalDays = history.points.length;
  meta.indexDrop = Math.round(realDropPct * 10) / 10;
  meta.startLabel = (!ev.cut && meta.startLabel) || formatIsoToLabel(ev.startIso);
  meta.endLabel = (!ev.cut && meta.endLabel) || formatIsoToLabel(ev.endIso);

  meta.keyMoments = Array.isArray(meta.keyMoments) ? meta.keyMoments : [];
  reshape(meta);
  meta._realCloses = closes;
  meta._realDates = dates;
  const scenario = buildScenario(meta, hash);
  scenario._promptVersion = CURRENT_PROMPT_VERSION;

  if (DRY) {
    console.log(`DRY-OK (id=${scenario.id}, ${scenario.frames.length} frames)`);
    okCount++;
    continue;
  }

  // Cache write.
  try {
    const pr = await fetch(`${BASE}/api/ai?op=cache-put`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${ADMIN_TOKEN}` },
      body: JSON.stringify({
        bucket: "crash_replay",
        key: hash,
        display: ev.phrase.slice(0, 200),
        payload: scenario,
      }),
    });
    if (!pr.ok) throw new Error(`put_${pr.status}`);
    console.log(`OK (id=${scenario.id})`);
    okCount++;
  } catch (e) {
    console.log(`PUT-FAIL (${e.message})`);
    errCount++;
  }
}

console.log(`\nPre-gen complete: ${okCount} written, ${skipCount} already-cached, ${errCount} errors`);
process.exit(errCount > 0 ? 1 : 0);
