// =============================================================================
// LAYERS: one way for everything that covers the page (a sheet, a box, a
// drawer, a chart on the whole screen). Back closes the topmost one and the page
// stays where it was; the next Back leaves the page. No imports: navigation.js
// needs this file before anything else.
//
//   const gone = openLayer(close, { hold, alive, stays })
//     Call it when the thing opens, inside the tap.
//     close(how)  "back": Back was pressed. "leave": another page is open.
//                 It has to take the thing off the page.
//     gone()      Call it whenever the thing closes, however it was closed.
//                 More than once does no harm.
//     hold()      true: it must stay for now (an order is being sent).
//     alive()     false: it is no longer on the page, although nobody said so.
//     stays       It outlives a move to another page (the coach, a message).
//
//   const layer = layerSwitch(close, opts);  layer(isOpen)
//     For something that only knows whether it is open: call it as often as you like.
//
// How it works. Each open layer has one entry of its own in the browser's
// history, on the same address: { ...the page's state, ssLayer: how many, ssOf: mark }.
// Closing takes the entry out again a moment later, so closing one and opening
// the next in the same tap uses the same entry. A move to another page takes
// the place of that entry, so Back leads to the page and not to a closed layer.
// =============================================================================

const can = typeof window !== "undefined" && typeof window.addEventListener === "function"
  && typeof history !== "undefined" && typeof history.pushState === "function" && typeof location !== "undefined";

const layers = [];          // open ones, the topmost last
let moving = null;          // our own step through the history is under way: { to, timer, blind }
let waiting = [];           // what runs once we stand on the page's own entry
let kept = null;            // the page changed its address or state under a layer: { state, url }
let baseUrl = "";           // the address of the page's own entry
let blind = false;          // we came back onto a layer's entry: baseUrl is not known
let shown = "";             // the address on the screen
let mark = null;            // stands in every layer entry of the page we are on, to know it by
let going = false;          // go() puts another page in the place of this one, right now
let soon = 0;
let away = 0;               // a whole new page is loading, at least until then

const rawPush = can ? history.pushState : null;
const rawReplace = can ? history.replaceState : null;
const here = () => location.pathname + location.search;
const depth = () => Number(history.state?.ssLayer) || 0;
const plain = (state) => {
  if (!state || typeof state !== "object" || !("ssLayer" in state)) return state ?? null;
  const { ssLayer, ssOf, ...rest } = state;
  return rest;
};
const tell = (l, how) => { try { l.close(how); } catch (e) { console.error("[layers] close failed:", e); } };
const isAlive = (l) => { try { return l.alive ? !!l.alive() : true; } catch { return false; } };
const drop = (l) => { const i = layers.indexOf(l); if (i >= 0) layers.splice(i, 1); return i >= 0; };
const tidy = () => { for (const l of [...layers]) if (!isAlive(l)) drop(l); };
const later = () => { if (!soon) soon = setTimeout(() => { soon = 0; settle(); }, 0); };

export function openLayer(close, { hold = null, alive = null, stays = false } = {}) {
  if (!can) return () => {};
  tidy();
  const l = { close, hold, alive, stays, page: location.pathname };
  layers.push(l);
  settle();
  return () => { if (drop(l)) later(); };
}

export function layerSwitch(close, opts) {
  let gone = null;
  return (open) => {
    if (open && !gone) gone = openLayer((how) => { gone = null; close(how); }, opts);
    else if (!open && gone) { const g = gone; gone = null; g(); }
  };
}

/** For go(): run fn when the history stands right for it. With `replace` that is the page's own entry. */
export function whenReady(fn, replace) {
  if (replace) { const move = fn; fn = () => { going = true; try { move(); } finally { going = false; } }; }
  if (!can || (!moving && !(replace && depth()))) { fn(); return; }
  waiting.push(fn);
  if (!moving) travel(0);
}

/** Call it right before location.reload(), assign() or replace(): a step back
 *  through the history now would stop the new page from loading. */
export function pageLoads() { away = Date.now() + 4000; }

/** Are we on the entry of a layer, and may another page take its place? */
export const onLayerEntry = () => can && depth() > 0 && !kept;

/** Is something open that covers the page? */
export const layerOpen = () => { tidy(); return layers.length > 0; };

// As many entries as open layers: add what is missing, step back over the rest.
function settle() {
  if (!can || moving) return;
  const left = away - Date.now();
  if (left > 0) { if (!soon) soon = setTimeout(() => { soon = 0; settle(); }, left); return; }
  tidy();
  let d = depth();
  const n = layers.length;
  if (d > n) { travel(n, blind); return; }
  if (d === n) return;
  // Another page is opening: what belongs to the old one closes in a moment.
  if (layers.some((l) => l.page !== location.pathname)) return;
  if (!d) {
    baseUrl = here();
    mark = `${Date.now()}.${Math.random()}`;
    kept = null;
    blind = false;
    // The page stays where it is when we come back to this entry.
    scrolling("manual");
  }
  const own = plain(history.state);
  try {
    while (d < n) { d += 1; rawPush.call(history, { ...(own || {}), ssLayer: d, ssOf: mark }, "", location.href); }
  } catch { /* too many entries at once (Safari): Back leaves the page this time */ }
}

