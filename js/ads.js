// =============================================================================
// Fixed AdSense slots. On only when ADS_MODE in js/ga.js is "manual".
//
// Each real page move (the "ss:navigate" event, plus the first page of the
// visit) removes every slot of the page before and, once the new page has
// settled, places that page's slots. A slot is first an empty placeholder
// with no height and no margin. Only when it is about to scroll into view is
// the <ins> created inside it and pushed, once. AdSense fills the first <ins>
// on the page that it has not handled yet, so creating each one just before
// its push makes that <ins> the one it fills.
//
// No empty boxes: the placeholder takes space only once Google marks the unit
// filled (data-ad-status="filled"). A unit Google leaves unfilled is removed.
// A visitor with an ad blocker, or a site AdSense has not approved, sees
// nothing at all.
//
// Policy rules this file keeps:
// - New ads only on a real page move. A page that redraws itself (a filter,
//   a price tick) keeps or loses its slots but never gets new ones.
// - No slot within reach of Buy, Sell, Confirm, an order form or the coach
//   (spotIsClear below). A spot that fails moves to the next candidate, or
//   the slot is left out.
// - Two page moves inside SETTLE_MS: only the last page gets slots.
// - js/components/morph.js leaves [data-ss-ad] nodes alone, so the stock
//   page and the portfolio redrawing in place do not wipe or reuse a slot.
// =============================================================================

import { NAV_EVENT } from "./navigation.js";

// Slot IDs from the AdSense dashboard (Ads > By ad unit > Display ads), one
// per spot. An empty ID means that spot is never placed.
export const SLOT_IDS = {
  home:        { top: "", bottom: "" },
  stocksList:  { row10: "", row20: "", row30: "" },
  stock:       { afterChart: "", lower: "" },
  portfolio:   { afterChart: "", lower: "" },
  learn:       { afterIntro: "", beforeEnd: "" },
  crashReplay: { afterGame: "", end: "" },
};

export const SETTLE_MS = 1000;     // a newer page move inside this cancels the older one
const STILL_MS = 800;              // the page's top-level blocks unchanged this long = drawn
const RECOVER_MS = 5000;           // see recover() below
const READY_WAIT_MS = 20000;       // crash replays play an intro first
const POLL_MS = 200;
const AHEAD = "300px 0px";         // start loading a slot this far before it scrolls in

/** Which slot set a path uses. null = none. Callers check ssAdsAllowed first. */
export function pageType(path) {
  const p = String(path || "/").replace(/\/+$/, "") || "/";
  if (p === "/") return "home";
  if (p === "/stocks") return "stocksList";
  if (/^\/stocks\/[^/]+$/.test(p)) return "stock";
  if (p === "/portfolio") return "portfolio";
  if (p === "/crash-replay") return "crashReplay";
  if (/^\/crash-replay\/[^/]+$/.test(p)) return "crashReplay";
  if (p === "/learn" || p === "/learn-stock-market" || /^\/learn\/[^/]+$/.test(p)) return "learn";
  return null;
}

// ---- where each slot goes ---------------------------------------------------
// A candidate returns { parent, before } (insert before `before`; null =
// append) or null. The first candidate whose spot passes spotIsClear wins.

const isAd = (n) => n && n.nodeType === 1 && n.hasAttribute("data-ss-ad");
const kids = (el) => (el ? Array.from(el.children).filter((c) => !isAd(c)) : []);
const after = (el) => (el && el.parentNode ? { parent: el.parentNode, before: el.nextSibling } : null);
const before = (el) => (el && el.parentNode ? { parent: el.parentNode, before: el } : null);
const append = (el) => (el ? { parent: el, before: null } : null);
const $ = (root, sel) => (root ? root.querySelector(sel) : null);
const $$ = (root, sel) => (root ? Array.from(root.querySelectorAll(sel)).filter((n) => !isAd(n)) : []);

function headings(main) {
  const art = $(main, "article") || main;
  return kids(art).filter((c) => c.tagName === "H2");
}

