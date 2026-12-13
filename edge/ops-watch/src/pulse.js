// The once-a-minute pulse. Knocks on the site, the API and the database from
// outside, and reads the handful of numbers the database already keeps in
// memory. Catches the problems that throw no error: outages, jobs that stopped,
// sign-ups drying up, a fix that made things worse.

import { record, kvGet, kvPut, syncCounts, flushOutbox, applyIssueChanges, applyParks, sendOrQueue, shaOf, buildTimes, splitByBuild } from "./core.js";
import { scrub, fingerprint } from "./signature.js";
import { parseCron, prevRun } from "./cronexpr.js";
import { baseline, farOff, silentTooLong, fixVerdict, lagOf, watchWindow, hourOfWeek, istDay, marketOpen } from "./rules.js";
import { isNseTradingDay } from "../../../js/data/nseCalendar.js";
import { runGate } from "./gaterun.js";
import { areaOf } from "./gate.js";
import { signupCheck, nightlySenses, deployWatch, noteDeploy, windowStats } from "./senses.js";
import { robotSince } from "./robot.js";

const MIN = 60_000, HOUR = 3600_000;
// A 530 is Cloudflare's own answer ("could not reach or resolve the address"),
// given in a few milliseconds: the request never got as far as the site. The
// watcher runs on Cloudflare, so most often it is the watcher's side: on 9 and
// 10 Dec 2026 the pulse got it three times, two minutes each, while visitors
// and the robot were served. A dead domain looks the same, so it is believed
// once it has lasted this many minutes in a row.
export const EDGE_MISSES = 5;
// A miss that counts: not one that is still only the edge's word.
const missed = (c) => !c.ok && !c.unsure;
// Told to the main database on every call: 2 = judges fixes by rate, knows
// the parked state. An older collector gets no withdrawn verdicts to judge.
export const COLLECTOR_V = 2;
const LOW_VITALS = ["signups", "trades", "views"];
const HIGH_VITALS = ["db_ms", "site_ms", "api_ms", "err_share", "conns"];

const item = (kind, sig, title, sampleObj, extra = {}) => ({
  d: { sig, src: sig.split("|")[0], kind, route: extra.route || null, title, trusted: 1, severity: extra.severity, extra: extra.extra, outside: extra.outside },
  n: extra.n || 1, who: new Set(), first: sampleObj, last: sampleObj,
});

async function probe(deps, url, headers = {}) {
  const t0 = deps.now();
  try {
    const r = await deps.fetch(url, { method: "GET", headers: { "User-Agent": "StockSaathi-OpsWatch/1", "Cache-Control": "no-cache", ...headers }, timeoutMs: 8000 });
    return { ok: r.status >= 200 && r.status < 400, status: r.status, ms: deps.now() - t0 };
  } catch (e) {
    return { ok: false, status: 0, ms: deps.now() - t0, err: String(e?.message || e).slice(0, 120) };
  }
}

