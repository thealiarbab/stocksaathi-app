// Back and everything that covers the page (js/layers.js), without a browser: a
// small history that moves a moment later, as the real one does. And the rule
// for the code: what covers the page says so there.
//
//   node scripts/test-layers.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
// The time, then twelve turns of the clock: a step back is a chain of short timers, and on
// a busy PC the time alone can be over before the chain has run.
const wait = async (ms = 50) => {
  await new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 1));
};
let load = 0;

/** A fresh tab: `before` is the page he came from, `state` what the entry on top holds. */
async function tab(entries = [{ url: "/before", state: null }, { url: "/page", state: null }]) {
  const on = {};
  const h = { list: entries.map((e) => ({ ...e, way: "auto" })), at: entries.length - 1, seen: [] };
  const fire = (type, extra = {}) => { let stop = false; const e = { type, stopImmediatePropagation() { stop = true; }, ...extra }; for (const f of [...(on[type] || [])]) { f(e); if (stop) break; } };
  const place = () => new URL(h.list[h.at].url, "https://x.test");
  globalThis.window = globalThis;
  globalThis.addEventListener = (t, f) => { (on[t] ||= []).push(f); };
  globalThis.removeEventListener = (t, f) => { on[t] = (on[t] || []).filter((x) => x !== f); };
  globalThis.location = { get pathname() { return place().pathname; }, get search() { return place().search; }, get href() { return place().href; } };
  const path = (url) => { const u = new URL(url ?? place().href, place().href); return u.pathname + u.search + u.hash; };
  globalThis.history = {
    get state() { return structuredClone(h.list[h.at].state); },
    get scrollRestoration() { return h.list[h.at].way; },
    set scrollRestoration(v) { h.list[h.at].way = v; },
    pushState(state, _t, url) { h.list = [...h.list.slice(0, h.at + 1), { url: path(url), state: structuredClone(state), way: h.list[h.at].way }]; h.at += 1; },
    replaceState(state, _t, url) { h.list[h.at] = { url: path(url), state: structuredClone(state), way: h.list[h.at].way }; },
    go(n) { setTimeout(() => { const to = h.at + n; if (!n || to < 0 || to >= h.list.length) return; h.at = to; fire("popstate", { state: h.list[to].state }); }, 1); },
    back() { this.go(-1); },
  };
  const L = await import(`../js/layers.js?${++load}`);
  // The page's own listeners, and the router: another address, another page.
  let last = place().pathname + place().search;
  addEventListener("popstate", () => { h.seen.push(h.list[h.at].url); const now = place().pathname + place().search; if (now !== last) { last = now; setTimeout(() => fire("ss:navigate"), 0); } });
  const go = (url, { replace = false } = {}) => L.whenReady(() => { history[replace ? "replaceState" : "pushState"](null, "", url); last = url; setTimeout(() => fire("ss:navigate"), 0); }, replace);
  const sheet = (opts) => { const s = { open: true, how: null }; s.gone = L.openLayer((how) => { s.how = how; s.open = false; s.gone?.(); }, opts); s.close = () => { s.open = false; s.gone(); }; return s; };
  const urls = () => h.list.map((e) => e.url + (e.state?.ssLayer ? "*".repeat(e.state.ssLayer) : ""));
  return { h, L, go, sheet, urls, fire, now: () => urls()[h.at], back: async () => { history.back(); await wait(); } };
}

