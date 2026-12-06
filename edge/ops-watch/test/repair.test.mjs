// The repairs of 29 Nov 2026, each replayed against the fake world. Every
// test here fails on the collector as it was before that day.
import test from "node:test";
import assert from "node:assert/strict";
import { makeWorld } from "./d1.mjs";
import { ingest, record, applyIssueChanges, applyParks, flushOutbox, splitByBuild, OLD_TAB } from "../src/core.js";
import { runPulse, COLLECTOR_V } from "../src/pulse.js";
import { decide, fixVerdict, lagOf, wellAbove } from "../src/rules.js";
import { describe, routeLabel } from "../src/signature.js";
import { runGate, setPaused, setUsage, gateView } from "../src/gaterun.js";
import { ROUTE } from "../src/robot.js";

const MIN = 60_000, HOUR = 3600_000, DAY = 86400_000;
const iso = (t) => new Date(t).toISOString();
const crash = (over = {}) => ({ kind: "exception", route: "/api/quote", etype: "KeyError", msg: "'chart'", frames: ["handlers/quote.py:fetch"], who: "aaaaaaaa", ...over });
const sigRow = (w, fp) => w.env.DB.prepare("SELECT * FROM sig WHERE fp = ?1").bind(fp).first();
const gateRow = (w, fp) => w.env.DB.prepare("SELECT * FROM gate WHERE fp = ?1").bind(fp).first();
const fpOf = async (w, like) => (await w.env.DB.prepare("SELECT fp FROM sig WHERE sig LIKE ?1").bind(like).first())?.fp;
const BASE = (w) => ({ ok: true, now: iso(w.t), conns: 20, max_conn: 60, longest_s: 0, dead: 0, hit: 1, read: 1, ins: { signups: 0, trades: 0, views: 0 } });
const verdicts = (w) => w.calls("ops_attempt_verdict").filter((c) => c.p.verdict).map((c) => c.p);
// What the watcher's own checks report (a missed job, a vital sign).
const own = (sig, kind, n = 1) => ({ d: { sig, src: sig.split("|")[0], kind, route: sig.split("|")[1], title: `${sig} (test)`, trusted: 1 }, n, who: new Set(), first: { t: 0 }, last: { t: 0 } });
// A stylesheet that failed to load, as a browser tab on build `b` reports it.
const cssFail = (b) => ({ kind: "error", target: "load failed: link /assets/coach.11112222.css", props: b ? { b } : {}, path: "/stocks/X" });
const visit = (w, i, b, ev = cssFail) => ingest(w.env, w.deps, { src: "browser", vid: `visitor${String(i).padStart(5, "0")}`, events: [ev(b)] });
const OLD = "aaa1111", NEW = "bbb2222";

// ---------- 1. a fix is judged by rate, on reports that can speak about it ----------

