// Ads: which pages may carry them (js/ga.js ssAdsAllowed, the script load)
// and the fixed-slot life cycle (js/ads.js createAdSlots) across page moves.
// No browser: ga.js runs in a vm with a stub window, and the slot code gets a
// small stand-in DOM, stand-in timers and a stand-in IntersectionObserver.
// The real-page check (spots, redraws, phone and desktop) is
// scripts/test-ads-browser.py.
//
//   node scripts/test-ads.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createAdSlots, pageType, SLOT_IDS } from "../js/ads.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
let fails = 0, passes = 0;
function check(name, ok, detail) {
  if (ok) { passes++; return; }
  fails++;
  console.log(`FAIL ${name}${detail ? `  (${detail})` : ""}`);
}

// ---------------------------------------------------------------------------
// 1. ga.js in a vm
// ---------------------------------------------------------------------------
function loadGa({ path = "/", signedIn = false } = {}) {
  const listeners = {};
  const appended = [];
  const store = new Map();
  if (signedIn) store.set("ss.sb.session.v1", JSON.stringify({ refresh_token: "x" }));
  const classes = new Set();
  const win = {
    location: { pathname: path, search: "", origin: "https://stocksaathi.co.in" },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null) },
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
    requestIdleCallback: (f) => f(),
    setTimeout: (f) => f(),
    document: {
      readyState: "complete",
      title: "",
      documentElement: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
      head: { appendChild: (s) => appended.push(s) },
      createElement: () => ({}),
      querySelector: () => null,
    },
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(readFileSync(ROOT + "js/ga.js", "utf8"), win);
  return {
    win,
    classes,
    adScripts: () => appended.filter((s) => String(s.src || "").includes("adsbygoogle.js")),
    go(p) { win.location.pathname = p; (listeners["ss:navigate"] || []).forEach((f) => f()); },
  };
}

{
  const out = loadGa();
  const allowed = out.win.ssAdsAllowed;
  const cases = [
    ["/", true], ["/stocks", true], ["/stocks/", true], ["/stocks/RELIANCE", false], ["/stocks/M%26M", false],
    ["/learn", true], ["/learn/what-is-a-stock", true], ["/learn-stock-market", true],
    ["/crash-replay", true], ["/crash-replay/COVID_2020", true],
    ["/learn/warren-buffett-investing-lessons", false], ["/learn/warren-buffett-investing-lessons/", false],
    ["/register", false], ["/login", false], ["/chat", false], ["/chat/abc123", false], ["/settings", false],
    ["/a/anything", false], ["/a", false], ["/news", false], ["/report-card", false], ["/onboarding", false],
    ["/stockspile", false], ["/learning", false],
  ];
  for (const [p, want] of cases) check(`ssAdsAllowed(${p}) is ${want}`, allowed(p) === want);
  check("ssAdsAllowed(/portfolio) is false signed out", allowed("/portfolio") === false);
  check("ssAdsAllowed(/portfolio) is true signed in", loadGa({ signedIn: true }).win.ssAdsAllowed("/portfolio") === true);
  check("ssAdsAllowed(/portfolio/) is true signed in", loadGa({ signedIn: true }).win.ssAdsAllowed("/portfolio/") === true);

  // The production switch stays on "auto" until the owner turns slots on.
  check("ADS_MODE ships as auto", out.win.ssAds && out.win.ssAds.mode === "auto", out.win.ssAds && out.win.ssAds.mode);
  check("client id", out.win.ssAds.client === "ca-pub-6383385864830785");
}

{
  // Script load: once, on the first page that may carry ads.
  const a = loadGa({ path: "/register" });
  check("no script on a blocked first page", a.adScripts().length === 0);
  check("blocked page carries ss-noads", a.classes.has("ss-noads"));
  a.go("/chat");
  check("still no script on another blocked page", a.adScripts().length === 0);
  a.go("/stocks/RELIANCE");
  check("no script on a stock page", a.adScripts().length === 0);
  check("stock page carries ss-noads", a.classes.has("ss-noads"));
  a.go("/learn/what-is-a-stock");
  check("script loads on the first ad page reached in-app", a.adScripts().length === 1);
  check("ad page drops ss-noads", !a.classes.has("ss-noads"));
  a.go("/learn");
  a.go("/register");
  a.go("/");
  check("script is never fetched twice", a.adScripts().length === 1, String(a.adScripts().length));
  check("script url carries the client", a.adScripts()[0].src.endsWith("?client=ca-pub-6383385864830785"));

  const b = loadGa({ path: "/" });
  check("script on an ad landing page", b.adScripts().length === 1);
  const c = loadGa({ path: "/a/secret" });
  c.go("/a/other");
  check("never on admin", c.adScripts().length === 0);
}