export async function runPulse(env, deps) {
  const now = deps.now();
  const minute = Math.floor(now / MIN);
  const st = (await kvGet(env, "state")) || {};
  st.fail ||= { site: 0, api: 0, db: 0 };
  st.good ||= { site: 0, api: 0, db: 0 };
  st.down ||= {};
  st.cron_last ||= {};
  st.cron_seen ||= {};
  st.ring ||= [];
  st.acc ||= null;
  st.w2 ||= {};
  delete st.watch;
  st.streak ||= {};
  if (!st.since) {
    st.since = now; st.track_since = now; st.learning_until = now + 24 * HOUR;
    await kvPut(env, "learning_until", st.learning_until, now).run();
  }
  const test = st.test && st.test.until > now ? st.test : null;

  const t0 = now;
  const [site, api, dbr] = await Promise.all([
    probe(deps, test?.site || `${env.SITE_URL}/`),
    probe(deps, test?.api || `${env.SITE_URL}/api/health`),
    deps.rpc("ops_db_pulse", { cron_cursor: st.cron_cursor ?? null, net_cursor: st.net_cursor ?? null, since: st.issues_since ?? null, ms: st.last_db_ms ?? null, v: COLLECTOR_V }),
  ]);
  const db = { ok: !!(dbr.ok && dbr.data && dbr.data.ok), ms: dbr.ms ?? deps.now() - t0, status: dbr.status || 0, data: dbr.data || null };
  if (test?.db) db.ok = false;
  st.last_db_ms = db.ms;
  st.edge ||= {};
  for (const [k, c] of [["site", site], ["api", api]]) {
    st.edge[k] = !c.ok && c.status === 530 ? (st.edge[k] || 0) + 1 : 0;
    c.unsure = st.edge[k] > 0 && st.edge[k] < EDGE_MISSES;
  }
  const items = [];

  // --- outages: two misses in a row ---
  const checks = { site, api, db };
  const NAMES = { site: "The website", api: "The API", db: "The database" };
  for (const k of ["site", "api", "db"]) {
    const c = checks[k];
    if (c.unsure) continue;
    if (c.ok) { st.fail[k] = 0; st.good[k]++; } else { st.fail[k]++; st.good[k] = 0; }
    if (st.fail[k] >= 2) {
      if (!st.down[k]) st.down[k] = now - MIN;
      items.push(item("pulse", `pulse|${k}_down`, `${test ? "[TEST] " : ""}${NAMES[k]} is not answering`,
        { t: now, status: c.status, ms: c.ms, err: c.err || null, misses: st.fail[k] }));
    }
  }

  let d = null;
  if (db.ok) {
    d = db.data;
    processCron(st, d, now, items);
    for (const f of (d.net?.fails || []).slice(0, 20)) {
      const cls = f.timed_out ? "timeout" : f.status ? String(f.status) : "error";
      items.push(item("net", `db|pg_net|${cls}`, `Calls made by the database are failing (${cls})`, { t: now, status: f.status, timed_out: f.timed_out, err: scrub(f.err || "", 200) }));
    }
    if (d.net?.cursor != null) st.net_cursor = d.net.cursor;
    if (d.now) st.issues_since = d.now;

    // Hard limits that need no history.
    streak(st, "conns", d.max_conn > 0 && d.conns >= 0.85 * d.max_conn, 3, () =>
      items.push(item("pulse", "pulse|conns_high", "Database connections are nearly used up", { t: now, conns: d.conns, max: d.max_conn }, { severity: "high" })));
    streak(st, "longq", d.longest_s > 180, 2, () =>
      items.push(item("pulse", "pulse|long_query", "A database query has been running for minutes", { t: now, seconds: d.longest_s, query: scrub(d.longest_q || "", 200) }, { severity: "high" })));
    streak(st, "dbslow", db.ms > 3000, 3, () =>
      items.push(item("pulse", "pulse|db_slow", "The database is answering slowly", { t: now, ms: db.ms }, { severity: "high" })));
    const prev = st.counters;
    if (prev && d.dead > prev.dead) items.push(item("net", "db|deadlocks", "Database deadlocks", { t: now, new: d.dead - prev.dead }, { n: d.dead - prev.dead }));
  }

  // --- per-minute changes of the counters the database keeps anyway ---
  const delta = { signups: null, trades: null, views: null };
  if (d) {
    const cur = { dead: d.dead, hit: d.hit, read: d.read, ...d.ins };
    const prev = st.counters;
    if (prev) for (const k of Object.keys(delta)) {
      const x = cur[k] - prev[k];
      delta[k] = Number.isFinite(x) && x >= 0 ? x : null;   // negative = counters were reset
    }
    st.counters = cur;
    // The robot's own hourly paper trade is not a student's trade.
    if (delta.trades > 0 || st.robot_owed > 0) {
      const made = (await kvGet(env, "robot"))?.tr || 0;
      st.robot_owed = (st.robot_owed || 0) + Math.max(0, made - (st.robot_tr_seen ?? 0));
      st.robot_tr_seen = made;
      const mine = Math.min(st.robot_owed, delta.trades || 0);
      delta.trades -= mine; st.robot_owed -= mine;
    }
    st.total_views = (st.total_views || 0) + (delta.views || 0);
  }
  st.ring.push([minute, delta.signups, delta.trades, delta.views]);
  if (st.ring.length > 180) st.ring = st.ring.slice(-180);

  // --- hourly figures and "far from usual" ---
  const hour = Math.floor(now / HOUR);
  if (!st.acc || st.acc.hour !== hour) {
    if (st.acc) await closeHour(env, deps, st, st.acc, items);
    st.acc = { hour, n: 0, signups: 0, trades: 0, views: 0, db_ms: 0, site_ms: 0, api_ms: 0, conns: 0, okn: 0, incident: 0 };
  }
  const a = st.acc;
  a.n++;
  for (const k of ["signups", "trades", "views"]) a[k] += delta[k] || 0;
  if (site.ok && api.ok && db.ok) { a.okn++; a.db_ms += db.ms; a.site_ms += site.ms; a.api_ms += api.ms; a.conns = Math.max(a.conns, d.conns || 0); }
  if (Object.keys(st.down).length) a.incident = 1;
  if (db.ok && minute % 10 === 3) await silentCheck(env, st, now, items);
  // Sign-up truth: what the site saw people do against what the database
  // really created. And every new build is watched.
  const found = [];
  if (db.ok && minute % 10 === 6 && !test) { try { found.push(...await signupCheck(env, deps, now)); } catch {} }
  if (db.ok) { try { found.push(...await deployWatch(env, st, now, { down: missed(site) || missed(api) })); } catch {} }
  for (const f of found) items.push(item(f.kind, f.sig, f.title, f.sample, { severity: f.severity, outside: f.outside }));

  // --- error reporting itself: an hourly test report must arrive ---
  const mm = new Date(now).getUTCMinutes();
  if (mm === 7 && !test) {
    st.canary_sent = now;
    await Promise.all([
      probe(deps, `${env.SITE_URL}/api/ai?op=ops-canary`, { Authorization: `Bearer ${env.OPS_SECRET}` }),
      probe(deps, `${env.SITE_URL}/api/health`, { "X-Ops-Canary": env.OPS_SECRET }),
    ]);
  }
  if (mm === 12 && st.canary_sent && now - st.canary_sent < 10 * MIN) {
    for (const src of ["js", "py"]) {
      const c = await kvGet(env, `canary:${src}`);
      const lost = !c || c.at < st.canary_sent - MIN;
      streak(st, `canary_${src}`, lost && site.ok && api.ok, 2, () =>
        items.push(item("pulse", `pulse|canary_${src}`, `Error reporting from the ${src === "js" ? "JS" : "Python"} API is not arriving`, { t: now, last: c?.at || null }, { severity: "high" })));
    }
  }

  // --- problems found by this pulse go through the same intake as errors ---
  if (items.length) await record(env, deps, items, { noMail: !db.ok });

  // --- recoveries ---
  for (const k of Object.keys(st.down)) {
    if (st.good[k] >= 3) {
      const mins = Math.round((now - st.down[k]) / MIN) - 3;
      await sendOrQueue(env, deps, "ops_issue_note", { fp: await fingerprint(`pulse|${k}_down`), event: "recovered", note: `${NAMES[k]} is answering again after about ${Math.max(mins, 1)} minute(s).` });
      delete st.down[k];
    }
  }
  // The database path is dead: tell the owner directly, once per outage, and
  // again when it is over.
  if (st.fail.db === 2 || (st.fail.site === 2 && !db.ok) || (st.fail.api === 2 && !db.ok)) {
    await deps.mail(`${test ? "[TEST] " : ""}StockSaathi outage: ${["site", "api", "db"].filter((k) => st.fail[k] >= 2).map((k) => NAMES[k].toLowerCase()).join(" and ")} not answering`,
      `Two checks in a row failed at ${new Date(now).toISOString()}.\n\nWebsite: ${site.ok ? "ok" : "FAILED"} (${site.status}, ${site.ms} ms)\nAPI: ${api.ok ? "ok" : "FAILED"} (${api.status}, ${api.ms} ms)\nDatabase: ${db.ok ? "ok" : "FAILED"} (${db.status}, ${db.ms} ms)\n\nSent by the outside watcher because the normal alert path needs the database.`, { force: true });
    st.mailed_down = now;
  }
  if (st.mailed_down && db.ok && site.ok && api.ok && st.good.db >= 3 && st.good.site >= 3 && st.good.api >= 3) {
    await deps.mail("StockSaathi recovered", `Website, API and database are answering again (${new Date(now).toISOString()}). Down for about ${Math.round((now - st.mailed_down) / MIN)} minute(s).`, { force: true });
    st.mailed_down = 0;
  }

  if (db.ok) {
    if (d.issues?.length) await applyIssueChanges(env, deps, d.issues);
    if (d.parks?.length) { try { await applyParks(env, deps, d.parks); } catch {} }
    await judgeWatches(env, deps, st, d.watches || [], { site, api, db });
    await flushOutbox(env, deps);
    await syncCounts(env, deps);
    if (minute % 5 === 0) await learnDeploys(env, deps, st, now);
  }
  // The judge at the door runs every minute, database or no database: an
  // outage is exactly when the agent has to be woken. Its own failure must
  // never take the pulse down with it.
  let gate = null;
  try { gate = await runGate(env, deps, { dbOk: db.ok, drill: !!test, db }); }
  catch (e) { try { await kvPut(env, "gate_error", { at: now, err: String(e?.stack || e).slice(0, 600) }, now).run(); } catch {} }
  if (mm === 35 && new Date(now).getUTCHours() === 20) await nightly(env, deps, st, now);
  if (st.learning_until && now >= st.learning_until && !st.learning_done && db.ok) await baselineReview(env, deps, st);

  const row = d ? { c: d.conns, a: d.active, lq: d.longest_s, s: delta.signups, tr: delta.trades, v: delta.views } : {};
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO pulse (t, site, site_ms, api, api_ms, db, db_ms, d) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
      .bind(minute * MIN, site.ok ? 1 : 0, site.ms, api.ok ? 1 : 0, api.ms, db.ok ? 1 : 0, db.ms, JSON.stringify(row)),
    kvPut(env, "state", st, now),
  ]);
  return { site: site.ok, api: api.ok, db: db.ok, items: items.length, gate };
}

