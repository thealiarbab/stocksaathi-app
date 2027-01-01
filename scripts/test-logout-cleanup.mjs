#!/usr/bin/env node
// Logging out, or deleting the account, leaves nothing about the student in
// the browser: runs the site's own state, logout and deletion code against a
// stand-in localStorage. Also: every "ss." key the site uses is listed here as
// personal (js/auth/deviceData.js clears it) or as a device choice.
// Run: node scripts/test-logout-cleanup.mjs
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let bad = 0, checks = 0;
const ok = (name, pass, detail = "") => { checks++; if (!pass) { bad++; console.error(`FAIL ${name}${detail ? ": " + detail : ""}`); } };

const makeStore = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear() }; };
const local = makeStore(), tab = makeStore();
const el = () => ({ textContent: "", innerHTML: "", style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, appendChild() {}, append() {}, querySelector: () => null, querySelectorAll: () => [] });
const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
put("localStorage", local); put("sessionStorage", tab);
put("navigator", { userAgent: "test", language: "en-IN", languages: ["en-IN"], onLine: true, maxTouchPoints: 0 });
put("window", globalThis); put("addEventListener", () => {}); put("dispatchEvent", () => true);
put("matchMedia", () => ({ matches: false, addEventListener() {}, addListener() {} }));
put("screen", { width: 1280, height: 800 }); put("innerWidth", 1280); put("innerHeight", 800); put("scrollY", 0);
put("location", new URL("http://127.0.0.1/portfolio")); put("history", { replaceState() {}, pushState() {} });
put("document", { ...el(), documentElement: el(), body: el(), head: el(), createElement: el, visibilityState: "visible", readyState: "complete", cookie: "" });
put("fetch", async () => { throw new Error("offline"); });   // no server: the site falls back to its local accounts
const warn = console.warn; console.warn = () => {};

const accounts = await import("../js/auth/accounts.js");
const state = await import("../js/state.js");

const PERSONAL = ["ss.portfolioDigest.v1", "ss.reportCardAi.v2", "ss.rcWeeks.v2", "ss.rcSignals.v1", "ss.chatlog.v1",
  "ss.chat.sessions.v1", "ss.chat.meta.v1", "ss.coachchat.v1", "ss.chat.owner.v1", "ss.chat.projects.v1", "ss.search.recent.v1", "ss.guides.v1", "ss.refund.taken", "ss.orders.unclear.v1"];
const MARK = "MARK-private";
const signIn = (id) => {
  local.setItem("ss.accounts.v1", JSON.stringify([{ id, username: "test", displayName: "Test" }]));
  local.setItem("ss.session.v1", JSON.stringify({ userId: id }));
  state.switchUser();
};
const use = (id) => {
  signIn(id);
  state.setState((s) => ({
    ...s, holdings: { [MARK]: { qty: 1, avgCostPaise: 100 } }, transactions: [{ id: MARK }], coachMessages: [{ id: MARK }], watchlist: [MARK],
    user: { ...s.user, school: MARK }, demo: { crashReplayCompleted: ["covid-2020"], firstTradeDone: true },
  }));
  for (const k of PERSONAL) local.setItem(k, JSON.stringify({ uid: id, text: MARK }));
  tab.setItem("ss.sw-update-chat-draft.v1", MARK);
  local.setItem("ss.term.lang", "hi");
};
const left = () => [...local.m, ...tab.m].filter(([k, v]) => k !== "ss.accounts.v1" && (v.includes(MARK) || PERSONAL.includes(k))).map(([k]) => k);
const saved = (id) => local.getItem(`ss.userstate.${id}`) || "";

use("id-one"); state.setSetting("theme", "dark");
ok("the test data is really there before logout", saved("id-one").includes(MARK) && left().length > 10);
local.setItem("ss.chat.untold.v1.id-one", '["c_1"]');
await accounts.logoutAccount(); state.switchUser();
ok("a deleted chat the server has not heard of: its number stays for the next login", local.getItem("ss.chat.untold.v1.id-one") === '["c_1"]');
ok("logout leaves nothing personal", left().length === 0, left().join(", "));
ok("logout keeps theme and language", state.getState().settings.theme === "dark" && local.getItem("ss.term.lang") === "hi");
state.setState({ watchlist: [MARK] });
ok("a late update after logout is not saved", left().length === 0, left().join(", "));

signIn("id-one");
const again = state.getState();
ok("finished crash replays are still there at the next login", again.demo.crashReplayCompleted.join() === "covid-2020");
ok("the rest starts empty and complete until the server answers",
  !Object.keys(again.holdings).length && !again.transactions.length && Array.isArray(again.badges) && again.portfolio?.cashPaise > 0 && again.user.onboarded === false);

use("id-two");
local.setItem("ss.chat.untold.v1.id-two", '["c_2"]');
await accounts.deleteCurrentAccount(); state.switchUser();
ok("deleting the account leaves nothing personal", left().length === 0, left().join(", "));
ok("deleting the account leaves no key of it", ![...local.m.keys()].some((k) => k.includes("id-two")));

