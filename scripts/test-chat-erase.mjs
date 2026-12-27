#!/usr/bin/env node
// Deleting a chat: it goes from this browser's chats and stays away, the server
// hears of it even when it could not be reached at first, and lines the server has
// erased do not come back as empty chats. Its shared link goes off with it and stays dead.
// Runs the site's own code with a stand-in browser and a stand-in server.
// Run: node scripts/test-chat-erase.mjs
import { register } from "node:module";

let bad = 0, checks = 0;
const same = (name, got, want) => { checks++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; console.error(`FAIL ${name}\n  got  ${a}\n  want ${b}`); } };

// The site loads its database library by address; here it gets this one. And the
// page's own sync, which nothing else on the site calls, is handed out.
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) {
  return s.startsWith("/js/vendor/supabase") ? { url: "data:text/javascript,export const createClient = (...a) => globalThis.testClient(...a)", shortCircuit: true } : next(s, c);
}
export async function load(url, c, next) {
  const r = await next(url, { ...c, ...(url.endsWith("/js/pages/chat.js") ? { format: "module" } : {}) });
  return url.endsWith("/js/pages/chat.js") ? { ...r, source: r.source + "\\nexport { syncFromCloud };" } : r;
}`));

const m = new Map();
const store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear() };
const el = () => ({ textContent: "", innerHTML: "", style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, appendChild() {}, append() {}, querySelector: () => null, querySelectorAll: () => [] });
const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
put("localStorage", store); put("sessionStorage", { ...store, getItem: () => null, setItem() {}, removeItem() {} });
put("navigator", { userAgent: "test", language: "en-IN", languages: ["en-IN"], onLine: true, maxTouchPoints: 0, connection: null });
put("window", globalThis); put("addEventListener", () => {}); put("dispatchEvent", () => true);
put("matchMedia", () => ({ matches: false, addEventListener() {}, addListener() {} }));
put("screen", { width: 1280, height: 800 }); put("innerWidth", 1280); put("innerHeight", 800); put("scrollY", 0);
put("location", new URL("http://127.0.0.1/chat")); put("history", { replaceState() {}, pushState() {} });
put("document", { ...el(), documentElement: el(), body: el(), head: el(), createElement: el, getElementById: () => null, visibilityState: "visible", readyState: "complete", cookie: "" });
put("fetch", async () => { throw new Error("offline"); });

// One table of chats. `offline`: every call fails, as without internet.
const server = new Map();
let offline = false, unreadable = false, saves = 0;
let who = "u1", linksDown = false;      // who is signed in; only the links cannot be reached
let onMark = null;                      // runs once, between "this chat is deleted" and its links
const signIn = (id) => { who = id; if (id) store.setItem("ss.sb.session.v1", JSON.stringify({ user: { id } })); else store.removeItem("ss.sb.session.v1"); };
// The shared links, asked the way the site asks: .eq() and .in() count, and a
// question or a change without them would show here as too many rows.
const links = [];
let made = 0, linkWrites = 0;
const tableOf = (name) => (name === "chat_shares" ? links : [...server.values()]);
function ask(name) {
  const where = [], q = { patch: null, add: null, one: null };
  const run = async () => {
    if (offline || (linksDown && name === "chat_shares")) return { data: null, error: { message: "offline" } };
    if (q.add) { const r = { revoked: false, ...q.add, id: "link" + ++made }; links.push(r); return { data: r, error: null }; }
    const hit = tableOf(name).filter((r) => (!r.user_id || r.user_id === who) && where.every((f) => f(r)));     // row security
    if (q.patch) { linkWrites++; for (const r of hit) Object.assign(r, q.patch); }
    if (q.patch && name === "chat_threads" && onMark) { const f = onMark; onMark = null; f(); }
    if (q.one === "single" && hit.length !== 1) return { data: null, error: { message: "0 rows" } };
    return { data: q.one ? structuredClone(hit[0] || null) : structuredClone(hit), error: null };
  };
  const b = { select: () => b, order: () => b, limit: () => b, eq: (k, v) => { where.push((r) => r[k] === v); return b; }, in: (k, v) => { where.push((r) => v.includes(r[k])); return b; },
    update: (p) => { q.patch = p; return b; }, insert: (p) => { q.add = p; return b; }, single: () => { q.one = "single"; return b; }, maybeSingle: () => { q.one = "maybe"; return b; }, then: (ok, no) => run().then(ok, no) };
  return b;
}
globalThis.testClient = () => ({
  auth: { getSession: async () => ({ data: { session: who ? { user: { id: who } } : null } }), onAuthStateChange() {} },
  from: (name) => (name === "chat_shares" ? ask(name) : {
    ...ask(name),
    upsert: async (row) => { if (offline) return { error: { message: "offline" } }; saves++; server.set(row.id, { user_id: who, ...server.get(row.id), ...row }); return { error: null }; },
    select: (cols) => (/doc/.test(cols) ? { order: () => ({ limit: async () => (offline || unreadable ? { data: null, error: { message: "offline" } } : { data: structuredClone([...server.values()]), error: null }) }) } : ask(name)),
  }),
});
store.setItem("ss_public_config", JSON.stringify({ supabaseUrl: "http://127.0.0.1:9", supabaseAnonKey: "k" }));

const T = Date.now() - 5 * 86400000, WORD = "MARK-secret";
const messages = (w) => [{ role: "user", text: w + " question", ts: T }, { role: "assistant", text: w + " answer", ts: T + 1 }];
const chat = (id, w) => ({ id, title: w + " title", messages: messages(w), createdAt: T, updatedAt: T + 1 });
store.setItem("ss.chat.sessions.v1", JSON.stringify({ activeId: "c_keepkeep1", sessions: [chat("c_keepkeep1", "KEEP"), chat("c_gonegone1", WORD)] }));
store.setItem("ss.chat.meta.v1", JSON.stringify({ c_gonegone1: { title: WORD + " my name", pinned: true, folder: "p_1" }, c_keepkeep1: { title: "KEEP my name" }, c_longago01: { deleted: true } }));
store.setItem("ss.chatlog.v1", JSON.stringify(messages(WORD)));
for (const [id, w] of [["c_keepkeep1", "KEEP"], ["c_gonegone1", WORD]]) server.set(id, { id, title: w + " title", trashed: false, archived: false, pinned: false, folder: null, doc: { messages: messages(w), pruned: [] }, created_at: new Date(T).toISOString(), updated_at: new Date(T + 1).toISOString() });
const warn = console.warn, log = console.log; console.warn = () => {}; console.log = () => {};

const page = await import("../js/pages/chat.js");
const sessions = await import("../js/features/chatSessions.js");
const cloud = await import("../js/features/chatCloud.js");
const sync = await import("../js/db/sync.js");
const here = () => [...m].filter(([, v]) => v.includes(WORD)).map(([k]) => k);
const listed = () => sessions.loadSessions().sessions.map((s) => s.id);
const tick = () => new Promise((r) => setTimeout(r, 20));
same("the test data is really there", here().sort(), ["ss.chat.meta.v1", "ss.chat.sessions.v1", "ss.chatlog.v1"]);

// ---- deleted without internet -------------------------------------------------------
offline = true;
const data = sessions.loadSessions();
await cloud.pushThread({ ...data.sessions.find((s) => s.id === "c_gonegone1"), trashed: true }, { now: true });
sessions.deleteSessionById(data, "c_gonegone1");
same("nothing of it stays in the chats of this browser, not its name and not the old log", here(), []);
same("the other chat keeps its name", JSON.parse(store.getItem("ss.chat.meta.v1")).c_keepkeep1, { title: "KEEP my name" });
same("the server has not heard of it", server.get("c_gonegone1").trashed, false);
offline = false;
await page.syncFromCloud(); await tick();
same("back online the server is told, with nothing left out", [server.get("c_gonegone1").trashed, server.get("c_gonegone1").doc.messages.length], [true, 2]);
same("it does not come back into the list, the other one stays", [listed(), here()], [["c_keepkeep1"], []]);
same("one deleted before the server kept whole chats: it hears of that too, without words", [server.get("c_longago01")?.trashed, server.get("c_longago01")?.doc.messages], [true, []]);
saves = 0; await page.syncFromCloud(); await tick();
same("told once, not at every visit", saves, 0);
same("the other chat was not touched", server.get("c_keepkeep1").trashed, false);

// ---- the list cannot be read, or is empty ---------------------------------------------
server.set("c_keepkeep1", { ...server.get("c_keepkeep1"), trashed: true });     // deleted on another device, this one has not heard of it
unreadable = true; saves = 0; await page.syncFromCloud(); await new Promise((r) => setTimeout(r, 1400));     // a save waits 1.2 s
same("the list could not be read: nothing is sent, a chat deleted on another device stays deleted", [saves, server.get("c_keepkeep1").trashed], [0, true]);
unreadable = false; server.clear(); await page.syncFromCloud(); await tick();
same("the server has no whole chat at all: it still hears of the deleted ones", ["c_gonegone1", "c_longago01"].map((id) => server.get(id)?.trashed), [true, true]);

// ---- its link -----------------------------------------------------------------------
{
  const on = () => links.filter((x) => !x.revoked).map((x) => x.id);
  const link = (id, thread_id, revoked = false) => links.push({ id, thread_id, revoked, title: "t", messages: [], show_username: false });
  const put1 = (id, trashed) => server.set(id, { id, title: "T", trashed, archived: false, pinned: false, folder: null, doc: { messages: messages("KEEP"), pruned: [] }, created_at: new Date(T).toISOString(), updated_at: new Date(T + 1).toISOString() });
  server.clear(); put1("c_keepkeep1", false); put1("c_gonegone1", true); put1("c_elsewhere", true);
  link("one", "c_gonegone1"); link("two", "c_gonegone1"); link("keep", "c_keepkeep1"); link("old", "c_keepkeep1", true);
  // At Delete itself, without internet and with it.
  offline = true;
  same("Delete without internet: it says that nothing was reached", [await cloud.unlinkThread("c_gonegone1"), on()], [false, ["one", "two", "keep"]]);
  offline = false;
  same("Delete: every link of that chat goes off at once, the others stay", [await cloud.unlinkThread("c_gonegone1"), on()], [true, ["keep"]]);
  // Not reached then: the next visit does it.
  for (const x of links) if (x.thread_id === "c_gonegone1") x.revoked = false;
  link("other", "c_elsewhere");
  await page.syncFromCloud(); await tick();
  same("the next visit turns off what is still on: deleted here without internet, and on another device", on(), ["keep"]);
  linkWrites = 0; await page.syncFromCloud(); await tick();
  same("nothing left to turn off: nothing is written", linkWrites, 0);
  server.delete("c_gonegone1"); links.find((x) => x.id === "one").revoked = false;
  await page.syncFromCloud(); await tick();
  same("deleted here, and the server has no such chat: its link goes off all the same", on(), ["keep"]);
  // Back in the list (another device saved it again): the old link stays dead.
  put1("c_elsewhere", false);
  await page.syncFromCloud(); await tick();
  same("a chat that is back does not get its old link back", on(), ["keep"]);
  // Sharing again.
  const share = (threadId, existingId) => cloud.upsertShare({ threadId, title: "t", messages: messages("KEEP"), existingId }).then((r) => r.id, (e) => e.message);
  same("a link that is on is brought up to date and stays the same link", [await share("c_keepkeep1", "keep"), on()], ["keep", ["keep"]]);
  same("a tab that still holds a dead link makes a new one", [await share("c_elsewhere", "other"), on()], ["link1", ["keep", "link1"]]);
  put1("c_elsewhere", true);
  same("a deleted chat still open in a tab gets no link", [await share("c_elsewhere"), await share("c_elsewhere", "link1"), links.length], ["This chat was deleted, so it can't be shared.", "This chat was deleted, so it can't be shared.", 6]);
}

// ---- deleted without internet, then a logout --------------------------------------------
{
  const { clearDeviceData } = await import("../js/auth/deviceData.js");
  const KEY = "ss.chat.untold.v1.";
  const put1 = (id, user_id) => server.set(id, { id, user_id, title: WORD + " title", trashed: false, archived: false, pinned: false, folder: null, doc: { messages: messages(WORD), pruned: [] }, created_at: new Date(T).toISOString(), updated_at: new Date(T + 1).toISOString() });
  const lineOf = (sid, i) => ({ id: "x" + i, user_id: "u1", event_type: "chat_user", session_id: sid, surface: "chat_page", payload: { text: WORD + " question", ts: T + i }, created_at: new Date(T + i).toISOString() });
  const state = () => ["c_late1", "c_late2", "c_lateback"].map((id) => [server.get(id).trashed, links.find((x) => x.thread_id === id).revoked]);
  const logOut = async () => { await cloud.flushThreads(); signIn(null); clearDeviceData(); store.removeItem("ss.chat.owner.v1"); };
  // What the button does: the page's own list, then the server.
  const remove = async (id) => { const d = sessions.loadSessions(); if (!d.sessions.some((s) => s.id === id)) d.sessions.push(chat(id, WORD)); await cloud.deleteThread({ ...chat(id, WORD) }); sessions.deleteSessionById(d, id); };
  const before = [...m];
  store.clear(); server.clear(); links.length = 0;
  store.setItem("ss_public_config", JSON.stringify({ supabaseUrl: "http://127.0.0.1:9", supabaseAnonKey: "k" }));
  for (const id of ["c_late1", "c_late2", "c_lateback"]) { put1(id, "u1"); links.push({ id: "l_" + id, user_id: "u1", thread_id: id, revoked: false }); }
  signIn("u1");
  offline = true; await remove("c_late1"); await remove("c_late2");
  await logOut();
  same("after the logout only the numbers of the chats are in the browser, no words", [[...m.keys()].filter((k) => k.startsWith("ss.chat")), store.getItem(KEY + "u1"), here()], [[KEY + "u1"], '["c_late1","c_late2"]', []]);
  same("nobody signed in: nothing is sent", [await cloud.tellDeleted(), state()], [undefined, [[false, false], [false, false], [false, false]]]);
  // Another student on the same computer.
  offline = false; signIn("u2"); saves = 0; linkWrites = 0;
  sync.rebuildChatSessionsFromDb([], "u2"); await cloud.tellDeleted(); await cloud.flushThreads();
  same("another student signs in: nothing is told in his name, and the list waits", [saves, linkWrites, server.size, store.getItem(KEY + "u1"), [...sessions.deletedHere()]], [0, 0, 3, '["c_late1","c_late2"]', []]);
  await logOut();
  // The same student again: his log still has the lines, the chat stays away.
  signIn("u1");
  sync.rebuildChatSessionsFromDb([lineOf("c_late1", 1), lineOf("c_lateback", 9)], "u1");
  same("he signs in again: the deleted chat is not in his list", listed(), ["c_lateback"]);
  linksDown = true; await cloud.tellDeleted();
  same("the links could not be reached: it stays on the list", [state()[0], store.getItem(KEY + "u1")], [[true, false], '["c_late1","c_late2"]']);
  linksDown = false; await Promise.all([cloud.tellDeleted(), cloud.tellDeleted()]);
  same("then the server knows, the links are off, the third chat is as it was", state(), [[true, true], [true, true], [false, false]]);
  same("its words are still on the server as before, only in the bin", server.get("c_late1").doc.messages.length, 2);
  same("the list is gone from the browser", store.getItem(KEY + "u1"), null);
  same("and a list read a moment before does not bring it back", sessions.deletedHere().has("c_late1"), true);
  linkWrites = 0; await cloud.tellDeleted(); same("told once", linkWrites, 0);
  // Slow internet: he logs out and the next student is signed in before the links were asked.
  put1("c_slow", "u1"); links.push({ id: "l_c_slow", user_id: "u1", thread_id: "c_slow", revoked: false });
  store.setItem(KEY + "u1", '["c_slow"]'); onMark = () => signIn("u2"); await cloud.tellDeleted();
  same("another student signed in half way: the link is not taken for off", [links.at(-1).revoked, store.getItem(KEY + "u1")], [false, '["c_slow"]']);
  signIn("u1"); await cloud.tellDeleted();
  same("and it goes off at his next sign-in", [links.at(-1).revoked, store.getItem(KEY + "u1")], [true, null]);
  // Deleted without internet, back online, logged out without another visit to the chat page.
  offline = true; await remove("c_lateback"); offline = false;
  await logOut();
  same("the internet is back before the logout: told on the way out, nothing stays", [state()[2], [...m.keys()].filter((k) => k.startsWith("ss.chat"))], [[true, true], []]);
  // Online: nothing is kept at all. A visitor without an account: neither.
  signIn("u1"); put1("c_online", "u1"); await remove("c_online");
  same("deleted online: told at once, no list", [server.get("c_online").trashed, store.getItem(KEY + "u1")], [true, null]);
  signIn(null); await remove("c_visitor");
  same("a visitor: no list", [...m.keys()].filter((k) => k.startsWith(KEY)), []);
  // Never on the server as a whole chat.
  signIn("u1"); store.setItem(KEY + "u1", '["c_onlylog"]'); await cloud.tellDeleted();
  same("the server has only its log: it gets the mark, without words", [server.get("c_onlylog")?.trashed, server.get("c_onlylog")?.doc.messages, store.getItem(KEY + "u1")], [true, [], null]);
  store.setItem(KEY + "u1", "broken{"); same("a broken list harms nothing", [sessions.untoldDeleted(), await cloud.tellDeleted()], [[], undefined]);
  signIn("u1"); store.clear(); for (const [k, v] of before) m.set(k, v);
}

// ---- the next start: a deleted chat is not made again from the log ------------------------
const row = (sid, role, payload, i) => ({ id: "r" + i, user_id: "u1", event_type: "chat_" + role, session_id: sid, surface: "chat_page", payload, created_at: new Date(T + i * 1000).toISOString() });
store.setItem("ss.chat.owner.v1", "u1");
sync.rebuildChatSessionsFromDb([row("c_gonegone1", "user", { text: WORD + " question", ts: T }, 1), row("c_gonegone1", "assistant", { text: WORD + " answer", ts: T + 1 }, 2), row("c_keepkeep1", "user", { text: "KEEP question", ts: T }, 3)], "u1");
{ const next = sessions.loadSessions(); sessions.saveSessions(next); same("it stays away, also after the first save", [next.sessions.map((s) => s.id), here()], [["c_keepkeep1"], []]); }

// ---- lines the server has erased ------------------------------------------------------
store.clear();
sync.rebuildChatSessionsFromDb([row("c_erased001", "user", { erased: true, ts: T }, 1), row("c_erased001", "assistant", { erased: true }, 2), row("c_living001", "user", { text: "Hello there", ts: T + 9000 }, 9)], "u1");
same("an erased chat does not come back as an empty one", JSON.parse(store.getItem("ss.chat.sessions.v1")).sessions.map((s) => [s.id, s.title]), [["c_living001", "Hello there"]]);

console.warn = warn; console.log = log;
if (bad) { console.error(`test-chat-erase: ${bad} of ${checks} failed`); process.exit(1); }
console.log(`test-chat-erase: ok (${checks} checks)`);
process.exit(0);