test("verdict by rate: one repeat after a sharp fall is not 'no effect'; a day is waited for browsers and vital signs", () => {
  // Attempt 28: 20 times in the 7 days before, once in the 33 hours after.
  const before = { hits: 20, firstSeen: 0, lastSeen: 7 * DAY, activity: 0 };
  assert.equal(fixVerdict(before, { ms: 33 * HOUR, hits: 1, quietMs: 20 * HOUR, liveMs: 33 * HOUR }, { wait: 24 * HOUR }).verdict, null);
  // Attempt 30: two repeats 27 minutes after going live.
  const early = fixVerdict(before, { ms: 27 * MIN, hits: 2 }, { wait: 24 * HOUR });
  assert.equal(early.verdict, null); assert.match(early.why, /judged on the rate once 24 h have passed/);
  // The same rate as before, a day later: that is "no effect".
  const same = fixVerdict(before, { ms: 24 * HOUR, hits: 3, quietMs: HOUR }, { wait: 24 * HOUR });
  assert.equal(same.verdict, "no_effect"); assert.match(same.why, /3 repeat\(s\) in 24 h, against 2\.9 expected at the old rate/);
  // Down to a trickle and then quiet for long enough: held, the clock having restarted at the last repeat.
  const busy = { hits: 40, firstSeen: 0, lastSeen: 4 * HOUR, activity: 4000 };
  const held = fixVerdict(busy, { ms: 60 * HOUR, hits: 1, activity: 30000, quietMs: 30 * HOUR, quietActivity: 9000 });
  assert.equal(held.verdict, "held");
  assert.equal(fixVerdict(busy, { ms: 60 * HOUR, hits: 1, activity: 30000, quietMs: 5 * HOUR, quietActivity: 9000 }).verdict, null, "the quiet clock restarted five hours ago");
  // Lower but never quiet: said so after 14 days, not left hanging.
  const tail = fixVerdict(before, { ms: 14 * DAY, hits: 5, quietMs: HOUR, liveMs: 14 * DAY }, { wait: 24 * HOUR });
  assert.equal(tail.verdict, "no_effect"); assert.match(tail.why, /lower but not gone after 14 days/);
  // Too rare to prove by counting: twice, four days apart, asks for 40 quiet
  // days, and a change is watched for 21. Never seen again in 14 days of
  // watching: held (its next report reopens it), not left "fix live" for good.
  const twice = { hits: 2, firstSeen: 0, lastSeen: 4 * DAY, activity: 0 };
  assert.equal(fixVerdict(twice, { ms: 13 * DAY, hits: 0 }).verdict, null, "not before 14 days");
  const rare = fixVerdict(twice, { ms: 14 * DAY + HOUR, hits: 0 });
  assert.equal(rare.verdict, "held"); assert.match(rare.why, /no repeat in 14 days of watching.*next report reopens it/);
  // The same for one failure of a nightly job, fixed four days later (attempt
  // 34): page activity since can never add up to five expected repeats.
  const once = { hits: 1, firstSeen: 0, lastSeen: 0, activity: 400_000 };
  assert.match(fixVerdict(once, { ms: 5 * DAY, hits: 0, activity: 500_000 }).why, /too little traffic/);
  assert.equal(fixVerdict(once, { ms: 14 * DAY + HOUR, hits: 0, activity: 1_400_000 }).verdict, "held");
  // One repeat inside those 14 days is not "no repeat": the old rules decide.
  assert.equal(fixVerdict(twice, { ms: 14 * DAY + HOUR, hits: 1, quietMs: 2 * DAY, liveMs: 13 * DAY }, { wait: HOUR }).verdict, null);
  // Who waits how long.
  assert.deepEqual(lagOf({ src: "browser", kind: "error" }), { settle: 10 * MIN, wait: 24 * HOUR, builds: true });
  assert.deepEqual(lagOf({ src: "vital", kind: "vital" }), { settle: 3 * HOUR, wait: 24 * HOUR, builds: false });
  assert.deepEqual(lagOf({ src: "py", kind: "exc" }), { settle: 10 * MIN, wait: HOUR, builds: false });
});

test("reports by build: older than the fix, or from a tab that names none, cannot speak about it", () => {
  const times = new Map([[OLD, 1000], [NEW, 5000]]);
  assert.deepEqual(splitByBuild(new Map([[OLD, 3], [NEW, 2], [OLD_TAB, 4]]), { fixAt: 5000, times }), { fresh: 2, stale: 7 });
  assert.deepEqual(splitByBuild(new Map([["", 4]]), { fixAt: 5000, times }), { fresh: 4, stale: 0 }, "while no tab names its build, every report counts");
  // A build the watcher never saw deploy: old only if the signature was already coming from it.
  assert.deepEqual(splitByBuild(new Map([["ccc3333", 2]]), { fixAt: 5000, times, firstSeen: new Map([["ccc3333", 900]]) }), { fresh: 0, stale: 2 });
  assert.deepEqual(splitByBuild(new Map([["ccc3333", 2]]), { fixAt: 5000, times, firstSeen: new Map([["ccc3333", 6000]]) }), { fresh: 2, stale: 0 });
});

// A browser-reported issue with a fix that went live in build NEW.
async function browserFix(w) {
  await ingest(w.env, w.deps, { src: "js", deploy: OLD, events: [] });
  for (let i = 0; i < 3; i++) await visit(w, i, OLD);
  const fp = w.calls("ops_issue_upsert")[0].p.fp;
  for (let i = 0; i < 12; i++) { await runPulse(w.env, w.deps); w.tick(); }
  const liveAt = w.t;
  w.pulse = () => ({ ...BASE(w), watches: [{ attempt_id: 7, issue_id: 100, fp, live_at: iso(liveAt), change_ref: `${NEW}abc / stylesheet recovery`, expected: {} }] });
  w.tick(2 * MIN);
  await ingest(w.env, w.deps, { src: "js", deploy: NEW, events: [] });
  for (let i = 0; i < 25; i++) { await runPulse(w.env, w.deps); w.tick(); }   // the watch window and the settle time pass
  return { fp, liveAt };
}