function streak(st, key, bad, need, fire) {
  if (!bad) { st.streak[key] = 0; return; }
  st.streak[key] = (st.streak[key] || 0) + 1;
  if (st.streak[key] >= need) fire();
}

function processCron(st, d, now, items) {
  const cron = d.cron;
  if (!cron) return;
  const jobs = new Map((cron.jobs || []).map((j) => [j.id, j]));
  for (const r of cron.runs || []) {
    const j = jobs.get(r.job);
    const name = j?.name || `job ${r.job}`;
    const start = Date.parse(r.start) || now;
    if (!st.cron_last[r.job] || start > st.cron_last[r.job]) st.cron_last[r.job] = start;
    if (r.status === "failed") {
      const c = j ? parseCron(j.schedule) : null;
      const msg = scrub(String(r.msg || "").split("\n")[0], 200);
      items.push(item(c?.everyMinute ? "cron_failed_minutely" : "cron_failed", `cron|${name}|failed|${msg.replace(/\d+/g, "N").slice(0, 80)}`,
        `Scheduled job ${name} failed`, { t: start, job: name, schedule: j?.schedule, msg }, { route: name }));
    }
  }
  // A job still running did start on time.
  for (const r of cron.running || []) {
    const start = Date.parse(r.start);
    if (start && (!st.cron_last[r.job] || start > st.cron_last[r.job])) st.cron_last[r.job] = start;
  }
  if (cron.cursor != null) st.cron_cursor = cron.cursor;
  for (const c of cron.changed || []) {
    if (c.what === "deactivated" || c.what === "removed") {
      items.push(item("cron_missed", `cron|${c.job}|${c.what}`, `Scheduled job ${c.job} was ${c.what === "removed" ? "removed" : "switched off"}`, { t: now, ...c }, { route: c.job }));
    }
  }
  // When each job was first seen: a job added after its slot had not missed it.
  for (const j of cron.jobs || []) st.cron_seen[j.id] ||= now;
  // Did every active job run when it should have? (every 5th minute)
  if (Math.floor(now / MIN) % 5 !== 1) return;
  for (const j of cron.jobs || []) {
    if (!j.active) continue;
    const c = parseCron(j.schedule);
    if (!c) continue;
    const due = prevRun(c, now - 4 * MIN);
    if (due == null || due <= (st.track_since || now) + MIN || due <= (st.cron_seen[j.id] || now) + MIN) continue;
    const last = st.cron_last[j.id] || 0;
    if (last >= due - 30_000) continue;
    items.push(item("cron_missed", `cron|${j.name}|missed`, `Scheduled job ${j.name} did not run`,
      { t: now, job: j.name, schedule: j.schedule, due: new Date(due).toISOString(), last_run: last ? new Date(last).toISOString() : null }, { route: j.name }));
  }
}

