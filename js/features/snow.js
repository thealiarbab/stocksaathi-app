// Christmas 2026: snow, lights, a hat on the logo and the closed shops card.
//
// One line in js/app.js loads this file; no other file knows about it. It draws
// on two canvases that let every tap through, adds one card to Home and one
// small off switch, and changes nothing else on the page. Drawing: our own.
//
// It shows from 25 December 2026 until 28 December 2026, 09:00 in India, by the
// site's own server clock. After that it removes itself and does nothing.
// If anything here throws, die() takes it all off the page.
import { serverNow, syncServerTime } from "../data/serverTime.js";

// Each part can be switched off here without touching the rest.
// snowman: the snowman and the snowballs in the card (block B at the end); needs card and snow.
// wideFlakes: falling flakes on wide windows too, where a measurement at the start allows it. Off: there the snow only lies.
const PART = { card: true, hat: true, lights: true, snow: true, wideFlakes: false, snowman: true };

const FROM = Date.parse("2026-12-25T00:00:00+05:30");
const UNTIL = Date.parse("2026-12-28T09:00:00+05:30");
const KEY = "xmas.snow.v1";            // { off }: a choice for this device, nothing about a person
const GROWN = "xmas.snow.grown";       // seconds of snowfall in this tab
const GROW_S = 240;                    // the pile is full after this many seconds
const IDLE_MS = 120000;                // nobody touched anything: stop
const MAX_PIXELS = 3e6;
const PACE = "xmas.snow.pace";         // how far the snow has stepped down in this tab

const root = document.documentElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
// Wide windows: half the flakes, drawn at 1x, in strips. Falling flakes cost a PC without a graphics card up to 40 % of the
// page's speed, so there the snow only lies at first, and flakes fall only if a measurement shows the page stays fast.
const wide = matchMedia("(min-width: 901px)");
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// Boxes where a student buys or sells, in both looks: nothing falls or lies there.
const ORDER = ".trade-box, .o2, .s2-side, .s2-sheet, .s2-dock, #event-marquee-root";
const rnd = (a, b) => a + Math.random() * (b - a);
const inTime = () => { const n = +serverNow(); return n >= FROM && n < UNTIL; };

let theme = null;                      // AbortController of the hat, card and switch
let snow = null;                       // everything that moves; null while it is off
let dead = false;
const timers = new Set();

const read = (store, key) => { try { return JSON.parse(store.getItem(key) || "null"); } catch { return null; } };
const write = (store, key, v) => { try { store.setItem(key, JSON.stringify(v)); } catch {} };
let saved = read(localStorage, KEY) || {};

// Every callback the browser calls goes through here.
const safe = (fn) => (...a) => { if (dead) return; try { return fn(...a); } catch (e) { die(e); } };
function every(ms, fn) { const id = setInterval(safe(fn), ms); timers.add(id); return id; }
function die(e) {
  if (dead) return;
  dead = true;
  try { stopAll(); } catch {}
  if (e) console.warn("[snow] switched itself off:", e);
}

// ---- where --------------------------------------------------------------
// none: admin. lights: legal pages, so the text reads well. full: the rest.
function pageMode() {
  const p = location.pathname;
  if (/^\/(a|vault)(\/|$)/.test(p) || root.classList.contains("adm-on")) return "none";
  if (/^\/(privacy|terms|grievance)\/?$/.test(p)) return "lights";
  return "full";
}
const isHome = () => /^\/portfolio\/?$/.test(location.pathname);

// ---- the hat, by style alone, so no redraw of the top bar can lose it -----
const HAT = "%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 24'%3E%3Cpath d='M4 17C5 8 10 2.500 16 2.500c4.500 0 7.500 2.500 8.500 7.500l-3.300 1.200C20.500 9 19.500 8 18.200 7.700 20 10.500 21 13.500 21.300 17Z' fill='%23E5484D'/%3E%3Cg fill='%23fff' stroke='%23C3CDE0' stroke-width='.8'%3E%3Crect x='1.500' y='15' width='22.500' height='6.500' rx='3.250'/%3E%3Ccircle cx='23.300' cy='11.300' r='3.100'/%3E%3C/g%3E%3C/svg%3E";
const PAGE_CSS = `
html:not(.adm-on) .brand-logo .logo-mark{position:relative;overflow:visible}
html:not(.adm-on) .brand-logo .logo-mark::after{content:"";position:absolute;left:38%;top:-42%;width:92%;height:80%;transform:rotate(16deg);background:url("data:image/svg+xml,${HAT}") center/contain no-repeat;pointer-events:none}`;
const LAYER_CSS = `
#xmas-snow{position:absolute;left:0;top:0;width:100%;overflow:hidden;pointer-events:none;z-index:6}
#xmas-snow canvas{position:absolute;left:0;top:0;pointer-events:none}
#xmas-bar{position:fixed;left:0;pointer-events:none;z-index:41}
#xmas-switch{position:absolute;z-index:7;width:40px;height:40px;padding:0;border:0;background:none;color:var(--text-muted);display:grid;place-items:center;cursor:pointer;-webkit-tap-highlight-color:transparent}
#xmas-switch svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round}
#xmas-switch[hidden],#xmas-switch:not(.off) .x{display:none}
#xmas-switch:hover{color:var(--text)}
#xmas-switch:focus-visible{outline:2px solid var(--brand);outline-offset:-6px;border-radius:10px}
@media (min-width:901px){.event-marquee{white-space:normal;height:auto;min-height:32px;text-align:center;padding:0 12px}.event-marquee-track{padding-left:0;animation:none}.event-marquee-again{display:none}}
@media print{#xmas-snow,#xmas-bar,#xmas-switch,xmas-shops{display:none!important}}`;

// ---- the closed shops card (Home) -----------------------------------------
const INK = { navy: "#1C2340", wall: "#2B3560", shut: "#7D88B5", slat: "#66709C", wire: "#4A5480", cream: "#FFF4DC", red: "#E5484D", mint: "#1FD1A1", green: "#00B386", pink: "#FF7EB6", mari: "#FFC93C", snow: "#FFFFFF", shade: "#C9D6EE" };
const LAMPS = [INK.mari, INK.pink, INK.mint, INK.cream];
const SCENE_H = 156, SCENE_W = 1760, MID = SCENE_W / 2;

function sceneSvg() {
  const G = SCENE_H - 14;                                         // the street
  let s = `<rect width="${SCENE_W}" height="${SCENE_H}" fill="${INK.navy}"/>`;
  const shop = (x, w, awn, sign) => {
    let o = `<rect x="${x}" y="${G - 80}" width="${w}" height="80" fill="${INK.wall}"/><rect x="${x + 8}" y="${G - 56}" width="${w - 16}" height="56" fill="${INK.shut}"/>`;
    for (let y = G - 49; y < G - 4; y += 7) o += `<rect x="${x + 8}" y="${y}" width="${w - 16}" height="1.6" fill="${INK.slat}"/>`;
    const n = Math.max(4, Math.round(w / 16)), b = w / n;
    for (let i = 0; i < n; i++) o += `<path d="M${(x + i * b).toFixed(1)} ${G - 72}h${b.toFixed(1)}v13a${(b / 2).toFixed(1)} ${(b / 2.4).toFixed(1)} 0 0 1-${b.toFixed(1)} 0z" fill="${i % 2 ? INK.cream : awn}"/>`;
    // snow on the roof
    o += `<path d="M${x - 3} ${G - 77}q-1-7 7-8q${w * .2}-5 ${w * .45}-1t${w * .4}-1q9 1 ${w * .15 - 1} 10q-5 4-10 0t-12 1t-14-1t-13 1t-${w - 62} -1q-6 3-13-1z" fill="${INK.snow}"/>`;
    if (sign) {
      const c = x + w / 2;
      o += `<path d="M${c - 34} ${G - 54}v14M${c + 34} ${G - 54}v14" stroke="${INK.navy}" stroke-width="1.6"/><rect x="${c - 55}" y="${G - 42}" width="110" height="34" rx="4" fill="${INK.cream}"/><text x="${c}" y="${G - 28}" font-size="11" font-weight="600">Opens Monday</text><text x="${c}" y="${G - 14}" font-size="12" font-weight="800">9:15 am</text>`;
    }
    return o;
  };
  const tree = (x, h) => {
    let o = `<rect x="${x - 2}" y="${G - 8}" width="4" height="9" fill="${INK.wire}"/>`;
    for (let i = 0; i < 3; i++) {
      const w = h * (.3 - i * .06), y = G - 7 - i * h * .25;
      o += `<path d="M${x - w} ${y}L${x} ${y - h * .42}L${x + w} ${y}z" fill="#0F5A46"/><path d="M${x} ${y - h * .42}l${w * .42} ${h * .176}q-${w * .2} ${h * .05}-${w * .4} 0t-${w * .44} 0z" fill="${INK.snow}"/>`;
    }
    return o;
  };
  const awn = [INK.green, INK.mari, INK.red];
  for (let k = 0; k < 6; k++) {
    const far = 77 + k * 146;
    if (k % 3 === 2) { s += tree(MID + far + 34, 74) + tree(MID + far + 92, 60) + tree(MID - far - 40, 66) + tree(MID - far - 96, 78); continue; }
    s += shop(MID + far, 118, awn[(k + 1) % 3]) + shop(MID - far - 118, 118, awn[k % 3]);
  }
  s += shop(MID - 69, 138, INK.red, true);
  s += `<path d="M0 ${SCENE_H}V${G + 2}`;
  for (let x = 0; x < SCENE_W; x += 110) s += `q28-7 55-1t55 0`;
  s += `V${SCENE_H}z" fill="${INK.snow}"/>`;
  // lamps on a wire; two groups take turns being dim
  const g = ["", ""];
  let wire = "";
  for (let x = MID - 960; x < MID + 960; x += 160) {
    wire += `M${x} 8Q${x + 80} 28 ${x + 160} 8`;
    for (let i = 0; i < 6; i++) {
      const t = (i + .5) / 6, X = x + 160 * t, Y = 8 + 40 * t * (1 - t) + 7, c = LAMPS[(i + x / 80) & 3];
      g[i & 1] += `<g fill="${c}"><circle cx="${X}" cy="${Y}" r="13" opacity=".1"/><circle cx="${X}" cy="${Y}" r="8.500" opacity=".2"/><rect x="${X - 2}" y="${Y - 7}" width="4" height="4" fill="${INK.wire}"/><circle cx="${X}" cy="${Y}" r="4.200"/></g><circle cx="${X}" cy="${Y}" r="1.900" fill="#FFFDF5"/>`;
    }
  }
  return `<svg viewBox="0 0 ${SCENE_W} ${SCENE_H}" width="${SCENE_W}" height="${SCENE_H}" role="img" aria-label="A row of shops with their shutters down, in the snow. The sign says: opens Monday, 9:15 am.">${s}<path d="${wire}" fill="none" stroke="${INK.wire}" stroke-width="1.6"/><g class="a">${g[0]}</g><g class="b">${g[1]}</g></svg>`;
}

