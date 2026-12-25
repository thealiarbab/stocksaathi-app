// Pure decisions. No storage, no network: everything here is unit-tested.

// How much of one signature must be seen in a day before it becomes an issue.
// A server crash counts on its first hit; things a browser reports need
// several different people, because the browser endpoint is public.
export const OPEN_AT = {
  exc: { hits: 1 },
  http: { hits: 3 },
  timeout: { hits: 3 },
  slow: { hits: 10 },
  error: { people: 3 },
  page: { hits: 1 },          // a page that does not open: the first student is enough
  api5: { people: 5 },
  api4: { people: 15 },
  apislow: { people: 15 },
  form: { people: 15 },
  cron_failed: { hits: 1 },
  cron_failed_minutely: { hits: 3 },
  cron_missed: { hits: 1 },
  net: { hits: 3 },
  pulse: { hits: 1 },
  vital: { hits: 1 },
};

// Kinds that only build a picture of "normal" during the first day instead of
// opening one issue each (they exist already and would arrive as a flood).
export const LEARN_KINDS = new Set(["api4", "apislow", "form", "slow"]);

const SEVERITY = { exc: "high", http: "medium", timeout: "medium", slow: "low", error: "medium", page: "high", api5: "high", api4: "low", apislow: "low", form: "low", cron_failed: "high", cron_failed_minutely: "high", cron_missed: "high", net: "medium", pulse: "critical", vital: "high" };
export const severityOf = (kind) => SEVERITY[kind] || "medium";

// The watcher's own "is not answering" alarms.
const DOWN = /^pulse\|(site|api|db)_down$/;

export function crossed(kind, day) {
  const t = OPEN_AT[kind] || { hits: 3 };
  if (t.hits && day.hits >= t.hits) return true;
  if (t.people && day.people >= t.people) return true;
  return false;
}

// What one batch of occurrences means for a signature.
//   sig: stored row (state, peak_day, spike_day, alert_people, fixed_at, fix_deploy)
//   day: today's totals after this batch { hits, people }
//   ctx: { now, today, learning, deploy }
export function decide(sig, day, ctx) {
  const state = sig.state;
  if (state === "alias" || state === "canary") return { action: "none" };

  if (state === "watch") {
    if (!crossed(sig.kind, day)) return { action: "none" };
    if (ctx.learning && LEARN_KINDS.has(sig.kind)) return { action: "baseline" };
    return { action: "open" };
  }

  if (state === "fixed") {
    // Reports still arriving from the old build right after a fix went live
    // are not a comeback.
    if (sig.fixed_at && ctx.now - sig.fixed_at < 5 * 60_000) return { action: "none" };
    if (sig.fix_deploy && ctx.deploy && ctx.deploy !== sig.fix_deploy && ctx.now - sig.fixed_at < 60 * 60_000) return { action: "none" };
    // Every report in this batch came from a browser tab that still runs a
    // build from before the fix: that says nothing about the fix.
    if (ctx.oldBuildsOnly) return { action: "none" };
    return { action: "regress" };
  }

  // Known and not being worked on as new: open, fixing, fix_live, baseline,
  // ignored, muted. Each of these still reacts to a surge.
  const peak = Math.max(sig.peak_day || 0, 0);
  const surge = sig.spike_day !== ctx.today && day.hits >= 20 && peak > 0 && day.hits > 3 * peak;
  if (state === "ignored" || state === "muted") {
    // Parked for good ("not a fault of ours at this rate"): it comes back
    // only when a day goes well above the rate it was parked at.
    // An outage alarm is not a rate. Parked, it means "that time was a false
    // alarm"; the next time the site, API or database stops answering it is
    // back on its first report, also on a day it already came back once.
    if (sig.parked_at && DOWN.test(sig.sig || "")) return { action: "unpark" };
    if (sig.parked_at) return sig.spike_day !== ctx.today && wellAbove(sig, day) ? { action: "unpark" } : { action: "none" };
    // A mute stops being trusted when the thing it hides grows tenfold.
    if (sig.spike_day !== ctx.today && day.hits >= 30 && peak > 0 && day.hits >= 10 * peak) return { action: "unmute" };
    return { action: "none" };
  }
  if (state === "baseline") {
    if (surge) return { action: "open", spike: true };
    return { action: "none" };
  }
  if (surge) return { action: "spike" };
  if (state === "open" && day.people >= 10 && day.people >= 5 * Math.max(sig.alert_people || 1, 1)) return { action: "spread" };
  return { action: "none" };
}