function rowAfter(main, n) {
  const cards = $$(main, ".stocks-grid > .stock-card");
  return cards.length > n ? after(cards[n - 1]) : null;
}

function exploreAfter(main, i) {
  const secs = kids($(main, "#m2-explore")).filter((c) => c.tagName === "SECTION");
  return secs.length > i + 1 ? after(secs[i]) : null;
}

function underChart(main) {
  const chart = $(main, ".chart-block");
  const list = kids(chart && chart.parentNode);
  return chart ? list.slice(list.indexOf(chart) + 1) : [];
}

export const PLACES = {
  home: {
    ready: (m) => $$(m, ".landing-section").length >= 3,
    top: [
      (m) => after($$(m, ":scope > section.landing-section")[1]),
      (m) => after($$(m, ":scope > section.landing-section")[2]),
    ],
    bottom: [(m) => after($(m, "#faq .faq-list")), (m) => append($(m, "#faq"))],
  },
  stocksList: {
    ready: (m) => !!$(m, ".stocks-grid > .stock-card, #m2-explore > section"),
    row10: [(m) => rowAfter(m, 10), (m) => exploreAfter(m, 0)],
    row20: [(m) => rowAfter(m, 20), (m) => exploreAfter(m, 2)],
    row30: [(m) => rowAfter(m, 30)],
  },
  // The blocks under the chart, in the chart's column. Slots go between
  // them, never after the last one: on a phone the order box comes straight
  // after the column.
  stock: {
    ready: (m) => !!$(m, ".chart-block"),
    afterChart: [
      (m) => after($(m, ".chart-block")),
      (m) => { const r = underChart(m); return r.length >= 2 ? after(r[0]) : null; },
    ],
    lower: [
      (m) => { const r = underChart(m); return r.length >= 2 ? before(r[r.length - 1]) : null; },
      (m) => { const r = underChart(m); return r.length >= 3 ? before(r[r.length - 2]) : null; },
    ],
  },
  portfolio: {
    ready: (m) => !!$(m, ".portfolio-grid, .p2-main"),
    afterChart: [
      (m) => after($(m, "#pf-chart-host") && $(m, "#pf-chart-host").closest(".card, .p2-chart")),
      (m) => after($(m, "#p2-holdings")),
    ],
    lower: [
      (m) => append($(m, ".p2-aside")),
      (m) => append(kids($(m, ".portfolio-grid"))[1]),
    ],
  },
  learn: {
    ready: (m) => headings(m).length >= 1,
    afterIntro: [(m) => before(headings(m)[0]), (m) => before(headings(m)[1])],
    beforeEnd: [
      (m) => {
        const src = $(m, "ol.sources");
        const h = src && src.previousElementSibling;
        return h && h.tagName === "H2" ? before(h) : null;
      },
      (m) => { const h = headings(m); return h.length >= 3 ? before(h[h.length - 1]) : null; },
    ],
  },
  // A replay (/crash-replay/<id>) once its intro is over, or the hub's
  // list of replays (/crash-replay).
  crashReplay: {
    ready: (m) => !!$(m, ".replay-panel, .crash-scenarios"),
    afterGame: [
      (m) => after($(m, ".buffett-card")),
      (m) => after($(m, ".replay-context-details")),
      (m) => after($(m, ".crash-scenarios")),
    ],
    end: [
      (m) => after($(m, ".grid.two-col")),
      (m) => after($(m, "#featured-replays")),
    ],
  },
};

// ---- the spot check (needs a laid-out page) ---------------------------------

