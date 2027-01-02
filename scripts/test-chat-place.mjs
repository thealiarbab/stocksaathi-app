#!/usr/bin/env node
// Every message of the Saathi page lands in the chat it belongs to, and nothing
// that was saved goes missing: another chat opened half way, an edited question,
// "Answer again", a slow answer, no internet, two tabs, a deleted chat, a visitor
// without an account, logging out.
//
// Runs the real page code (js/pages/chat.js) with a stand-in page, server and AI.
// Nothing leaves this computer. Run: node scripts/test-chat-place.mjs
import { register } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const JS = join(dirname(fileURLToPath(import.meta.url)), "..", "js");
const T = globalThis.__t = { calls: [], logs: [], rows: [], saves: [], online: true, signedIn: true, lag: 0, cmd: null, pull: null, dossier: null, toasts: [] };

// ---- stand-ins for the AI, the account summary and the database --------------
const STUBS = {
  "coach/agent.js": `const t = globalThis.__t;
    export const runAgent = (o) => t.agent(o);
    export const logChatTurn = async (x) => { t.logs.push(x); };
    export const stripToolCallScaffolding = (x) => x || "", scrubAdvice = (x) => ({ text: x || "" }), TOOLS = [], looksHinglish = () => false;`,
  "coach/dossier.js": `export const buildDossier = async () => { await globalThis.__t.dossier?.(); return ""; };`,
  "pages/chat/empty2.js": `export const emptyHtml2 = () => "", mountEmpty2 = (_, o) => { globalThis.__t.starter = o.ask; };`,
  "components/morph.js": `export const morphHtml = (el, html) => { el.innerHTML = html; };`,
  "components/toast.js": `export const toast = (x) => { globalThis.__t.toasts.push(x.message); };`,
  "db/supabase.js": `const c = () => globalThis.__t.client;
    export const sb = async () => c(), sbSignedIn = async () => (globalThis.__t.signedIn ? c() : null), isSupabaseEnabled = async () => true, hasServer = () => true, sbFetch = (...a) => fetch(...a), setApiAuthCookie = () => {},
      signInState = async () => "ok", sbRealtime = async () => null, sbUser = async () => null, sbProfile = async () => null,
      notDone = () => "", rupeesToPaise = (r) => Math.round(r * 100), NO_ANSWER = /x/;`,
};
const hook = `import { readFileSync } from "node:fs"; import { fileURLToPath } from "node:url";
  const STUBS = ${JSON.stringify(STUBS)};
  export async function load(url, ctx, next) {
    const m = /\\/js\\/(.+\\.js)/.exec(url);
    if (!url.startsWith("file:") || !m) return next(url, ctx);
    if (STUBS[m[1]]) return { format: "module", source: STUBS[m[1]], shortCircuit: true };
    let s = readFileSync(fileURLToPath(url), "utf8");
    if (m[1] === "pages/chat.js") s += "\\nexport { syncFromCloud }; export const __data = () => sessionsData;";
    if (m[1] === "features/chatCards.js") s = s.replace("export function hydrateCards(root, {", "export function hydrateCards(root, o = {}) { globalThis.__t.card = o; }\\nfunction realHydrate(root, {").replace("export async function runCommand(", "export async function runCommand(...a) { await globalThis.__t.cmd?.(); return realRun(...a); }\\nasync function realRun(");
    return { format: "module", source: s, shortCircuit: true };
  }`;
register("data:text/javascript," + encodeURIComponent(hook));

const table = {
  upsert: async (r) => { if (!T.online) return { error: { message: "offline" } }; T.saves.push(structuredClone(r)); T.rows = [structuredClone(r), ...T.rows.filter((x) => x.id !== r.id)]; return { error: null }; },
  select: () => ({ order: () => ({ limit: async () => { await T.pull; return T.online ? { data: structuredClone(T.rows), error: null } : { data: null, error: { message: "offline" } }; } }) }),
};
const nothing = () => new Proxy(() => {}, { get: (_, k) => (k === "then" ? (f) => Promise.resolve({ data: [], error: null }).then(f) : nothing()), apply: () => nothing() });
T.client = { from: (t) => (t === "chat_threads" ? table : nothing()), rpc: async () => ({ data: null, error: null }), auth: { getSession: async () => ({ data: { session: null } }) } };
const later = (f, ms) => (ms ? setTimeout(f, ms) : setImmediate(f));
T.agent = (o) => new Promise((res, rej) => {
  let shown = "", over = false; const once = (f) => (x) => { if (!over) { over = true; f(x); } };
  const call = { messages: o.messages, say: (t) => { if (!over) { shown = t; o.onText(t); } }, end: once(res), fail: once(() => rej(new Error("offline"))) };
  o.signal.addEventListener("abort", () => later(once(() => { if (shown) o.onStep({ action: "unfinished" }); res(shown || null); }), T.lag));
  T.calls.push(call);
});