async function closeHour(env, deps, st, a, items) {
  const set = [];
  const put = (vital, v) => { if (Number.isFinite(v)) set.push(env.DB.prepare("INSERT OR REPLACE INTO vital_hour (vital, hour, v, incident) VALUES (?1, ?2, ?3, ?4)").bind(vital, a.hour, v, a.incident ? 1 : 0)); };
  const complete = a.n >= 50;      // a mostly-observed hour; partial hours would look like drops
  const vals = {};
  if (complete) { vals.signups = a.signups; vals.trades = a.trades; vals.views = a.views; }
  if (a.okn >= 10) { vals.db_ms = a.db_ms / a.okn; vals.site_ms = a.site_ms / a.okn; vals.api_ms = a.api_ms / a.okn; vals.conns = a.conns; }
  const t = await env.DB.prepare("SELECT SUM(ok) ok, SUM(err) err FROM tally WHERE hour = ?1").bind(a.hour).first();
  if (t && t.ok + t.err >= 200) vals.err_share = t.err / (t.ok + t.err);
  for (const [k, v] of Object.entries(vals)) put(k, v);
  if (set.length) await env.DB.batch(set);
  if (a.incident) return;

  const hourMs = a.hour * HOUR;
  for (const vital of Object.keys(vals)) {
    const dir = LOW_VITALS.includes(vital) ? "low" : "high";
    if (vital === "trades" && !marketOpen(hourMs + 30 * MIN, isNseTradingDay)) continue;
    const base = await usual(env, vital, a.hour);
    const off = farOff(vals[vital], base, dir, vital === "err_share" ? 0.02 : vital.endsWith("_ms") ? 400 : 0);
    const key = `vital_${vital}`;
    const need = vital === "signups" && !farOff(vals.views, await usual(env, "views", a.hour), "low") ? 1 : 2;
    streak(st, key, off, need, () => items.push(item("vital", `vital|${vital}|${dir}`,
      dir === "low" ? `${label(vital)} far below usual for this hour` : `${label(vital)} far above usual for this hour`,
      { t: hourMs, value: round(vals[vital]), usual: round(base.med), spread: round(base.mad), hours_compared: base.n, views_this_hour: vals.views ?? null })));
  }
}
const label = (v) => ({ signups: "Sign-ups", trades: "Trades", views: "Page activity", db_ms: "Database answer time", site_ms: "Website answer time", api_ms: "API answer time", err_share: "Share of failed API calls", conns: "Database connections" }[v] || v);
const round = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);