const CONTROL = "button, a.btn, a.pill, .u-pb, .u-more, .u-chip, [role=button], summary, input, select, textarea, .tf-btn, label, a.feature-card, .cta-row a, .cta-line a";
const STRICT_BOX = "form, .trade-box, .s2-sheet, .s2-dock, #coach-root, .coach-panel, .coach-embed, .chat-input, .coach-input";
// A row of a list only opens that row's page: in-feed slots sit between rows.
const LIST_ROW = ".stock-card, .u-row";
const ORDER_WORDS = /\b(buy|sell|confirm|place order|invest|trade)\b/i;
// A filled slot also gets a margin (css/main.css .ss-ad.is-filled, 24 px),
// so the space a finger sees is these plus that margin.
const NEAR_ANY = 16;      // no control touching the slot's top or bottom edge
const NEAR_ORDER = 120;   // order buttons, forms and the coach: well clear
const NEAR_SIDE = 24;     // the same, beside the slot (a narrow column gap is too close)
const NEAR_SLOT = 400;    // two slots never sit near each other

function floats(el, win) {
  for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
    const p = win.getComputedStyle(e).position;
    if (p === "fixed" || p === "sticky") return true;
  }
  return false;
}

function visible(r) { return r.width > 0 && r.height > 0; }

/**
 * true when a zero-height placeholder at this spot is clear of anything a
 * finger is about to press. Fixed and sticky bars float over every part of
 * the page, so they are left out: the page keeps room for them already.
 */
export function spotIsClear(wrap, others, doc, win) {
  const at = wrap.getBoundingClientRect();
  const y = at.top, left = at.left, right = at.right;
  if (!(right > left)) return false;               // no width: AdSense cannot size it
  const hGap = (r) => Math.max(0, r.left - right, left - r.right);
  for (const o of others) {
    const r = o.getBoundingClientRect();
    // Stacked in one column: keep them apart. Side by side (a desktop
    // sidebar) is fine.
    if (hGap(r) === 0 && Math.abs(r.top - y) < NEAR_SLOT) return false;
  }
  const vGap = (r) => (r.bottom <= y ? y - r.bottom : r.top >= y ? r.top - y : 0);
  for (const el of doc.querySelectorAll(STRICT_BOX)) {
    const r = el.getBoundingClientRect();
    if (!visible(r) || floats(el, win)) continue;
    if (hGap(r) < NEAR_SIDE && vGap(r) < NEAR_ORDER) return false;
  }
  for (const el of doc.querySelectorAll(CONTROL)) {
    if (el.closest("[data-ss-ad]") || el.matches(LIST_ROW)) continue;
    const r = el.getBoundingClientRect();
    if (!visible(r)) continue;
    const label = (el.textContent || el.value || el.getAttribute("aria-label") || "").trim();
    // A Buy, Sell or Confirm button has a short label; a card that merely
    // mentions selling ("hold or panic-sell?") is not one.
    const order = label.length <= 40 && ORDER_WORDS.test(label);
    if (!order && hGap(r) > 0) continue;
    if (vGap(r) < (order ? NEAR_ORDER : NEAR_ANY) && hGap(r) < (order ? NEAR_SIDE : 1)) {
      if (floats(el, win)) continue;
      return false;
    }
  }
  return true;
}

// A unit inside a box that clips its sides cannot spread to the full screen
// width on a phone without being cut off (a hidden part of an ad breaks
// AdSense policy), so it stays the width of its box.
function clipsSides(wrap, main, win) {
  for (let e = wrap.parentElement; e && e !== main.parentElement; e = e.parentElement) {
    const o = win.getComputedStyle(e).overflowX;
    if (o && o !== "visible") return true;
  }
  return false;
}

// ---- the controller --------------------------------------------------------

/**
 * Pure of globals so a test can drive it. Options:
 *   win, doc              window and document
 *   slotIds, places       default SLOT_IDS and PLACES
 *   checkSpot(wrap, others)  default spotIsClear
 *   fullWidth(wrap, main)    default: the box does not clip its sides
 *   setTimeout/clearTimeout  timers
 */