test("a fix for something browsers report: tabs still on the old build do not make it 'no effect'", async () => {
  const w = makeWorld();
  await browserFix(w);
  for (let i = 10; i < 13; i++) await visit(w, i, OLD);     // three tabs opened before the fix
  for (let i = 20; i < 22; i++) await visit(w, i, null);    // two that name no build at all: older still
  for (let i = 0; i < 80; i++) { w.tick(30 * MIN); await runPulse(w.env, w.deps); }
  const v = verdicts(w);
  assert.equal(v.length, 1, v.map((x) => `${x.verdict}: ${x.note}`).join(" | "));
  assert.equal(v[0].verdict, "held");
  assert.match(v[0].note, /5 report\(s\) from older builds left out/);
  assert.equal(v[0].after.hits_since, 0); assert.equal(v[0].after.stale_hits, 5);
  assert.equal(v[0].v, COLLECTOR_V);
});

test("the same failure from the build that holds the fix: judged 'no effect', but only after a day", async () => {
  const w = makeWorld();
  await browserFix(w);
  for (let i = 10; i < 13; i++) await visit(w, i, NEW);
  for (let i = 0; i < 40; i++) { w.tick(30 * MIN); await runPulse(w.env, w.deps); }      // 20 hours
  assert.equal(verdicts(w).length, 0, "three repeats in the first hours are not judged yet");
  for (let i = 0; i < 12; i++) { w.tick(30 * MIN); await runPulse(w.env, w.deps); }      // past 24 hours
  const v = verdicts(w);
  assert.equal(v.length, 1); assert.equal(v[0].verdict, "no_effect"); assert.match(v[0].note, /not clearly lower/);
});

test("a vital sign: what its check reports in the first three hours still looks back over the time before the fix", async () => {
  const w = makeWorld();
  await record(w.env, w.deps, [own("vital|signups|stuck", "vital")], {});
  const fp = w.calls("ops_issue_upsert")[0].p.fp;
  for (let i = 0; i < 20; i++) { await runPulse(w.env, w.deps); w.tick(); }
  await record(w.env, w.deps, [own("vital|signups|stuck", "vital")], {});
  const liveAt = w.t;
  w.pulse = () => ({ ...BASE(w), watches: [{ attempt_id: 30, issue_id: 100, fp, live_at: iso(liveAt), change_ref: "35a0a86", expected: {} }] });
  // The check runs every ten minutes and looks back 30 and 60 minutes: it
  // goes on reporting for most of an hour after the cause is gone.
  for (let m = 1; m <= 60; m++) {
    w.tick(); await runPulse(w.env, w.deps);
    if (m === 26 || m === 36 || m === 46) await record(w.env, w.deps, [own("vital|signups|stuck", "vital")], {});
  }
  for (let i = 0; i < 46; i++) { w.tick(30 * MIN); await runPulse(w.env, w.deps); }       // one day in
  assert.equal(verdicts(w).length, 0, "no verdict from the leftovers (it used to be 'no effect' 27 minutes in)");
  for (let i = 0; i < 12; i++) { w.tick(30 * MIN); await runPulse(w.env, w.deps); }       // three hours of settling plus a quiet day
  const v = verdicts(w);
  assert.equal(v.length, 1); assert.equal(v[0].verdict, "held"); assert.equal(v[0].after.hits_since, 0);
});

test("a verdict that was taken back is judged again from the counts, not by rerunning the first ten minutes over days", async () => {
  const w = makeWorld();
  await ingest(w.env, w.deps, { src: "py", events: [crash()] });
  const fp = w.calls("ops_issue_upsert")[0].p.fp;
  for (let i = 0; i < 12; i++) { await runPulse(w.env, w.deps); w.tick(); }
  const liveAt = w.t;
  w.tick(2 * DAY);
  // Something unrelated crashed three times in those two days.
  await ingest(w.env, w.deps, { src: "py", events: Array(3).fill(crash({ route: "/api/portfolio", etype: "NameError", msg: "name 'x' is not defined" })) });
  w.pulse = () => ({ ...BASE(w), watches: [{ attempt_id: 28, issue_id: 100, fp, live_at: iso(liveAt), change_ref: "abdcd92", expected: {}, rejudged: true }] });
  for (let i = 0; i < 20; i++) { await runPulse(w.env, w.deps); w.tick(); }
  // It used to say "made worse" here (one new crash signature since the
  // change went live), which mails the owner and asks for the change to be
  // undone. Now: the problem itself has not been seen in those two days.
  const said = w.calls("ops_attempt_verdict").map((c) => c.p);
  assert.deepEqual(said.map((x) => x.verdict), ["held"]);
  assert.match(said[0].note, /quiet for 48 h/);
  assert.equal(w.calls("ops_db_pulse")[0].p.v, COLLECTOR_V, "the database is told which collector asks");
});