const CARD_CSS = `
:host{display:block;margin:0 0 var(--sp-4,16px);text-align:left}
:host(.in){margin:20px 0 0}
section{overflow:hidden;border:1px solid var(--border);border-radius:var(--r-lg,16px);background:var(--surface)}
.scene{position:relative;height:${SCENE_H}px;overflow:hidden;background:${INK.navy}}
svg{position:absolute;left:50%;top:0;margin-left:-${MID}px}
text{font-family:var(--font-sans);text-anchor:middle;fill:${INK.navy}}
.body{padding:14px 16px 6px}
h3{margin:0;font:700 var(--text-lg,17px)/1.3 var(--font-sans);color:var(--text-strong,var(--text))}
p{margin:6px 0 0;font:400 var(--text-md,14px)/1.5 var(--font-sans);color:var(--text-muted)}
button{min-height:44px;margin:0 0 0 -8px;padding:0 8px;border:0;background:none;font:600 var(--text-sm,13px)/1 var(--font-sans);color:var(--text-muted);cursor:pointer}
button:hover{color:var(--text)}
button:focus-visible{outline:2px solid var(--brand);outline-offset:-4px;border-radius:10px}
.b{opacity:.45}
@media (prefers-reduced-motion:no-preference){.on .a{animation:l 3.600s steps(1) infinite}.on .b{animation:l 3.600s steps(1) -1.800s infinite}}
@keyframes l{0%{opacity:1}50%{opacity:.45}}`;

let card = null, cardFocus = false;
function buildCard() {
  card = document.createElement("xmas-shops");
  card.setAttribute("data-track", "xmas_card");      // the site's tap counts see the card, not its inside
  card.addEventListener("focusin", () => { cardFocus = true; });
  card.addEventListener("focusout", () => setTimeout(() => { if (card?.isConnected && document.activeElement !== card) cardFocus = false; }, 0));
  card.attachShadow({ mode: "open" }).innerHTML = `<style>${CARD_CSS}</style><section aria-labelledby="t"><div class="scene on">${sceneSvg()}</div><div class="body"><h3 id="t"></h3><p>It opens on Monday 28 December at 9:15 am. Share orders you place before then wait until it opens.</p><button type="button"></button></div></section>`;
  card.shadowRoot.querySelector("button").addEventListener("click", safe(toggle), { signal: theme.signal });
  wordCard();
}
function wordCard() {
  if (!card) return;
  const day = new Date(+serverNow() + 5.5 * 36e5).getUTCDate();
  const put = (sel, text) => { const el = card.shadowRoot.querySelector(sel); if (el.textContent !== text) el.textContent = text; };
  put("h3", day <= 25 ? "The market is closed for Christmas" : day < 28 ? "The market is closed for the weekend" : "The market opens today at 9:15 am");
  put("button", saved.off ? "Turn snow on" : "Turn snow off");
}
// Home redraws itself on price updates and drops nodes it did not make. This
// runs in the same moment as that change (MutationObserver, before the screen is
// painted), so the card never blinks and never stands there twice.
function placeCard() {
  if (!PART.card) return;
  const main = document.getElementById("main");
  const spot = isHome() && main?.querySelector(".portfolio-hero, .p2-total");
  if (!spot) { cardFocus = false; if (card?.isConnected) card.remove(); return; }
  // The new look sets the order of its blocks by style, so there the card goes inside the block with the total.
  const inside = spot.matches(".p2-total");
  if (card?.isConnected && (inside ? card.parentNode === spot && !card.nextElementSibling : card.previousElementSibling === spot)) return;
  if (!card) buildCard();
  card.classList.toggle("in", inside);
  spot.insertAdjacentElement(inside ? "beforeend" : "afterend", card);
  if (cardFocus && document.activeElement === document.body) card.shadowRoot.querySelector("button").focus({ preventScroll: true });     // a redraw must not lose the keyboard's place
}

// ---- the off switch ---------------------------------------------------------
let sw = null, stir = 0;              // the button, and when the page last changed
function buildSwitch() {
  sw = document.createElement("button");
  sw.id = "xmas-switch";
  sw.type = "button";
  sw.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9M9.500 4.500L12 7l2.500-2.500M9.500 19.500L12 17l2.500 2.500"/><path class="x" d="M4 20L20 4"/></svg>`;
  sw.addEventListener("click", safe(toggle), { signal: theme.signal });
  sw.hidden = true;
  document.body.appendChild(sw);
  wordSwitch();
}
function wordSwitch() {
  if (!sw) return;
  sw.setAttribute("aria-label", saved.off ? "Turn snow on" : "Turn snow off");
  sw.title = saved.off ? "Turn snow on" : "Turn snow off";
  sw.classList.toggle("off", !!saved.off);
}
// Right under the top bar, at the end of the lights. If this page has something
// there already, it stays away; Home always has the button in the card.
function placeSwitch() {
  if (!sw) return;
  const main = document.getElementById("main");
  const mode = pageMode();
  if (sw.hidden && performance.now() - stir < 600) return;      // the page is still being built: wait until its places are known
  if (!main || mode === "none") { sw.hidden = true; return; }
  if (scrollY > 40) { sw.hidden = true; return; }   // out of sight, and nobody checked the place: not shown
  sw.hidden = false;
  const y = main.getBoundingClientRect().top + scrollY, w = root.clientWidth;
  sw.style.top = y + "px";
  let free = false;
  for (const x of [w - 44, 4]) {
    free = [[12, 14], [28, 14], [12, 30], [28, 30]].every(([dx, dy]) => {
      const el = document.elementsFromPoint(x + dx, y + dy - scrollY).find((e) => e !== sw);
      if (!el || el.closest("xmas-shops")) return false;
      return el === document.body || el === root || (!el.closest("a,button,input,select,textarea,label,[role=button],svg,table") && ![...el.childNodes].some((n) => n.nodeType === 3 && /\S/.test(n.data)));
    });
    if (free) { sw.style.left = x + "px"; break; }
  }
  sw.hidden = !free;
}
function toggle() {
  saved = { ...saved, off: !saved.off };
  write(localStorage, KEY, saved);
  wordCard(); wordSwitch();
  if (saved.off) stopSnow(); else startSnow();
}