// "Well above the parked rate": three times the busiest day of the week it
// was parked in, and by a margin one noisy source cannot make. What browsers
// report is counted in different people (their endpoint is public, one
// visitor can send any number of reports); what the servers and the watcher
// report is counted in hits. A job parked at zero reports a day that is then
// reported missed every five minutes is back within the hour.
//   sig: { trusted, park_hits, park_people }   day: { hits, people }
export function wellAbove(sig, day) {
  const h = Math.max(sig.park_hits || 0, 0), p = Math.max(sig.park_people || 0, 0);
  if (sig.trusted) return (day.hits || 0) >= Math.max(3 * h, h + 10);
  return (day.people || 0) >= Math.max(3 * p, p + 5);
}

// A browser measures its own connection as well as our server. "Slow in
// browsers" and "fails to load in browsers" are therefore the visitor's
// problem unless something we measure ourselves agrees. An answer with a 5xx
// status is the server speaking and is never treated this way.
export function visitorSide(sig) {
  if (sig.src !== "browser") return null;
  if (sig.kind === "apislow") return "slow";
  if (sig.kind === "api5" && /\|network$/.test(sig.sig || "")) return "network";
  return null;
}

// ev: { serverHits, badMinutes } from the last hour of our own measurements.
// Failing to load for 30 different people in a day is not one bad connection.
export function serverAgrees(side, day, ev) {
  if ((ev.serverHits || 0) > 0 || (ev.badMinutes || 0) >= 3) return true;
  return side === "network" && (day.people || 0) >= 30;
}

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Usual value and usual spread, robust to a few wild hours.
export function baseline(values) {
  const xs = values.filter((v) => Number.isFinite(v));
  if (xs.length < 3) return null;
  const med = median(xs);
  const mad = median(xs.map((v) => Math.abs(v - med))) * 1.4826;
  return { med, mad, n: xs.length };
}

// dir: "low" means a drop is the problem (sign-ups, trades), "high" means a
// rise is (answer time, failed share).
export function farOff(value, base, dir, floor = 0) {
  if (!base || !Number.isFinite(value)) return false;
  if (dir === "low") {
    if (base.med < Math.max(floor, 5)) return false;
    return value < base.med - Math.max(4 * base.mad, 0.6 * base.med);
  }
  return value > base.med + Math.max(4 * base.mad, base.med, floor);
}

// "Nothing at all for a while" test. With `expected` events normally arriving
// in the window, seeing zero by chance has probability e^-expected:
// 7 expected -> under 0.1%.
export function silentTooLong(observed, expected, need = 7) {
  return observed === 0 && expected >= need;
}

// How far behind a change the reports about it can run, by where they come
// from. A browser tab opened before the change keeps the old code until it is
// reloaded; a "far from usual" check looks back over up to three hours, so
// its first reports after a change are still about the time before it.
//   settle: reports in this stretch after going live are not counted at all
//   wait:   no "did nothing" verdict before this much time has passed
//   builds: reports carry the build they came from; older builds are left out
export function lagOf(sig = {}) {
  const browser = sig.src === "browser", vital = sig.kind === "vital";
  return { settle: vital ? 3 * HOUR_MS : 10 * 60_000, wait: browser || vital ? 24 * HOUR_MS : HOUR_MS, builds: browser };
}
const HOUR_MS = 3600_000, DAY_MS = 86400_000;
export const WATCH_GIVE_UP = 14 * DAY_MS;