// ---------------------------------------------------------------------------
// 2. pageType
// ---------------------------------------------------------------------------
for (const [p, want] of [
  ["/", "home"], ["/stocks", "stocksList"], ["/stocks/", "stocksList"], ["/stocks/RELIANCE", "stock"],
  ["/portfolio", "portfolio"], ["/learn", "learn"], ["/learn/x", "learn"], ["/learn-stock-market", "learn"],
  ["/crash-replay", "crashReplay"], ["/crash-replay/COVID_2020", "crashReplay"], ["/register", null], ["/stocks/a/b", null],
]) check(`pageType(${p}) is ${want}`, pageType(p) === want, String(pageType(p)));
check("every page type ships with empty slot ids",
  Object.values(SLOT_IDS).every((o) => Object.values(o).every((v) => v === "")));

// ---------------------------------------------------------------------------
// 3. Slot life cycle with a stand-in DOM
// ---------------------------------------------------------------------------
class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.nodeType = 1; this.childNodes = []; this.parentNode = null; this.attrs = new Map(); this.cls = new Set(); this.doc = null; }
  get children() { return this.childNodes; }
  get className() { return [...this.cls].join(" "); }
  set className(v) { this.cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get classList() { const s = this.cls; return { add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c) }; }
  get nextSibling() { const p = this.parentNode; if (!p) return null; const i = p.childNodes.indexOf(this); return p.childNodes[i + 1] || null; }
  get isConnected() { let e = this; while (e.parentNode) e = e.parentNode; return e === this.doc?.root; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); this.onAttr?.(k); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  insertBefore(n, ref) { n.remove(); const i = ref ? this.childNodes.indexOf(ref) : -1; if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n); n.parentNode = this; return n; }
  appendChild(n) { return this.insertBefore(n, null); }
  remove() { const p = this.parentNode; if (!p) return; p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentNode = null; }
  contains(n) { for (let e = n; e; e = e.parentNode) if (e === this) return true; return false; }
  querySelector(sel) {
    if (sel === ":scope > .empty-state") return this.childNodes.find((c) => c.cls && c.cls.has("empty-state")) || null;
    return null;
  }
  all() { const out = []; const walk = (e) => { for (const c of e.childNodes) { out.push(c); walk(c); } }; walk(this); return out; }
}