test("fixed, then a report from a tab still on the old build: not a comeback; from the new build: a comeback", async () => {
  const w = makeWorld();
  await ingest(w.env, w.deps, { src: "js", deploy: OLD, events: [] });
  for (let i = 0; i < 3; i++) await visit(w, i, OLD);
  const fp = w.calls("ops_issue_upsert")[0].p.fp;
  w.tick(HOUR);
  await ingest(w.env, w.deps, { src: "js", deploy: NEW, events: [] });
  w.tick(DAY);
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "fixed", fixed_at: iso(w.t), fix_commit: `${NEW}0001` }]);
  assert.equal((await sigRow(w, fp)).fix_deploy, NEW, "the commit of the fix names its build");
  w.tick(3 * HOUR);
  await visit(w, 30, OLD);
  await visit(w, 31, null);
  assert.equal(w.calls("ops_issue_upsert").length, 1, "an old tab and one that names no build say nothing about the fix");
  assert.equal((await sigRow(w, fp)).state, "fixed");
  await visit(w, 32, NEW);
  assert.equal(w.calls("ops_issue_upsert").at(-1).p.event, "regress");
  // Unit: the rule itself.
  const fixed = { state: "fixed", kind: "error", fixed_at: 0 };
  assert.equal(decide(fixed, { hits: 1, people: 1 }, { now: DAY, oldBuildsOnly: true }).action, "none");
  assert.equal(decide(fixed, { hits: 1, people: 1 }, { now: DAY, oldBuildsOnly: false }).action, "regress");
});

// ---------- 2. "not a bug" is final: parked, with the rate it was parked at ----------

test("parked: the rate is measured and sent back; it reopens only when a day goes well above it", async () => {
  const w = makeWorld();
  // A new job reported as missed before its first slot: two reports, a false alarm.
  await record(w.env, w.deps, [own("cron|nightly|missed", "cron_missed", 2)], {});
  const fp = w.calls("ops_issue_upsert")[0].p.fp;
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "ignored", parked: true }]);
  assert.equal(await applyParks(w.env, w.deps, [{ id: 100, fp }]), 1);
  let row = await sigRow(w, fp);
  assert.equal(row.state, "ignored"); assert.equal(row.park_hits, 2); assert.equal(row.park_people, 0); assert.ok(row.parked_at);
  assert.deepEqual(w.calls("ops_park_rate")[0].p, { fp, hits_day: 2, people_day: 0 });
  // Asked again (the answer was lost): the same figures, not measured anew.
  w.tick(DAY);
  await record(w.env, w.deps, [own("cron|nightly|missed", "cron_missed", 5)], {});
  await applyParks(w.env, w.deps, [{ id: 100, fp }]);
  assert.deepEqual(w.calls("ops_park_rate")[1].p, { fp, hits_day: 2, people_day: 0 });
  assert.equal(w.calls("ops_issue_upsert").length, 1, "five reports in a day is not well above two");
  // The job really stops running: a report every five minutes. Back within the hour.
  await record(w.env, w.deps, [own("cron|nightly|missed", "cron_missed", 7)], {});
  const up = w.calls("ops_issue_upsert").at(-1).p;
  assert.equal(up.event, "unpark"); assert.equal(up.evidence.today.hits, 12);
  row = await sigRow(w, fp);
  assert.equal(row.state, "open"); assert.equal(row.parked_at, null); assert.equal(row.park_hits, null);
  const g = await gateRow(w, fp);
  assert.equal(g.state, "new", "and the judge looks at it afresh");
  await record(w.env, w.deps, [own("cron|nightly|missed", "cron_missed", 9)], {});
  assert.equal(w.calls("ops_issue_upsert").filter((c) => c.p.event === "unpark").length, 1, "once, not on every later report");
});