// ---- snow -----------------------------------------------------------------
// The big canvas belongs to the page, not to the window, so it scrolls with the
// cards without a frame of delay. It covers the window plus a margin and is
// moved when the margin runs out. The small canvas holds the snow on the
// bottom bar and on Saathi's button, which stay in the window.
function startSnow() {
  if (snow || saved.off || dead || !theme) return;
  const ac = new AbortController(), on = (t, type, fn, o) => t.addEventListener(type, safe(fn), { passive: true, signal: ac.signal, ...o });
  const host = document.createElement("div");
  host.id = "xmas-snow";
  host.setAttribute("aria-hidden", "true");
  const cv = document.createElement("canvas"), bar = document.createElement("canvas");
  bar.id = "xmas-bar";
  bar.setAttribute("aria-hidden", "true");
  const c = cv.getContext("2d"), b = bar.getContext("2d");
  if (!c || !b) return;
  host.appendChild(cv);
  document.body.append(host, bar);

  const s = snow = { ac, host, bar, raf: 0, late: 0 };
  let W = 0, H = 0, VH = 0, top = 0, docH = 0, scale = 1, mode = "full", dark = true;
  let flakes = [], puffs = [], edges = [], fixed = [], lamps = [], wire = null, lightsAt = 0, wireY = 0, head = 0, scene = null;
  let cells = new Uint8Array(0), cols = 0, rows = 0, busyText = 0, live = [];
  let grown = Number(read(sessionStorage, GROWN)) || 0;
  let quality = (navigator.deviceMemory || 4) <= 2 || (navigator.hardwareConcurrency || 4) <= 2 || navigator.connection?.saveData ? .5 : 1;
  // How far the snow has stepped down in this visit: 1 half the flakes, 2 only the snow that lies. It never goes back up.
  let step = Number(read(sessionStorage, PACE)) || 0, trial = PART.wideFlakes && wide.matches && step < 2 && read(sessionStorage, PACE) !== "ok" ? 1 : 0;
  // The air: one canvas, on wide screens four strips that take turns, so that one frame never repaints the whole window.
  const lies = () => reduced.matches || step > 1 || (wide.matches && !PART.wideFlakes);
  let air = [], strip = 0, turn = 0;
  let paceT = 0, paceN = 0, pace = 0, free = 0, lapAt = 0, hold = false, probe = false, strikes = 0, span = 3000, idle = 0;
  const born = performance.now();
  let barY = 0;
  let still = lies(), blocked = false, typing = false, fade = 0;
  let last = 0, lastInput = performance.now(), t = 0, dirty = true, scanAt = 0, warm = 0;
  let work = 0, n = 0, pathSeen = "";
  const known = new WeakMap();                    // element -> its snow, so a redraw keeps it

  const level = () => (reduced.matches ? .75 : Math.max(wide.matches ? .75 : 0, .28 + .72 * Math.min(1, grown / GROW_S)));

  function size() {
    W = root.clientWidth; VH = innerHeight;
    docH = Math.max(VH, Math.ceil(document.body.getBoundingClientRect().bottom + scrollY));
    H = Math.min(docH, Math.round(VH * 1.4));
    host.style.height = docH + "px";
    scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (W * H)));
    const pw = Math.round(W * scale), ph = Math.round(H * scale);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; cv.style.width = W + "px"; cv.style.height = H + "px"; }
    const k = wide.matches && PART.wideFlakes ? 4 : 1, sc = k > 1 ? Math.min(1, scale) : scale;
    strip = Math.ceil(H / k);
    while (air.length > k) { const a = air.pop(); a.el.remove(); a.el.width = a.el.height = 0; }
    while (air.length < k) { const el = document.createElement("canvas"); air.push({ el, g: el.getContext("2d"), sc: 1, full: false }); host.append(el); }
    air.forEach((a, i) => {
      const w = Math.round(W * sc), h = Math.round(strip * sc);
      if (a.el.width !== w || a.el.height !== h) { a.el.width = w; a.el.height = h; }
      a.sc = sc; a.el.style.width = W + "px"; a.el.style.height = strip + "px"; a.el.style.top = i * strip + "px";
    });
    dark = root.dataset.theme === "dark";
    place(true);
    draw();                                       // a new size empties the canvas: fill it in the same moment
  }
  function place(force) {
    const want = clamp(Math.round(scrollY - (H - VH) / 2), 0, Math.max(0, docH - H));
    const seen = scrollY >= top - .5 && scrollY + VH <= top + H + .5;
    if (!force && (seen || want === top)) return;
    top = want;
    for (const el of host.children) el.style.transform = `translateY(${top}px)`;
    dirty = true;
    soonScan(0);
  }

  // ---- reading the page: where text is, and which boxes snow can lie on ----
  let scanTimer = 0, walk = 0, cellsTop = 0, cellsPath = "", moving = [], cost = 0, readAt = 0, newsAt = 0;
  function soonScan(ms) {
    if (scanTimer) return;
    scanTimer = setTimeout(safe(() => { scanTimer = 0; if (snow === s) { if (walk) soonScan(60); else scan(); } }), ms && Math.max(ms, Math.min(1200, cost * 6)));       // a slow phone reads less often
  }
  // The page is read in slices of 10 ms. Until a reading is whole, the last one counts; where that
  // one says nothing (another page, a part not seen yet) there are no flakes.
  function scan() {
    const main = document.getElementById("main"), h = Math.max(VH, Math.ceil(document.body.getBoundingClientRect().bottom + scrollY));
    scanAt = performance.now();                    // after the browser has done its layout
    if (Math.abs(h - docH) > 1 || W !== root.clientWidth || VH !== innerHeight) return size();
    dark = root.dataset.theme === "dark";
    mode = pageMode();
    const path = location.pathname, at = top, w = W, nc = Math.ceil(W / 8), nr = Math.ceil(H / 8), grid = new Uint8Array(nc * nr);
    if (path !== cellsPath) { lamps = []; wire = null; dirty = true; }
    const text = [], found = [], knobs = [], moves = [], R0 = top, R1 = top + H, range = document.createRange();
    let shop = null, bar0 = 0, spent = 0;
    const began = scanAt;
    const mark = (x0, y0, x1, y1) => {
      const a = clamp(Math.floor((x0 - 4) / 8), 0, nc), z = clamp(Math.ceil((x1 + 4) / 8), 0, nc);
      for (let r = clamp(Math.floor((y0 - at - 4) / 8), 0, nr), e = clamp(Math.ceil((y1 - at + 4) / 8), 0, nr); r < e; r++) grid.fill(1, r * nc + a, r * nc + z);
    };
    const stack = [];
    const push = (el, inside) => { for (let k = el.lastElementChild; k; k = k.previousElementSibling) stack.push([k, inside]); };
    if (mode !== "none" && main) stack.push(...[main, ...document.querySelectorAll("body > footer, #event-marquee-root")].map((el) => [el, false]));
    const slice = () => {
      walk = 0;
      if (at !== top || w !== W || path !== location.pathname) return scan();        // the page went on meanwhile
      const t0 = performance.now(), sy = scrollY;
      while (stack.length) {
        if (performance.now() - t0 > 10) { spent += performance.now() - t0; walk = setTimeout(safe(() => { if (snow === s) slice(); }), 0); return; }
        let [el, inside] = stack.pop();
        const r = el.getBoundingClientRect(), y0 = r.top + sy, y1 = r.bottom + sy;
        if (r.width === 0 && r.height === 0) { if (el.firstElementChild && getComputedStyle(el).display !== "none") push(el, inside); continue; }
        if (y1 < R0 || y0 > R1 || r.right < 0 || r.left > W) continue;
        const tag = el.localName;
        if (tag === "xmas-shops") {
          const q = el.shadowRoot.querySelector(".scene").getBoundingClientRect();
          shop = { x: q.left, y: q.top + sy, w: q.width, h: q.height };
          text.push([r.left, shop.y + shop.h, r.right, y1]);
          mark(r.left, shop.y + shop.h, r.right, y1);
          mark(q.left + q.width / 2 - 56, shop.y + SCENE_H - 58, q.left + q.width / 2 + 56, shop.y + SCENE_H - 20);
          found.push([el, r.left, y0, r.width, 16, 11]);
          continue;
        }
        if (el.matches(ORDER)) { moves.push([el, y0, true]); text.push([r.left, y0, r.right, y1]); mark(r.left - 6, y0 - 6, r.right + 6, y1 + 6); continue; }
        if (el.matches("a,button,input,select,[role=button]") && r.height > 14) knobs.push([r.left, y0, r.right, y1]);
        if (/^(svg|canvas|img|video|iframe|input|textarea|select|table)$/.test(tag)) {
          text.push([r.left, y0, r.right, y1]); mark(r.left, y0, r.right, y1);
          if (!/^(input|textarea|select)$/.test(tag)) continue;
        }
        if (!inside && r.width >= 64 && r.height >= 36) {
          const st = getComputedStyle(el), rad = parseFloat(st.borderTopLeftRadius) || 0;
          if ((st.position === "sticky" || +st.zIndex > 6) && r.height < 90) {        // a page with its own top bar: the lights go under it, or stay away
            if (r.width > W * .8) bar0 = Math.max(bar0, r.height); else text.push([r.left, y0 - 12, r.right, y1]);
          }
          if (st.position === "sticky" && r.height >= 90) moves.push([el, y0, false]);
          if (st.position === "fixed" || st.position === "sticky" || st.visibility === "hidden" || +st.opacity < .3) inside = true;
          else if (rad >= 4 && (!/^(transparent|rgba\(.*, 0\))$/.test(st.backgroundColor) || parseFloat(st.borderTopWidth) > 0 || st.boxShadow !== "none" || st.backgroundImage !== "none")) {
            inside = true;
            found.push([el, r.left, y0, r.width, Math.min(rad, r.height / 2), r.height < 70 ? 5 : 11]);
          }
        }
        for (let k = el.firstChild; k; k = k.nextSibling) {
          if (k.nodeType !== 3 || !/\S/.test(k.data)) continue;
          range.selectNodeContents(k);
          for (const q of range.getClientRects()) { text.push([q.left, q.top + sy, q.right, q.bottom + sy]); mark(q.left, q.top + sy, q.right, q.bottom + sy); }
        }
        push(el, inside);
      }
      let full = 0;
      for (let i = 0; i < grid.length; i++) full += grid[i];
      busyText = full / (grid.length || 1);
      cells = grid; cols = nc; rows = nr; cellsTop = at; cellsPath = path; scene = shop; head = bar0; moving = moves; readAt = began;
      cost = spent + performance.now() - t0;
      edges = [];
      if (mode === "full") {
        for (const [el, x, y, w, rad, most] of found.slice(0, 40)) {
          let room = y - R0;                        // what is right above decides how high it may grow
          for (const q of text) if (q[1] < y && q[0] < x + w - 4 && q[2] > x + 4) room = Math.min(room, y - q[3]);
          for (const q of found) if (q[0] !== el && q[2] < y - 1 && q[1] < x + w - 4 && q[1] + q[3] > x + 4) room = Math.min(room, y - q[2] - q[0].offsetHeight);
          const max = Math.min(most, room - 2);
          const tight = text.some((q) => q[1] > y - 2 && q[1] < y + 11 && q[0] < x + w && q[2] > x);
          if (max >= 2 && !tight) edges.push(edge(el, x, y, w, rad, max));
        }
      }
      hangLights(main, text.concat(knobs), found);
      scanFixed();
      fill();
      dirty = true;
      if (still || !s.raf) draw();
      s.play?.check();
    };
    slice();
  }
  // Snow on one box: a height every 6 px, and the shape it grows into.
  function edge(el, x, y, w, rad, max) {
    let e = known.get(el);
    const k = Math.max(3, Math.round(w / 6) + 1);
    if (!e || e.h.length !== k) {
      const a = rnd(0, 9), bb = rnd(0, 9), q = rnd(0, 9);
      e = { shape: new Float32Array(k), h: new Float32Array(k), lip: new Float32Array(k), path: null };
      for (let i = 0; i < k; i++) {
        const X = i * 6;
        e.shape[i] = .62 + .2 * Math.sin(X / 47 + a) + .12 * Math.sin(X / 19 + bb) + .06 * Math.sin(X / 9 + q);
        e.lip[i] = 2.2 + 1.1 * Math.sin(X / 21 + bb) + .7 * Math.sin(X / 9.5 + a);
        e.h[i] = e.shape[i] * max * level();
      }
      known.set(el, e);
    }
    if (e.max !== max || e.w !== w || e.rad !== rad || e.x !== x || e.y !== y) e.path = null;
    e.el = el; e.x = x; e.y = y; e.w = w; e.rad = rad; e.max = max;
    return e;
  }
  // When the page moves its boxes (a price arrives, a list opens), the snow goes with them in the same frame.
  function follow() {
    let hit = false;
    for (const e of edges) {
      if (e.y < scrollY - 200 || e.y > scrollY + VH + 200) continue;
      const q = e.el.getBoundingClientRect(), y = q.top + scrollY;
      if (!e.el.isConnected || Math.abs(q.width - e.w) > 1) { soonScan(0); if (!e.el.isConnected) e.gone = true; continue; }
      if (Math.abs(y - e.y) > .4 || Math.abs(q.left - e.x) > .4) { e.y = y; e.x = q.left; e.path = null; soonScan(90); }
    }
    if (edges.some((e) => e.gone)) { edges = edges.filter((e) => !e.gone); dirty = true; }
    if (clearLive()) hit = true;
    const main = lightsAt && document.getElementById("main");
    if (main && Math.abs(main.getBoundingClientRect().top + scrollY - lightsAt) > .4) { if (wire) hit = true; lamps = []; wire = null; soonScan(0); }
    return hit;
  }
  // An order box or side panel that stays while the page scrolls: nothing over where it is now.
  function clearLive() {
    live = [];
    for (const [el, y0, order] of moving) {
      const q = el.getBoundingClientRect(), y = q.top + scrollY;
      if (q.width && (order || Math.abs(y - y0) > 1)) live.push([q.left - 4, y - 4, q.right + 4, y + q.height + 4]);
    }
    let hit = false;
    for (const q of live) for (const f of flakes) if (f.a > .03 && f.x > q[0] && f.x < q[2] && f.y > q[1] && f.y < q[3]) { f.a = 0; hit = true; }
    return hit;
  }
  function grow(e, dt) {
    const l = level(), step = e.max / 45 * dt;
    let moved = e.landed;                           // what fell since then shows once a second
    e.landed = false;
    for (let i = 0; i < e.h.length; i++) {
      const d = e.shape[i] * e.max * l - e.h[i];
      if (d > .03) { e.h[i] += Math.min(d, step); moved = true; } else if (d < -.6) { e.h[i] -= Math.min(-d, step); moved = true; }
    }
    if (moved) e.path = null;
  }
  // The outline: round ends that hug the corner of the box, a soft top, and a
  // wavy lip that hangs a little over the edge.
  function outline(e, ox, oy) {
    const cut = Math.min(e.rad * .5, 9), rad = e.rad;
    const inset = rad ? rad - Math.sqrt(rad * rad - (rad - cut) ** 2) : 0;
    const x0 = e.x + inset - 1.5, x1 = e.x + e.w - inset + 1.5, last = e.h.length - 1, gap = e.w / last;
    const drop = (x) => { const d = Math.min(x - e.x, e.x + e.w - x); return d >= rad ? 0 : Math.min(cut, rad - Math.sqrt(Math.max(0, rad * rad - (rad - Math.max(0, d)) ** 2))); };
    const at = (list, x) => { const q = clamp((x - e.x) / gap, 0, last), i = Math.min(last - 1, Math.floor(q)); return list[i] + (list[i + 1] - list[i]) * (q - i); };
    const top = (x) => { const d = Math.min(x - x0, x1 - x), h = at(e.h, x), m = Math.max(3, h * 1.1); return e.y + drop(x) - h * (d >= m ? 1 : Math.sqrt(Math.max(0, 1 - (1 - d / m) ** 2))); };
    const low = (x, more) => { const d = Math.min(x - x0, x1 - x); return e.y + drop(x) + (at(e.lip, x) + more) * Math.min(1, (at(e.h, x) + .3) / 2.5) * Math.min(1, .35 + d / 9); };
    const xs = [x0, x0 + .7, x0 + 2.2, x0 + 4.5];
    for (let x = x0 + 9; x < x1 - 8; x += 6) xs.push(x);
    xs.push(x1 - 4.5, x1 - 2.2, x1 - .7, x1);
    const p = new Path2D(), under = new Path2D(), line = new Path2D(), n = xs.length;
    const curve = (paths, y, from, to, step, start) => {
      let px = xs[from], py = y(px);
      for (const q of paths) start ? q.moveTo(ox + px, oy + py) : q.lineTo(ox + px, oy + py);
      for (let i = from + step; i !== to + step; i += step) {
        const x = xs[i], yy = y(x);
        for (const q of paths) q.quadraticCurveTo(ox + px, oy + py, ox + (px + x) / 2, oy + (py + yy) / 2);
        px = x; py = yy;
      }
      for (const q of paths) q.lineTo(ox + px, oy + py);
    };
    curve([p, under, line], top, 0, n - 1, 1, true);
    curve([p], (x) => low(x, 0), n - 1, 0, -1, false);
    curve([under], (x) => low(x, 1.8), n - 1, 0, -1, false);
    p.closePath(); under.closePath();
    e.path = p; e.under = under; e.line = line;
  }
  function paintEdge(g, e) {
    g.fillStyle = dark ? "#A9B9DC" : "#A9BDE4"; g.fill(e.under);
    g.fillStyle = dark ? "#EEF3FF" : "#E4ECFB"; g.fill(e.path);
    if (!dark) { g.strokeStyle = "#B7C8E9"; g.lineWidth = 1; g.stroke(e.line); }
  }

  // ---- lights from one end of the page to the other, under the top bar -----
  function hangLights(main, text, found) {
    lamps = []; wire = null;
    if (!PART.lights || !main || mode === "none") return;
    const at = main.getBoundingClientRect().top + scrollY, y = at + (at < 60 ? head : 0);
    lightsAt = at;                                 // also when the lights are out of sight: else the page is read again and again
    if (y < top - 1 || y > top + H - 40) return;
    const key = sw && !sw.hidden ? parseFloat(sw.style.left) + 20 : -99;
    const span = W / Math.max(2, Math.round(W / 190)), path = new Path2D();
    const below = (x0, x1) => {
      let room = 60;
      for (const q of text) if (q[3] > y && q[0] < x1 && q[2] > x0) room = Math.min(room, q[1] - y);
      for (const q of found) if (q[2] >= y - 2 && q[1] < x1 && q[1] + q[3] > x0) room = Math.min(room, q[2] - y - q[5]);
      return room;
    };
    for (let i = 0, x = 0; i * span < W - 1; i++, x += span) {
      const sag = clamp(below(x, x + span) - 13, 0, 11);
      path.moveTo(x, .5); path.quadraticCurveTo(x + span / 2, 1 + sag * 2, x + span, .5);
      const k = Math.round(span / 34);
      for (let j = 0; j < k; j++) {
        const u = (j + .5) / k, lx = x + span * u, ly = y + 1 + 4 * sag * u * (1 - u);
        if (below(lx - 5, lx + 5) < ly - y + 9 || Math.abs(lx - key) < 17) continue;
        lamps.push([lx, ly + 5, LAMPS[(i * 3 + j) & 3], (i * 7 + j * 5) % 11]);
      }
    }
    lightsAt = at; wireY = y;
    if (lamps.length < W / 34 * .55) lamps = []; else wire = path;      // no room on this page: no string at all
  }
  function paintLights(g) {
    if (!wire) return;
    g.strokeStyle = dark ? "#4A5480" : "#8E99B8"; g.lineWidth = 1.3; g.save(); g.translate(0, wireY - top); g.stroke(wire); g.restore();
    for (const [x, y, col, ph] of lamps) {
      const lit = still || ((t / 1.7 + ph) % 5) > 1.4, Y = y - top;
      g.fillStyle = dark ? "#4A5480" : "#8E99B8"; g.fillRect(x - 1.4, Y - 5, 2.8, 3);
      g.fillStyle = col === INK.cream && !dark ? "#FF8A2A" : col;
      if (lit) {
        g.globalAlpha = dark ? .12 : .16; disc(g, x, Y, 9);
        g.globalAlpha = dark ? .22 : .2; disc(g, x, Y, 6);
      }
      g.globalAlpha = lit ? 1 : .5; disc(g, x, Y, 3.1);
      if (lit) { g.fillStyle = "#FFFDF5"; g.globalAlpha = .9; disc(g, x, Y, 1.2); }
      g.globalAlpha = 1;
    }
  }
  function disc(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill(); }

  // ---- the bottom bar and Saathi's button ---------------------------------
  function scanFixed() {
    fixed = [];
    let foot = VH;
    if (mode === "full" && !blocked) {
      for (const el of document.querySelectorAll(".mobile-bottom-nav, .coach-fab")) {
        const r = el.getBoundingClientRect(), st = getComputedStyle(el);
        if (!r.width || st.display === "none" || st.visibility === "hidden" || +st.opacity < .3 || r.top > VH || r.bottom < 0 || st.position !== "fixed") continue;
        const fab = el.classList.contains("coach-fab");
        if (fab && location.pathname.startsWith("/stocks/")) continue;                                      // the order button is close there
        if (fab && (el.classList.contains("is-dragging") || el.classList.contains("is-placed"))) continue;      // moved by hand it hangs from the top
        if (!fab) foot = r.bottom;
        fixed.push(edge(el, r.left, r.top, r.width, fab ? Math.min(parseFloat(st.borderTopLeftRadius) || 0, r.width / 2) : 0, 4));                  // low: headings may stand right above the bar
      }
    }
    const y0 = Math.min(...fixed.map((e) => e.y - 14)), y1 = Math.max(...fixed.map((e) => e.y + (e.rad ? 12 : 6)));
    if (!fixed.length) { bar.style.display = "none"; return; }
    const h = Math.ceil(y1 - y0), sc = Math.min(devicePixelRatio || 1, 2);
    if (bar.width !== Math.round(W * sc) || bar.height !== Math.round(h * sc)) { bar.width = Math.round(W * sc); bar.height = Math.round(h * sc); bar.style.width = W + "px"; bar.style.height = h + "px"; }
    // Measured from the bottom, like the bar itself: it goes along when the browser's address bar slides.
    barY = y0;
    bar.style.display = ""; bar.style.bottom = Math.round((foot - y0 - h) * 100) / 100 + "px";
    drawFixed();
  }
  function drawFixed() {
    if (!fixed.length) return;
    const sc = bar.width / W, y0 = barY;
    b.setTransform(sc, 0, 0, sc, 0, 0); b.clearRect(0, 0, W, bar.height);
    for (const e of fixed) { outline(e, 0, -y0); paintEdge(b, e); e.path = null; }
  }

  // ---- flakes -------------------------------------------------------------
  function fill() {
    const want = mode !== "full" ? 0 : Math.round(clamp(W * VH / 3300, 50, 230) * quality * (wide.matches ? .5 : 1) * (step ? .5 : 1) * (1 - .3 * Math.min(1, busyText)));
    while (flakes.length < want) flakes.push(flake(rnd(-40, VH + 40)));
    flakes.length = Math.min(flakes.length, want);
  }
  function flake(y) {
    const z = Math.random() ** 1.5;                 // 0 far away, 1 close
    return { x: rnd(0, W), y: y + scrollY, z, r: .9 + z * 1.9, v: 9 + z * 19 + rnd(0, 5), p: rnd(0, 6.3), a: 0 };
  }
  function moveFlakes(dt) {
    const lo = scrollY - 40, hi = scrollY + VH + 40, wind = 5 * Math.sin(t / 19) + 3 * Math.sin(t / 7.3);
    for (const f of flakes) {
      const y0 = f.y;
      f.y += f.v * dt;
      f.x += (wind * (.4 + f.z) + Math.sin(t * .7 + f.p) * (3 + 5 * f.z)) * dt;
      if (f.x < -4) { f.x += W + 8; f.a = 0; } else if (f.x > W + 4) { f.x -= W + 8; f.a = 0; }
      if (f.y > hi) { f.y -= hi - lo; f.x = rnd(0, W); f.a = 0; } else if (f.y < lo) { f.y += hi - lo; f.a = 0; }
      else if (f.z > .35) {
        for (const e of edges) {
          if (f.x < e.x || f.x > e.x + e.w || f.y < e.y - 14 || y0 > e.y + 2) continue;
          const i = clamp(Math.round((f.x - e.x) / e.w * (e.h.length - 1)), 0, e.h.length - 1), at = e.y - e.h[i];
          if (y0 <= at + 1 && f.y > at) {
            if (e.h[i] < e.max * .95) { e.h[i] += .5; e.landed = true; }
            f.y = lo - rnd(0, 30); f.x = rnd(0, W); f.a = 0;
            break;
          }
        }
      }
      const row = Math.floor((f.y - cellsTop) / 8), cell = (newsAt > readAt && cost > 12) || cellsPath !== location.pathname || row < 0 || row >= rows || cells[row * cols + clamp(Math.floor(f.x / 8), 0, cols - 1)];
      f.a += ((cell ? 0 : 1) - f.a) * (cell ? (dt && dt < .05 ? dt * 12 : 1) : Math.min(1, dt * 3));
      for (const q of live) if (f.x > q[0] && f.x < q[2] && f.y > q[1] && f.y < q[3]) f.a = 0;
    }
  }
  const inScene = (x, y) => scene && x > scene.x && x < scene.x + scene.w && y > scene.y && y < scene.y + scene.h;
  function paintFlakes(g, y0) {
    for (const f of flakes) {
      const y = f.y - top, a = f.a * fade;
      if (a < .03 || y < y0 - 4 || y > y0 + strip + 4) continue;
      const night = dark || inScene(f.x, f.y);
      g.globalAlpha = a * (night ? .5 + .45 * f.z : .55 + .4 * f.z);
      g.fillStyle = night ? "#F4F7FF" : "#9FB3DB";
      disc(g, f.x, y, f.r);
    }
    g.globalAlpha = 1;
  }

  // ---- brushing it away -----------------------------------------------------
  let px = 0, py = 0, pt = 0;
  function brush(x, cy, now) {
    const y = cy + scrollY, dt = Math.max(8, now - pt), vx = clamp((x - px) / dt * 1000, -900, 900), vy = clamp((y - py) / dt * 1000, -900, 900);
    const fresh = now - pt > 120;
    px = x; py = y; pt = now;
    let hit = 0;
    const wipe = (e, yy) => {
      if (x < e.x - 8 || x > e.x + e.w + 8 || yy < e.y - e.max - 9 || yy > e.y + 9) return 0;
      let gone = 0;
      for (let i = 0; i < e.h.length; i++) {
        const d = Math.abs(e.x + i / (e.h.length - 1) * e.w - x);
        if (d < 26) { const keep = d < 14 ? .08 : .08 + .92 * (d - 14) / 12, was = e.h[i]; e.h[i] = Math.min(was, e.shape[i] * e.max * keep); gone += was - e.h[i]; }
      }
      if (gone > .5) e.path = null;
      return gone;
    };
    for (const e of edges) {
      const g = wipe(e, y);
      if (g > 2) { hit += g; for (let k = Math.min(7, Math.ceil(g / 5)); k--;) puff(x + rnd(-14, 14), e.y - rnd(0, e.max), fresh ? 0 : vx * .3, fresh ? 0 : vy * .2); }
    }
    let low = 0;
    for (const e of fixed) low += wipe(e, cy);
    if (low > .5) drawFixed();
    if (hit) { dirty = true; wake(); if (!s.raf) draw(); }
  }
  function puff(x, y, vx, vy, ball) {
    if ((still && !(ball && !reduced.matches)) || puffs.length > 70) return;
    puffs.push({ x, y, vx: vx + rnd(-40, 40), vy: vy - rnd(20, 90), r: rnd(1, 2.6), l: rnd(.35, .8) });
  }
  function movePuffs(dt) {
    for (const p of puffs) { p.vy += 420 * dt; p.vx *= 1 - 1.5 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.l -= dt; }
    puffs = puffs.filter((p) => p.l > 0);
  }

  // ---- drawing --------------------------------------------------------------
  // The snow that lies: painted only when it has changed.
  const stale = () => dirty || edges.some((e) => (!e.path || e.at !== top) && e.y > top - 20 && e.y < top + H + 20);
  function drawGround() {
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, 0, W, H);
    for (const e of edges) {
      if (e.y - top > H + 20 || e.y - top < -20) continue;
      if (!e.path || e.at !== top) { outline(e, 0, -top); e.at = top; }
      paintEdge(c, e);
    }
    dirty = false;
  }
  // What moves: lights, flakes, brushed snow. A strip out of sight is only emptied.
  function drawAir(i) {
    const a = air[i], g = a.g, y0 = i * strip, seen = top + y0 < scrollY + VH + 2 && top + y0 + strip > scrollY - 2;
    if (!seen && !a.full) return false;
    g.setTransform(a.sc, 0, 0, a.sc, 0, 0);
    g.clearRect(0, 0, W, strip + 1);
    a.full = seen;
    if (!seen) return false;
    g.translate(0, -y0);
    if (wire && wireY - top < y0 + strip + 30 && wireY - top > y0 - 40) paintLights(g);
    if (fade > .02) paintFlakes(g, y0);
    for (const p of puffs) {
      g.globalAlpha = Math.min(1, p.l * 3); g.fillStyle = dark || inScene(p.x, p.y) ? "#EEF3FF" : "#A9BBDD";
      disc(g, p.x, p.y - top, p.r);
    }
    g.globalAlpha = 1;
    return true;
  }
  function draw() {
    if (stale()) drawGround();
    for (let i = 0; i < air.length; i++) drawAir(i);
  }
  // One step down, kept for this visit: half the flakes, then none and no frames asked for.
  function down(far) {
    step = far ? 2 : step + 1;
    write(sessionStorage, PACE, step);
    fill();
  }
  // Does the snow slow the page down? Wide windows start without flakes: a second without, two with, a moment without again.
  // Later, and on phones from the start, its pace is looked at every few seconds; if it is slow, the snow holds its breath
  // for a moment, and if the page is then clearly faster, the snow was the reason. True: do not draw now.
  function slows(lap, now, quiet) {
    const off = trial === 1 || probe;
    if (step > 1) return false;
    if (quiet || lap > 400 || now < warm || puffs.length || (trial === 1 && now < born + 3500)) { paceT = paceN = 0; return off; }
    paceT += lap; paceN++;
    if (paceT < (trial === 1 ? 1000 : probe ? 700 : trial === 2 ? 2200 : span)) return off;
    let mean = paceT / paceN;
    const much = (k) => pace - Math.max(mean, 17) * k;      // 60 a second is as fast as it needs to be
    paceT = paceN = 0;
    if (trial === 1) { free = mean; trial = 2; return false; }
    if (trial === 2) { trial = 3; pace = mean; mean = free; probe = true; if (much(1.4) < 0) return probe; }
    else if (!probe) { pace = mean; return probe = trial === 3 || mean > 19; }
    probe = false;
    // Twice in a row a tenth slower, or once much slower: the snow steps down.
    if (much(1.4) > 0 || (much(1.1) > 0 && ++strikes > 1)) { trial = 0; down(wide.matches || much(1.4) > 0); }
    else if (much(1.1) < 0) {
      strikes = 0;
      if (trial) { trial = 0; write(sessionStorage, PACE, "ok"); } else span = Math.min(60000, span * 2);
    }
    return false;
  }
  function frame(now) {
    s.raf = 0;
    if (document.hidden || blocked || !snow) return;
    const gap = now - last, quiet = still || typing || step > 1 || now - lastInput > IDLE_MS;
    hold = slows(now - lapAt, now, quiet);
    lapAt = now;
    if (gap < (air.length > 1 ? 14 : 30)) { s.raf = requestAnimationFrame(tick); return; }        // 30 a second is enough for slow snow
    last = now;
    const dt = Math.min(gap, 80) / 1000, t0 = performance.now();
    place();
    const hit = follow();
    if (hold) {
      const seen = () => flakes.reduce((q, f) => q + (f.a > .03), 0), was = seen();
      moveFlakes(0);                                  // they hang still, but none on a text that has just come
      if (hit || stale() || seen() !== was) draw();
    }
    else {
      t += dt;
      fade = clamp(fade + (quiet ? -dt * 2 : dt), 0, 1);
      if (fade > 0) moveFlakes(dt);
      movePuffs(dt);
      if (hit || puffs.length || air.length === 1 || stale()) draw();
      else for (let k = 0; k < air.length; k++) { turn = (turn + 1) % air.length; if (drawAir(turn)) break; }
      // Our own part takes too long: a step down as well.
      if (now > warm && gap < 400 && step < 2) {
        work += performance.now() - t0;
        if (++n === 40) { if (work / n > 9) { down(); warm = now + 1500; } s.ms = work / n; n = work = 0; }
      }
    }
    if (!(quiet && fade <= 0 && !puffs.length)) s.raf = requestAnimationFrame(tick);
    else { if (step > 1) still = true; draw(); }
  }
  const tick = safe(frame);
  function wake() {
    if (s.raf || document.hidden || blocked || (still && !puffs.length)) return;
    lapAt = performance.now(); last = lapAt - 33; warm = last + 1200; n = work = paceT = paceN = 0; probe = trial === 3;
    s.raf = requestAnimationFrame(tick);
  }
  function rest() { cancelAnimationFrame(s.raf); s.raf = 0; }

  // Any open sheet, box or menu: the snow behind it stands still.
  function look() {
    let now = root.classList.contains("u2-sheet-open");
    for (const el of document.querySelectorAll('[aria-modal="true"], .modal-overlay, dialog[open], .nav-drawer.open, .nav-drawer.is-open')) {
      if (el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).pointerEvents !== "none") { now = true; break; }
    }
    if (now === blocked) return;
    blocked = now;
    if (blocked) { rest(); bar.style.display = "none"; } else { scanFixed(); wake(); }
    s.play?.check();
  }
  s.second = () => {
    if (document.hidden) return;
    look();
    if (blocked) return;
    if (location.pathname !== pathSeen) { pathSeen = location.pathname; soonScan(60); }
    if (dark !== (root.dataset.theme === "dark")) soonScan(0);
    const resting = performance.now() - lastInput > IDLE_MS;
    if (!resting && !reduced.matches) { grown = Math.min(GROW_S, grown + 1); if (grown % 10 === 0) write(sessionStorage, GROWN, grown); }
    if (mode === "full" && !resting) {
      const secs = still ? 8 : 1;                    // where nothing falls, the snow is painted again only now and then
      if (++idle % secs === 0) { for (const e of edges) grow(e, secs); for (const e of fixed) grow(e, secs); }
      // Things move when a page loads or a list opens. A cheap look, once a second.
      if (performance.now() - scanAt > 5000) soonScan(0); else if (fixed.length) scanFixed();
    }
    if (!s.raf && !still && !resting && !typing) wake();
    if ((still || !s.raf) && (follow() || stale())) draw();
  };
  s.changed = () => {
    newsAt = performance.now();                    // where reading takes long, no flakes until the changed page has been read
    if (!s.raf) soonScan(40); else soonScan(180);
    if (!s.raf && !s.peek) s.peek = requestAnimationFrame(safe(() => { s.peek = 0; if (snow === s) settle(); }));
  };

  const field = (el) => el && (el.matches?.("input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=range]), textarea, select") || el.isContentEditable);
  const active = () => { lastInput = performance.now(); if (!s.raf) wake(); };
  on(window, "scroll", () => { active(); if (moving.length && clearLive()) draw(); if (!s.raf) { place(); if (dirty) draw(); } });
  on(document, "scroll", (e) => { if (e.target !== document) soonScan(120); }, { capture: true });        // a list that scrolls inside the page
  on(window, "resize", () => { clearTimeout(s.late); s.late = setTimeout(safe(() => { if (snow === s) size(); }), 120); });
  on(document, "pointerdown", (e) => { active(); pt = 0; brush(e.clientX, e.clientY, performance.now()); setTimeout(safe(() => { if (snow === s) look(); }), 60); });
  on(document, "pointermove", (e) => { active(); if (e.pointerType === "mouse") brush(e.clientX, e.clientY, performance.now()); });
  on(document, "touchmove", (e) => { active(); const q = e.touches[0]; if (q) brush(q.clientX, q.clientY, performance.now()); });
  on(document, "click", () => setTimeout(safe(() => { if (snow === s) look(); }), 60));
  on(document, "keydown", active);
  on(document, "input", (e) => { if (field(e.target)) { typing = true; active(); } });
  on(document, "focusin", (e) => { if (field(e.target) && e.target.matches("textarea,input")) typing = matchMedia("(pointer: coarse)").matches; });
  on(document, "focusout", () => { typing = false; wake(); });
  on(document, "visibilitychange", () => { if (document.hidden) { rest(); write(sessionStorage, GROWN, grown); } else active(); });
  for (const q of [reduced, wide]) if (q.addEventListener) on(q, "change", () => {
    still = lies();
    if (q === wide) trial = PART.wideFlakes && wide.matches && step < 2 && read(sessionStorage, PACE) !== "ok" ? 1 : 0;
    if (still) { rest(); puffs = []; } else wake(); fade = 0; dirty = true; draw(); });

  // The snow moves with its box in the very frame in which the page moves.
  const settle = () => { if (!blocked && !document.hidden && (follow() || stale())) draw(); };
  // What block B may ask for.
  s.world = {
    edges: () => edges,
    free: () => pageMode() === "full" && !blocked && !typing,
    spray(x, y, k, vx, vy) { for (; k--;) puff(x + rnd(-6, 6), y + rnd(-6, 6), vx, vy, true); dirty = true; wake(); },
    // A hard hit leaves a hollow with a rim, a soft one a little heap. Never higher than the limit of this box.
    dent(e, x, hard) {
      for (let i = 0; i < e.h.length; i++) {
        const d = Math.abs(e.x + i / (e.h.length - 1) * e.w - x);
        if (d < 30) e.h[i] = clamp(hard ? (d < 11 ? e.h[i] * .3 : e.h[i] + 3 * (1 - (d - 11) / 19)) : e.h[i] + 6 * (1 - d / 30), 0, e.max);
      }
      e.path = null; dirty = true;
      wake(); if (!s.raf) draw();
    },
  };

  const ro = new ResizeObserver(safe(() => { soonScan(120); settle(); }));
  ro.observe(document.body);
  s.stop = () => { s.play?.stop(); ac.abort(); ro.disconnect(); rest(); cancelAnimationFrame(s.peek); clearTimeout(scanTimer); clearTimeout(walk); clearTimeout(s.late); host.remove(); bar.remove(); for (const a of air) a.el.width = a.el.height = 0; cv.width = cv.height = bar.width = bar.height = 0; };

  size();
  scan();
  warm = performance.now() + 2500;                 // the page is still loading: do not judge the phone yet
  wake();
  if (PART.snowman) startPlay(s);
}
function stopSnow() { if (snow) { const s = snow; snow = null; s.stop(); } }