function makeWorld({ mode = "manual", ids, allowed, queue } = {}) {
  let now = 0;
  const timers = [];
  const ios = [];
  const pushes = [];
  const docListeners = {};
  const doc = {
    root: null,
    createElement: (t) => { const e = new El(t); e.doc = doc; return e; },
    getElementById: (id) => (id === "main" ? doc.main : null),
    addEventListener: (t, f) => { (docListeners[t] = docListeners[t] || []).push(f); },
  };
  doc.root = doc.createElement("html");
  const resetMain = () => { if (doc.main) doc.main.remove(); doc.main = doc.createElement("main"); doc.root.appendChild(doc.main); };
  resetMain();
  class IO {
    constructor(cb) { this.cb = cb; this.targets = []; this.dead = false; ios.push(this); }
    observe(t) { this.targets.push(t); }
    disconnect() { this.dead = true; this.targets = []; }
  }
  // queue: adsbygoogle.js not loaded yet, so window.adsbygoogle is a plain array.
  const adsArr = queue ? [] : { push: (x) => { pushes.push(x); } };
  const win = {
    location: { pathname: "/", search: "" },
    ssAds: { mode, client: "ca-pub-6383385864830785" },
    ssAdsAllowed: allowed || ((p) => ["/", "/stocks", "/learn"].includes(p) || p.startsWith("/stocks/") || p.startsWith("/learn/")),
    IntersectionObserver: IO,
    MutationObserver: class {
      constructor(cb) { this.cb = cb; this.dead = false; }
      observe(t, o) { if (o && o.childList) { (t.childObs = t.childObs || []).push(this); } else t.onAttr = () => !this.dead && this.cb(); }
      disconnect() { this.dead = true; }
    },
    adsbygoogle: adsArr,
  };
  const realNow = Date.now;
  const spot = (m) => ({ parent: m, before: null });
  const places = {};
  for (const type of Object.keys(SLOT_IDS)) {
    places[type] = { ready: (m) => m.childNodes.some((c) => c.tagName === "SECTION") };
    for (const key of Object.keys(SLOT_IDS[type])) places[type][key] = [spot];
  }
  const filled = {};
  for (const type of Object.keys(SLOT_IDS)) {
    filled[type] = {};
    for (const key of Object.keys(SLOT_IDS[type])) filled[type][key] = `${type}-${key}`;
  }
  const ctl = createAdSlots({
    win, doc,
    slotIds: ids || filled,
    places,
    checkSpot: () => true,
    fullWidth: () => true,
    setTimeout: (f, ms) => { const t = { at: now + ms, f, dead: false }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.dead = true; },
  });
  return {
    win, doc, ctl, pushes, ios,
    // A page move: the router clears main and draws the new page a moment later.
    move(path, { draw = true, clear = true } = {}) {
      win.location.pathname = path;
      ctl.onPage();
      if (!clear) return;
      // The router keeps #main and replaces what is inside it.
      for (const c of doc.main.childNodes.slice()) c.remove();
      for (const o of doc.main.childObs || []) if (!o.dead) o.cb([]);
      if (draw) for (let i = 0; i < 3; i++) doc.main.appendChild(doc.createElement("section"));
    },
    advance(ms) {
      Date.now = () => realNow() + now;
      try {
        const end = now + ms;
        for (;;) {
          const due = timers.filter((t) => !t.dead && t.at <= end).sort((a, b) => a.at - b.at)[0];
          if (!due) break;
          due.dead = true; now = due.at; due.f();
        }
        now = end;
      } finally { Date.now = realNow; }
    },
    // The page draws itself again: its own blocks are replaced, slots lost.
    redraw() {
      for (const c of doc.main.childNodes.slice()) c.remove();
      for (let i = 0; i < 3; i++) doc.main.appendChild(doc.createElement("section"));
      for (const o of doc.main.childObs || []) if (!o.dead) o.cb([]);
    },
    touch() { for (const f of docListeners.pointerdown || []) f(); },
    // Run fn at simulated time +ms, so Date.now inside it is the simulated clock.
    at(ms, fn) { timers.push({ at: now + ms, f: fn, dead: false }); },
    scrollAll() { for (const io of ios.slice()) if (!io.dead) io.cb(io.targets.map((target) => ({ target, isIntersecting: true }))); },
    wraps: () => doc.root.all().filter((e) => e.hasAttribute && e.hasAttribute("data-ss-ad")),
    ins: () => doc.root.all().filter((e) => e.tagName === "INS"),
  };
}

{
  // Five page moves, one of them blocked.
  const w = makeWorld();
  const pages = ["/", "/stocks", "/register", "/stocks/RELIANCE", "/learn/what-is-a-stock"];
  const want = { "/": 2, "/stocks": 3, "/register": 0, "/stocks/RELIANCE": 2, "/learn/what-is-a-stock": 2 };
  let prev = [];
  let pushesBefore = 0;
  for (const p of pages) {
    w.move(p);
    check(`${p}: old slots gone at once`, prev.every((e) => !e.isConnected));
    check(`${p}: nothing placed before the page settles`, w.wraps().length === 0);
    w.advance(999);
    check(`${p}: still nothing at 999 ms`, w.wraps().length === 0);
    w.advance(5);
    check(`${p}: ${want[p]} slots placed`, w.wraps().length === want[p], String(w.wraps().length));
    check(`${p}: no <ins> before the slot nears the screen`, w.ins().length === 0);
    check(`${p}: no push before the slot nears the screen`, w.pushes.length === pushesBefore);
    w.scrollAll();
    w.scrollAll();   // a second intersection must not push again
    check(`${p}: one <ins> per slot`, w.ins().length === want[p], String(w.ins().length));
    check(`${p}: exactly one push per new slot`, w.pushes.length - pushesBefore === want[p], String(w.pushes.length - pushesBefore));
    check(`${p}: every <ins> is new`, w.ins().every((i) => !prev.includes(i)));
    for (const i of w.ins()) {
      check(`${p}: ins attributes`, i.className === "adsbygoogle" && i.getAttribute("data-ad-client") === "ca-pub-6383385864830785"
        && i.getAttribute("data-ad-format") === "auto" && i.getAttribute("data-full-width-responsive") === "true" && !!i.getAttribute("data-ad-slot"));
    }
    pushesBefore = w.pushes.length;
    prev = w.ins().concat(w.wraps());
  }
}