test("parked, reported by browsers: counted in different people, so one noisy visitor cannot reopen it", async () => {
  const w = makeWorld();
  const jsErr = () => ({ kind: "error", target: "x is not defined", props: { src: "/assets/core.11112222.js:1:5" }, path: "/" });
  for (let i = 0; i < 4; i++) await visit(w, i, null, jsErr);
  const fp = w.calls("ops_issue_upsert")[0].p.fp;
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "ignored", parked: true }]);
  await applyParks(w.env, w.deps, [{ id: 100, fp }]);
  assert.equal((await sigRow(w, fp)).park_people, 4);
  w.tick(DAY);
  await ingest(w.env, w.deps, { src: "browser", vid: "visitor00099", events: [{ ...jsErr(), props: { src: "/assets/core.11112222.js:1:5", rep: 499 } }] });
  for (let i = 10; i < 20; i++) await visit(w, i, null, jsErr);            // 11 people today
  assert.equal(w.calls("ops_issue_upsert").length, 1, "500 reports from one visitor, 11 people in all: under three times the 4 it was parked at");
  await visit(w, 20, null, jsErr);                                          // the 12th
  assert.equal(w.calls("ops_issue_upsert").at(-1).p.event, "unpark");
  // The rule, in numbers.
  assert.equal(wellAbove({ trusted: 0, park_people: 20 }, { people: 59, hits: 9000 }), false);
  assert.equal(wellAbove({ trusted: 0, park_people: 20 }, { people: 60 }), true);
  assert.equal(wellAbove({ trusted: 0, park_people: 0 }, { people: 4 }), false);
  assert.equal(wellAbove({ trusted: 0, park_people: 0 }, { people: 5 }), true);
  assert.equal(wellAbove({ trusted: 1, park_hits: 0 }, { hits: 9 }), false);
  assert.equal(wellAbove({ trusted: 1, park_hits: 0 }, { hits: 10 }), true);
  assert.equal(wellAbove({ trusted: 1, park_hits: 100 }, { hits: 299 }), false);
});

test("a park ends when the issue leaves 'ignored' or gets a mute with an end date instead", async () => {
  const w = makeWorld();
  await record(w.env, w.deps, [own("cron|nightly|missed", "cron_missed", 2)], {});
  const fp = w.calls("ops_issue_upsert")[0].p.fp;
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "ignored", parked: true }]);
  await applyParks(w.env, w.deps, [{ id: 100, fp }]);
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "ignored", parked: false }]);     // muted for 7 days instead
  let row = await sigRow(w, fp);
  assert.equal(row.state, "ignored"); assert.equal(row.parked_at, null);
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "ignored", parked: true }]);
  await applyParks(w.env, w.deps, [{ id: 100, fp }]);
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "open" }]);                        // the owner reopened it
  row = await sigRow(w, fp);
  assert.equal(row.state, "open"); assert.equal(row.parked_at, null);
});

// ---------- 5 and 6. a start that never ran; one row per start ----------

const on = (w) => setPaused(w.env, w.deps, false);

test("a start that never ran: the owner is told once, it is not repeated every hour, and it is not booked as a run", async () => {
  const w = makeWorld(); await on(w);
  await ingest(w.env, w.deps, { src: "py", events: [crash()] });        // one crash, one person: a look after half an hour
  const fp = await fpOf(w, "py|exc|%");
  await runGate(w.env, w.deps);
  w.tick(31 * MIN); await runGate(w.env, w.deps);
  assert.equal(w.wakes.length, 1);
  const run = /^run: (w[0-9a-z]+) /m.exec(w.wakes[0])?.[1];
  assert.ok(run, "the start message carries the run's reference");
  assert.equal(w.calls("ops_run_start")[0].p.run, run);
  assert.equal(w.calls("ops_run_start")[0].p.limits, null, "no reading was posted: no number is made up");
  // Nothing claims it. Four and a half hours pass, minute by minute.
  for (let i = 0; i < 270; i++) { w.tick(); await runGate(w.env, w.deps); }
  assert.equal(w.wakes.length, 1, "27 Nov 2026: the same issue was started six times, an hour apart");
  assert.equal(w.mails.length, 1); assert.match(w.mails[0].title, /was started but did not run/);
  assert.match(w.mails[0].body, /Nothing more is started until a new limit reading arrives or /);
  const g = await gateRow(w, fp);
  assert.equal(g.state, "hold"); assert.equal(g.why, "unpicked"); assert.equal(g.wakes, 0, "a start that never ran does not use up one of the issue's three");
  const mark = w.calls("ops_run_start").at(-1).p;
  assert.deepEqual(mark, { run, unpicked: true }, "the database is told the start never ran");
  let view = await gateView(w.env, w.deps);
  assert.equal(view.log.at(-1).ran, false);
  assert.equal(view.held_after_unpicked_start.starts_that_never_ran, 1);
  assert.equal(view.rows[0].now_would, "hold");
  // A new limit reading ends the hold.
  await setUsage(w.env, w.deps, { weekly: 20, five: 10 });
  w.tick(); await runGate(w.env, w.deps);
  assert.equal(w.wakes.length, 2);
  assert.match(w.wakes[1], /limits: weekly 20% .*5-hour 10%; as read 1 min ago/);
  assert.deepEqual(w.calls("ops_run_start").at(-1).p.limits, { weekly: 20, five: 10, read_min_ago: 1, outdated: false });
  view = await gateView(w.env, w.deps);
  assert.equal(view.held_after_unpicked_start, null);
});