// ---- a stand-in page ----------------------------------------------------------
class El {
  constructor() { this.on = {}; this.kids = new Map(); this.dataset = {}; this.style = {}; this.value = ""; this.content = ""; this._html = ""; this.isConnected = true; this.children = []; this.nodeType = 1; }
  classList = { add() {}, remove() {}, toggle() {}, contains: (c) => c === "chat-app" };
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); for (const k of this.kids.values()) k.isConnected = false; this.kids.clear(); }
  querySelector(s) { if (/^:scope|cc-item-menu/.test(s)) return null; if (!this.kids.has(s)) this.kids.set(s, new El()); return this.kids.get(s); }
  querySelectorAll() { return []; }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  removeEventListener(t, f) { this.on[t] = (this.on[t] || []).filter((x) => x !== f); }
  fire(t, e = {}) { return Promise.all((this.on[t] || []).slice().map((f) => f({ type: t, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...e }))); }
  requestSubmit() { return this.fire("submit"); }
  dispatchEvent(e) { this.fire(e.type, e); return true; }
  click() { return this.fire("click"); }
  getAttribute(k) { return this.dataset["@" + k] ?? null; }
  setAttribute(k, v) { this.dataset["@" + k] = v; }
  closest() { return null; } contains() { return true; } matches() { return false; }
  getBoundingClientRect() { return { right: 0, left: 0, top: 0, bottom: 0, width: 0, height: 0 }; }
}
for (const k of ["removeAttribute", "focus", "blur", "select", "remove", "append", "appendChild", "insertAdjacentHTML", "setSelectionRange", "scrollTo", "scrollIntoView", "replaceWith"]) El.prototype[k] = () => {};
const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear() }; };
const doc = new El(), win = new El();
let main = new El();
Object.assign(doc, { documentElement: new El(), body: new El(), head: new El(), visibilityState: "visible", readyState: "complete", cookie: "", createElement: () => { const e = new El(); Object.defineProperty(e, "firstElementChild", { get: () => new El() }); return e; },
  getElementById: (id) => (id === "main" ? main : /^chat-/.test(id) ? main.querySelector("#" + id) : null), dispatchEvent: (e) => { doc.fire(e.type, e); return true; } });
put("document", doc); put("window", globalThis); put("localStorage", store()); put("sessionStorage", store());
put("addEventListener", (t, f) => win.addEventListener(t, f)); put("removeEventListener", (t, f) => win.removeEventListener(t, f));
put("dispatchEvent", (e) => { win.fire(e.type, e); return true; });
put("navigator", { userAgent: "test", language: "en-IN", languages: ["en-IN"], onLine: true, maxTouchPoints: 0 });
put("location", new URL("http://127.0.0.1/chat")); put("history", { state: null, replaceState(_, __, u) { location.href = new URL(u, location.href).href; }, pushState() {} });
put("matchMedia", () => ({ matches: false, addEventListener() {}, addListener() {} })); put("getComputedStyle", () => ({}));
put("screen", { width: 400, height: 800 }); put("innerWidth", 400); put("innerHeight", 800); put("scrollY", 0);
// Half a second passes with every frame: an answer is written out by the clock (components/reveal.js).
let frameClock = 0;
put("requestAnimationFrame", (f) => { setImmediate(() => f(frameClock += 500)); return 1; }); put("cancelAnimationFrame", () => {});
put("CSS", { escape: String }); put("confirm", () => true); put("ResizeObserver", undefined); put("getSelection", () => null);
put("fetch", async () => { throw new Error("offline"); });
if (!globalThis.CustomEvent) put("CustomEvent", class { constructor(type, o) { this.type = type; this.detail = o?.detail; } });
console.warn = console.info = console.log = () => {}; const say = (t) => process.stdout.write(t + "\n"); const loud = console.error; console.error = (...a) => { if (process.env.LOUD) loud(...a); };

process.on("unhandledRejection", (e) => { checks++; bad++; say(`FAIL ${look}an error nobody caught: ${e?.message}`); });