{
  // Rapid moves: only the last page gets slots.
  const w = makeWorld();
  w.move("/");
  w.advance(400);
  w.move("/stocks");
  w.advance(400);
  w.move("/stocks/TCS");
  w.advance(999);
  check("rapid: nothing inside the window", w.wraps().length === 0 && w.pushes.length === 0);
  w.advance(5);
  w.scrollAll();
  check("rapid: only the last page has slots", w.wraps().length === 2 && w.wraps().every((x) => x.getAttribute("data-ss-ad").startsWith("stock.")));
  check("rapid: pushes only for the last page", w.pushes.length === 2, String(w.pushes.length));
}

{
  // Leaving to a blocked page removes the slots, not just hides them.
  const w = makeWorld();
  w.move("/");
  w.advance(1000);
  w.scrollAll();
  const before = w.wraps().concat(w.ins());
  check("blocked: had slots", before.length === 4);
  w.move("/chat");
  w.advance(3000);
  w.scrollAll();
  check("blocked: slots removed from the page", before.every((e) => !e.isConnected) && w.wraps().length === 0 && w.ins().length === 0);
  check("blocked: no push", w.pushes.length === 2);
}

{
  // Slots are removed by this code, not only by the router clearing the
  // page: a page kept as it was (a pre-rendered article) must lose them too.
  const w = makeWorld();
  w.move("/learn/x");
  w.advance(1000);
  w.scrollAll();
  const before = w.wraps().concat(w.ins());
  w.move("/register", { clear: false });
  check("kept page: slots removed by the move itself", before.length === 4 && before.every((e) => !e.isConnected), String(before.length));
  w.move("/learn/y", { clear: false });
  w.advance(1000);
  w.scrollAll();
  check("kept page: the next ad page gets fresh slots", w.wraps().length === 2 && w.ins().every((i) => !before.includes(i)));
}

{
  // The same URL announced again keeps its slots and pushes nothing.
  const w = makeWorld();
  w.move("/stocks");
  w.advance(1000);
  w.scrollAll();
  const n = w.pushes.length;
  const kept = w.wraps();
  w.ctl.onPage();
  w.advance(3000);
  w.scrollAll();
  check("same url: slots kept", kept.every((e) => e.isConnected) && w.wraps().length === kept.length);
  check("same url: no new push", w.pushes.length === n);
}

{
  // A page that takes a while to draw: slots wait for it, then go in once.
  const w = makeWorld();
  w.move("/stocks/INFY", { draw: false });
  w.advance(1000);
  check("slow page: nothing while not drawn", w.wraps().length === 0);
  w.advance(1500);
  for (let i = 0; i < 3; i++) w.doc.main.appendChild(w.doc.createElement("section"));
  w.advance(200);
  check("slow page: placed once drawn", w.wraps().length === 2);
}

{
  // "auto" and "off" place nothing; empty slot ids place nothing.
  for (const mode of ["auto", "off"]) {
    const w = makeWorld({ mode });
    w.move("/");
    w.advance(5000);
    w.scrollAll();
    check(`${mode}: no slots, no push`, w.wraps().length === 0 && w.pushes.length === 0);
  }
  const w = makeWorld({ ids: SLOT_IDS });
  w.move("/");
  w.advance(5000);
  w.scrollAll();
  check("empty ids: no slots, no push", w.wraps().length === 0 && w.pushes.length === 0);
  const ids = JSON.parse(JSON.stringify(SLOT_IDS));
  ids.home.bottom = "123";
  const w2 = makeWorld({ ids });
  w2.move("/");
  w2.advance(1000);
  w2.scrollAll();
  check("one id: only that slot", w2.wraps().length === 1 && w2.wraps()[0].getAttribute("data-ss-ad") === "home.bottom" && w2.pushes.length === 1);
}