// ==== block B: the snowman and the snowballs ====================================
// They live in the picture of the closed shops: its snow is their floor, so they never
// stand on a word or a button of the page, and they come, go and scroll with the card.
// The sign with the opening time stays free: the ground rises there a little, whatever
// lands in front of it rolls to one side. A thrown ball may leave the picture; it bursts
// on the next box that carries snow or falls out of sight. Every ball is one small element
// that takes the finger only on itself, so scrolling and buttons work as before. The clock
// runs in fixed steps while something moves and stops when all is at rest. An error here
// takes only this block off the page.
const MAN = "xmas.man.v1";             // where the three parts are, for this device
const STEP = 1 / 120, FALL = 1500, FASTEST = 1900;

const PLAY_CSS = `
:host{position:relative}
#xmas-play{position:absolute;left:1px;right:1px;top:1px;height:${SCENE_H}px;pointer-events:none;z-index:6;--a:#EEF3FF;--b:#C6D2EC;--c:#A3B6DE}
#xmas-play b{position:absolute;left:0;top:0;border-radius:50%;pointer-events:auto;touch-action:none;cursor:grab;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;transition:opacity .2s}
#xmas-play b.held{cursor:grabbing}
#xmas-play b.gone,#xmas-play.calm b{pointer-events:none}
#xmas-play b.gone{opacity:0}
#xmas-play svg{position:absolute;inset:0;margin:0;width:100%;height:100%;overflow:visible;pointer-events:none}`;