// Fix verification, by rate. Until 29 Nov 2026 one repeat after a change
// meant "no effect", whatever the rate had done and wherever the repeat came
// from; code changes ended with a trust score of 0.085 and issues never
// closed. Now:
//   held       quiet since the last counted repeat for long enough, with
//              enough traffic, that the old problem would certainly have
//              shown again (unchanged rule, the clock restarts on a repeat)
//   no_effect  after `wait`, at least two counted repeats and at least half
//              of what the old rate would have produced: not clearly lower
//   (nothing)  lower than half the old rate but not gone: keep watching;
//              after 14 days of that, "lower but not gone" is no_effect
//   held       also: no counted repeat at all in 14 days of watching, when
//              the problem was too rare before to be proven gone by counting.
//              "Quiet long enough" asks for ten of the old gaps; for
//              something seen every few days that is longer than a change is
//              watched at all, and the issue stayed "fix live" for good,
//              where a comeback is not noticed. As fixed, its next report
//              reopens it.
// Reports from builds older than the fix and reports inside the settle time
// are left out by the caller and arrive here only as `stale`, for the note.
//   before: { hits, firstSeen, lastSeen, activity }  (activity = site events in that span)
//   since:  { ms, hits, activity, quietMs?, quietActivity?, stale?, liveMs? }
//           ms/activity since counting began; quiet* since the last counted
//           repeat (default: the same); liveMs since the change went live
//   opts:   { wait }
export function fixVerdict(before, since, opts = {}) {
  const wait = opts.wait ?? HOUR_MS;
  const span = Math.max(before.lastSeen - before.firstSeen, 60_000);
  const gap = Math.min(span / Math.max(before.hits - 1, 1), 14 * DAY_MS);
  const needMs = Math.max(24 * HOUR_MS, 10 * gap);
  const k = since.hits || 0;
  const byTraffic = before.activity > 0 && Number.isFinite(since.activity);
  // Repeats the old rate would have produced over a stretch: scaled by
  // traffic when we have it, by time otherwise (a burst counts as one day).
  const expected = (ms, activity) => (before.activity > 0 && Number.isFinite(activity)
    ? (before.hits / before.activity) * activity
    : (before.hits / Math.max(span, DAY_MS)) * ms);
  const left = since.stale ? `; ${since.stale} report(s) from older builds left out` : "";
  const hours = (ms) => Math.round(ms / HOUR_MS);

  if (k > 0) {
    if (since.ms < wait) return { verdict: null, why: `seen ${k} time(s) so far; judged on the rate once ${hours(wait)} h have passed${left}` };
    const exp = expected(since.ms, since.activity);
    if (k >= 2 && k >= 0.5 * exp) {
      return { verdict: "no_effect", why: `${k} repeat(s) in ${hours(since.ms)} h, against ${exp.toFixed(1)} expected at the old rate: not clearly lower${left}` };
    }
    if ((since.liveMs ?? since.ms) >= WATCH_GIVE_UP) {
      return { verdict: "no_effect", why: `lower but not gone after 14 days: ${k} repeat(s), against ${exp.toFixed(1)} expected at the old rate${left}` };
    }
  }
  const quietMs = k > 0 ? since.quietMs ?? 0 : since.ms;
  const quietActivity = k > 0 ? since.quietActivity : since.activity;
  const sofar = k > 0 ? `${k} repeat(s) since, well under the old rate; quiet again for ${hours(quietMs)} h` : "quiet so far";
  const rare = k === 0 && since.ms >= WATCH_GIVE_UP
    ? { verdict: "held", why: `no repeat in ${Math.floor(since.ms / DAY_MS)} days of watching; it was too rare before the change to be sure by counting, so its next report reopens it${left}` }
    : null;
  if (quietMs < needMs) return rare || { verdict: null, why: `${sofar}; needs ${Math.ceil((needMs - quietMs) / HOUR_MS)} more hour(s)${left}` };
  if (byTraffic && Number.isFinite(quietActivity)) {
    const exp = expected(quietMs, quietActivity);
    if (exp < 5) return rare || { verdict: null, why: `quiet, but too little traffic since to be sure (${exp.toFixed(1)} repeats expected, need 5)${left}` };
    return { verdict: "held", why: `quiet for ${hours(quietMs)} h; ${exp.toFixed(0)} repeats would have been expected at the old rate${left}` };
  }
  return { verdict: "held", why: `quiet for ${hours(quietMs)} h (traffic numbers missing, judged on time alone)${left}` };
}

// Right after a change goes live: did the site get worse?
//   a = 10 minutes before, b = minutes since: { errRate, siteMs, dbMs, newCrashes }
export function watchWindow(a, b) {
  const worse = [];
  if (b.newCrashes > 0) worse.push(`${b.newCrashes} new server crash signature(s)`);
  if (b.errRate > Math.max(3 * a.errRate, a.errRate + 2)) worse.push(`server errors per minute ${a.errRate.toFixed(1)} -> ${b.errRate.toFixed(1)}`);
  if (a.siteMs > 0 && b.siteMs > Math.max(2.5 * a.siteMs, a.siteMs + 1500)) worse.push(`site answer time ${Math.round(a.siteMs)} -> ${Math.round(b.siteMs)} ms`);
  if (a.dbMs > 0 && b.dbMs > Math.max(2.5 * a.dbMs, a.dbMs + 1500)) worse.push(`database answer time ${Math.round(a.dbMs)} -> ${Math.round(b.dbMs)} ms`);
  if (b.down) worse.push("site or database stopped answering");
  return worse;
}

const IST = 330 * 60_000;
export const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
export const istHour = (ms) => new Date(ms + IST).getUTCHours();
export const istDow = (ms) => new Date(ms + IST).getUTCDay();
export const hourOfWeek = (ms) => istDow(ms) * 24 + istHour(ms);
export function marketOpen(ms, isTradingDay) {
  const d = new Date(ms + IST);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
  return isTradingDay(istDay(ms), wd) && mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}