// Usual value for this hour: the same hour of the week in earlier weeks; until
// three of those exist, the same hour on earlier days of the same kind
// (trading day or not). Hours inside an incident never count.
async function usual(env, vital, hour) {
  const weeks = [1, 2, 3, 4, 5, 6, 7, 8].map((w) => hour - w * 168);
  const days = [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13].map((dd) => hour - dd * 24);
  const all = [...weeks, ...days];
  const r = await env.DB.prepare(`SELECT hour, v FROM vital_hour WHERE vital = ?1 AND incident = 0 AND hour IN (${all.join(",")})`).bind(vital).all();
  const by = new Map((r.results || []).map((x) => [x.hour, x.v]));
  const wk = weeks.filter((h) => by.has(h)).map((h) => by.get(h));
  if (wk.length >= 3) return baseline(wk);
  const cls = (h) => { const ms = h * HOUR + 30 * MIN; const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(ms + 330 * MIN).getUTCDay()]; return isNseTradingDay(istDay(ms), wd); };
  const mine = cls(hour);
  return baseline([...wk, ...days.filter((h) => by.has(h) && cls(h) === mine).map((h) => by.get(h))]);
}

// "Nothing at all" check, every 10 minutes: zero sign-ups (or zero trades in
// market hours) in a window where the usual numbers say several were certain.
async function silentCheck(env, st, now, items) {
  const hour = Math.floor(now / HOUR);
  for (const [vital, col] of [["signups", 1], ["trades", 2]]) {
    if (vital === "trades" && !(marketOpen(now, isNseTradingDay) && marketOpen(now - 60 * MIN, isNseTradingDay))) continue;
    const base = await usual(env, vital, hour);
    if (!base) continue;
    for (const w of [30, 60, 120, 180]) {
      if (vital === "trades" && w > 60) break;
      const win = st.ring.filter((r) => r[0] > Math.floor(now / MIN) - w);
      if (win.length < w * 0.9 || win.some((r) => r[col] == null)) continue;
      const seen = win.reduce((s, r) => s + r[col], 0);
      const viewsSeen = win.reduce((s, r) => s + (r[3] || 0), 0);
      if (silentTooLong(seen, (base.med * w) / 60) && viewsSeen > 0) {
        items.push(item("vital", `vital|${vital}|zero`, vital === "signups" ? "Nobody is getting through sign-up" : "No trades are going through",
          { t: now, window_min: w, seen: 0, usual_per_hour: round(base.med), site_activity_in_window: viewsSeen }, { severity: "critical" }));
        break;
      }
    }
  }
}

