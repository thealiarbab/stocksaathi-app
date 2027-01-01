#!/usr/bin/env node
// A new build, or a change of the look, never loads the page again while an
// order is checked, open or on its way, and not before its answer could be read.
// Runs the reload code of js/app.js and js/features/ui2.js with a made-up page
// and clock. Run: node scripts/test-order-reload.mjs
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`export async function load(url, ctx, next) {
  if (url.endsWith("components/toast.js")) return { format: "module", source: "export const toast = (x) => globalThis.__said.push(x.message);", shortCircuit: true };
  return next(url, /\\/js\\//.test(url) ? { ...ctx, format: "module" } : ctx);
}`));
let checks = 0, bad = 0;
const is = (name, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } };
const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });

// The clock only moves in pass().
let now = 1e12, jobs = [];
Date.now = () => now;
const realSet = globalThis.setTimeout;
put("setTimeout", (f, ms = 0) => { jobs.push({ at: now + ms, f }); return jobs.length; });
const calm = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => realSet(r, 0)); };
async function pass(ms) {
  const end = now + ms;
  for (;;) { await calm(); jobs.sort((a, b) => a.at - b.at); if (!jobs.length || jobs[0].at > end) break; const j = jobs.shift(); now = Math.max(now, j.at); j.f(); }
  now = end; await calm();
}
let reloads = 0, shown = new Set(), field = null;
const loc = { href: "http://127.0.0.1/stocks/TCS", pathname: "/stocks/TCS", search: "", reload() { reloads++; }, replace() { reloads++; } };
put("window", globalThis); put("location", loc); put("innerWidth", 1200); put("dispatchEvent", () => true); put("__said", []);
put("history", { state: null, replaceState() {}, pushState() {} }); put("addEventListener", () => {}); put("removeEventListener", () => {});
put("localStorage", { getItem: () => null, setItem() {}, removeItem() {} }); put("sessionStorage", { getItem: () => null, setItem() {} });
put("navigator", { serviceWorker: { controller: {} } });
put("MutationObserver", class { observe() {} disconnect() {} });
put("document", { get activeElement() { return field; }, body: {}, documentElement: { getAttribute: () => null }, addEventListener() {}, getElementById: () => null,
  querySelector: (s) => [...shown].some((x) => s.includes(x)) ? {} : null });
console.warn = () => {};

const way = await import("../js/features/orderWay.js").catch(() => null);
const { chooseLook } = await import("../js/features/ui2.js");
// The part of app.js that loads the page again, as it stands there.
const src = readFileSync(new URL("../js/app.js", import.meta.url), "utf8").replace(/\r/g, "");
const part = /let reloaded = false;[\s\S]*?(?=navigator\.serviceWorker\.addEventListener\("controllerchange", safeReload\))/.exec(src)[0];
const newBuild = () => new Function("way", `const { orderBusy, whenNoOrder } = way || {}; ${part}; return safeReload;`)(way)();
const clear = async () => { shown.clear(); field = null; await pass(60_000); reloads = 0; jobs = []; __said.length = 0; };
const input = () => { const on = []; return { tagName: "INPUT", id: "limit-price-input", addEventListener: (t, f) => on.push(f), leave() { field = null; on.splice(0).forEach((f) => f()); } }; };

newBuild(); await pass(2000); is("nothing going on: the page loads again", reloads, 1); await clear();
if (!way) { console.log("FAIL there is nothing that knows of an order on its way"); bad++; }
const order = () => { let end; way?.duringOrder(() => new Promise((r) => { end = r; })); return () => end?.(); };

{ const done = order(); newBuild(); await pass(42_000); is("an order is on its way: no reload", reloads, 0);
  done(); await pass(3000); is("the answer is just there: still none", reloads, 0);
  await pass(6000); is("later it loads again", reloads, 1); await clear(); }
{ way?.setOrderChecking(true); newBuild(); await pass(8000); is("an order is being checked: no reload", reloads, 0); way?.setOrderChecking(false); await pass(9000); is("after it: once", reloads, 1); await clear(); }
for (const box of ["#confirm-overlay", ".o2[data-step='2']"]) { shown.add(box); newBuild(); await pass(20_000); is(`${box} is open: no reload`, reloads, 0); shown.clear(); await pass(3000); is(`${box} closed: it loads again`, reloads, 1); await clear(); }
{ innerWidth = 400; shown.add(".s2.sheet-open"); newBuild(); await pass(9000); is("the order sheet on a phone: no reload", reloads, 0); innerWidth = 1200; await pass(3000); is("the form beside the page alone does not stop it", reloads, 1); await clear(); }
{ field = input(); newBuild(); await pass(9000); is("typing a limit price: no reload", reloads, 0);
  field.leave(); way?.setOrderChecking(true); is("leaves the field by tapping the order button: none at that tap", reloads, 0);
  await pass(4000); is("nor while it is checked", reloads, 0); way?.setOrderChecking(false); await pass(9000); is("then once", reloads, 1); await clear(); }
{ field = input(); newBuild(); field.leave(); await pass(3000); is("leaves the field for nothing: it loads again", reloads, 1); await clear(); }
{ chooseLook(true); is("the look, no order: at once", reloads, 1); await clear(); }
{ const done = order(); chooseLook(true); chooseLook(true); await pass(20_000); is("the look while an order is on its way: waits, and says so once", [reloads, __said.length], [0, 1]);
  done(); await pass(9000); is("then it changes, once", reloads, 1); await clear(); }

console.log(bad ? `test-order-reload: ${bad} of ${checks} failed` : `test-order-reload: ok (${checks} checks)`);
process.exit(bad ? 1 : 0);