const tests = {
  async "Back closes the sheet, the next Back leaves the page"() {
    const t = await tab(), s = t.sheet();
    assert.equal(t.now(), "/page*");
    await t.back();
    assert.deepEqual([s.open, s.how, t.now(), t.h.seen], [false, "back", "/page", []], "the page hears nothing of it");
    await t.back();
    assert.deepEqual([t.now(), t.h.seen], ["/before", ["/before"]]);
  },
  async "closed by hand: no step is left"() {
    const t = await tab(), s = t.sheet();
    s.close(); s.gone();
    await wait();
    assert.equal(t.now(), "/page");
    assert.equal(history.scrollRestoration, "auto", "the page scrolls as before");
    await t.back();
    assert.equal(t.now(), "/before");
  },
  async "two sheets close one by one, and both on two quick Backs"() {
    const t = await tab();
    let a = t.sheet(), b = t.sheet();
    await t.back();
    assert.deepEqual([a.open, b.open, t.now()], [true, false, "/page*"]);
    await t.back();
    assert.deepEqual([a.open, t.now()], [false, "/page"]);
    a = t.sheet(); b = t.sheet();
    history.back(); history.back();
    await wait();
    assert.deepEqual([a.open, b.open, t.now()], [false, false, "/page"]);
  },
  async "one sheet follows another in the same tap: one step"() {
    const t = await tab(), a = t.sheet();
    a.close();
    const b = t.sheet();
    await wait();
    assert.deepEqual([t.now(), b.open, t.h.list.length], ["/page*", true, 3]);
  },
  async "Forward onto a closed sheet comes back by itself"() {
    const t = await tab();
    t.sheet();
    await t.back();
    history.go(1);
    await wait(120);
    assert.equal(t.now(), "/page");
  },
  async "Forward onto a closed sheet after the page changed its address: the page keeps the new one"() {
    const t = await tab(), s = t.sheet();
    s.close();
    await wait();
    history.replaceState(null, "", "/page/2");
    history.go(1);
    await wait(120);
    assert.deepEqual([t.now(), t.h.at, t.h.seen], ["/page/2", 1, []]);
  },
  async "a page opened from a sheet: Back leads to the page, once"() {
    const t = await tab(), a = t.sheet(), b = t.sheet();
    b.close(); a.close();
    t.go("/next");
    await wait(120);
    assert.equal(t.now(), "/next");
    await t.back();
    await wait(120);
    assert.equal(t.now(), "/page");
    await t.back();
    assert.equal(t.now(), "/before");
  },
  async "a link that nobody closed the sheet for closes it"() {
    const t = await tab(), s = t.sheet();
    t.go("/next");
    await wait(120);
    assert.deepEqual([s.open, s.how, t.now()], [false, "leave", "/next"]);
    assert.deepEqual(t.urls(), ["/before", "/page", "/next"]);
  },
  async "what outlives the page keeps its step on the next one"() {
    const t = await tab(), s = t.sheet({ stays: true });
    t.go("/next");
    await wait(120);
    assert.deepEqual([s.open, t.now()], [true, "/next*"]);
    await t.back();
    assert.deepEqual([s.open, t.now()], [false, "/next"]);
  },
  async "a page in the place of this one takes the sheet's step with it"() {
    const t = await tab(), s = t.sheet();
    s.close();
    t.go("/login", { replace: true });
    await wait(120);
    assert.equal(t.now(), "/login");
    await t.back();
    assert.equal(t.now(), "/before");
  },
  async "a page in the place of this one closes a sheet that nobody closed"() {
    const t = await tab(), s = t.sheet();
    t.go("/login", { replace: true });
    await wait(120);
    assert.deepEqual([s.open, s.how, t.now()], [false, "leave", "/login"]);
    await t.back();
    assert.equal(t.now(), "/before");
  },
  async "an order that is being sent stays, however often Back is pressed"() {
    const t = await tab();
    let busy = true;
    const s = t.sheet({ hold: () => busy });
    await t.back(); await wait();
    await t.back(); await wait();
    assert.deepEqual([s.open, t.now()], [true, "/page*"]);
    busy = false;
    await t.back();
    assert.deepEqual([s.open, t.now()], [false, "/page"]);
  },
  async "a new address under a sheet reaches the page's own entry"() {
    const t = await tab(), s = t.sheet();
    history.replaceState({ mine: 1 }, "", "/page?part=2");
    s.close();
    await wait();
    assert.deepEqual([t.now(), history.state], ["/page?part=2", { mine: 1 }]);
    // The same, and on to another page at once.
    const b = t.sheet();
    history.replaceState({ mine: 2 }, "", "/page?part=3");
    b.close();
    t.go("/next");
    await wait(120);
    await t.back();
    await wait(120);
    assert.deepEqual([t.now(), history.state], ["/page?part=3", { mine: 2 }]);
  },
  async "a new address under two sheets stays when one of them closes"() {
    for (const way of ["cross", "Back"]) {
      const t = await tab(), a = t.sheet();
      await wait();
      const b = t.sheet();
      history.replaceState({ mine: 1 }, "", "/other/2");
      if (way === "cross") { b.close(); await wait(); } else await t.back();
      assert.deepEqual([a.open, b.open, t.now(), history.state.mine], [true, false, "/other/2*", 1], way);
      const c = t.sheet();
      assert.equal(t.now(), "/other/2**", "the next sheet gets a step of its own");
      await t.back();
      assert.deepEqual([a.open, c.open], [true, false]);
      await t.back();
      assert.deepEqual([a.open, t.now(), history.state, t.h.seen], [false, "/other/2", { mine: 1 }, []]);
      await t.back();
      assert.equal(t.now(), "/before");
      await wait(120);
    }
  },
  async "two new addresses under three sheets: Back still closes one by one"() {
    const t = await tab(), a = t.sheet();
    history.replaceState(null, "", "/page?p=2");
    const b = t.sheet();
    history.replaceState(null, "", "/page?p=3");
    const c = t.sheet();
    for (const left of [[true, true, false], [true, false, false], [false, false, false]]) {
      await t.back();
      assert.deepEqual([[a.open, b.open, c.open], t.now().replace(/\*/g, "")], [left, "/page?p=3"]);
    }
  },
  async "the cross and Back in the same moment: the new address stays"() {
    for (const n of [1, 2]) {
      const t = await tab(), s = [t.sheet(), n > 1 ? t.sheet() : null].filter(Boolean);
      history.replaceState({ mine: 1 }, "", "/page?p=2");
      history.back();
      s.at(-1).close();
      await wait(120);
      assert.deepEqual([t.now(), history.state.mine, t.h.seen], ["/page?p=2" + "*".repeat(n - 1), 1, []]);
      while (n > 1 && s[0].open) await t.back();
      await wait(120);
    }
  },
  async "loaded again with two sheets open: no step is left"() {
    const t = await tab([{ url: "/before", state: null }, { url: "/page", state: { mine: 1 } }, { url: "/page", state: { mine: 1, ssLayer: 1 } }, { url: "/page", state: { mine: 1, ssLayer: 2 } }]);
    await wait(120);
    assert.deepEqual([t.now(), t.h.at, history.state], ["/page", 1, { mine: 1 }]);
    await t.back();
    assert.equal(t.now(), "/before");
  },
  async "shown again from the browser's memory: the sheet is closed"() {
    const t = await tab(), s = t.sheet();
    t.fire("pageshow", { persisted: true });
    await wait();
    assert.deepEqual([s.open, t.now()], [false, "/page"]);
  },
  async "a new page is loading: no step is taken that would stop it"() {
    const t = await tab(), s = t.sheet();
    s.close();
    t.L.pageLoads();
    await wait(120);
    assert.equal(t.now(), "/page*");
    t.fire("pageshow", { persisted: true });
    await wait();
    assert.equal(t.now(), "/page");
  },
  async "a step of the page itself is left alone"() {
    const t = await tab();
    history.pushState({ list: 1 }, "", "/page");
    const s = t.sheet();
    await t.back();
    assert.deepEqual([s.open, history.state], [false, { list: 1 }]);
    await t.back();
    assert.deepEqual([t.now(), t.h.seen], ["/page", ["/page"]], "the page hears of its own step");
  },
  async "taken off the page without a word: its step goes with the next change"() {
    const t = await tab();
    let there = true;
    t.sheet({ alive: () => there });
    there = false;
    const s = t.sheet();
    assert.equal(t.now(), "/page*");
    s.close();
    await wait();
    assert.equal(t.now(), "/page");
  },
  async "a switch can be told the same thing again and again"() {
    const t = await tab();
    let open = false;
    const layer = t.L.layerSwitch(() => { open = false; layer(false); });
    for (let i = 0; i < 3; i++) { open = true; layer(true); }
    await wait();
    assert.equal(t.h.list.length, 3);
    await t.back();
    assert.deepEqual([open, t.now()], [false, "/page"]);
    layer(false); layer(true); layer(false);
    await wait();
    assert.equal(t.now(), "/page");
  },
  "every file that puts something over the page uses js/layers.js"() {
    // heardPopup: the one question that has to be answered, it has no cross either.
    // stock/view2.js only draws the order sheet, stockDetail.js opens it.
    const free = new Set(["js/components/heardPopup.js", "js/features/snow.js", "js/pages/stock/view2.js"]);
    const files = readdirSync(root + "js", { recursive: true }).map((f) => "js/" + String(f).replace(/\\/g, "/")).filter((f) => f.endsWith(".js") && !f.includes("/vendor/"));
    assert.ok(files.length > 150);
    const covers = /aria-modal(="true"|", "true")|className = [`"](modal|term-pop)-overlay|class="(modal|term-pop)-overlay|-veil"/;
    const missing = [], pushes = [], calls = {};
    for (const f of files) {
      const code = readFileSync(root + f, "utf8").replace(/^\s*\/\/.*$/gm, "");
      const n = (code.match(/\b(openLayer|layerSwitch)\(/g) || []).length;
      if (n && f !== "js/layers.js") calls[f] = n;
      if (covers.test(code) && !free.has(f) && !/from "(\.\.?\/)+layers\.js"/.test(code)) missing.push(f);
      if (/history\.pushState\(/.test(code)) pushes.push(f);
    }
    assert.deepEqual(missing, [], "call openLayer() in: " + missing.join(", "));
    // Every box by its file, with how many a file has. A drawer or a card on a
    // phone looks like nothing special in the code, so the rule above does not
    // see one that lost its call. A new box is added here.
    const boxes = Object.fromEntries(`achievements/ui components/askChoice components/bell components/coachPanel components/commandPalette
      components/nav components/noticeModal components/pickSheet components/priceRefund components/tradeNote components/whatsNew
      features/aiExplainer features/capitalReveal features/humanCheck features/marketStatusPopover features/pushAsk
      pages/admin pages/adminDeck pages/chat:3 pages/reportCard pages/reportCardV4 pages/settings
      pages/stock/fullChart pages/stock/orderFlow pages/stockDetail:3`.trim().split(/\s+/).map((x) => { const [f, n] = x.split(":"); return [`js/${f}.js`, Number(n || 1)]; }));
    assert.deepEqual(calls, boxes, "a box lost its openLayer(), or a new one is not in this list");
    // Markets has two steps of its own (the full list, a fund goal). A sheet never adds one by itself.
    assert.deepEqual(pushes.sort(), ["js/layers.js", "js/navigation.js", "js/pages/stocks.js"]);
  },
};

let n = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { await fn(); n += 1; await wait(120); } catch (e) { console.error("FAIL " + name + "\n" + (e?.message || e)); process.exitCode = 1; }
}
console.log(process.exitCode ? "test-layers: FAILED" : `test-layers: ok (${n} checks)`);