// Fix verification. The fixer wrote down what it expected before the change;
// the verdict comes from here, from counts it cannot touch.
//   window  the first ten minutes: is the site worse than in the ten before?
//   count   waits out the settle time, then notes where counting starts
//   quiet   every 15 minutes: the rate since, against the rate before
async function judgeWatches(env, deps, st, watches, cur) {
  const now = deps.now();
  const live = new Set();
  for (const w of watches.slice(0, 10)) {
    const id = String(w.attempt_id);
    live.add(id);
    const liveAt = Date.parse(w.live_at);
    if (!Number.isFinite(liveAt)) continue;
    const age = now - liveAt;
    const fps = (Array.isArray(w.expected?.quiet_fps) && w.expected.quiet_fps.length ? w.expected.quiet_fps : [w.fp]).filter(Boolean).slice(0, 10);
    // First seen long after it went live (a verdict that was taken back, or
    // the watcher was away): the before/after ten minutes cannot be compared
    // any more, and days of new crash signatures are not this change's doing.
    const s = (st.w2[id] ||= { stage: age > 30 * MIN ? "count" : "window" });
    const tell = (verdict, after, note) => sendOrQueue(env, deps, "ops_attempt_verdict", { attempt_id: w.attempt_id, verdict, after, note, v: COLLECTOR_V });

    if (s.stage === "window") {
      if (age < 3 * MIN) continue;
      const b = await windowStats(env, liveAt, now);
      const a = await windowStats(env, liveAt - 10 * MIN, liveAt);
      b.newCrashes = (await env.DB.prepare("SELECT COUNT(*) n FROM sig WHERE kind = 'exc' AND first_seen >= ?1 AND hits >= 3").bind(liveAt).first())?.n || 0;
      b.down = missed(cur.site) || missed(cur.api) || !cur.db.ok;
      const worse = watchWindow(a, b);
      if (worse.length) {
        await tell("made_worse", { ...b, at: now }, worse.join("; "));
        s.stage = "done";
        continue;
      }
      if (age >= 10 * MIN) {
        s.stage = "count";
        await tell(null, { ...b, at: now }, "watch window passed: no worse than before");
      }
      continue;
    }
    if (s.stage === "count") {
      const head = await env.DB.prepare("SELECT src, kind FROM sig WHERE fp = ?1").bind(w.fp || fps[0] || "").first();
      const lag = lagOf(head || {});
      if (age < lag.settle) continue;
      const snap = await sigTotals(env, fps);
      // Counting starts when the settle time is over. For a change picked up
      // later than that, it starts at the last time the problem was seen:
      // what came before only restarts the quiet clock.
      const t0 = Math.min(now, Math.max(liveAt + lag.settle, snap.last0 || 0));
      s.stage = "quiet"; s.t0 = t0; s.hits0 = snap.hits; s.k = 0; s.lastAt = null; s.wait = lag.wait; s.checked = now;
      s.views0 = (st.total_views || 0) - (now - t0 > 2 * MIN ? await viewsBetween(env, t0, now) : 0);
      if (lag.builds) s.b0 = await buildCounts(env, fps);
      continue;
    }
    if (s.stage === "quiet" && now - (s.checked || 0) >= 15 * MIN) {
      s.checked = now;
      const snap = await sigTotals(env, fps);
      let k = snap.hits - s.hits0, stale = 0;
      if (s.b0) {
        const sp = await freshSince(env, fps, s.b0, { liveAt, changeRef: w.change_ref });
        k = sp.fresh; stale = sp.stale;
      }
      const views = st.total_views || 0;
      if (k > (s.k || 0)) { s.k = k; s.lastAt = now; s.viewsLast = views; }
      const viewsBefore = (await env.DB.prepare("SELECT SUM(v) s FROM vital_hour WHERE vital = 'views' AND hour >= ?1 AND hour <= ?2")
        .bind(Math.floor(snap.first / HOUR), Math.floor(liveAt / HOUR)).first())?.s || 0;
      const v = fixVerdict(
        { hits: Math.max(s.hits0, 1), firstSeen: snap.first, lastSeen: Math.min(snap.last0 ?? liveAt, liveAt), activity: viewsBefore },
        { ms: now - s.t0, hits: s.k || 0, activity: views - s.views0, quietMs: now - (s.lastAt || s.t0), quietActivity: views - (s.viewsLast ?? s.views0), stale, liveMs: age },
        { wait: s.wait },
      );
      if (v.verdict) {
        // "Held" needs more than silence: the robot's own journey through
        // that part of the site has to be clean as well.
        if (v.verdict === "held") {
          const srow = await env.DB.prepare("SELECT sig, kind, route FROM sig WHERE fp = ?1").bind(w.fp || "").first();
          const rc = srow ? await robotSince(env, areaOf(srow), liveAt) : { clean: true };
          if (!rc.clean) {
            if (now - s.t0 < 48 * HOUR) continue;
            v.verdict = "no_effect"; v.why = `the errors stopped, but ${rc.why}`;
          } else if (rc.known) v.why += `; the robot's journey there is clean (${rc.runs} runs)`;
        }
        await tell(v.verdict, { hits_since: s.k || 0, stale_hits: stale, hours: Math.round((now - s.t0) / HOUR), at: now }, v.why);
        s.stage = "done";
      }
    }
  }
  for (const id of Object.keys(st.w2)) if (!live.has(id)) delete st.w2[id];
}