export function createAdSlots(opts) {
  const win = opts.win;
  const doc = opts.doc;
  const slotIds = opts.slotIds || SLOT_IDS;
  const places = opts.places || PLACES;
  const settleMs = opts.settleMs != null ? opts.settleMs : SETTLE_MS;
  const later = opts.setTimeout || ((f, ms) => win.setTimeout(f, ms));
  const cancel = opts.clearTimeout || ((t) => win.clearTimeout(t));
  const checkSpot = opts.checkSpot || ((wrap, others) => spotIsClear(wrap, others, doc, win));
  const fullWidth = opts.fullWidth || ((wrap, main) => !clipsSides(wrap, main, win));

  let gen = 0;
  let timer = null;
  let live = [];          // { wrap, ins, id, key, io, mo }
  let placedFor = null;   // URL the live slots belong to
  let mainMo = null;      // watches #main's own children
  let lastChange = 0;     // when #main's children last changed
  let placedAt = 0;
  let touchedAt = 0;      // the visitor's last tap or key
  let recovered = false;
  let queued = [];        // our push({}) objects, while adsbygoogle.js has not loaded
  if (doc.addEventListener) {
    const touched = () => { touchedAt = Date.now(); };
    for (const t of ["pointerdown", "keydown", "wheel", "touchstart"]) doc.addEventListener(t, touched, { capture: true, passive: true });
  }

  const mode = () => (win.ssAds && win.ssAds.mode) || "off";
  const path = () => win.location.pathname || "/";
  const url = () => path() + (win.location.search || "");
  const allowed = (p) => p.indexOf("/a/") !== 0 && typeof win.ssAdsAllowed === "function" && !!win.ssAdsAllowed(p);
  const noContent = (main) => !!(main && main.querySelector(":scope > .empty-state"));

  function watchMain(main) {
    try { mainMo && mainMo.disconnect(); } catch {}
    mainMo = null;
    const MO = win.MutationObserver;
    if (!main || typeof MO !== "function") return;
    mainMo = new MO(() => { lastChange = Date.now(); recover(); });
    mainMo.observe(main, { childList: true });
  }

  // A page that draws itself again on its own a moment after its slots went
  // in (the stock list, once its data lands) throws them away before anyone
  // saw them. Put them back, once, if every slot is gone, it happened soon
  // after placing, and the visitor has not tapped, scrolled or typed since.
  // A redraw the visitor caused (a filter, a sort) never brings new ads.
  function recover() {
    if (recovered || !live.length || placedFor !== url()) return;
    if (!live.every((s) => !s.wrap.isConnected)) return;
    if (Date.now() - placedAt > RECOVER_MS || touchedAt > placedAt) return;
    recovered = true;
    const g = gen;
    const p = path();
    for (const s of live) { try { s.io && s.io.disconnect(); } catch {} try { s.mo && s.mo.disconnect(); } catch {} }
    live = [];
    placedFor = null;
    unqueue();
    waitFor(g, p, Date.now());
  }

  // Until adsbygoogle.js loads, window.adsbygoogle is a plain queue. A push
  // still queued for a slot that is gone would fill the next page's first
  // <ins> when the script lands, so it is taken back out.
  function unqueue() {
    const q = win.adsbygoogle;
    if (q && Array.isArray(q) && q.loaded !== true) {
      for (const item of queued) { const i = q.indexOf(item); if (i >= 0) q.splice(i, 1); }
    }
    queued = [];
  }

  function teardown() {
    for (const s of live) {
      try { s.io && s.io.disconnect(); } catch {}
      try { s.mo && s.mo.disconnect(); } catch {}
      s.wrap.remove();
    }
    live = [];
    placedFor = null;
    unqueue();
  }

  /** A real page move (or the first page). */
  function onPage() {
    // The same page announced again with its slots still on it: nothing to do.
    if (placedFor === url() && live.some((s) => s.wrap.isConnected)) return;
    gen++;
    if (timer != null) { cancel(timer); timer = null; }
    teardown();
    recovered = false;
    lastChange = Date.now();
    if (mode() !== "manual") return;
    const p = path();
    if (!allowed(p)) return;
    const type = pageType(p);
    const ids = type && slotIds[type];
    if (!ids || !Object.values(ids).some(Boolean)) return;
    const g = gen;
    const started = Date.now();
    watchMain(doc.getElementById("main"));
    timer = later(() => { timer = null; waitFor(g, p, started); }, settleMs);
  }

  // Wait until the page is drawn (its spots exist) and has stopped swapping
  // its top-level blocks, then place. An .empty-state alone in #main is a
  // loading spinner (router, staticPage.js) or a "not found": wait it out; a
  // "not found" never gets its spots, so it never gets slots.
  function waitFor(g, p, started) {
    if (g !== gen || path() !== p) return;
    const type = pageType(p);
    const main = doc.getElementById("main");
    if (!main) return;
    const spec = places[type];
    const still = Date.now() - lastChange >= STILL_MS;
    if (!still || noContent(main) || !spec.ready(main)) {
      if (Date.now() - started < READY_WAIT_MS) timer = later(() => { timer = null; waitFor(g, p, started); }, POLL_MS);
      return;
    }
    place(g, type, slotIds[type], spec, main);
  }

  function place(g, type, ids, spec, main) {
    placedFor = url();
    placedAt = Date.now();
    const wraps = [];
    for (const key of Object.keys(ids)) {
      const id = ids[key];
      if (!id || !spec[key]) continue;
      for (const cand of spec[key]) {
        let spot = null;
        try { spot = cand(main); } catch { spot = null; }
        if (!spot || !spot.parent || !main.contains(spot.parent)) continue;
        const wrap = doc.createElement("div");
        wrap.className = "ss-ad";
        wrap.setAttribute("data-ss-ad", `${type}.${key}`);
        spot.parent.insertBefore(wrap, spot.before);
        if (!checkSpot(wrap, wraps)) { wrap.remove(); continue; }
        wraps.push(wrap);
        const slot = { wrap, ins: null, id, key, io: null, mo: null, full: fullWidth(wrap, main) };
        live.push(slot);
        break;
      }
    }
    for (const slot of live) watch(g, slot);
  }

  function watch(g, slot) {
    const IO = win.IntersectionObserver;
    if (typeof IO !== "function") { fill(g, slot); return; }
    slot.io = new IO((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      slot.io.disconnect();
      fill(g, slot);
    }, { rootMargin: AHEAD });
    slot.io.observe(slot.wrap);
  }

  function fill(g, slot) {
    if (g !== gen || slot.ins || !slot.wrap.isConnected) return;
    const ins = doc.createElement("ins");
    ins.className = "adsbygoogle";
    ins.setAttribute("data-ad-client", (win.ssAds && win.ssAds.client) || "");
    ins.setAttribute("data-ad-slot", slot.id);
    ins.setAttribute("data-ad-format", "auto");
    ins.setAttribute("data-full-width-responsive", slot.full ? "true" : "false");
    slot.ins = ins;
    slot.wrap.appendChild(ins);
    const MO = win.MutationObserver;
    if (typeof MO === "function") {
      slot.mo = new MO(() => status(slot));
      slot.mo.observe(ins, { attributes: true, attributeFilter: ["data-ad-status"] });
    }
    const req = {};
    try {
      const q = (win.adsbygoogle = win.adsbygoogle || []);
      if (Array.isArray(q) && q.loaded !== true) queued.push(req);
      q.push(req);
    } catch {}
    status(slot);
  }

  function status(slot) {
    const s = slot.ins && slot.ins.getAttribute("data-ad-status");
    if (s === "filled") slot.wrap.classList.add("is-filled");
    else if (s === "unfilled") {
      try { slot.mo && slot.mo.disconnect(); } catch {}
      slot.wrap.remove();
      live = live.filter((x) => x !== slot);
    }
  }

  return {
    onPage,
    teardown: () => { gen++; if (timer != null) { cancel(timer); timer = null; } teardown(); try { mainMo && mainMo.disconnect(); } catch {} },
    slots: () => live.slice(),
  };
}

let installed = null;

/** Wire the slots to page moves. Called once from js/app.js. */
export function installAds() {
  if (installed || typeof window === "undefined") return installed;
  installed = createAdSlots({ win: window, doc: document });
  window.addEventListener(NAV_EVENT, () => installed.onPage());
  installed.onPage();
  return installed;
}
