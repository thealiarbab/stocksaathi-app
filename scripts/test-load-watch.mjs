// =============================================================================
// scripts/test-load-watch.mjs: a stylesheet failure is an error only when the
// page did not recover from it.
//
// Until 29 Nov 2026 telemetry reported "load failed: link ..." the moment the
// browser's error event fired, before styles.js had retried the file or
// reloaded a tab that was still on the previous deploy. Every tab opened
// before a deploy therefore raised the same signature, whatever was fixed,
// and the ops watcher's issue for it could never close.
//
// This runs the real js/features/loadWatch.js with a fake clock, and checks
// that telemetry.js, styles.js and the bundler are wired to it.
//
// Run: node scripts/test-load-watch.mjs
// =============================================================================

import { readFileSync } from "node:fs";
import { createLoadWatch, HOLD_MS } from "../js/features/loadWatch.js";

let failed = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `  (${detail})`}`);
  if (!ok) failed++;
}

// A fake world: a clock with timers, and what got reported.
function world() {
  const w = { now: 0, timers: [], errors: [], notes: [] };
  w.watch = createLoadWatch({
    report: (msg) => w.errors.push(msg),
    recoveredNote: (key, how) => w.notes.push(`${key}:${how}`),
    setTimer: (fn, ms) => { const t = { fn, at: w.now + ms, off: false }; w.timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.off = true; },
  });
  w.pass = (ms) => {
    w.now += ms;
    for (const t of w.timers) if (!t.off && t.at <= w.now) { t.off = true; t.fn(); }
  };
  return w;
}
const CSS = "/assets/coach.11112222.css";
const MSG = `load failed: link ${CSS}`;

// 1. The tab runs the previous deploy: the file fails twice, then the page
//    reloads onto the new build. This is the case that kept the issue open.
{
  const w = world();
  w.watch.failed(CSS, MSG);
  check("the report is held, not sent at once", w.errors.length === 0 && w.watch.held === 1, JSON.stringify(w.errors));
  w.pass(300);
  check("the retry's own failure is the same held report", w.watch.failed(CSS, MSG) === false && w.watch.held === 1);
  w.pass(900);
  w.watch.recovering("reload");                 // styles.js, just before location.reload()
  w.watch.flush();                              // the page goes away
  w.pass(HOLD_MS);
  check("a reload onto the new build: no error is reported", w.errors.length === 0, JSON.stringify(w.errors));
  check("it is noted as recovered by a reload, once", w.notes.join() === `${CSS}:reload`, w.notes.join());
}

// 2. A passing network blip: the second request loads the file.
{
  const w = world();
  w.watch.failed(CSS, MSG);
  w.pass(400);
  check("the browser's load event for the same address settles it", w.watch.loaded(CSS) === true && w.watch.held === 0);
  w.pass(HOLD_MS);
  check("the retry loaded it: no error is reported", w.errors.length === 0, JSON.stringify(w.errors));
  check("it is noted as recovered by the retry", w.notes.join() === `${CSS}:retry`, w.notes.join());
  check("a load with nothing held does nothing", w.watch.loaded(CSS) === false && w.notes.length === 1);
}

// 3. Nothing recovers it: a real failure, reported exactly as before.
{
  const w = world();
  w.watch.failed(CSS, MSG);
  w.pass(HOLD_MS - 1);
  check("still held just before the time is up", w.errors.length === 0);
  w.pass(1);
  check("not recovered: reported, with the same text as before", w.errors.join() === MSG && w.notes.length === 0, JSON.stringify(w.errors));
  w.pass(HOLD_MS);
  check("and only once", w.errors.length === 1);
  check("a later failure of the same file is a new report", w.watch.failed(CSS, MSG) === true);
}

// 4. The visitor leaves while reports are held.
{
  const w = world();
  w.watch.failed(CSS, MSG);
  w.watch.failed("/css/other.css", "load failed: link /css/other.css");
  w.pass(1000);
  w.watch.loaded("/css/other.css");
  w.watch.flush();
  check("leaving: what is still held is reported, what loaded in the meantime is not",
    w.errors.join() === MSG && w.notes.join() === "/css/other.css:retry", `${w.errors.join()} | ${w.notes.join()}`);
  w.pass(HOLD_MS);
  check("nothing is reported a second time when the timers would have fired", w.errors.length === 1 && w.notes.length === 1);
}

// 5. Two different files are two reports.
{
  const w = world();
  w.watch.failed(CSS, MSG);
  w.watch.failed("/assets/app.33334444.css", "load failed: link /assets/app.33334444.css");
  w.pass(HOLD_MS);
  check("two files that both stay broken: two reports", w.errors.length === 2);
}

// 6. The wiring. telemetry.js cannot run in Node (it needs a page), so its
//    source is read: the failed stylesheet must go through the watch, the
//    recovery must be announced before the reload, and the build must be sent.
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const tel = read("js/features/telemetry.js");
const onError = tel.slice(tel.indexOf("function onError(e) {"), tel.indexOf("function onRejection(e) {"));
check("telemetry: a failed stylesheet link is held by the watch", onError.includes("if (isSheetLink(t)) { loadWatch.failed(u, msg); return; }"));
check("telemetry: other failed files (scripts, images) are reported at once, as before", onError.includes("return logError(msg, {});"));
check("telemetry: recovery by retry is the browser's load event, never the link's sheet property (Chrome gives a failed link an empty one)",
  tel.includes('document.addEventListener("load", onSheetLoad, true)') && tel.includes("loadWatch.loaded(shortUrl(e.target.href))") && !tel.includes(".sheet"));
check("telemetry: listens for the recovery and for the page going away",
  tel.includes('addEventListener("ss:recovering"') && tel.includes('addEventListener("pagehide", () => loadWatch.flush())'));
check("telemetry: the held report is decided before the leaving batch is sent",
  tel.indexOf('addEventListener("pagehide", () => loadWatch.flush())') < tel.indexOf('closePage("exit"); flush(true);'));
check("telemetry: every failure it reports names the tab's build",
  tel.includes('const BUILD = typeof __SS_BUILD__ === "string" ? __SS_BUILD__ : "";') && tel.includes("if (BUILD && BROKE.has(kind)) props = { ...props, b: BUILD };"));
const styles = read("js/features/styles.js");
check("styles: says it is recovering before it reloads",
  styles.indexOf('new CustomEvent("ss:recovering"') > 0 && styles.indexOf('new CustomEvent("ss:recovering"') < styles.indexOf("window.location.reload();"));
check("bundle: the build id is the commit, as the servers name it",
  read("build/bundle.mjs").includes('define: { __SS_BUILD__: JSON.stringify(String(process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 7)) }')
  && read("api/_ops.js").includes('String(env().VERCEL_GIT_COMMIT_SHA || "").slice(0, 7)'));
check("server: the recovery note is an accepted event kind and is not one of the three sent to the watcher",
  read("api/ai.js").includes('"recovered",') && read("api/ai.js").includes('r.kind === "error" || r.kind === "api" || r.kind === "form_error"'));

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