async function sigTotals(env, fps) {
  if (!fps.length) return { hits: 0, first: Date.now(), last0: null };
  const marks = fps.map((_, i) => `?${i + 1}`).join(",");
  const r = await env.DB.prepare(`SELECT COALESCE(SUM(hits), 0) hits, MIN(first_seen) first, MAX(last_seen) last FROM sig WHERE fp IN (${marks})`).bind(...fps).first();
  return { hits: r?.hits || 0, first: r?.first || Date.now(), last0: r?.last || null };
}

// Page activity between two moments, from the hourly figures.
async function viewsBetween(env, from, to) {
  const r = await env.DB.prepare("SELECT COALESCE(SUM(v), 0) s FROM vital_hour WHERE vital = 'views' AND hour >= ?1 AND hour < ?2")
    .bind(Math.floor(from / HOUR), Math.floor(to / HOUR)).first();
  return r?.s || 0;
}

// Reports per build for these signatures, as counted so far.
async function buildRows(env, fps) {
  if (!fps.length) return [];
  const marks = fps.map((_, i) => `?${i + 1}`).join(",");
  const r = await env.DB.prepare(`SELECT build, SUM(hits) hits, MIN(first) first FROM sig_build WHERE fp IN (${marks}) GROUP BY build`).bind(...fps).all();
  return r.results || [];
}
async function buildCounts(env, fps) {
  return Object.fromEntries((await buildRows(env, fps)).map((x) => [x.build, x.hits]));
}
// Browser reports since counting began, split into those that can speak about
// the change (sent by the build that holds it, or a later one) and those that
// cannot. The build of the fix is the commit in its change reference; when
// the watcher never saw that build, anything first seen from a quarter of an
// hour before the change went live counts as holding it.
async function freshSince(env, fps, b0, { liveAt, changeRef }) {
  const counts = new Map(), firstSeen = new Map();
  for (const x of await buildRows(env, fps)) {
    const d = x.hits - (b0[x.build] || 0);
    if (d > 0) counts.set(x.build, d);
    firstSeen.set(x.build, x.first);
  }
  const fixBuild = shaOf(changeRef);
  const times = await buildTimes(env, [...counts.keys(), fixBuild || ""]);
  const fixAt = (fixBuild && times.get(fixBuild)) || liveAt - 15 * MIN;
  return splitByBuild(counts, { fixAt, times, firstSeen });
}

// Every build that reported in becomes an entry in the change ledger.
async function learnDeploys(env, deps, st, now) {
  const r = await env.DB.prepare("SELECT k, v, t FROM kv WHERE k LIKE 'deploy:%' AND v NOT LIKE '%\"told\"%' LIMIT 5").all();
  for (const row of r.results || []) {
    const ref = row.k.slice(7);
    const reply = await deps.rpc("ops_change_note", { kind: "deploy", ref, at: new Date(row.t).toISOString(), summary: "New build first seen serving traffic", actor: "collector" });
    if (reply.ok) await kvPut(env, row.k, { told: 1 }, row.t).run();
    noteDeploy(st, ref, row.t, now);
  }
}