test("database down at the start: the run's row is opened later under the same reference", async () => {
  const w = makeWorld(); await on(w);
  w.dbUp = false;
  for (let i = 0; i < 3; i++) { w.tick(1000); await ingest(w.env, w.deps, { src: "py", events: [crash({ who: `person${i}xxx` })] }); }
  await runGate(w.env, w.deps, { dbOk: false });
  assert.equal(w.wakes.length, 1);
  assert.match(w.wakes[0], /issue fp:[0-9a-f]{20}: mode=fix/, "no issue number yet: the fingerprint goes out");
  const run = /^run: (w[0-9a-z]+) /m.exec(w.wakes[0])[1];
  const queued = (await w.env.DB.prepare("SELECT body FROM outbox WHERE rpc = 'ops_run_start'").all()).results.map((r) => JSON.parse(r.body));
  assert.equal(queued.length, 1); assert.equal(queued[0].run, run); assert.deepEqual(queued[0].issues, []);
  w.dbUp = true;
  const before = w.rpcs.length;
  for (let i = 0; i < 3; i++) await flushOutbox(w.env, w.deps);
  assert.ok(w.rpcs.slice(before).some((r) => r.name === "ops_run_start" && r.p.run === run), "delivered once the database answers");
  assert.equal((await w.env.DB.prepare("SELECT COUNT(*) n FROM outbox").first()).n, 0);
});

// ---------- an open issue the judge has no row for ----------

test("an issue that comes back from a mute always gets a row with the judge", async () => {
  const w = makeWorld(); await on(w);
  await ingest(w.env, w.deps, { src: "py", events: [crash()] });
  const fp = await fpOf(w, "py|exc|%");
  await runGate(w.env, w.deps);
  // As for issue 21: ignored when the judge was installed, so it never had a row.
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "ignored" }]);
  await w.env.DB.prepare("UPDATE gate SET fp = 'gone' WHERE fp = ?1").bind(fp).run();
  assert.equal(await gateRow(w, fp), null);
  w.tick(14 * DAY);
  await applyIssueChanges(w.env, w.deps, [{ fp, id: 100, status: "open" }]);     // the mute ran out
  const g = await gateRow(w, fp);
  assert.ok(g, "it used to come back as 'open' with nobody ever woken for it");
  assert.equal(g.state, "new"); assert.equal(g.status, "open"); assert.equal(g.area, "trading");
  // And the safety net: whatever road an open issue lost its row by, the sweep finds it.
  await w.env.DB.prepare("UPDATE gate SET fp = 'gone2' WHERE fp = ?1").bind(fp).run();
  w.t = Math.floor(w.t / (10 * MIN)) * 10 * MIN + 17 * MIN;
  await runGate(w.env, w.deps);
  assert.ok(await gateRow(w, fp), "adopted by the ten-minute sweep");
});

// ---------- one endpoint, one name ----------

test("the robot's login step and the browsers' reports name the token endpoint the same way", () => {
  const fromBrowser = describe("browser", { kind: "api", target: "db /auth/v1/token", props: { st: 500 }, path: "/login" }).route;
  assert.equal(fromBrowser, "db /auth/vN/token");
  assert.equal(ROUTE.login, fromBrowser, "it was 'db /auth/v1/token' for the robot and 'db /auth/vN/token' for browsers");
  assert.equal(routeLabel("db /auth/v1/settings"), "db /auth/vN/settings");
});