// Drawn in a circle of radius 40. The shade stays below, the rest turns with the ball.
const BALL = `<circle r="39" fill="var(--a)" stroke="var(--c)" stroke-width="2.500"/><path d="M36 9A37 37 0 0 1-30 22Q8 34 36 9Z" fill="var(--b)"/>`;
const LOOKS = {
  ball: `<path d="M-20-12q5-6 11-4M10-20q6 1 7 6M-4 10q6 4 11 0" fill="none" stroke="var(--b)" stroke-width="4" stroke-linecap="round"/>`,
  base: `<g fill="#1C2340"><circle cy="-16" r="4"/><circle cy="3" r="4"/></g>`,
  body: `<g fill="none" stroke="#7A5230" stroke-width="4.500" stroke-linecap="round"><path d="M-34-4L-66-24M-54-17l-3-13M-57-19l-13 1"/><path d="M34-4L66-20M55-15l4-12M58-16l12 3"/></g><g fill="#1C2340"><circle cy="-6" r="5"/><circle cy="14" r="5"/></g>`,
  head: `<path d="M-33 24Q0 44 33 24L36 35Q0 56-36 35Z" fill="#00B386"/><path d="M14 38l14-4 5 27-14 3z" fill="#00B386"/><g fill="#1C2340"><circle cx="-13" cy="-8" r="4.600"/><circle cx="13" cy="-8" r="4.600"/><circle cx="-14" cy="15" r="2.400"/><circle cx="-6" cy="19" r="2.400"/><circle cx="4" cy="20" r="2.400"/><circle cx="13" cy="16" r="2.400"/></g><path d="M-2-2L27 7L-1 9Z" fill="#F28A2E"/><path d="M-30-24C-26-56-6-74 14-72C30-70 38-58 40-44L27-41C26-48 23-52 19-53C24-44 28-34 30-24Z" fill="#E5484D"/><g fill="#fff" stroke="#C3CDE0" stroke-width="2"><rect x="-37" y="-32" width="74" height="16" rx="8"/><circle cx="34" cy="-39" r="9"/></g>`,
};
const PARTS = [["base", 18.5], ["body", 14], ["head", 11.5]];

