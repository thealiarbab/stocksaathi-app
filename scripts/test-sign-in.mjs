#!/usr/bin/env node
// Signing in on a shared computer and a weak line: Google on a network that
// blocks the database, the same password at a reset, signing out without
// internet with a second tab open, leaving the code page, a code that was not
// sent, a lock that belongs to one account, a blank behind a password, and the
// time in the email about a new password. And a Google account that has set a
// password: Settings asks for it, and says so when it cannot tell.
// Runs the site's own pages and the real sign-in library against a stand-in
// browser and a stand-in server.
// Run: node scripts/test-sign-in.mjs
import { register, createRequire } from "node:module";

const say = console.error.bind(console);
let bad = 0, checks = 0;
const same = (name, got, want) => { checks++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; say(`FAIL ${name}\n  got  ${a}\n  want ${b}`); } };
const has = (name, text, part, yes = true) => { checks++; if (String(text).includes(part) !== yes) { bad++; say(`FAIL ${name}\n  got  ${String(text).replace(/\s+/g, " ").slice(0, 300)}\n  want ${yes ? "" : "no "}"${part}"`); } };
const part = async (name, fn) => { try { await fn(); } catch (e) { bad++; say(`FAIL ${name}: ${e?.stack || e}`); } };
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i++) await wait(50); };      // a busy computer needs longer