// ---- helpers --------------------------------------------------------------------
const url = (p) => pathToFileURL(join(JS, p)).href;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const calm = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const KEY = "ss.chat.sessions.v1";
let checks = 0, bad = 0, look = "";
const is = (name, got, want) => { checks++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; say(`FAIL ${look}${name}\n     got  ${a}\n     want ${b}`); } };
const { allMessages } = await import(url("features/chatBranches.js"));
const sync = await import(url("db/sync.js")), accounts = await import(url("auth/accounts.js"));
const T0 = Date.now() - 3600e3;
const U = (text, ts, o = {}) => ({ role: "user", text, ts: T0 + ts, ...o }), A = (text, ts, o = {}) => ({ role: "assistant", text, ts: T0 + ts, ...o });
const chatOf = (id, ...messages) => ({ id, title: "t " + id, aiTitle: true, messages, createdAt: T0, updatedAt: T0 + 1000 });
const ONE = () => chatOf("A", U("What is TCS?", 10), A("An IT company.", 11), U("And Infosys?", 20), A("Also one.", 21));
const TWO = () => chatOf("B", U("Hello B", 10), A("Hi B.", 11));
const cloudRow = (s) => ({ id: s.id, title: s.title, pinned: false, archived: false, trashed: false, folder: null, doc: { messages: structuredClone(s.messages), pruned: s.pruned || [] }, created_at: new Date(s.createdAt).toISOString(), updated_at: new Date(s.updatedAt).toISOString() });
let page, n = 0;
/** A fresh page with these chats on the device and (unless told) on the server. */
async function open(sessions, { cloud = sessions, id = null, activeId = sessions[0].id } = {}) {
  for (const x of [doc, win]) x.on = {};
  Object.assign(T, { calls: [], logs: [], saves: [], toasts: [], online: true, signedIn: true, lag: 0, cmd: null, pull: null, dossier: null, rows: cloud.map(cloudRow) });
  localStorage.clear(); localStorage.setItem(KEY, JSON.stringify({ activeId, sessions }));
  location.href = "http://127.0.0.1/chat" + (id ? "/" + id : "");
  main = new El();
  page = await import(url("pages/chat.js") + "?" + ++n);
  page.syncFromCloud._started = true;     // each test calls the sync itself
  T.card = null; page.renderChat(main, id ? { id } : {});
  T.mine = T.card;      // the page before this one may still paint, and hand over its own
  await calm();
}
const $ = (s) => main.querySelector(s);
const chat = (id) => page.__data().sessions.find((s) => s.id === id);
const texts = (id) => chat(id)?.messages.map((m) => m.text);
const stored = (id) => JSON.parse(localStorage.getItem(KEY) || '{"sessions":[]}').sessions.find((s) => s.id === id);
const lastSave = (id) => T.saves.filter((r) => r.id === id).at(-1);
const saysCloud = (id) => lastSave(id)?.doc.messages.map((m) => m.text);
const ask = async (text) => { $("#chat-input").value = text; const p = $("#chat-form").requestSubmit(); await calm(); return p; };
const tap = (el, data) => el.fire("click", { target: { dataset: data, closest: (s) => (Object.keys(data).some((k) => s.includes(`[data-${k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}]`)) ? { dataset: data, closest: () => new El(), click() {} } : null) } });
const go = async (id) => { tap($("#cc-list"), { open: id }); await calm(); };
const again = async (i) => { const p = tap($("#chat-messages"), { regen: String(i) }); await calm(); return p; };
const edit = async (i, text) => {
  tap($("#chat-messages"), { edit: String(i) }); await calm();
  const col = $("#chat-messages").querySelector(`.cc-row[data-i="${i}"]`).querySelector(".cc-user-col");
  col.querySelector("textarea").value = text;
  col.querySelector("[data-edit-send]").click(); await calm();
};
const call = () => T.calls.at(-1);
const half = (id) => allMessages(chat(id)?.messages || []).filter((m) => m.streaming).length;
/** Every message that was there at the start is still in this copy, word for word. */
const lost = (before, now) => { const have = new Set(allMessages(now || []).map((m) => JSON.stringify([m.role, m.text, m.ts, m.quote]))); return allMessages(before).filter((m) => !have.has(JSON.stringify([m.role, m.text, m.ts, m.quote]))).map((m) => m.text); };
const keepsAll = (name, id, before) => {
  is(`${name}: nothing lost on the page`, lost(before.messages, chat(id)?.messages), []);
  is(`${name}: nothing lost in the browser`, lost(before.messages, stored(id)?.messages), []);
  for (const r of T.saves.filter((x) => x.id === id)) is(`${name}: nothing lost on the server`, lost(before.messages, r.doc.messages), []);
};
const untouched = (name, id, before) => is(`${name}: the other chat is as it was`, [chat(id)?.messages, chat(id)?.updatedAt, stored(id)?.messages, T.saves.some((r) => r.id === id)], [before.messages, before.updatedAt, before.messages, false]);