{
  // Filled slots take space; unfilled ones leave the page.
  const w = makeWorld();
  w.move("/");
  w.advance(1000);
  w.scrollAll();
  const [a, b] = w.ins();
  check("status: slots start with no space", w.wraps().every((x) => !x.classList.contains("is-filled")));
  a.setAttribute("data-ad-status", "filled");
  b.setAttribute("data-ad-status", "unfilled");
  check("status: filled slot shown", a.parentNode.classList.contains("is-filled") && a.isConnected);
  check("status: unfilled slot removed", !b.isConnected && w.wraps().length === 1);
}

{
  // The page draws itself again soon after placing, untouched: slots come
  // back once. A second redraw, a late one, or one after a tap: no.
  const w = makeWorld();
  w.move("/stocks");
  w.advance(1000);
  w.scrollAll();
  const n = w.pushes.length;
  w.at(2000, () => w.redraw());
  w.advance(2000);
  check("recover: slots gone right after the redraw", w.wraps().length === 0);
  w.advance(1000);
  w.scrollAll();
  check("recover: slots back once", w.wraps().length === 3 && w.pushes.length === n + 3, `${w.wraps().length} ${w.pushes.length - n}`);
  w.at(500, () => w.redraw());
  w.advance(5000);
  w.scrollAll();
  check("recover: not a second time", w.wraps().length === 0 && w.pushes.length === n + 3);

  const t = makeWorld();
  t.move("/stocks");
  t.advance(1000);
  t.scrollAll();
  const tn = t.pushes.length;
  t.at(500, () => t.touch());
  t.at(1500, () => t.redraw());
  t.advance(10000);
  t.scrollAll();
  check("recover: never after the visitor tapped", t.wraps().length === 0 && t.pushes.length === tn);

  const l = makeWorld();
  l.move("/stocks");
  l.advance(1000);
  l.scrollAll();
  const ln = l.pushes.length;
  l.at(6000, () => l.redraw());
  l.advance(20000);
  l.scrollAll();
  check("recover: never for a late redraw", l.wraps().length === 0 && l.pushes.length === ln);
}

{
  // Slots wait until the page's own blocks stop changing.
  const w = makeWorld();
  w.move("/stocks");
  w.at(900, () => w.redraw());
  w.advance(1000);
  check("still: not placed 100 ms after a redraw", w.wraps().length === 0);
  w.advance(800);
  check("still: placed once the page is still", w.wraps().length === 3);
}

{
  // A loading spinner (.empty-state alone in #main) first, the page later:
  // slots wait for the page instead of giving up.
  const w = makeWorld();
  w.move("/learn/x", { draw: false });
  const spin = w.doc.createElement("div");
  spin.className = "empty-state";
  w.doc.main.appendChild(spin);
  for (let i = 0; i < 3; i++) w.doc.main.appendChild(w.doc.createElement("section"));
  w.advance(3000);
  check("spinner: no slots while it shows", w.wraps().length === 0);
  spin.remove();
  w.advance(1000);
  check("spinner: slots once the page is drawn", w.wraps().length === 2);
}

{
  // Pushes still queued (script not loaded) for a page the visitor left are
  // taken back, so they cannot fill the next page's first slot.
  const w = makeWorld({ queue: true });
  w.move("/");
  w.advance(1000);
  w.scrollAll();
  const q = w.win.adsbygoogle;
  check("queue: two pushes waiting", Array.isArray(q) && q.length === 2);
  q.push({ someoneElse: 1 });
  w.move("/stocks");
  check("queue: ours taken back, others kept", q.length === 1 && q[0].someoneElse === 1, String(q.length));
  w.advance(1000);
  w.scrollAll();
  check("queue: the new page queues its own", q.length === 4);
  q.loaded = true;   // the script landed and handled the queue
  const before = q.slice();
  w.move("/learn/y");
  check("queue: nothing taken once the script has loaded", q.length === before.length);
}

console.log(`${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