const LIB = new URL("../js/vendor/supabase-js-2.45.4.js", import.meta.url).href;
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) {
  return s === "/js/vendor/supabase-js-2.45.4.js" ? { url: ${JSON.stringify(LIB)}, shortCircuit: true } : next(s, c);
}`));

// ---- the browser --------------------------------------------------------------
const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const makeStore = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear() }; };
const store = makeStore(), tab = makeStore(), win = new EventTarget();
// An element is found by the id or class that stands in the markup around it.
class El {
  constructor(up = null) { this.up = up; this.inMarkup = false; this.html = ""; this.kids = new Map(); this.on = {}; this.value = ""; this.style = { setProperty() {}, removeProperty() {} }; this.dataset = {}; this.hidden = false; this.disabled = false; this.checked = true; this.attrs = {}; this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false }; }
  get innerHTML() { return this.html; }
  set innerHTML(v) { this.inMarkup = false; this.html = String(v); for (const k of this.kids.values()) k.up = null; this.kids.clear(); }
  get textContent() { return this.html.replace(/<[^>]*>/g, ""); }
  set textContent(v) { this.innerHTML = String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  get isConnected() { return this.up === true || !!this.up?.isConnected; }
  get firstElementChild() { return this.querySelector("first"); }
  get lastElementChild() { return this.querySelector("last"); }
  querySelector(sel, up = true) {
    const s = sel.trim().split(/\s+/).pop(), name = s.match(/^[#.]([\w-]+)/)?.[1];
    if (name && !this.html.includes(name)) { for (const k of this.kids.values()) { const f = k.querySelector(s, false); if (f) return f; } return up && this.inMarkup ? this.up.querySelector(s) : null; }
    if (!this.kids.has(s)) {
      const k = new El(this); k.inMarkup = true;
      if (name) {
        const tag = this.html.match(new RegExp(`<[^>]*(?:id|class)="[^"]*\\b${name}\\b[^>]*>([^<]*)`));
        k.html = tag?.[1] || ""; k.hidden = /\shidden[\s>]/.test(tag?.[0] || ""); k.disabled = /\sdisabled[\s>]/.test(tag?.[0] || "");
        for (const [, a, v] of (tag?.[0] || "").matchAll(/data-([\w-]+)="([^"]*)"/g)) k.dataset[a.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = v;
      }
      this.kids.set(s, k);
    }
    return this.kids.get(s);
  }
  querySelectorAll() { return []; }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  removeEventListener() {}
  async fire(t, e = {}) { for (const f of this.on[t] || []) await f({ preventDefault() {}, currentTarget: this, target: this, ...e }); }
  contains() { return true; } closest() { return null; } matches() { return false; }
  setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k] ?? null; } hasAttribute(k) { return k in this.attrs; } removeAttribute(k) { delete this.attrs[k]; }
  getBoundingClientRect() { return { width: 320, height: 40, top: 0, left: 0 }; }
  after() {} before() {} replaceWith() {} append() {} appendChild() {} insertAdjacentHTML() {} remove() {} focus() {} select() {} reset() {} scrollIntoView() {} setSelectionRange() {} replaceChildren() {}
}
put("localStorage", store); put("sessionStorage", tab); put("window", globalThis); put("self", globalThis);
put("navigator", { userAgent: "test", language: "en-IN", languages: ["en-IN"], onLine: true, maxTouchPoints: 0, sendBeacon: () => true });
put("addEventListener", win.addEventListener.bind(win)); put("removeEventListener", win.removeEventListener.bind(win)); put("dispatchEvent", win.dispatchEvent.bind(win));
put("matchMedia", () => ({ matches: false, addEventListener() {}, addListener() {} })); put("scrollTo", () => {});
put("screen", { width: 1280, height: 800 }); put("innerWidth", 1280); put("innerHeight", 800); put("scrollY", 0); put("devicePixelRatio", 1);
put("location", new URL("http://127.0.0.1/login"));
const moveTo = (u) => { location.href = new URL(u, location.href).href; };
put("history", { state: null, replaceState: (s, t, u) => { if (u) moveTo(u); }, pushState: (s, t, u) => { if (u) moveTo(u); } });
const jar = [];
const doc = new El(true);
Object.assign(doc, { documentElement: new El(true), body: new El(true), head: new El(true), createElement: () => new El(true), createDocumentFragment: () => new El(true), getElementById: () => null, activeElement: new El(true), hidden: false, visibilityState: "visible", readyState: "complete", title: "", currentScript: { tagName: "SCRIPT", src: "http://127.0.0.1/a.js" } });
doc.querySelector = () => null;
Object.defineProperty(doc, "cookie", { get: () => "", set: (v) => jar.push(v) });
put("document", doc);
put("MutationObserver", class { observe() {} disconnect() {} }); put("IntersectionObserver", class { observe() {} disconnect() {} }); put("PerformanceObserver", class { observe() {} });

// ---- the server ---------------------------------------------------------------
const DB = "https://db.example";
store.setItem("ss_public_config", JSON.stringify({ supabaseUrl: DB, supabaseAnonKey: "k" }));
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
const userOf = (id) => ({ id, aud: "authenticated", email: `${id}@example.com`, created_at: "2026-01-01T00:00:00Z", app_metadata: { providers: google.has(id) ? ["google"] : ["email"] }, user_metadata: {} });
const sessionOf = (id) => { const exp = Math.floor(Date.now() / 1000) + 3600, b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"); return { access_token: `${b({ alg: "HS256" })}.${b({ sub: id, exp })}.x`, refresh_token: "r-" + id, token_type: "bearer", expires_in: 3600, expires_at: exp, user: userOf(id) }; };
const passwords = {};                         // what every account has
const google = new Set();                     // made with Google: a password set later is not in the list of its ways to sign in
const net = { direct: true, all: true };      // direct: *.supabase.co can be reached
let over = null, asked = [];
put("fetch", async (input, init = {}) => {
  const url = String(input?.url || input), b = typeof init.body === "string" ? JSON.parse(init.body || "null") : null;
  asked.push(url);
  if (!net.all || (!net.direct && url.startsWith(DB))) throw new TypeError("Failed to fetch");
  const other = over && await over(url, b, init);
  if (other) return other;
  const bearer = (new Headers(init.headers).get("Authorization") || "").split(".")[1];
  const me = bearer ? JSON.parse(Buffer.from(bearer, "base64url")).sub : null;
  if (url.includes("/auth/v1/settings")) return json({ external: { google: true } });
  if (url.includes("op=auth-login-hint")) return json({ google: false });
  if (url.includes("op=auth-login")) { const id = (b.email || b.username).split("@")[0]; return passwords[id] === b.password ? json(sessionOf(id)) : json({ error_code: "invalid_credentials", left: 9, max: 10 }, 400); }
  if (url.includes("op=auth-code-attempt")) return json({ left: 10, max: 10 });
  if (url.includes("/auth/v1/token?grant_type=password")) { const id = b.email.split("@")[0]; return passwords[id] === b.password ? json(sessionOf(id)) : json({ error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400); }
  if (url.includes("/auth/v1/user") && init.method === "PUT") {
    if (passwords[me] === b.password) return json({ code: 422, error_code: "same_password", msg: "New password should be different from the old password." }, 422);
    passwords[me] = b.password; return json(userOf(me));
  }
  if (url.includes("/auth/v1/user")) return me ? json(userOf(me)) : json({ msg: "no" }, 401);
  if (url.includes("/auth/v1/logout")) return new Response(null, { status: 204 });
  if (url.includes("/rest/v1/profiles")) return json([{ id: me, username: me, display_name: me, email: `${me}@example.com`, onboarded: true, age: 16 }]);
  if (url.includes("/rpc/my_password_set")) return json(!!passwords[me]);
  if (url.includes("/rest/v1/")) return json([]);
  return json({});
});

console.warn = console.info = console.error = () => {};
globalThis.supabase = createRequire(import.meta.url)("../js/vendor/supabase-js-2.45.4.umd.js");      // node hands it back instead of hanging it on the window
const accounts = await import("../js/auth/accounts.js");
const { sb } = await import("../js/db/supabase.js");
const state = await import("../js/state.js");
const sync = await import("../js/db/sync.js");
const { navigate } = await import("../js/router.js");
const { renderLogin } = await import("../js/pages/login.js");
const { renderRegister } = await import("../js/pages/register.js");
const client = await sb();
same("the sign-in library is there", !!client?.auth, true);
const page = () => new El(true);
const signIn = async (id) => { passwords[id] ||= "secret123"; await client.auth.setSession(sessionOf(id)); await accounts.refreshCurrentUser(); state.switchUser(); };
const signOut = async () => { await client.auth.signOut({ scope: "local" }); await wait(); await accounts.refreshCurrentUser(); state.switchUser(); };

// ---- Google on a network that blocks the database -----------------------------
// Before anything else is asked over our own address: the first page of a visit.
await part("Google on a blocked network", async () => {
  over = (url) => (url.includes("/auth/v1/settings") ? new Response("<html>Blocked by the school</html>", { status: 200 }) : null);
  store.setItem("ss.googleOn", "1");
  same("a web page in place of the answer: the last known answer counts", await accounts.googleSignInEnabled(), true);
  same("and it is not noted as a no", store.getItem("ss.googleOn"), "1");
  net.all = false; over = null;
  same("no internet: the button stays", await accounts.googleSignInEnabled(), true);
  same("and nothing is noted", store.getItem("ss.googleOn"), "1");
  net.all = true; net.direct = false; asked = [];
  store.setItem("ss.googleOn", "0");
  same("the database is blocked: asked over our own address, Google is on", await accounts.googleSignInEnabled(), true);
  same("it went over /sb", asked.some((u) => u.startsWith("http://127.0.0.1/sb/auth/v1/settings")), true);
  same("and it is noted for the next visit", store.getItem("ss.googleOn"), "1");
  // Google's own button did not load: the other way leads over the blocked address.
  let gone = null; location.assign = (u) => { gone = String(u); };
  const go = () => accounts.signInWithGoogle().then(() => "gone", (e) => e.message);
  same("no dead page: the button says why", [await go(), gone], ["Google sign-in does not open on this network. Try another one, for example mobile data.", null]);
  net.direct = true; tab.removeItem("ss.sb.viaOwnDomain");
  same("where it is not blocked he goes to Google", [await go(), !!gone?.startsWith(DB + "/auth/v1/authorize?provider=google")], ["gone", true]);
  // Safari before 16 and Chrome before 103 do not have AbortSignal.timeout.
  const { timeout } = AbortSignal; AbortSignal.timeout = undefined; gone = null;
  same("in an older browser too", [await go(), !!gone], ["gone", true]);
  AbortSignal.timeout = timeout;
});

// ---- the same password again --------------------------------------------------
await part("the same password again", async () => {
  await signIn("ananya"); passwords.ananya = "Ananya2027";
  const said = await accounts.setNewPassword("Ananya2027").then(() => "saved", (e) => e.message);
  same("a reset to the password he already has", said, "This is already your password. Log in with it, or pick a different one.");
  over = (url, b, i) => (url.includes("/auth/v1/user") && i.method === "PUT" ? json({ error_code: "weak_password", msg: "Password should be at least 8 characters." }, 422) : null);
  same("the message about the length stays", await accounts.setNewPassword("Other2027").then(() => "saved", (e) => e.message), "Password must be at least 8 characters.");
  over = null;
});

// ---- a blank behind a password, in Settings -------------------------------------
await part("a blank behind a password", async () => {
  const { renderSettings } = await import("../js/pages/settings.js");
  const main = page(); moveTo("/settings"); store.setItem("ss.ui2", "0");
  passwords.ananya = "secret12";
  renderSettings(main);
  const form = main.querySelector("#pw-form"), msg = main.querySelector("#pw-msg");
  const change = async (cur, a, b) => { form.querySelector("#pw-cur").value = cur; form.querySelector("#pw-new").value = a; form.querySelector("#pw-new2").value = b; msg.innerHTML = ""; await form.fire("submit"); return msg.textContent; };
  same("the keyboard put a blank behind the current one", await change("secret12 ", "Ananya2027 ", "Ananya2027 "), "Password changed.");
  same("the new one is saved without the blank", passwords.ananya, "Ananya2027");
  passwords.ananya = "with blank ";
  same("a current one that really ends in a blank still counts", await change("with blank ", "Ananya2028", "Ananya2028 "), "Password changed.");
  same("and the two new boxes are compared without blanks", passwords.ananya, "Ananya2028");
  same("a wrong one is still wrong", await change("nonsense1 ", "Ananya2029", "Ananya2029"), "Current password is incorrect.");
  same("seven letters and a blank are not eight", await change("Ananya2028", "1234567 ", "1234567 "), "New password must be at least 8 characters.");
  window.dispatchEvent(new Event("ss:navigate"));
});

// ---- Settings: a Google account with and without a password ---------------------
const ASK = "/rpc/my_password_set", asks = () => asked.filter((u) => u.includes(ASK)).length;
const signInGoogle = async (id, pw) => { google.add(id); if (pw) passwords[id] = pw; else delete passwords[id]; await client.auth.setSession(sessionOf(id)); await accounts.refreshCurrentUser(); state.switchUser(); };
const change = (cur, pw) => accounts.changePassword({ currentPassword: cur, newPassword: pw }).then(() => "saved", (e) => e.message);
const notKnown = (url) => (url.includes(ASK) ? json({ code: "PGRST202", message: "Could not find the function" }, 404) : null);
await part("the change itself never goes through unasked", async () => {
  await signInGoogle("gita", "GitaOld2027");
  same("has a password, none typed", [await change("", "Thief2027"), passwords.gita], ["Your account has a password. Enter it as the current password.", "GitaOld2027"]);
  same("has a password, a wrong one typed", [await change("nonsense1", "Thief2027"), passwords.gita], ["Current password is incorrect.", "GitaOld2027"]);
  same("the right one", [await change("GitaOld2027", "GitaNew2027"), passwords.gita], ["saved", "GitaNew2027"]);
  const cannot = "We could not check if your account has a password, so nothing was changed. Try again in a moment.";
  for (const [name, fail] of [["the function is not there yet", notKnown], ["an answer that is neither yes nor no", (url) => (url.includes(ASK) ? json(null) : null)], ["the server is busy", (url) => (url.includes(ASK) ? json({}, 503) : null)]]) {
    await signInGoogle("hari" + name.length, null); over = fail;
    same(name, [await change("", "Thief2027"), passwords["hari" + name.length] || null], [cannot, null]);
    over = null;
  }
  await signInGoogle("indu", null);
  same("no password: the first one needs no current one", [await change("", "InduOne2027"), passwords.indu], ["saved", "InduOne2027"]);
  same("the second one does", [await change("", "Thief2027"), passwords.indu], ["Enter your current password.", "InduOne2027"]);
  await accounts.refreshCurrentUser();
  same("still after the account is read again", accounts.currentUser()?.hasPassword, true);
  // Set on another device while this page knows of none.
  await signInGoogle("jaya", null); await accounts.askHasPassword?.(); passwords.jaya = "JayaPhone2027";
  same("one set on the phone in the meantime counts", [await change("", "Thief2027"), passwords.jaya], ["Your account has a password. Enter it as the current password.", "JayaPhone2027"]);
  // A reset by email in this tab.
  await signInGoogle("kavi", null); await accounts.setNewPassword("KaviReset2027");
  same("one set by a reset counts", accounts.currentUser()?.hasPassword, true);
  await signIn("ananya"); asked = []; passwords.ananya = "Ananya2027";
  same("an account with an email is never asked about", [await change("", "Other2027"), asks()], ["Enter your current password.", 0]);
});
await part("Settings, old look, made with Google", async () => {
  const { renderSettings } = await import("../js/pages/settings.js");
  const open = () => { const m = page(); moveTo("/settings"); asked = []; renderSettings(m); return m; };
  const box = (m) => m.querySelector("#pw-box");
  await signInGoogle("lata", "LataOne2027");
  let main = open();
  has("before the answer it does not say Set a password", main.innerHTML, "Set a password", false);
  await wait(150);
  has("with a password: Change password", box(main).innerHTML, "Change password"); has("and the current one is asked for", box(main).innerHTML, "pw-cur");
  has("nobody is told to set one", box(main).innerHTML, "Set a password", false);
  same("one question for the page", asks(), 1);
  window.dispatchEvent(new Event("ss:navigate"));
  await signInGoogle("mina", null);
  main = open(); await wait(150);
  has("without one: Set a password", box(main).innerHTML, "Set a password"); has("no current one", box(main).innerHTML, "pw-cur", false);
  const fill = (b, v) => { for (const id of ["#pw-new", "#pw-new2"]) b.querySelector(id).value = v; return b.querySelector("#pw-form").fire("submit"); };
  await fill(box(main), "MinaOne2027");
  same("the first one is saved", passwords.mina, "MinaOne2027");
  has("the page says so", box(main).querySelector("#pw-msg").textContent, "Password changed.");
  has("and now asks for the current one", box(main).innerHTML, "pw-cur");
  window.dispatchEvent(new Event("ss:navigate"));
  // Set on the phone while this page stands open.
  await signInGoogle("nila", null); main = open(); await wait(150); passwords.nila = "NilaPhone2027";
  await fill(box(main), "NilaNew2027");
  same("nothing was changed", passwords.nila, "NilaPhone2027");
  has("the current one is asked for now", box(main).innerHTML, "pw-cur"); has("and the page says why", box(main).querySelector("#pw-msg").textContent, "Your account has a password.");
  same("what he typed is still there", box(main).querySelector("#pw-new").value, "NilaNew2027");
  window.dispatchEvent(new Event("ss:navigate"));
  await signInGoogle("omar", "OmarOne2027"); over = notKnown; main = open(); await wait(150);
  has("no answer: it says so", box(main).innerHTML, "We could not check"); has("with a button to try again", box(main).innerHTML, "pw-again");
  has("no Set a password", box(main).innerHTML, "Set a password", false); has("and no form", box(main).innerHTML, "pw-form", false);
  over = null; await box(main).querySelector("#pw-again").fire("click"); await wait(150);
  has("the second try finds it", box(main).innerHTML, "Change password");
  window.dispatchEvent(new Event("ss:navigate"));
  // Known from before that there is none; the new question gets no answer while he types.
  await signInGoogle("tara", null); await accounts.askHasPassword(); over = notKnown; main = open();
  box(main).querySelector("#pw-new").value = "TaraOne2027"; await wait(150);
  same("what he typed stays when no answer comes", box(main).querySelector("#pw-new")?.value, "TaraOne2027");
  over = null; await fill(box(main), "TaraOne2027"); same("and it can be saved once there is one", passwords.tara, "TaraOne2027");
  window.dispatchEvent(new Event("ss:navigate"));
  // He leaves the page while the first password is on its way, and there is one already.
  await signInGoogle("uday", null); main = open(); await wait(150); passwords.uday = "UdayPhone2027";
  const form = box(main); form.querySelector("#pw-new").value = form.querySelector("#pw-new2").value = "UdayNew2027";
  const sent = form.querySelector("#pw-form").fire("submit"); main.innerHTML = "another page";
  same("nothing breaks when the page is gone", [await sent.then(() => "fine", (e) => e.message), passwords.uday], ["fine", "UdayPhone2027"]);
  window.dispatchEvent(new Event("ss:navigate"));
  // Another account signs in while the question about the first one is on its way.
  await signInGoogle("veer", null); let free; const until = new Promise((r) => { free = r; }); let first = true;
  over = (url) => { if (!url.includes(ASK) || !first) return null; first = false; return until.then(() => json(false)); };
  main = open(); await wait(50); await signInGoogle("wafa", "WafaOne2027"); await wait(50); free(); await wait(150); over = null;
  has("the other one is asked about too", box(main).innerHTML, "Change password"); has("and not told that nobody knows", box(main).innerHTML, "We could not check", false);
  window.dispatchEvent(new Event("ss:navigate"));
  // The profile cannot be found: the way in is still known.
  await signInGoogle("xena", null); over = (url) => (url.includes("/rest/v1/profiles") ? json([]) : null); await accounts.refreshCurrentUser(); over = null;
  same("without a profile the first password still needs no current one", [accounts.currentUser()?.byGoogle, await change("", "XenaOne2027"), passwords.xena], [true, "saved", "XenaOne2027"]);
  await signIn("ananya"); main = open(); await wait(150);
  same("an account with an email: no question", asks(), 0); has("and the page as before", main.innerHTML, "Change password");
  window.dispatchEvent(new Event("ss:navigate"));
});
await part("Settings, new look, made with Google", async () => {
  const { renderSettings } = await import("../js/pages/settings.js");
  const V2 = await import("../js/pages/settings/view2.js");
  const user = { email: "a@b.c", username: "a" };
  const row = (u, failed) => V2.accountCard2({ ...user, ...u }, failed).replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
  has("with an email", row({ hasPassword: true }), "You sign in with|Email and password|"); has("and its button", row({ hasPassword: true }), "|Change password|Signs out your other devices|");
  has("Google with a password", row({ hasPassword: true, byGoogle: true }), "You sign in with|Google, or email and password|");
  has("Google without", row({ hasPassword: false, byGoogle: true }), "|Set a password|"); has("Google without", row({ hasPassword: false, byGoogle: true }), "You sign in with|Google|");
  has("not known yet", row({ hasPassword: null, byGoogle: true }), "|Password|Checking…|"); has("not known yet", row({ hasPassword: null, byGoogle: true }), "You sign in with|Google|");
  has("no answer", row({ hasPassword: null, byGoogle: true }, true), "|Password|Could not check. Tap to try again.|");
  // The row tapped: which sheet opens.
  const make = doc.createElement; let made = [];
  doc.createElement = () => { const e = new El(true); made.push(e); return e; };
  const sheets = () => made.filter((e) => e.innerHTML.includes("pw-form"));
  doc.documentElement.setAttribute("data-ui", "2");
  const open = async () => { const m = page(); moveTo("/settings"); asked = []; renderSettings(m); await wait(150); made = []; return m; };
  const tap = async (m) => { const b = new El(true); b.matches = (s) => s === "[data-password]"; b.closest = () => b; await m.firstElementChild.fire("click", { target: b }); await wait(150); };
  const leave = () => { moveTo("/stocks"); window.dispatchEvent(new Event("ss:navigate")); };
  const line = (m) => [String(m.querySelector("[data-password] .who").outerHTML).replace(/<[^>]*>/g, "|").split("|").filter(Boolean)[0], m.querySelector("[data-ways]").textContent];
  await signInGoogle("pari", "PariOne2027"); let m = await open();
  same("the row is right once the answer is in", line(m), ["Change password", "Google, or email and password"]);
  await tap(m);
  has("a password: the sheet asks for the current one", sheets().at(-1)?.innerHTML, "pw-cur"); has("and is called so", sheets().at(-1)?.innerHTML, "Change password"); leave();
  await signInGoogle("qadir", null); m = await open(); same("the row without one", line(m), ["Set a password", "Google"]); await tap(m);
  has("none: the sheet to set one", sheets().at(-1)?.innerHTML, "Set a password");
  const card = sheets().at(-1), put = (v) => { for (const id of ["#pw-new", "#pw-new2"]) card.querySelector(id).value = v; return card.querySelector("#pw-form").fire("submit"); };
  passwords.qadir = "QadirPhone2027"; made = []; await put("QadirNew2027"); await wait(150);
  same("set on the phone meanwhile: nothing is changed", passwords.qadir, "QadirPhone2027");
  has("a sheet with the current one opens", sheets().at(-1)?.innerHTML, "pw-cur"); has("and says why", sheets().at(-1)?.querySelector("#pw-msg").textContent, "Your account has a password."); leave();
  // He closes the sheet while it is on its way: no new one opens by itself.
  await signInGoogle("yash", null); m = await open(); await tap(m);
  const shut = sheets().at(-1); for (const id of ["#pw-new", "#pw-new2"]) shut.querySelector(id).value = "YashNew2027";
  passwords.yash = "YashPhone2027"; made = []; const sent = shut.querySelector("#pw-form").fire("submit");
  await shut.querySelector(".term-pop-x").fire("click"); await sent; await wait(150);
  same("closed while it was on its way: no sheet, nothing changed", [sheets().length, passwords.yash], [0, "YashPhone2027"]); leave();
  await signInGoogle("rhea", null); over = notKnown; m = await open(); await tap(m);
  same("no answer: no sheet, and it was asked again", [sheets().length, asks(), line(m)], [0, 2, ["Password", "Google"]]);
  over = null; await tap(m);
  has("the next tap opens it", sheets().at(-1)?.innerHTML, "Set a password"); leave();
  doc.createElement = make; doc.documentElement.removeAttribute("data-ui"); moveTo("/login");
});

// ---- signing out without internet, a second tab is open -------------------------
await part("signing out in the other tab", async () => {
  await sync.bootSync(); await wait();
  await signIn("meera"); await wait(150);
  store.setItem("ss.chat.sessions.v1", "MARK"); store.setItem("ss.sb.session.v1", store.getItem("ss.sb.session.v1") || JSON.stringify(sessionOf("meera")));
  same("signed in here", accounts.currentUser()?.id, "meera");
  let out = 0; win.addEventListener("ss:signed-out", () => out++);
  const event = (key, newValue) => win.dispatchEvent(Object.assign(new Event("storage"), { key, newValue }));
  event("ss.sb.session.v1", store.getItem("ss.sb.session.v1")); event("ss.other", null); await wait();
  same("a renewed sign-in or another key changes nothing", [accounts.currentUser()?.id, out], ["meera", 0]);
  net.all = false;
  // What the other tab does: the library could not end it, the site removes it by hand.
  store.removeItem("ss.sb.session.v1"); event("ss.sb.session.v1", null);
  await until(() => out);
  same("this tab is signed out as well", accounts.currentUser(), null);
  same("it goes to the login page", out > 0, true);
  same("and keeps nothing of her", store.getItem("ss.chat.sessions.v1"), null);
  net.all = true;
});
// The same on a weak line: something this tab had asked for is still on its way.
await part("signing out in the other tab on a weak line", async () => {
  const gone = async () => { store.removeItem("ss.sb.session.v1"); win.dispatchEvent(Object.assign(new Event("storage"), { key: "ss.sb.session.v1", newValue: null })); await wait(200); };
  const held = (part, answer) => { let free; const until = new Promise((r) => { free = r; }); over = (url) => (url.includes(part) ? until.then(() => answer) : null); return () => { over = null; free(); }; };
  const who = () => accounts.currentUser()?.id || null;

  await signIn("meera"); await wait(150);
  let free = held("/auth/v1/user", null), asking = accounts.refreshCurrentUser(); await wait();
  await gone();
  same("the sign-in service does not answer: signed out at once all the same", who(), null);
  free(); await asking; await wait(150);
  same("its late answer does not bring her back", who(), null);

  await signIn("meera"); await wait(150);
  free = held("/rest/v1/profiles", null); asking = accounts.refreshCurrentUser(); await wait();
  await gone(); free(); await asking; await wait(150);
  same("nor does her profile that comes late", who(), null);

  await signIn("meera"); await wait(150);
  free = held("/rest/v1/coach_messages", json([{ id: 1, created_at: "2026-12-30T10:00:00Z", event_type: "chat_user", surface: "chat_page", session_id: "s1", payload: { text: "MARK" }, model: "x" }]));
  over = ((f) => (url, b, i) => (url.includes("/rest/v1/portfolios") ? json([{ user_id: "meera", cash_paise: 777, starting_cash_paise: 10000000 }]) : f(url, b, i)))(over);
  const reading = sync.loadAllFromDb({ fresh: true }); await wait();
  await gone(); passwords.kabir = "secret123"; await client.auth.setSession(sessionOf("kabir")); await accounts.refreshCurrentUser(); state.switchUser();      // the next one at this computer
  asked = []; free(); await reading.catch(() => {}); await wait(150);
  same("the account of the next one is read at once", asked.some((u) => u.includes("/portfolios") && u.includes("eq.kabir")), true);
  same("her chats and her money that come late are not the next one's", [store.getItem("ss.chat.sessions.v1"), state.getState().coachMessages.length, state.getState().portfolio.cashPaise === 777], [null, 0, false]);
});
await part("signing out without internet takes the cookie along", async () => {
  await signIn("meera"); await wait(100);
  same("signed in, with the cookie", /^ss_at=\w/.test(jar.at(-1) || ""), true);
  net.all = false;
  await accounts.logoutAccount();
  same("the cookie of the sign-in is gone", jar.at(-1)?.startsWith("ss_at=; ") && /Max-Age=0/.test(jar.at(-1)), true);
  net.all = true; state.switchUser();
});

// ---- leaving the code page ------------------------------------------------------
const toCodePage = (email) => tab.setItem("ss.otpPending", JSON.stringify({ email, name: "", at: Date.now(), sent: [Date.now()] }));
const steps = () => JSON.parse(tab.getItem("ss.signupSteps") || "{}");
await part("leaving the code page and logging in", async () => {
  await signOut(); tab.clear(); moveTo("/register"); passwords.kabir = "secret123";
  const { rememberWanted } = await import("../js/features/wantedPage.js");
  rememberWanted("/report-card"); toCodePage("new@example.com");
  const main = page(); renderRegister(main); await wait();
  has("the code page is open", main.innerHTML, "Check your email");
  navigate("/login"); await wait();
  renderLogin(main);
  main.querySelector("#l-handle").value = "kabir@example.com"; main.querySelector("#l-pw").value = "secret123";
  const went = []; win.addEventListener("ss:navigate", () => went.push(location.pathname));
  await main.querySelector("#login-form").fire("submit"); await wait(200);
  same("he lands on the page he wanted, and only there", went, ["/report-card"]);
  same("no finished sign-up is counted", !!steps().done, false);
});
await part("a right code finishes once", async () => {
  await signOut(); tab.clear(); moveTo("/register");
  over = (url) => (url.includes("/auth/v1/verify") ? json(sessionOf("new")) : null);
  const { rememberWanted } = await import("../js/features/wantedPage.js");
  rememberWanted("/report-card"); toCodePage("new@example.com");
  const main = page(); renderRegister(main); await wait();
  asked = [];
  const went = []; win.addEventListener("ss:navigate", () => went.push(location.pathname));
  main.querySelector("#otp-input").value = "123456";
  await main.querySelector("#otp-form").fire("submit"); await wait(200);
  over = null;
  same("signed in, and on to the page he wanted", [accounts.currentUser()?.id, went], ["new", ["/report-card"]]);
  same("the sign-up is counted", !!steps().done, true);
});
await part("he leaves while a right code is being checked", async () => {
  await signOut(); tab.clear(); moveTo("/register");
  let answer; const late = new Promise((r) => { answer = r; });
  over = (url) => (url.includes("/auth/v1/verify") ? late : null);
  toCodePage("new@example.com");
  const main = page(); renderRegister(main); await wait();
  main.querySelector("#otp-input").value = "123456";
  const sent = main.querySelector("#otp-form").fire("submit"); await wait();
  navigate("/stocks"); await wait();
  answer(json(sessionOf("new"))); await sent; await until(() => accounts.currentUser()); await wait(100);
  over = null;
  same("he is signed in, and it counts", [accounts.currentUser()?.id, !!steps().done], ["new", true]);
});
await part("a sign-up that fails after he has left", async () => {
  await signOut(); tab.clear(); moveTo("/register");
  let answer; const late = new Promise((r) => { answer = r; });
  over = (url) => (url.includes("/auth/v1/signup") ? late : url.includes("cloudflare") || url.includes("dns") ? json({ Status: 0, Answer: [{ type: 15, data: "1 mx.example.com." }] }) : null);
  const main = page(); renderRegister(main); await wait();
  for (const [id, v] of [["#r-name", "Diya Shah"], ["#r-username", "diya"], ["#r-email", "diya@gmail.com"], ["#r-pw", "secret123"]]) main.querySelector(id).value = v;
  const sent = main.querySelector("#reg-form").fire("submit"); await wait();
  has("the code page is open while it is sent", main.innerHTML, "Check your email");
  navigate("/login"); await wait(); renderLogin(main);
  answer(json({ msg: "Something broke" }, 400)); await sent; await wait();
  has("the login page stays as it is", main.innerHTML, "Welcome back");
  over = null;
});

await part("a sign-up that fails when he is back on the page", async () => {
  await signOut(); tab.clear(); moveTo("/register");
  let answer; const late = new Promise((r) => { answer = r; });
  over = (url) => (url.includes("/auth/v1/signup") ? late : url.includes("cloudflare") || url.includes("dns") ? json({ Status: 0, Answer: [{ type: 15, data: "1 mx.example.com." }] }) : null);
  const main = page(); renderRegister(main); await wait();
  for (const [id, v] of [["#r-name", "Diya Shah"], ["#r-username", "diya"], ["#r-email", "diya@gmail.com"], ["#r-pw", "secret123"]]) main.querySelector(id).value = v;
  const sent = main.querySelector("#reg-form").fire("submit"); await wait();
  navigate("/login"); await wait(); renderLogin(main);
  navigate("/register"); await wait(); renderRegister(main); await wait();
  has("the code page is open again", main.innerHTML, "Check your email");
  answer(json({ msg: "Something broke" }, 400)); await sent; await wait();
  has("no code comes: he is back at the form", main.innerHTML, "Create your StockSaathi account");
  has("with the reason", main.querySelector("#reg-error").innerHTML, "Something broke");
  same("and what he typed", main.querySelector("#r-email").value, "diya@gmail.com");
  over = null; navigate("/login"); await wait();
});

// ---- "Send me a new code" that fails ----------------------------------------------
await part("a new code that was not sent", async () => {
  await signOut(); tab.clear(); moveTo("/register?verify=1"); tab.setItem("ss.verifyEmail", "late@example.com");
  over = (url) => (url.includes("/auth/v1/resend") ? json({ error_code: "over_email_send_rate_limit", msg: "email rate limit exceeded" }, 429) : null);
  const main = page(); renderRegister(main);
  same("while it is sent the button waits", main.querySelector("#resend-btn").disabled, true);
  await wait(100);
  has("the page says so", main.querySelector("#otp-error").innerHTML, "We could not send the code. Try again.");
  same("and the button is ready at once", [main.querySelector("#resend-btn").disabled, main.querySelector("#resend-countdown").textContent], [false, ""]);
  over = null; asked = [];
  await main.querySelector("#resend-btn").fire("click");
  same("the second try sends one", [asked.filter((u) => u.includes("/auth/v1/resend")).length, main.querySelector("#otp-error").innerHTML], [1, ""]);
  has("and says so", main.querySelector("#otp-status").innerHTML, "Code sent at");
  // A code that does go out looks as before.
  tab.clear(); tab.setItem("ss.verifyEmail", "late@example.com");
  const two = page(); renderRegister(two); await wait(100);
  same("sent: no error, and the minute runs", [two.querySelector("#otp-error").innerHTML, two.querySelector("#resend-btn").disabled], ["", true]);
  navigate("/login"); await wait();
});

// ---- a lock is for one account -------------------------------------------------------
await part("a locked account", async () => {
  await signOut(); tab.clear(); moveTo("/login"); passwords.sister = "secret123";
  over = (url, b) => (url.includes("op=auth-login") && !url.includes("hint") && b.email === "aarav@example.com" ? json({ error_code: "locked", left: 0, max: 10, locked_until: new Date(Date.now() + 900_000).toISOString() }, 429) : null);
  const main = page(); renderLogin(main);
  const name = main.querySelector("#l-handle"), btn = main.querySelector("#login-btn"), err = main.querySelector("#login-error"), form = main.querySelector("#login-form");
  const typed = async (v) => { name.value = v; await name.fire("input"); };
  await typed("aarav@example.com"); main.querySelector("#l-pw").value = "wrong12345"; await form.fire("submit");
  has("the lock is said", err.innerHTML, "Locked for"); same("and the button is off", btn.disabled, true);
  await typed(" Aarav@example.com "); same("the same name typed again: still off", btn.disabled, true);
  await typed("sister@example.com");
  same("another name: the button is back and the message gone", [btn.disabled, btn.textContent, err.innerHTML], [false, "Log in", ""]);
  await typed("aarav@example.com"); await form.fire("submit");
  has("his own account is still locked", err.innerHTML, "Locked for"); same("with the button off", btn.disabled, true);
  await typed("sister@example.com"); main.querySelector("#l-pw").value = "secret123";
  const trying = form.fire("submit");
  same("while she logs in the button waits", btn.disabled, true);
  await wait(1100);      // a second later: the clock of the old lock must not touch the button
  await trying;
  same("she is in", accounts.currentUser()?.id, "sister");

  // She types her own name while the answer to his try is still on its way.
  await signOut(); moveTo("/login"); renderLogin(main);
  const [name2, btn2, err2, form2] = ["#l-handle", "#login-btn", "#login-error", "#login-form"].map((s) => main.querySelector(s));
  let answer; const locks = over; over = (url, b, i) => { const r = locks(url, b, i); return r && new Promise((done) => { answer = () => done(r); }); };
  name2.value = "aarav@example.com"; main.querySelector("#l-pw").value = "wrong12345";
  const his = form2.fire("submit"); await wait();
  name2.value = "sister@example.com"; await name2.fire("input"); answer(); await his;
  same("his lock does not hold her up", [btn2.disabled, btn2.textContent, err2.innerHTML], [false, "Log in", ""]);
  over = null;
});

// ---- the time in the email ------------------------------------------------------------
await part("the email about a new password", async () => {
  const { buildAuthEmails } = await import("../api/_authEmail.js");
  const RealDate = Date;
  globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : ["2027-01-01T14:13:00Z"])); } };
  const [mail] = buildAuthEmails({ user: { email: "a@example.com" }, email_data: { email_action_type: "password_changed_notification" } });
  globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : ["2027-01-01T19:13:00Z"])); } };
  const [late] = buildAuthEmails({ user: { email: "a@example.com" }, email_data: { email_action_type: "password_changed_notification" } });
  globalThis.Date = RealDate;
  has("the time is India's", mail?.html, "1 Jan 2027, 7:43 PM, India time"); has("and not UTC", mail?.html, "UTC", false);
  has("after midnight in India it is the next day", late?.html, "2 Jan 2027, 12:43 AM, India time");
});

if (bad) { say(`test-sign-in: ${bad} failed (${checks} checks)`); process.exit(1); }
console.log(`test-sign-in: ok (${checks} checks)`);
process.exit(0);
