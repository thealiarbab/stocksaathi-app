// The outage alarm, after the false alarms of 9 and 10 Dec 2026. Every test
// here fails on the collector as it was before that week's review.
import test from "node:test";
import assert from "node:assert/strict";
import { makeWorld } from "./d1.mjs";
import { ingest, applyIssueChanges, applyParks, kvPut } from "../src/core.js";
import { runPulse, EDGE_MISSES } from "../src/pulse.js";

const MIN = 60_000;
const crash = () => ({ kind: "exception", route: "/api/quote", etype: "KeyError", msg: "'chart'", frames: ["handlers/quote.py:fetch"], who: "aaaaaaaa" });
const sigOf = (w, name) => w.env.DB.prepare("SELECT * FROM sig WHERE sig = ?1").bind(name).first();
const downs = (w) => w.calls("ops_issue_upsert").filter((c) => / is not answering$/.test(c.p.title));
const pulses = async (w, n) => { for (let i = 0; i < n; i++) { await runPulse(w.env, w.deps); w.tick(); } };

test("a 530 from the edge is the watcher's own trouble for the first minutes, an outage once it lasts", async () => {
  const w = makeWorld();
  await pulses(w, 2);
  // As on 10 Dec: 530 on the site and the API for two minutes, twice, with two good minutes between.
  w.downStatus = 530;
  for (let round = 0; round < 2; round++) {
    w.siteUp = w.apiUp = false; await pulses(w, 2);
    w.siteUp = w.apiUp = true; await pulses(w, 2);
  }
  assert.equal(downs(w).length, 0, "it used to open 'not answering' on the second minute");
  assert.equal(w.calls("ops_issue_note").length, 0, "and nothing to recover from");
  // The same answer for minutes on end is a dead address, and that is an outage.
  w.siteUp = false;
  await pulses(w, EDGE_MISSES);
  assert.equal(downs(w).length, 0);
  await pulses(w, 1);
  assert.equal(downs(w).length, 1);
  assert.equal(downs(w)[0].p.title, "The website is not answering");
  // Any other failure still counts on the second miss.
  const w2 = makeWorld();
  await pulses(w2, 1);
  w2.siteUp = false;
  await pulses(w2, 2);
  assert.equal(downs(w2).length, 1);
});

test("a fix being watched is not blamed for the edge's 530, and still is for a real stop", async () => {
  const run = async (status) => {
    const w = makeWorld();
    await ingest(w.env, w.deps, { src: "py", events: [crash()] });
    const fp = w.calls("ops_issue_upsert")[0].p.fp;
    await pulses(w, 12);
    const liveAt = w.t;
    w.pulse = () => ({ ok: true, now: new Date(w.t).toISOString(), conns: 20, max_conn: 60, longest_s: 0, dead: 0, hit: 1, read: 1, ins: { signups: 0, trades: 0, views: 0 },
      watches: [{ attempt_id: 9, issue_id: 100, fp, live_at: new Date(liveAt).toISOString(), expected: {} }] });
    await pulses(w, 4);
    w.downStatus = status; w.siteUp = false;
    await pulses(w, 2);
    w.siteUp = true;
    await pulses(w, 8);
    return w.calls("ops_attempt_verdict").map((c) => c.p.verdict);
  };
  assert.deepEqual(await run(530), [null], "the watch window passes");
  assert.equal((await run(503))[0], "made_worse");
});

test("a parked outage alarm is back on its first report, every time", async () => {
  const w = makeWorld();
  await pulses(w, 1);
  w.siteUp = false; await pulses(w, 2);
  const fp = downs(w)[0].p.fp;
  w.siteUp = true; await pulses(w, 4);
  const park = async () => {
    await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "ignored", parked: true }]);
    await applyParks(w.env, w.deps, [{ id: 100, fp }]);
    assert.ok((await sigOf(w, "pulse|site_down")).parked_at);
  };
  await park();                                   // judged a false alarm
  w.tick(3 * 24 * 60 * MIN);
  await pulses(w, 1);
  w.siteUp = false; await pulses(w, 2);           // a real outage, two minutes old
  assert.equal(downs(w).length, 2, "it used to need eleven failed minutes in one day");
  assert.equal(downs(w)[1].p.event, "unpark");
  let row = await sigOf(w, "pulse|site_down");
  assert.equal(row.state, "open"); assert.equal(row.parked_at, null);
  w.siteUp = true; await pulses(w, 4);
  await park();                                   // parked again the same day
  w.siteUp = false; await pulses(w, 2);
  assert.equal(downs(w).length, 3, "and the same day's second outage is told as well");
  // A parked rate signal still waits for a day well above its rate.
  const w2 = makeWorld();
  await ingest(w2.env, w2.deps, { src: "py", events: [crash()] });
  const fp2 = w2.calls("ops_issue_upsert")[0].p.fp;
  await applyIssueChanges(w2.env, w2.deps, [{ fp: fp2, id: 100, status: "ignored", parked: true }]);
  await applyParks(w2.env, w2.deps, [{ id: 100, fp: fp2 }]);
  w2.tick(24 * 60 * MIN);
  await ingest(w2.env, w2.deps, { src: "py", events: [crash(), crash()] });
  assert.equal(w2.calls("ops_issue_upsert").length, 1);
});

test("an alarm first seen in a drill loses the [TEST] title at the first real outage; a drill still says [TEST]", async () => {
  const w = makeWorld();
  const drill = (mins) => kvPut(w.env, "state", { test: { until: w.t + mins * MIN, api: "https://site.test/api/__ops_watch_test_" } }, w.t).run();
  await drill(3);
  await pulses(w, 3);
  assert.equal(downs(w).length, 1);
  assert.equal(downs(w)[0].p.title, "[TEST] The API is not answering");
  const fp = downs(w)[0].p.fp;
  await pulses(w, 5);                              // the drill is over, the API answers
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "ignored", parked: true }]);
  await applyParks(w.env, w.deps, [{ id: 100, fp }]);
  w.apiUp = false; await pulses(w, 2);            // a real outage
  assert.equal(downs(w).length, 2);
  assert.equal(downs(w)[1].p.title, "The API is not answering", "it used to go out as a test");
  assert.equal((await sigOf(w, "pulse|api_down")).title, "The API is not answering");
  w.apiUp = true; await pulses(w, 4);
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "ignored", parked: true }]);
  await applyParks(w.env, w.deps, [{ id: 100, fp }]);
  const st = JSON.parse((await w.env.DB.prepare("SELECT v FROM kv WHERE k = 'state'").first()).v);
  await kvPut(w.env, "state", { ...st, test: { until: w.t + 3 * MIN, api: "https://site.test/api/__ops_watch_test_" } }, w.t).run();
  await pulses(w, 3);
  assert.equal(downs(w).at(-1).p.title, "[TEST] The API is not answering");
  assert.equal((await sigOf(w, "pulse|api_down")).title, "The API is not answering", "the stored title stays the real one");
});