function scrolling(way) { try { if (history.scrollRestoration !== way) history.scrollRestoration = way; } catch { /* not in this browser */ } }

function travel(to, unseen = false) {
  moving = { to, blind: unseen, timer: setTimeout(stuck, 1500) };
  history.go(to - depth());
}

// The browser did not move. The entry we stand on becomes the page's own.
function stuck() {
  if (!moving) return;
  moving = null;
  rawReplace.call(history, plain(history.state), "", location.href);
  landed();
}

function landed() {
  if (!depth()) {
    blind = false;
    scrolling("auto");
    if (kept) { const k = kept; kept = null; history.replaceState(k.state, "", k.url); }
    baseUrl = here();
  } else if (kept) {
    // The one below was opened before the address changed.
    rawReplace.call(history, { ...(kept.state || {}), ssLayer: depth(), ssOf: mark }, "", kept.url);
  }
  shown = here();
  if (waiting.length) {
    if (depth()) { travel(0); return; }
    const list = waiting;
    waiting = [];
    for (const fn of list) { try { fn(); } catch (e) { console.error("[layers]", e); } }
  }
  later();
}

function onPop(e) {
  const d = depth(), at = here();
  // The address can have changed since this entry was made.
  const same = at === shown || (d && mark && history.state.ssOf === mark) || (at === baseUrl && (kept || moving));
  if (moving && (moving.blind || same) && d === moving.to) {
    clearTimeout(moving.timer);
    moving = null;
    e.stopImmediatePropagation();
    landed();
    return;
  }
  if (moving) { clearTimeout(moving.timer); moving = null; }
  if (!same) {
    // Another page. Its overlays close on ss:navigate; afterwards we tidy up.
    // It can be the entry of a layer that a link left open: that one says how
    // the page stood, the page's own entry may be older.
    waiting = [];
    shown = baseUrl = at;
    mark = history.state?.ssOf || null;
    blind = d > 0;
    kept = blind ? { state: plain(history.state), url: location.href } : null;
    if (!d) scrolling("auto");
    return;
  }
  tidy();
  if (d < layers.length) {
    e.stopImmediatePropagation();
    const closing = [];
    while (layers.length > d) {
      const top = layers[layers.length - 1];
      let stay = false;
      try { stay = !!top.hold?.(); } catch { /* then it closes */ }
      if (stay) break;
      drop(top);
      closing.push(top);
    }
    // First the history, then the closing: that one may open another page.
    if (layers.length > d) travel(layers.length); else landed();
    for (const l of closing) tell(l, "back");
  } else if (d > layers.length) {
    // Forward, onto the entry of something that is closed: back again.
    e.stopImmediatePropagation();
    settle();
  } else if (d || kept) {
    // Closed by hand in the very moment Back was pressed.
    e.stopImmediatePropagation();
    landed();
  } else scrolling("auto");
}

if (can) {
  baseUrl = shown = here();

  // What is added while a layer's entry is on top takes that entry's place,
  // unless the page's own entry is older than what the page showed. A new
  // address or state goes to the page's own entry as well.
  history.pushState = function (state, title, url) {
    if (moving) { waiting.push(() => history.pushState(state, title, url)); return undefined; }
    const r = (onLayerEntry() ? rawReplace : rawPush).call(history, plain(state), title, url);
    kept = null;
    mark = null;
    shown = here();
    if (layers.length) later();
    return r;
  };
  history.replaceState = function (state, title, url) {
    const d = depth(), was = location.pathname;
    const r = rawReplace.call(history, d ? { ...(plain(state) || {}), ssLayer: d, ssOf: mark } : plain(state), title, url);
    shown = here();
    if (d) kept = { state: plain(state), url: location.href };
    // The page's own new address: what is open belongs to it still.
    if (!going && location.pathname !== was) for (const l of layers) l.page = location.pathname;
    return r;
  };

  window.addEventListener("popstate", onPop);

  // Another page: what belongs to the old one closes itself on this event. What
  // did not is closed here, and the history is put in order.
  window.addEventListener("ss:navigate", () => setTimeout(() => {
    for (const l of [...layers].reverse()) if (!l.stays && l.page !== location.pathname && drop(l)) tell(l, "leave");
    for (const l of layers) l.page = location.pathname;
    settle();
  }, 0));

  // Back from another site: the browser shows the page as it was left, with the
  // sheet still open. It closes.
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    away = 0;
    if (moving) { clearTimeout(moving.timer); moving = null; }
    for (const l of [...layers].reverse()) if (drop(l)) tell(l, "leave");
    settle();
  });

  // A reload or a link to a file, whoever asked for it (newer browsers say so).
  window.navigation?.addEventListener?.("navigate", (e) => { if (!e.destination?.sameDocument && e.downloadRequest == null) pageLoads(); });

  // Loaded again with a sheet open: the sheet is gone, so its entry goes too.
  if (depth()) {
    mark = history.state.ssOf || null;
    kept = { state: plain(history.state), url: location.href };
    travel(0, true);
  }
}