function startPlay(s) {
  const guard = (fn) => (...a) => { if (!s.play) return; try { return fn(...a); } catch (e) { drop(e); } };
  const ac = new AbortController(), on = (t, type, fn, o) => t.addEventListener(type, guard(fn), { signal: ac.signal, ...o });
  const layer = document.createElement("div"), style = document.createElement("style");
  let raf = 0, all = [];
  function stop() {
    if (!s.play) return;
    s.play = null; ac.abort(); cancelAnimationFrame(raf); layer.remove(); style.remove();
  }
  function drop(e) { stop(); console.warn("[snow] snowman switched itself off:", e); }

  const U = .95, floor = SCENE_H - 2, SIGN = 45;               // half the width of the sign's words, and a little
  let W = 0, X = 0, Y = 0, end = 0, hidden = true;                                  // the picture: its width, its place in the window
  let last = 0, owed = 0, restFor = 0, lastBurst = 0, slow = 0, swallow = -99, touched = 0, front = 0, work = 0, gaps = 0, n = 0;
  const held = new Map();                // pointer id -> what it holds
  const ofEl = new WeakMap(), hers = (e) => ofEl.get(e.target.closest?.("b"));

  // ---- balls ----------------------------------------------------------------
  function make(kind, r, x, y) {
    const el = document.createElement("b");
    el.innerHTML = `<svg viewBox="-40 -40 80 80">${BALL}<g>${LOOKS[kind]}</g></svg>`;
    const o = { kind, r, x, y, px: x, py: y, vx: 0, vy: 0, rot: 0, spin: 0, up: null, on: null, th: 0, om: 0, ax: 0, hold: null, placed: false, over: false, born: 0, at: performance.now(), el, svg: el.firstChild, turn: el.firstChild.lastElementChild, slip: 0, tilt: 0, tapped: false, hops: 0 };
    ofEl.set(el, o);
    size(o);
    layer.appendChild(el);
    all.push(o);
    return o;
  }
  function size(o) {                     // the finger gets a few pixels more than the eye sees
    const pad = o.kind === "ball" ? 7 : 3, d = 2 * (o.r + pad);
    o.d = d; o.el.style.width = o.el.style.height = d + "px"; o.svg.style.inset = pad + "px"; o.svg.style.width = o.svg.style.height = 2 * o.r + "px";
  }
  const mass = (o) => o.r ** 3;
  const isBall = (o) => o.kind === "ball";
  const root0 = (o) => { while (o.on) o = o.on; return o; };
  const balls = () => all.filter(isBall);
  function remove(o) { loosen(o); if (o.up) loosen(o.up); all = all.filter((q) => q !== o); o.el.remove(); }

  // ---- one on the other: a joint that bends, wobbles and gives way ----------
  const reach = (a, o) => (a.r + o.r) * .84;
  function stick(o, a) { o.on = a; a.up = o; o.th = Math.asin(clamp((o.x - a.x) / reach(a, o), -.5, .5)) - lean(a); o.om = 0; o.placed = false; o.spin = 0; o.slip = Math.hypot(o.x - a.x, o.y - a.y) - reach(a, o); }
  function loosen(o, kick) {
    const a = o.on;
    if (!a) return;
    const R = reach(a, o);
    o.vx = a.vx + o.om * R * .8; o.vy = Math.min(0, a.vy) - (kick ? 60 : 0); o.spin = o.om;
    a.up = null; o.on = null; o.th = o.om = 0;
    if (o.up) loosen(o.up, kick);
  }
  const lean = (o) => { let t = 0; for (; o.on; o = o.on) t += o.th; return t; };
  function follow(o, dt) {               // the ones on top go where the one below goes
    for (let a = o, q = o.up; q; a = q, q = q.up) {
      const R = reach(a, q) + q.slip, t = lean(q);
      q.slip *= 1 - 16 * dt;
      q.om += (-150 * q.th - 5.5 * q.om + 34 * Math.sin(t) - .26 * a.ax / R) * dt;
      q.th += q.om * dt;
      const x = a.x + Math.sin(t) * R, y = a.y - Math.cos(t) * R;
      q.ax = a.ax * .7; q.vx = clamp((x - q.x) / dt, -FASTEST, FASTEST); q.vy = clamp((y - q.y) / dt, -FASTEST, FASTEST); q.x = x; q.y = y;
      q.rot += (turnTo(q.rot, t) - q.rot) * Math.min(1, dt * 14);
      if (Math.abs(q.th) > .62) { q.vx = clamp(q.vx, -500, 500); loosen(q, false); return; }
    }
  }
  const turnTo = (rot, want) => want + Math.round((rot - want) / 6.28319) * 6.28319;
  // Is there something under this ball that it may stand on?
  function seat(o, loose) {
    let best = null;
    for (const a of all) {
      if (a === o || a.up || a.kind === "head" || a.hold || root0(a) === root0(o) || a.r < o.r * .75 || !(a.on || a.y + a.r > floor - 3)) continue;
      const R = reach(a, o), dx = Math.abs(o.x - a.x), dy = a.y - o.y;
      if (dx < R * (loose ? .75 : .45) && dy > R * .3 && dy < R * (loose ? 1.8 : 1.25)) if (!best || a.y < best.y) best = a;
    }
    return best;
  }

  // ---- hits -----------------------------------------------------------------
  function burst(o, vx, vy) {
    if (!isBall(o) || o.dead) return;
    o.dead = true; lastBurst = performance.now();
    if (!slow) s.world.spray(o.x + X, o.y + Y + scrollY, Math.round(8 + o.r * .7), vx * .16, vy * .1);
  }
  function hit(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || .01, sum = (a.r + b.r) * (a.on || b.on || a.up || b.up ? .96 : 1);
    if (d >= sum || root0(a) === root0(b)) return;
    const nx = dx / d, ny = dy / d, vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    const fixedA = a.hold || a.on || a.up, fixedB = b.hold || b.on || b.up;
    if (vn < 0) {
      // a hand that moves slowly may bring a ball near without pushing anything
      if ((a.hold || b.hold) && vn > (isBall(a.hold ? a : b) ? -160 : -650)) return;      // a head in the hand must not knock the body over
      // laid on top by hand and slow enough: it stays there. What was knocked off falls to the floor.
      for (const [o, q] of [[b, a], [a, b]]) if (!o.hold && !o.on && o.placed && vn > -420 && seat(o) === q) { stick(o, q); o.om = clamp(o.vx / 60, -3, 3); return; }
      const ma = a.hold ? 1e9 : mass(a), mb = b.hold ? 1e9 : mass(b), j = -1.15 * vn / (1 / ma + 1 / mb);
      push(a, -j / ma * nx, -j / ma * ny); push(b, j / mb * nx, j / mb * ny);
      if (vn < -300) { if (!a.hold && (!isBall(b) || a.r <= b.r)) burst(a, a.vx - b.vx, a.vy); if (!b.hold && !a.dead) burst(b, b.vx, b.vy); }
      // friction where they touch: snow does not slide
      if (!fixedA && !fixedB) { const t = ((b.vx - a.vx) * -ny + (b.vy - a.vy) * nx) * .12; a.vx += t * -ny; a.vy += t * nx; b.vx -= t * -ny; b.vy -= t * nx; }
    }
    if (a.hold || b.hold) return;
    const gap = sum - d - .3;
    if (gap > 0) {
      const wa = a.on ? 0 : 1 / mass(root0(a)), wb = b.on ? 0 : 1 / mass(root0(b)), t = wa + wb || 1;
      a.x -= nx * gap * wa / t * .5; a.y -= ny * gap * wa / t * .5; b.x += nx * gap * wb / t * .5; b.y += ny * gap * wb / t * .5;
    }
  }
  function push(o, dvx, dvy) {
    if (o.hold) return;
    if (!o.on) { o.vx += dvx; o.vy += o.up ? Math.min(0, dvy) * .3 : dvy; if (o.up) o.ax += dvx * 9; return; }
    const R = reach(o.on, o), v = Math.hypot(dvx, dvy);
    o.om += dvx / R * .5;
    if (v > 150) { const vx = dvx, vy = Math.min(dvy, -v * .25); loosen(o, true); o.vx += vx; o.vy += vy; o.spin = vx / o.r * .6; } else { const b = root0(o); b.vx += dvx * mass(o) / mass(b) * .4; }
  }

  // ---- one step of the clock --------------------------------------------------
  function step(dt) {
    for (const o of all) {
      if (o.on) continue;
      const vx0 = o.vx;
      if (o.hold) {
        // The hand pulls with a stiff, damped spring: the ball has weight but does not trail behind.
        const h = o.hold, quick = isBall(o) && !slow, k = quick ? 4000 : 1800, c = quick ? 120 : slow ? 66 : 80;
        o.vx += ((h.x - o.x) * k - o.vx * c) * dt; o.vy += ((h.y - o.y) * k - o.vy * c) * dt;
        o.x = room(o, o.x + o.vx * dt); o.y = o.y + o.vy * dt;
        const y = floor - o.r + 1;
        if (o.y >= y) {
          o.y = y; if (o.vy > 0) o.vy = 0;
          o.rot += o.vx / o.r * dt;
          // rolled through the snow it picks some up
          if (isBall(o) && o.r < 15 * U && o.x > 0 && o.x < W) { o.r = Math.min(15 * U, o.r + Math.abs(o.vx) * dt * .012); o.grew = true; }
        } else o.rot += (turnTo(o.rot, 0) - o.rot) * Math.min(1, dt * 10);
      } else {
        o.vy += FALL * dt;
        o.vx *= 1 - .12 * dt; o.px = o.x; o.py = o.y;
        const v = Math.hypot(o.vx, o.vy);
        const most = slow ? 1150 : FASTEST;
        if (v > most) { o.vx *= most / v; o.vy *= most / v; }
        o.x += o.vx * dt; o.y += o.vy * dt;
        // The picture's sides hold the snowman always, a ball while it is inside; outside, the window's sides do.
        const inside = !isBall(o) || (o.px > 0 && o.px < W && o.y > 0), x0 = inside ? o.r : o.r - X, x1 = inside ? W - o.r : root.clientWidth - X - o.r - 8;
        if (o.x < x0 || o.x > x1) {
          const sp = Math.abs(o.vx);
          o.x = clamp(o.x, x0, x1); o.vx *= -.42; o.spin *= .5;
          if (sp > 720) burst(o, -o.vx, o.vy);
        }
        if (o.y < -900) { o.y = -900; o.vy = 0; }
        if (isBall(o) && !o.over && o.vy > 0) land(o);
        if (isBall(o) && o.y + Y > end) o.dead = true;                    // out of sight
        const y = floor - o.r + 1;
        if (o.y >= y && (!isBall(o) || (o.x > 0 && o.x < W && o.py <= y + 3))) {
          const sp = o.vy;
          o.y = y;
          if (sp > 640 && isBall(o)) { burst(o, o.vx, -sp); }
          else if (sp > 330) { if (!slow && sp > 420) s.world.spray(o.x + X, floor - 3 + Y + scrollY, 5, o.vx * .1, -40); }
          if (o.up && sp > 90) { if (sp > 760) loosen(o.up, true); else o.up.om += (o.x > W / 2 ? 1 : -1) * sp / 260; }
          o.vy = sp > 70 ? -sp * (isBall(o) ? .3 : .2) : 0;
          o.over = false; if (sp < 200) o.placed = false;
          const still = o.up ? 1500 : isBall(o) ? 150 : 210, was = o.vx;
          o.vx -= clamp(o.vx, -still * dt, still * dt);
          if (o.up) o.rot += (turnTo(o.rot, 0) - o.rot) * Math.min(1, dt * 14);
          else {
            o.spin = o.vx / o.r; o.tilt = 0;
            if (!isBall(o) && Math.abs(o.vx) < 70) {          // lying still, a part turns its face up again, like a weighted toy
              const up = turnTo(o.rot, 0); o.tilt = clamp(o.rot, up - .6, up + .6) - o.rot; o.rot += o.tilt * Math.min(1, dt * 7);
            }
          }
          const c = o.x - W / 2;
          if (Math.abs(c) < SIGN + o.r) { const v = o.up ? 60 : 170; o.vx = clamp(was + (c < 0 ? -1 : 1) * v * 4 * dt, -v, v); }      // off the rise under the sign
          else if (Math.abs(was) < 3) o.vx = 0;
        }
        if (!o.up) o.rot += o.spin * dt;
      }
      o.ax = o.ax * .5 + (o.vx - vx0) / dt * .5;
      if (o.up) follow(o, dt);
    }
    for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) if (!all[i].dead && !all[k].dead) hit(all[i], all[k]);
    if (all.some((o) => o.dead)) for (const o of all.filter((q) => q.dead)) remove(o);
  }
  // Cards catch a ball that comes down on them. It never stays there whole: fast it
  // bursts, slow it hops once and turns into a little heap. So nothing ever covers a card.
  function land(o) {
    const y1 = o.y + o.r * .6, y0 = o.py + o.r * .6;
    for (const e of s.world.edges()) {
      const y = e.y - scrollY - Y, x = e.x - X;
      if (e.el === card || y + Y < 60 || y0 > y || y1 < y || o.x < x + 2 || o.x > x + e.w - 2) continue;
      const sp = o.vy;
      if (sp > 300 || o.hops) { burst(o, o.vx, -sp * .6); s.world.dent(e, o.x + X, sp > 300); } else { o.hops = 1; o.y = y - o.r * .6 - .1; o.vy = -Math.max(90, sp * .45); o.vx *= .6; }
      return;
    }
  }

  // ---- the hand -------------------------------------------------------------
  function grab(o, e) {
    if (o.hold || o.dead || hidden || still() || (e.pointerType === "mouse" && e.button !== 0)) return;
    const r = root0(o);
    if (o.on) { const up = o.up; o.on.up = null; o.on = null; o.th = o.om = 0; o.up = up; }
    if (r !== o && !r.up) r.ax = 0;
    take(o, e.pointerId, e.clientX, e.clientY, o.el);
    try { o.el.setPointerCapture(e.pointerId); } catch {}
  }
  function take(o, id, x, y, el) {
    if (held.has(id)) letGo({ pointerId: id }, true);        // its end got lost
    o.hold = { x: o.x, y: o.y, dx: o.x + X - x, dy: o.y + Y - y, sx: x, sy: y, moved: false, trail: [[performance.now(), x, y]], el };
    o.vx = o.vy = o.spin = 0; o.hops = 0; o.placed = false; o.over = false; o.at = performance.now();
    touched = performance.now(); held.set(id, o); o.el.classList.add("held");
    for (let q = o; q; q = q.up) q.el.style.zIndex = ++front;             // the one in the hand is in front
    go();
  }
  const room = (o, x) => isBall(o) ? clamp(x, o.r - X, root.clientWidth - X - o.r - 8) : clamp(x, o.r, W - o.r);
  function drag(e) {
    const o = held.get(e.pointerId);
    if (!o) return;
    if (e.pointerType === "mouse" && !e.buttons) return letGo(e, true);
    const h = o.hold, now = performance.now();
    touched = now;
    if (!h.moved && Math.hypot(e.clientX - h.sx, e.clientY - h.sy) > 5) h.moved = true;
    if (!h.moved) return;
    h.x = room(o, e.clientX - X + h.dx); h.y = Math.min(e.clientY - Y + h.dy, floor - o.r + 1);
    h.trail.push([now, e.clientX, e.clientY]);
    while (h.trail.length > 2 && now - h.trail[0][0] > 90) h.trail.shift();
    go();
  }
  function letGo(e, lost) {
    const o = held.get(e.pointerId);
    if (!o) return;
    held.delete(e.pointerId);
    const h = o.hold, now = performance.now(), a = h.trail[0], z = h.trail[h.trail.length - 1], t = clamp(z[0] - a[0], 16, 90);
    o.hold = null; o.el.classList.remove("held"); o.at = now;
    // The throw is the finger's own speed over its last tenth of a second. A finger that stopped first just lets go.
    const live = h.moved && !lost && now - z[0] < 70 && h.trail.length > 1;
    o.vx = live ? clamp((z[1] - a[1]) / t * 1000, -FASTEST, FASTEST) : 0;
    o.vy = live ? clamp((z[2] - a[2]) / t * 1000, -FASTEST, FASTEST) : 0;
    o.placed = Math.hypot(o.vx, o.vy) < 420;
    if (h.moved && o.placed) { const q = seat(o, true); if (q) { stick(o, q); o.om = clamp((o.vx || rnd(-1, 1) * 30) / 45, -3, 3); } }
    o.tapped = !h.moved && !lost;
    if (h.scoop) { if (h.moved) swallow = now; else o.over = true; }
    if (o.tapped) { const q = seat(o, true); if (q) stick(o, q); }
    go();
  }
  // A tap is for the page: it goes to whatever is under the ball. If that is nothing to press, the snowman wobbles.
  function tapThrough(o, e) {
    if (!o.tapped) return;
    o.tapped = false;
    layer.classList.add("calm");                          // for a moment nothing here takes the pointer
    let el = document.elementFromPoint(e.clientX, e.clientY);
    for (let q; el?.shadowRoot && (q = el.shadowRoot.elementFromPoint(e.clientX, e.clientY)) && q !== el;) el = q;
    layer.classList.toggle("calm", still());
    if (el && el !== document.body && el !== root) {
      if (el.matches("input,textarea,select")) el.focus();
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, view: window, clientX: e.clientX, clientY: e.clientY, detail: 1 }));
      if (el.closest(PRESS)) return;
    }
    for (let q = root0(o).up; q; q = q.up) q.om += 2.4;
    if (!o.on && !o.up) { o.vy = -170; o.vx = rnd(-30, 30); }
    go();
  }
  const PRESS = "a,button,input,select,textarea,label,summary,[role=button],[role=tab],[tabindex='0'],[onclick]";
  // Snow can be picked up: with the mouse straight from a pile, with a finger by a tap on it (a finger that moves is scrolling).
  function snowAt(x, y) {
    if (x > X && x < X + W && y > Y + floor - 14 && y < Y + SCENE_H) return true;
    y += scrollY;
    return s.world.edges().find((e) => e.el !== card && x > e.x && x < e.x + e.w && y > e.y - e.max - 5 && y < e.y + 5);
  }
  function scoop(e, x, y) {
    if (hidden || still() || !e.target?.closest || e.target.closest(PRESS) || e.composedPath()[0].localName === "button") return null;
    place();
    const pile = snowAt(x, y);
    if (!pile) return null;
    const cap = slow ? 3 : 8, now = balls().filter((o) => !o.hold);
    if (now.length >= cap) remove(now.sort((a, b) => a.at - b.at)[0]);
    if (pile !== true) s.world.dent(pile, x, true);
    return make("ball", 10 * U, x - X, Math.min(y - Y, floor - 10 * U));
  }

  // ---- when and where it shows --------------------------------------------------
  const still = () => reduced.matches || slow > 2;
  function place() {
    const q = card.shadowRoot.querySelector(".scene").getBoundingClientRect();
    X = q.left; Y = q.top; end = Math.min(innerHeight + 80, s.host.offsetHeight - scrollY - 20);
    if (!q.width || Math.abs(q.width - W) < .5) return;
    const k = W ? q.width / W : 1;
    W = q.width;
    for (const o of all) if (!o.on) o.x = isBall(o) ? o.x * k : clamp(o.x * k, o.r, W - o.r);
    if (all.length) go();
  }
  function check() {
    const off = !card?.isConnected || !s.world.free();
    if (!off && layer.parentNode !== card.shadowRoot) card.shadowRoot.append(style, layer);
    if (off !== hidden) {
      hidden = off;
      layer.style.display = off ? "none" : "";
      if (off) { for (const [id] of held) letGo({ pointerId: id }, true); cancelAnimationFrame(raf); raf = 0; }
    }
    if (off) return;
    place();
    if (!all.length && W) { build(); paint(); if (!reduced.matches) for (let i = 0; i < 2; i++) { lastBurst = -1e9; supply(); } }
    layer.classList.toggle("calm", still());
    if (!quiet()) go();
  }

  // ---- drawing and the clock ------------------------------------------------------
  function paint() {
    for (const o of all) {
      if (o.grew) { o.grew = false; size(o); }
      const grow = o.born ? Math.min(1, (performance.now() - o.born) / 350) : 1;
      o.el.style.transform = `translate(${(o.x - o.d / 2).toFixed(2)}px,${(o.y - o.d / 2).toFixed(2)}px)${grow < 1 ? ` scale(${grow.toFixed(3)})` : ""}`;
      if (grow >= 1) o.born = 0;
      o.turn.style.transform = `rotate(${o.rot.toFixed(3)}rad)`;
    }
  }
  const quiet = () => !held.size && all.every((o) => !o.born && (o.on ? Math.abs(o.om) < .03 && Math.abs(o.th) < .006 : Math.abs(o.vx) < 4 && Math.abs(o.vy) < 14 && (o.up || Math.abs(o.tilt) < .02) && o.y > floor - o.r - 40 * U));
  const run = guard((now) => {
    raf = 0;
    if (hidden || document.hidden) return;
    const gap = now - last, t0 = performance.now();
    last = now;
    if (!card?.isConnected) return check();
    place();
    const dt = slow ? 2 * STEP : STEP;                       // a slow PC or phone gets half the steps
    owed = Math.min(owed + Math.min(gap, 70) / 1000, 9 * STEP);
    for (; owed >= dt; owed -= dt) step(dt);
    paint();
    if (gap < 400) {
      work += performance.now() - t0; gaps += gap;
      if (++n === 40) { if (work / n > 9 || (gaps / n > 58 && !slow)) { slow++; layer.classList.toggle("calm", still()); if (slow > 2) stand(); } n = work = gaps = 0; }
    }
    if (quiet() || (!held.size && now - touched > 10000 && all.every((o) => o.on || o.y > floor - 60 * U))) restFor++; else restFor = 0;     // nothing rolls about for ever
    if (restFor < 14) raf = requestAnimationFrame(run); else { for (const o of all) { o.vx = o.vy = o.spin = o.om = o.ax = 0; } keep(); }
  });
  function go() {
    restFor = 0;
    if (raf || hidden || document.hidden) return;
    last = performance.now() - 16; owed = 0;
    raf = requestAnimationFrame(run);
  }

  // ---- the snowman: put up, kept, found again ----------------------------------------
  function keep() {
    const p = all.filter((o) => !isBall(o)).sort((a, b) => b.r - a.r);
    write(localStorage, MAN, p.map((o) => [+(o.x / W).toFixed(4), o.on ? p.indexOf(o.on) : -1]));
  }
  function build() {
    const had = read(localStorage, MAN), fine = Array.isArray(had) && had.length === 3 && had.every((q) => Array.isArray(q) && q[0] >= 0 && q[0] <= 1 && Number.isInteger(q[1]) && q[1] < 3);
    const p = PARTS.map(([kind, r], i) => make(kind, r * U, fine && !reduced.matches ? had[i][0] * W : 34 * U, floor - r * U + 1));
    p.forEach((o, i) => { const a = fine && !reduced.matches ? p[had[i][1]] : p[i - 1]; if (a && a !== o && !a.up && a.r > o.r) { o.x = a.x; stick(o, a); } });
    for (let i = 0; i < 90; i++) step(STEP);                // everything finds its place before it is seen
    for (const o of p) { o.vx = o.vy = o.om = o.spin = 0; if (o.on) o.th = 0; }
  }
  function stand() { for (const o of balls()) remove(o); for (const o of [...all]) remove(o); build(); for (let i = 0; i < 90; i++) step(STEP); paint(); }
  function supply() {                                      // a few snowballs lie ready beside the snowman
    const want = W < 700 ? 2 : 3, have = balls().filter((o) => o.x > 0 && o.x < W);
    if (!all.length || still() || held.size) return;
    const now = performance.now();
    if (have.length > want) for (const o of have) if (now - o.at > 60000 && !o.on && !o.up && balls().length > want) remove(o);
    if (have.length >= want || now - lastBurst < 1500) return;
    const b0 = all.find((o) => o.kind === "base"), r = 10 * U, from = b0 ? b0.x : 34 * U;
    for (let k = 0; k < 12; k++) {
      const x = from + (from > W * .6 ? -1 : 1) * (44 + k * 25) * U;
      if (x < r + 2 || x > W - r - 2 || Math.abs(x - W / 2) < SIGN + r + 1 || all.some((o) => Math.abs(o.x - x) < o.r + r + 2 && o.y > floor - 90 * U)) continue;
      const o = make("ball", r, x, floor - r + 1); o.rot = rnd(0, 6); o.born = now; go();
      return;
    }
  }

  s.play = { stop, check: guard(check), second: guard(() => { check(); if (!hidden && !document.hidden) supply(); }) };
  guard(() => {
    style.textContent = PLAY_CSS;
    layer.id = "xmas-play"; layer.setAttribute("aria-hidden", "true");
    check();
    on(layer, "pointerdown", (e) => { const o = hers(e); if (o) grab(o, e); });
    on(layer, "click", (e) => { const o = hers(e); e.stopPropagation(); if (o && e.isTrusted) tapThrough(o, e); });
    on(layer, "contextmenu", (e) => e.preventDefault());
    on(window, "pointermove", drag, { passive: true });
    on(window, "pointerup", (e) => letGo(e));
    on(window, "pointercancel", (e) => letGo(e, true));
    on(layer, "lostpointercapture", (e) => letGo(e, true));
    on(window, "blur", () => { for (const [id] of held) letGo({ pointerId: id }, true); });
    on(document, "selectstart", (e) => { if (held.size) e.preventDefault(); });
    on(document, "dragstart", (e) => { if (held.size) e.preventDefault(); });
    on(document, "pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0 || held.size || e.composedPath().includes(layer)) return;
      const o = scoop(e, e.clientX, e.clientY);
      if (o) { take(o, e.pointerId, e.clientX, e.clientY); o.hold.scoop = true; }
    });
    on(document, "click", (e) => {
      if (performance.now() - swallow < 60 && e.isTrusted) { swallow = 0; e.stopPropagation(); e.preventDefault(); return; }   // the end of a drag is no click
      if (!e.isTrusted || e.composedPath().includes(layer) || matchMedia("(pointer: fine)").matches) return;
      const o = scoop(e, e.clientX, e.clientY);
      if (o) { o.y -= 6; o.over = true; o.vy = -230; o.vx = rnd(-40, 40); go(); }
    }, { capture: true });
    on(document, "focusin", () => setTimeout(guard(check), 30));
    on(document, "focusout", () => setTimeout(guard(check), 60));
    on(document, "visibilitychange", () => { if (document.hidden) { for (const [id] of held) letGo({ pointerId: id }, true); cancelAnimationFrame(raf); raf = 0; } else go(); });
    if (reduced.addEventListener) on(reduced, "change", () => { for (const o of balls()) remove(o); if (reduced.matches) stand(); check(); });
  })();
}