async function nightly(env, deps, st, now) {
  const day = (back) => istDay(now - back * 86400_000);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM pulse WHERE t < ?1").bind(now - 14 * 86400_000),
    env.DB.prepare("DELETE FROM sig_who WHERE day < ?1").bind(day(3)),
    env.DB.prepare("DELETE FROM sig_day WHERE day < ?1").bind(day(60)),
    env.DB.prepare("DELETE FROM tally WHERE hour < ?1").bind(Math.floor(now / HOUR) - 24 * 30),
    env.DB.prepare("DELETE FROM vital_hour WHERE hour < ?1").bind(Math.floor(now / HOUR) - 24 * 70),
    env.DB.prepare("DELETE FROM kv WHERE k LIKE 'n:%' AND t < ?1").bind(now - 3 * 86400_000),
    // Per-minute error counts stay six days: the first market open after a
    // build is compared with the open before it, across a long weekend.
    env.DB.prepare("DELETE FROM kv WHERE k LIKE 'm:%' AND t < ?1").bind(now - 6 * 86400_000),
    env.DB.prepare("DELETE FROM robot_run WHERE t < ?1").bind(now - 14 * 86400_000),
    env.DB.prepare("DELETE FROM sig_build WHERE last < ?1").bind(now - 30 * 86400_000),
    env.DB.prepare("DELETE FROM flow WHERE bucket < ?1").bind(Math.floor((now - 3 * 86400_000) / 600_000)),
    env.DB.prepare("DELETE FROM kv WHERE k LIKE 'deploy:%' AND t < ?1").bind(now - 30 * 86400_000),
    env.DB.prepare("UPDATE sig SET first_samples = '[]', last_samples = '[]' WHERE last_seen < ?1 AND state IN ('watch', 'baseline', 'fixed', 'ignored', 'alias')").bind(now - 30 * 86400_000),
    env.DB.prepare("UPDATE sig SET peak_day = COALESCE((SELECT MAX(hits) FROM sig_day WHERE sig_day.fp = sig.fp AND day >= ?1 AND day < ?2), 0) WHERE last_seen > ?3")
      .bind(day(14), day(0), now - 15 * 86400_000),
  ]);
  // Two-way copy, so memory survives either side being down.
  const memo = await deps.rpc("ops_memo_export", {});
  if (memo.ok && memo.data?.ok) {
    const set = [];
    for (const kind of ["cases", "recipes"]) for (const x of (memo.data[kind] || []).slice(0, 300)) {
      set.push(env.DB.prepare("INSERT OR REPLACE INTO memo (kind, id, data, t) VALUES (?1, ?2, ?3, ?4)").bind(kind, x.id, JSON.stringify(x), now));
    }
    for (let i = 0; i < set.length; i += 50) await env.DB.batch(set.slice(i, i + 50));
  }
  const b = await env.DB.prepare("SELECT vital, COUNT(*) n, AVG(v) mean, MIN(v) lo, MAX(v) hi FROM vital_hour WHERE incident = 0 AND hour >= ?1 GROUP BY vital")
    .bind(Math.floor(now / HOUR) - 24 * 28).all();
  await deps.rpc("ops_baseline_put", { at: new Date(now).toISOString(), vitals: b.results || [] });
  // The agent's weekly score and its small tuning, read once a night so the
  // brief and the sign-up limits work from the watcher's own copy.
  try {
    const gr = await deps.rpc("ops_growth", {});
    if (gr.ok && gr.data?.ok) await kvPut(env, "growth", { ...gr.data, read_at: now }, now).run();
  } catch {}
  // Funnels by source and returning users, each against its own history.
  try {
    const found = await nightlySenses(env, deps, now);
    if (found.length) await record(env, deps, found.map((f) => item(f.kind, f.sig, f.title, f.sample, { severity: f.severity })), {});
  } catch {}
}

// End of the first day: everything that already existed is handed over as one
// review item instead of dozens of alerts.
async function baselineReview(env, deps, st) {
  const r = await env.DB.prepare("SELECT fp, title, kind, hits, people FROM sig WHERE state = 'baseline' ORDER BY people DESC, hits DESC LIMIT 60").all();
  st.learning_done = 1;
  if (!(r.results || []).length) return;
  await record(env, deps, [item("pulse", "pulse|baseline_review", `First-day review: ${r.results.length} existing error patterns to sort`,
    { t: deps.now(), patterns: r.results }, { severity: "low", extra: { how: "Each pattern existed before the watcher started. Sort each into: real bug (open it), expected (ignore with a reason), or same as another (merge)." } })], {});
}