use("id-old"); use("id-now");
const { sweepDeviceData } = await import("../js/auth/deviceData.js").catch(() => ({}));
ok("there is a start-up sweep", !!sweepDeviceData);
if (sweepDeviceData) {
  sweepDeviceData("id-now");
  ok("start-up clears an earlier student and keeps the current one", !saved("id-old").includes(MARK) && saved("id-now").includes(MARK) && !!local.getItem("ss.rcWeeks.v2"));
  sweepDeviceData(null);
  ok("start-up with nobody signed in clears every portfolio", !saved("id-now").includes(MARK) && !local.getItem("ss.rcWeeks.v2"));
  ok("a visitor's own searches stay", !!local.getItem("ss.search.recent.v1"));
}

// ---- Push stops at logout, even with no server to tell ---------------------------
{
  let on = true;
  const sub = { endpoint: "https://push.test/1", toJSON: () => ({ endpoint: "https://push.test/1", keys: {} }), unsubscribe: async () => { on = false; return true; } };
  navigator.serviceWorker = { getRegistration: async () => ({ pushManager: { getSubscription: async () => (on ? sub : null) } }) };
  put("PushManager", function () {}); put("Notification", { permission: "granted" });
  const push = await import("../js/features/notifications.js");
  await push.pausePush?.("id-one");
  ok("logout turns push off in this browser", !on);
  ok("and remembers whose it was, for their next login", local.getItem("ss.pushBack.v1.id-one") === sub.endpoint);
  on = true;
  await push.pausePush?.("id-two", { remember: false });
  ok("a deleted account's push is not remembered", !on && !local.getItem("ss.pushBack.v1.id-two"));
  const src = readFileSync(join(ROOT, "js/auth/accounts.js"), "utf8");
  ok("logout and account deletion both call it", (src.match(/pausePush\(/g) || []).length === 2);
}

// ---- Every key the site uses is on one of the two lists ------------------------
const DEVICE = [
  "ss.settings.v1", "ss.term.lang", "ss.ui2", "ss.coachfab.v1", "ss.coach.width.v1", "ss.chat.sideW.v1", "ss.stocks-view", "ss.bigchart", // choices
  "ss.quotes.v1", "ss.quotes.v2", "ss.quotes.v3", "ss.splits.v1", "ss.nifty50.v1", "ss.range52w.v1",                                            // market data
  "ss.customCrashes.v1", "ss.customCrashes.queryIndex.v1",                                                                    // replays made here
  "ss.memorial.buffett", "ss.notice.seen.", "ss.pushAsk.v1", "ss.pushBack.v1.", "ss.biasnote.v1", "ss.heard.backfill.v2", "ss.preview.headsup", "ss.static.reloaded", "ss.rm.owner.v1", "ss.instp.v1", // already shown
  "ss.vid.v1", "ss.sid.v1", "ss.perf", "ss.sw", "ss.chunkReload", "ss.sb.viaOwnDomain", "ss.googleOn",                            // plumbing
  "ss.accounts.v1", "ss.session.v1", "ss.sb.session.v1",                                                                      // the sign-in itself, handled in accounts.js
  "ss.chat.untold.v1.",                                                                                                       // numbers of deleted chats the server has not heard of; outlives a logout on purpose
  "ss.adminToken.v1", "ss.adminSignupsPrefs.v1", "ss.adminLastTab.v1", "ss.adminIssuesPrefs.v1", "ss.adminFunnelPrefs.v1", "ss.adminBills.v1", "ss.adminBehaviourPrefs.v1", // the owner's admin page
];
const known = new Set([...DEVICE, ...PERSONAL, "ss.userstate.", "ss.sw-update-chat-draft.v1", "ss.verifyEmail", "ss.otpPending", "ss.wantedPage", "ss.signupSteps"]);
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.name === "vendor" ? [] : e.isDirectory() ? walk(join(d, e.name)) : /\.js$/.test(e.name) ? [join(d, e.name)] : []);
const unknown = new Map();
for (const f of walk(join(ROOT, "js"))) {
  for (const [, k] of readFileSync(f, "utf8").matchAll(/["'`](ss\.[A-Za-z0-9_.-]+)/g)) if (!known.has(k)) unknown.set(k, f.slice(ROOT.length + 1));
}
ok("every saved key is listed as personal or device", unknown.size === 0,
  [...unknown].map(([k, f]) => `${k} (${f})`).join(", ") + ". If it says anything about a person, add it to js/auth/deviceData.js and PERSONAL here; else to DEVICE here");

console.warn = warn;
if (bad) { console.error(`test-logout-cleanup: ${bad} of ${checks} failed`); process.exit(1); }
console.log(`test-logout-cleanup: ok (${checks} checks, ${known.size} keys known)`);
process.exit(0);