// ---- putting it on and taking it off ------------------------------------------
const styles = [];
function addStyle(css) { const el = document.createElement("style"); el.textContent = css; document.head.appendChild(el); styles.push(el); }

function start() {
  if (theme || dead) return;
  theme = new AbortController();
  addStyle((PART.hat ? PAGE_CSS : "") + LAYER_CSS);
  placeCard();
  let later = 0;
  const recheck = () => { if (!later) later = setTimeout(safe(() => { later = 0; if (theme) placeSwitch(); }), 700); };
  addEventListener("scroll", safe(() => { if (sw && scrollY > 40) sw.hidden = true; else if (sw?.hidden) recheck(); }), { passive: true, signal: theme.signal });
  const watch = new MutationObserver(safe(() => { placeCard(); snow?.changed(); stir = performance.now(); if (sw && !sw.hidden) placeSwitch(); else recheck(); }));
  watch.observe(document.getElementById("main") || document.body, { childList: true, subtree: true });
  theme.signal.addEventListener("abort", () => watch.disconnect());
  buildSwitch();
  let at = "";
  every(1000, () => {
    if (!inTime()) { stopAll(); return; }
    if (at !== location.pathname) { at = location.pathname; placeCard(); }
    wordCard(); placeSwitch();
    snow?.second();
    snow?.play?.second();
  });
  addEventListener("ss:navigate", safe(() => setTimeout(safe(() => { placeCard(); stir = performance.now(); if (sw) sw.hidden = true; snow?.changed(); }), 0)), { signal: theme.signal });
  addEventListener("storage", safe((e) => {          // switched in another tab
    if (e.key !== KEY) return;
    saved = read(localStorage, KEY) || {};
    wordCard(); wordSwitch();
    if (saved.off) stopSnow(); else startSnow();
  }), { signal: theme.signal });
  // A phone's counter stands still while it sleeps: after a pause ask the server for the time again.
  let away = 0;
  document.addEventListener("visibilitychange", safe(() => { if (document.hidden) away = Date.now(); else if (Date.now() - away > 60000) syncServerTime(); }), { signal: theme.signal });
  if (!PART.snow) return;
  // The moving part waits until the page is there and the browser has a free moment.
  const go = safe(() => { if (theme) { startSnow(); placeSwitch(); } });
  const soon = () => ("requestIdleCallback" in window ? requestIdleCallback(go, { timeout: 2500 }) : setTimeout(go, 600));
  if (document.readyState === "complete") soon(); else addEventListener("load", soon, { once: true, signal: theme.signal });
}
function stopAll() {
  stopSnow();
  for (const id of timers) clearInterval(id);
  timers.clear();
  theme?.abort(); theme = null;
  card?.remove(); card = null;
  sw?.remove(); sw = null;
  styles.splice(0).forEach((el) => el.remove());
}

safe(() => {
  if (inTime()) return start();
  // The device clock may be wrong until the server's time arrives: look again for a while.
  let left = 12;
  const id = every(2500, () => {
    if (inTime()) { clearInterval(id); timers.delete(id); start(); } else if (--left <= 0) { clearInterval(id); timers.delete(id); }
  });
})();