// ---- two real tabs: each has its own page, and hears only what the other one saves ----
const plainSet = localStorage.setItem;
let tabs = [], now = null;
Error.stackTraceLimit = 60;       // the page that saves is read from the stack
localStorage.setItem = (k, v) => {
  const was = localStorage.getItem(k); plainSet(k, v);
  if (k !== KEY || was === String(v)) return;
  const by = /chat\.js\?(\d+)/.exec(new Error().stack)?.[1];
  for (const t of tabs) if (t.id !== by) setImmediate(() => { const back = now; use(t); for (const g of (t.win.storage || []).slice()) g({ key: KEY, newValue: String(v) }); use(back); });
};
function use(t) { if (t) { now = t; main = t.main; page = t.page; win.on = t.win; doc.on = t.doc; } }
async function tab(id) {
  const t = { win: {}, doc: {}, main: new El() }; win.on = t.win; doc.on = t.doc; main = t.main; now = null;
  location.href = "http://127.0.0.1/chat" + (id ? "/" + id : "");
  t.id = String(++n); t.page = page = await import(url("pages/chat.js") + "?" + n); now = t;
  page.syncFromCloud._started = true; page.renderChat(main, id ? { id } : {}); tabs.push(t); await calm(); return t;
}
/** Both chats on the device, and tabs opened on the given ones. */
async function twoTabs(ids, sessions = [ONE(), TWO()]) { await open(sessions); tabs = []; const out = []; for (const id of ids) out.push(await tab(id)); return out; }
const asks = async (t, text) => { use(t); ask(text); await calm(); return call(); };
const ends = async (t, c, text) => { use(t); c.end(text); await calm(); await calm(); };
const thumb = async (i) => { tap($("#chat-messages"), { fb: "1", idx: String(i) }).catch(() => {}); await calm(); };
const flip = async (i, dir) => { tap($("#chat-messages"), { ver: String(i), dir: String(dir) }); await calm(); };
/** Each of these texts is still in the chat, on screen or as an old version: in the browser and in every tab. */
const allThere = (name, id, want) => {
  const miss = (log) => { const have = allMessages(log || []).map((m) => m.text); return want.filter((w) => !have.includes(w)); };
  is(name, [miss(stored(id)?.messages), ...tabs.map((t) => miss(t.page.__data().sessions.find((x) => x.id === id)?.messages))], [[], ...tabs.map(() => [])]);
};
async function runTabs() {
  const base = ONE().messages.map((m) => m.text);
  // The page saves while an answer is on its way (a thumb on an old answer); the other tab asks in the same chat.
  for (const half of ["", "Wor"]) {
    const [a] = await twoTabs(["A"]), c = await asks(a, "Q-a"); if (half) c.say(half); await calm(); await thumb(3);
    const b = await tab("A"), d = await asks(b, "Q-b");
    await ends(a, c, "Worked."); await ends(b, d, "ans-b");
    allThere(`two tabs ask in one chat, the first had ${half ? "a part" : "nothing"} yet: both whole answers stay`, "A", [...base, "Q-a", "Worked.", "Q-b", "ans-b"]);
    is("two tabs ask in one chat: no half answer beside the whole one", texts("A").filter((x) => x === "Wor" || !x), []);
  }
  // One tab is busy in B and does not hear what the other one does in A.
  for (const [name, i, does, want, screen] of [
    ["edit", 0, () => edit(0, "And TCS now?"), ["And TCS now?", "New."], ["And TCS now?", "New."]],
    ["again", 3, () => again(3), ["New."], [...base.slice(0, 3), "New."]],
    ["again on an older answer", 1, () => again(1), ["New."], [base[0], "New."]]]) {
    const [a, b] = await twoTabs(["A", "B"]), d = await asks(b, "Q-b");
    use(a); does(); await calm(); await ends(a, call(), "New.");
    await ends(b, d, "ans-b");
    allThere(`${name} in one tab, the other busy in another chat: all versions stay`, "A", [...base, ...want]);
    is(`${name} in one tab, the other busy: the chat on screen`, [stored("A").messages.map((m) => m.text), stored("A").messages[i]?.vers?.length, stored("B").messages.slice(-2).map((m) => m.text)], [screen, 2, ["Q-b", "ans-b"]]);
  }
  {
    const [a, b] = await twoTabs(["A", "B"]); use(a); await edit(2, "And Wipro?"); await ends(a, call(), "Told.");
    const d = await asks(b, "Q-b"); use(a); again(3); await calm(); await ends(a, call(), "Told again."); await flip(2, -1);
    await ends(b, d, "ans-b");
    allThere("an old version put on screen in one tab, the other busy: the newer versions stay", "A", [...base, "And Wipro?", "Told.", "Told again."]);
  }
  {
    const [a] = await twoTabs(["A"]); again(3); await calm(); const c = call();
    const b = await tab("A"), d = await asks(b, "Q-b");
    await ends(a, c, "New."); await ends(b, d, "ans-b");
    allThere("a tab opened during Answer again asks too: all of it stays", "A", [...base, "New.", "Q-b", "ans-b"]);
  }
  {
    // Both tabs change the same answer at once: neither copy holds the other.
    const [a, b] = await twoTabs(["A", "A"]); use(a); again(3); await calm(); const c = call();
    use(b); again(3); await calm(); const d = call();
    await ends(a, c, "New one."); await ends(b, d, "New two.");
    allThere("Answer again in both tabs at once: all three answers stay", "A", [...base, "New one.", "New two."]);
    await asks(a, "Q-a").then((x) => ends(a, x, "ans-a")); await asks(b, "Q-b").then((x) => ends(b, x, "ans-b"));
    allThere("and after more questions in both", "A", [...base, "New one.", "New two.", "Q-a", "ans-a", "Q-b", "ans-b"]);
    is("and nothing is kept twice", allMessages(stored("A").messages).filter((m) => /^New/.test(m.text)).length, 2);
  }
  tabs = [];
  // ---- two devices ----
  const more = (up, ...m) => { const s = ONE(); s.messages.push(...m); s.updatedAt = T0 + up; return s; };
  await open([more(5000, U("Phone Q", 40), A("Phone A", 41)), TWO()], { cloud: [more(9000, U("Laptop Q", 50), A("Laptop A", 51)), TWO()] });
  await page.syncFromCloud(); await wait(1300);
  is("asked on both devices, this one had no internet: the server gets both", ["Laptop Q", "Laptop A", "Phone Q", "Phone A"].filter((x) => !saysCloud("A")?.includes(x)), []);
  const laptop = ONE(); laptop.messages[3] = { ...A("Laptop again", 21), vers: [[A("Also one.", 21)], [A("Laptop again", 21)]], vi: 1 }; laptop.updatedAt = T0 + 5000;
  await open([more(9000, U("Phone Q", 40), A("Phone A", 41)), TWO()], { cloud: [laptop, TWO()] });
  await page.syncFromCloud(); await wait(1300);
  is("Answer again on the laptop, a question here: the server keeps both answers", [...base, "Laptop again", "Phone Q", "Phone A"].filter((x) => !allMessages(lastSave("A")?.doc.messages).some((m) => m.text === x)), []);
}
async function run() {
  // ---- a question, then another chat ----
  await open([ONE(), TWO()]);
  ask("Is TCS big?"); await calm();
  is("asked: the AI gets the whole chat", call().messages.length, 5);
  call().say("TCS is"); await calm(); await go("B"); await calm();
  is("another chat opened: the answer stands in the first", texts("A").slice(-2), ["Is TCS big?", "TCS is"]);
  is("another chat opened: it says it is not finished", chat("A").messages.at(-1).unfinished, true);
  is("another chat opened: the first is saved with its answer", saysCloud("A")?.slice(-2), ["Is TCS big?", "TCS is"]);
  untouched("another chat opened", "B", TWO()); keepsAll("another chat opened", "A", ONE());

  await open([ONE(), TWO()]);
  T.dossier = () => wait(20);            // the account summary takes a moment
  ask("Is TCS big?"); await wait(40); await go("B"); await wait(30); await calm();
  is("stopped before the first word: one line, no bubble that works for ever", [texts("A").slice(-2), half("A"), stored("A").messages.filter((m) => m.streaming).length, chat("A").messages.length], [["Is TCS big?", "I stopped that reply."], 0, 0, 6]);
  untouched("stopped before the first word", "B", TWO());

  await open([ONE(), TWO()]); T.lag = 25;   // the stopped answer ends late; meanwhile a sync reads everything again
  ask("Is TCS big?"); await calm(); call().say("Yes, TCS"); await calm(); await go("B");
  dispatchEvent(new CustomEvent("ss:coach-sync")); await wait(50); await calm();
  is("sync while a stopped answer ends: it still stands", [texts("A").slice(-2), stored("A").messages.at(-1).text], [["Is TCS big?", "Yes, TCS"], "Yes, TCS"]);
  ask("And B?"); await calm(); call().end("B it is."); await calm();
  is("the next question goes into the open chat", [texts("B").slice(-2), texts("A").length], [["And B?", "B it is."], 6]);

  // ---- a command ----
  await open([ONE(), TWO()]);
  let free; T.cmd = () => new Promise((r) => { free = r; });
  ask("/explain moat"); await calm(); await go("B"); free(); await calm();
  is("command, then another chat: no question in the other", [T.calls.length, texts("A").slice(-2)], [0, ["/explain moat", "I stopped that reply."]]);
  untouched("command, then another chat", "B", TWO()); keepsAll("command, then another chat", "A", ONE());
  await open([ONE(), TWO()]);
  ask("/explain moat"); await calm(); call().end("A moat keeps rivals out."); await calm();
  is("command that asks Saathi", texts("A").slice(-2), ["/explain moat", "A moat keeps rivals out."]);

  // ---- a link ----
  await open([ONE(), TWO()], { id: "B" });
  ask("Where am I?"); await calm(); call().end("In B."); await calm();
  is("chat opened by its link: question and answer in it", [texts("B").slice(-2), texts("A").length], [["Where am I?", "In B."], 4]);
  await open([ONE()], { cloud: [ONE(), TWO()], id: "B" });
  ask("Where am I?"); await calm(); await page.syncFromCloud(); document.dispatchEvent(new CustomEvent("ss:chat-sessions-sync")); await calm();
  call().end("In A."); await calm(); document.dispatchEvent(new CustomEvent("ss:chat-sessions-sync")); await calm();
  is("asked while the link was loading: stays in that chat", [page.__data().activeId, texts("A").slice(-2), texts("B").length], ["A", ["Where am I?", "In A."], 2]);

  // The chats of this student come from the server a moment after the link was opened.
  const line = (id, m, i) => ({ event_type: "chat_" + m.role, session_id: id, surface: "chat_page", payload: { text: m.text, ts: m.ts }, created_at: new Date(m.ts).toISOString(), id: "l" + id + i });
  await open([ONE(), TWO()], { id: "B" });
  localStorage.setItem("ss.chat.owner.v1", "u1");
  sync.rebuildChatSessionsFromDb([...ONE().messages.map((m, i) => line("A", m, i)), ...TWO().messages.map((m, i) => line("B", m, i))], "u1"); await calm();
  is("link, then the server's chats arrive: still the chat of the link", [page.__data().activeId, main.dataset.chatId], ["B", "B"]);
  ask("Still here?"); await calm(); call().end("In B again."); await calm();
  is("and the next question goes into it", [texts("B").slice(-2), texts("A").length], [["Still here?", "In B again."], 4]);
  // A, then B, then A again: the log has the lines of A in two pieces.
  win.on = {}; localStorage.clear(); localStorage.setItem("ss.chat.owner.v1", "u1");
  sync.rebuildChatSessionsFromDb([line("A", U("One", 10), 1), line("A", A("1", 11), 2), line("B", U("Two", 20), 3), line("B", A("2", 21), 4), line("A", U("Three", 30), 5), line("A", A("3", 31), 6)], "u1");
  is("back in an earlier chat: it is one chat, whole", JSON.parse(localStorage.getItem(KEY)).sessions.map((s) => [s.id, s.messages.map((m) => m.text)]), [["B", ["Two", "2"]], ["A", ["One", "1", "Three", "3"]]]);

  // ---- an edited question ----
  const quoted = () => chatOf("A", U("What does this mean?", 10, { quote: "P/E of 30" }), A("It is dear.", 11), U("Why?", 20), A("Growth.", 21));
  await open([quoted(), TWO()]);
  edit(0, "What does this mean for me?"); await calm();
  is("edit: the AI gets the quote", /P\/E of 30/.test(call().messages[0]?.content), true);
  call().say("For you"); await calm(); await go("B"); await calm();
  is("edit, then another chat: text and quote stay", [chat("A").messages[0]?.text, chat("A").messages[0]?.quote, chat("A").messages[1]?.text], ["What does this mean for me?", "P/E of 30", "For you"]);
  is("edit, then another chat: saved with both", [lastSave("A")?.doc.messages[0]?.quote, lastSave("A")?.doc.messages[1]?.text], ["P/E of 30", "For you"]);
  untouched("edit, then another chat", "B", TWO()); keepsAll("edit, then another chat", "A", quoted());

  await open([quoted(), TWO()]);
  T.online = false; edit(0, "What does it mean for me?"); await calm(); call().fail(); await calm();
  keepsAll("edit without internet", "A", quoted());
  T.online = true; await page.syncFromCloud(); await wait(1300);
  is("edit without internet, then back: the edit stays", [chat("A").messages[0]?.text, chat("A").messages[0]?.quote, lastSave("A")?.doc.messages[0]?.text], ["What does it mean for me?", "P/E of 30", "What does it mean for me?"]);
  keepsAll("edit without internet, then back", "A", quoted());
  // The page is loaded again: the log on the server has the old lines and never gets the edit.
  localStorage.setItem("ss.chat.owner.v1", "u1");
  const log = quoted().messages.map((m) => ({ event_type: m.role === "user" ? "chat_user" : "chat_assistant", surface: "chat_page", session_id: "A", payload: { text: m.text, ts: m.ts }, created_at: new Date(m.ts).toISOString() }));
  sync.rebuildChatSessionsFromDb(log, "u1");
  is("edit, page loaded again: not back in its old form", [stored("A").messages[0]?.text, stored("A").messages[0]?.quote], ["What does it mean for me?", "P/E of 30"]);
  sync.rebuildChatSessionsFromDb([...log, { ...log[0], payload: { text: "From my phone", ts: T0 + 30 } }], "u1");
  is("a line this device lacks still comes from the log", stored("A").messages.some((m) => m.text === "From my phone"), true);

  // ---- Answer again ----
  await open([ONE(), TWO()]);
  again(3); await calm();
  is("again: the AI does not get the old answer", call().messages.map((m) => m.content).join("|").includes("Also one."), false);
  is("again: the old answer is saved the whole time", lost(ONE().messages, stored("A").messages), []);
  call().say("Infosys is"); await calm(); await go("B"); await calm();
  is("again, then another chat: both answers in the first", [chat("A").messages[3]?.text, chat("A").messages[3]?.vers?.map((v) => v[0].text)], ["Infosys is", ["Also one.", "Infosys is"]]);
  untouched("again, then another chat", "B", TWO()); keepsAll("again, then another chat", "A", ONE());
  is("again: no message is marked as gone that is there", (chat("A").pruned || []).includes("assistant:" + chat("A").messages[3]?.ts), false);

  await open([ONE(), TWO()]);
  again(1); await calm(); call().end("A big IT company."); await calm();
  is("again on an older answer", [texts("A"), chat("A").messages[1]?.vers?.map((v) => v.map((m) => m.text))], [["What is TCS?", "A big IT company."], [["An IT company.", "And Infosys?", "Also one."], ["A big IT company."]]]);
  keepsAll("again on an older answer", "A", ONE());

  for (const [name, how] of [["no internet", async () => { T.online = false; call().fail(); }], ["the page fails", async () => {}], ["another chat before the first word", () => go("B")]]) {
    await open([ONE(), TWO()]);
    if (name === "the page fails") T.dossier = async () => { throw new Error("x"); };
    again(3); await calm(); await how(); await calm();
    is(`again, ${name}: the old answer stands`, [texts("A"), chat("A").messages[3]?.vers, half("A"), stored("A").messages.length], [ONE().messages.map((m) => m.text), undefined, 0, 4]);
    keepsAll(`again, ${name}`, "A", ONE()); untouched(`again, ${name}`, "B", TWO());
    T.dossier = null; T.online = true;
    ask("Still free?"); await calm(); call()?.end("Yes."); await calm();
    is(`again, ${name}: the send box is free`, T.calls.length > 0 && page.__data().sessions.some((s) => s.messages.at(-1).text === "Yes."), true);
  }

  await open([ONE(), TWO()]);
  again(3); await calm();
  const closed = JSON.parse(localStorage.getItem(KEY));       // the page is closed here
  await open(closed.sessions, { cloud: [ONE(), TWO()] });
  is("again, page closed half way: the old answer is back", [texts("A"), half("A")], [ONE().messages.map((m) => m.text), 0]);
  await page.syncFromCloud(); ask("Next?"); await calm(); call().end("Fine."); await calm();
  is("again, page closed half way: and stays", [texts("A"), half("A")], [[...ONE().messages.map((m) => m.text), "Next?", "Fine."], 0]);

  await open([ONE(), TWO()], { cloud: [{ ...ONE(), updatedAt: Date.now() + 1500 }, TWO()] });
  T.online = false; again(3); await calm(); call().end("Also an IT company."); await calm(); T.online = true;
  await page.syncFromCloud(); await wait(1300);
  is("again without a connection to the server, then a sync: the new answer stays", [texts("A").at(-1), saysCloud("A")?.at(-1)], ["Also an IT company.", "Also an IT company."]);
  keepsAll("again without a connection to the server", "A", ONE());

  // ---- the list of the server ----
  await open([ONE(), TWO()]); T.online = false;
  await page.syncFromCloud(); T.online = true; await wait(1300);
  is("the server's chats could not be read: nothing is sent over them", T.saves.length, 0);
  await open([ONE(), TWO()], { cloud: [] });
  await page.syncFromCloud(); await wait(1300);
  is("the server has none: this device's are sent", T.saves.map((r) => r.id).sort(), ["A", "B"]);
  const LONG = () => { const s = ONE(); s.messages.push(U("From the laptop", 30), A("Seen.", 31)); s.updatedAt += 50; return s; };
  await open([ONE(), TWO()], { cloud: [LONG(), TWO()] });
  let arrive; T.pull = new Promise((r) => { arrive = r; });
  const s1 = page.syncFromCloud(); ask("From the phone"); await calm();
  T.rows = [LONG(), TWO()].map(cloudRow); arrive(); await s1; await calm(); call().end("Here."); await calm();
  is("asked before the chats arrived: both devices' messages stay", texts("A"), [...LONG().messages.map((m) => m.text), "From the phone", "Here."]);
  is("asked before the chats arrived: saved with both", saysCloud("A")?.length, 8);

  // ---- two tabs ----
  await open([ONE(), TWO()]);
  const other = async (f) => { const d = JSON.parse(localStorage.getItem(KEY)); f(d); const newValue = JSON.stringify(d); localStorage.setItem(KEY, newValue); win.fire("storage", { key: KEY, newValue }); await calm(); };
  ask("Slow one"); await calm(); call().say("Wor"); await calm();
  await other((d) => { d.activeId = "B"; d.sessions.find((s) => s.id === "B").messages.push(U("Tab two", 40), A("Yes.", 41)); });
  call().end("Worked."); await calm();
  is("two tabs: each keeps its own", [texts("A").slice(-2), texts("B").slice(-2), stored("B").messages.length, page.__data().activeId], [["Slow one", "Worked."], ["Tab two", "Yes."], 4, "A"]);
  ask("Slow two"); await calm();
  await other((d) => { d.sessions = d.sessions.filter((s) => s.id !== "A"); d.deleted = ["A"]; d.activeId = "B"; });
  T.saves.length = 0; call().end("Too late."); await calm();
  is("deleted in the other tab: it stays deleted, here and on the server", [chat("A"), stored("A"), T.saves.length], [undefined, undefined, 0]);
  ask("Now in B"); await calm(); call().end("In B."); await calm();
  is("deleted in the other tab: the next question is saved with its answer", stored("B").messages.slice(-2).map((m) => m.text), ["Now in B", "In B."]);
  await open([ONE(), TWO()]);
  again(3); await calm();                                  // this tab writes a new answer
  const here = page, hereCall = call(), hereMain = main;
  await other((d) => { d.sessions[0].messages.push(U("Tab two asks", 9e6), A("Told.", 9e6 + 1)); });
  hereCall.end("New one."); await calm();
  is("two tabs, again in one, a question in the other", [here.__data().sessions[0].messages.map((m) => m.text), hereMain === main], [["What is TCS?", "An IT company.", "And Infosys?", "New one.", "Tab two asks", "Told."], true]);
  keepsAll("two tabs, again in one", "A", ONE());

  await open([ONE(), TWO()]);
  const old = ONE().messages[3], twice = (m) => ({ ...m, vers: [[old], [m]], vi: 1 });
  await other((d) => { d.sessions[0].messages[3] = twice({ role: "assistant", text: "", ts: old.ts, streaming: true, status: true }); });
  ask("Asked here"); await calm();                         // while the other tab is still answering again
  await other((d) => { d.sessions[0].messages[3] = twice(A("New one.", 21)); });
  call().end("Told."); await calm();
  is("two tabs, a question here, again in the other: its new answer stays", [texts("A").slice(-3), stored("A").messages[3]?.vers?.length], [["New one.", "Asked here", "Told."], 2]);

  // ---- deleted while it answers (the new look asks in a box of its own first) ----
  if (!look) {
  await open([ONE(), TWO()]); T.lag = 25;
  ask("Gone soon"); await calm(); call().say("Wo"); await calm(); await go("B");
  tap($("#cc-list"), { act: "delete", id: "A" }); await calm();
  await wait(50); await calm();
  is("deleted while its answer ends: not back, only the deletion is saved", [chat("A"), stored("A"), T.saves.filter((r) => r.id === "A").at(-1)?.trashed], [undefined, undefined, true]);
  untouched("deleted while its answer ends", "B", TWO());
  }

  // ---- a tap on a ready question sends it, and what stands in the box stays ----
  {
    const half = "Is that good for a st", asked = () => { const m = chat("A").messages.filter((x) => x.role === "user").at(-1); return [m.text, m.quote]; };
    const until = async (n) => { for (let i = 0; i < 300 && T.calls.length < n; i++) await wait(10); await calm(); };      // a busy computer takes longer
    const taps = {
      "Ask next, old look": () => tap($("#chat-messages"), { nextQ: "Why did it rise?" }),
      "the line above the box": () => tap($(".cc-ready"), { ready: "Why did it rise?" }),
      "a question on a card": () => T.mine.onAsk("Why did it rise?"),
      "an example in the guide": () => T.mine.onRun("Why did it rise?"),
    };
    for (const [name, press] of Object.entries(taps)) {
      await open([ONE()]); $("#chat-input").value = half;
      press(); await until(1);
      is(`${name}: the question is sent`, [asked()[0], T.calls.length], ["Why did it rise?", 1]);
      is(`${name}: the half-written words stay`, $("#chat-input").value, half);
      press(); await calm();
      is(`${name}: nothing happens while an answer runs`, [T.calls.length, $("#chat-input").value], [1, half]);
      call().end("The papers say why."); await calm();
      ask(half + "udent?"); await until(2);
      is(`${name}: his own question goes as he wrote it`, asked()[0], half + "udent?");
      is(`${name}: the box is empty after that`, $("#chat-input").value, "");
      call().end("Yes."); await calm();
    }
    // The starters stand on the empty page.
    await open([chatOf("A")]); $("#chat-input").value = half;
    const starter = look ? T.starter : null;
    if (look) { is("a starter: the page hands its tap over", typeof starter, "function"); starter?.("What is a share?"); await until(1);
      is("a starter: it is sent and the words stay", [texts("A")?.[0], $("#chat-input").value], ["What is a share?", half]); call()?.end("A part of a company."); await calm(); }
    // Words quoted for the next question stay with it, whatever is tapped before.
    await open([ONE()]); $("#chat-input").value = half;
    main.fire("click", { target: { closest: (q) => (q === "[data-quote-msg]" ? { closest: () => ({ querySelector: () => ({ innerText: "An IT company." }) }) } : null) } });
    T.mine.onAsk("Why did it rise?"); await until(1);
    is("quoted words: the tapped question goes without them", asked(), ["Why did it rise?", undefined]); call().end("The papers say why."); await calm();
    ask(half + "udent?"); await until(2);
    is("quoted words: his own question has them", asked(), [half + "udent?", "An IT company."]); call().end("Yes."); await calm();
    // "Type my own" puts a command in the box, in front of the words that are there.
    await open([ONE()]); $("#chat-input").value = "TCS and Infosys"; T.mine.onFill("/compare "); await calm();
    is("a command from the guide keeps the typed words behind it", $("#chat-input").value, "/compare TCS and Infosys");
    T.mine.onFill("/portfolio"); for (let i = 0; i < 300 && asked()[0] !== "/portfolio"; i++) await wait(10);
    is("a command from the guide that needs nothing more goes by itself, the words stay", [asked()[0], $("#chat-input").value], ["/portfolio", "/compare TCS and Infosys"]); await until(1); call()?.end("Here."); await calm();
    $("#chat-input").value = ""; T.mine.onFill("/compare "); await calm();
    is("a command from the guide in an empty box", $("#chat-input").value, "/compare ");
  }

  // ---- without an account, and logging out ----
  await open([ONE(), TWO()], { cloud: [] }); T.signedIn = false;
  ask("I have no account"); await calm(); call().say("No matter"); await calm(); await go("B"); await calm();
  is("no account: the answer stands in its chat, nothing is sent", [texts("A").slice(-2), T.saves.length], [["I have no account", "No matter"], 0]);
  untouched("no account", "B", TWO());
  await page.syncFromCloud(); is("no account: a sync changes nothing", [texts("A").length, texts("B").length], [6, 2]);
  localStorage.setItem("ss.accounts.v1", JSON.stringify([{ id: "u1", username: "x", displayName: "X" }])); localStorage.setItem("ss.session.v1", JSON.stringify({ userId: "u1" }));
  const state = await import(url("state.js")); state.switchUser();
  if (state.getState().isAuthed) {
    await open([ONE(), TWO()]);
    localStorage.setItem("ss.accounts.v1", JSON.stringify([{ id: "u1", username: "x", displayName: "X" }])); localStorage.setItem("ss.session.v1", JSON.stringify({ userId: "u1" })); state.switchUser();
    ask("My money?"); await calm(); call().say("You have"); await calm();
    T.signedIn = false; await accounts.logoutAccount(); state.switchUser(); await calm(); await calm();
    is("logged out while it answers: his chats do not come back", [stored("A"), page.__data().sessions.some((s) => s.messages.length)], [undefined, false]);
  } else is("the test could sign in", false, true);
}
doc.documentElement.dataset["@data-ui"] = "1"; await run(); await runTabs();
look = "new look, "; doc.documentElement.dataset["@data-ui"] = "2"; await run(); await runTabs();
say(bad ? `test-chat-place: ${bad} of ${checks} failed` : `test-chat-place: ok (${checks} checks, both looks)`);
process.exit(bad ? 1 : 0);
