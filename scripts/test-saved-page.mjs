#!/usr/bin/env node
// A page opened on a dead line: after a few seconds the copy saved on the phone
// is shown. Runs the real sw.js with made-up caches, the clock 100 times as fast.
// Run: node scripts/test-saved-page.mjs
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const set = globalThis.setTimeout, FAST = 100, wait = (ms) => new Promise((r) => set(r, ms / FAST));
const on = {}, stores = new Map();
const key = (r) => typeof r === "string" ? new URL(r, "https://x.test/").href : r.url;
const open = (n) => { if (!stores.has(n)) stores.set(n, new Map()); const m = stores.get(n); return { match: async (r) => m.get(key(r))?.clone(), put: async (r, v) => { m.set(key(r), v); }, delete: async (r) => m.delete(key(r)), keys: async () => [...m.keys()].map((url) => ({ url })) }; };
const caches = { open: async (n) => open(n), match: async (r) => { for (const n of stores.keys()) { const h = await open(n).match(r); if (h) return h; } }, keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n) };
let net;
const self = { addEventListener: (t, f) => { on[t] = f; }, location: new URL("https://x.test/sw.js"), skipWaiting() {}, clients: {}, registration: {} };
new Function("self", "caches", "fetch", "setTimeout", "location", src)(self, caches, (r) => net(r), (f, ms) => set(f, ms / FAST), self.location);
let after = [];
const visit = async (path, { late = 60_000, cache = "default" } = {}) => {
  let out; after = [];
  on.fetch({ request: { url: "https://x.test" + path, method: "GET", mode: "navigate", cache, headers: new Headers({ accept: "text/html" }) }, respondWith: (p) => { out = p; }, waitUntil: (p) => after.push(p) });
  const t = Date.now();
  const r = await Promise.race([out.then((x) => x.text(), () => "error"), wait(late).then(() => "a white page")]);
  return [r, (Date.now() - t) * FAST];
};
let checks = 0, bad = 0;
const is = (name, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log(`FAIL ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); } };
const page = (t, ms = 0) => () => wait(ms).then(() => new Response(t, { status: 200 }));
const dead = () => new Promise(() => {});

net = page("yesterday"); is("good internet: the page from the internet", (await visit("/portfolio"))[0], "yesterday"); await Promise.all(after);
net = dead; { const [r, ms] = await visit("/portfolio"); is("dead line: the saved page", r, "yesterday"); is("after 3 to 6 seconds", ms >= 2500 && ms < 9000, true); }
net = page("today", 8000); is("slow line: the saved page first", (await visit("/portfolio"))[0], "yesterday"); await wait(12_000); await Promise.all(after);
net = dead; is("and the new one at the next visit", (await visit("/portfolio"))[0], "today");
net = page("new", 1000); is("the internet answers in time: the new one", (await visit("/portfolio"))[0], "new"); await Promise.all(after);
net = page("guide", 9000); is("a page that is not saved: the internet is waited for", (await visit("/learn/pe"))[0], "guide");
net = () => Promise.reject(new TypeError("Failed to fetch")); is("no internet: the saved page at once", (await visit("/portfolio"))[0], "new");
net = page("error", 0); net = () => Promise.resolve(new Response("busy", { status: 503 })); is("the server says no: as before", (await visit("/portfolio"))[0], "busy");
net = page("asked again", 9000); is("he loads the page again by hand: the internet is waited for", (await visit("/portfolio", { cache: "no-cache" }))[0], "asked again");

console.log(bad ? `test-saved-page: ${bad} of ${checks} failed` : `test-saved-page: ok (${checks} checks)`);
process.exit(bad ? 1 : 0);
