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
const PART = { card: true, hat: true, lights: true, snow: true };

const FROM = Date.parse("2026-12-25T00:00:00+05:30");
const UNTIL = Date.parse("2026-12-28T09:00:00+05:30");
const KEY = "xmas.snow.v1";            // { off }: a choice for this device, nothing about a person
const GROWN = "xmas.snow.grown";       // seconds of snowfall in this tab
const GROW_S = 240;                    // the pile is full after this many seconds
const IDLE_MS = 120000;                // nobody touched anything: stop
const MAX_PIXELS = 3e6;

const root = document.documentElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
// Wide windows get a still picture: on a PC without a graphics card falling flakes cost 40 % of the page's speed.
const wide = matchMedia("(min-width: 901px)");
const noMotion = () => reduced.matches || wide.matches;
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
/* A PC redraws the whole page for every step of the moving holiday line (60 frames a second became 27 at 1920). While the theme is on it stands still there; a long text wraps. */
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
  const best = quality;
  let barY = 0, calm = 0, again = 3;                        // a busy moment passes: up to three times the flakes come back
  let still = noMotion(), blocked = false, typing = false, fade = 0;
  let last = 0, lastInput = performance.now(), t = 0, dirty = true, scanAt = 0, warm = 0;
  let work = 0, gaps = 0, n = 0, pathSeen = "";
  const known = new WeakMap();                    // element -> its snow, so a redraw keeps it

  const level = () => (still && noMotion() ? .75 : .28 + .72 * Math.min(1, grown / GROW_S));

  function size() {
    W = root.clientWidth; VH = innerHeight;
    docH = Math.max(VH, Math.ceil(document.body.getBoundingClientRect().bottom + scrollY));
    H = Math.min(docH, Math.round(VH * 1.4));
    host.style.height = docH + "px";
    scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (W * H)));
    const pw = Math.round(W * scale), ph = Math.round(H * scale);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; cv.style.width = W + "px"; cv.style.height = H + "px"; }
    dark = root.dataset.theme === "dark";
    place(true);
    draw();                                       // a new size empties the canvas: fill it in the same moment
  }
  function place(force) {
    const want = clamp(Math.round(scrollY - (H - VH) / 2), 0, Math.max(0, docH - H));
    const seen = scrollY >= top - .5 && scrollY + VH <= top + H + .5;
    if (!force && (seen || want === top)) return;
    top = want;
    cv.style.transform = `translateY(${top}px)`;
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
    for (const e of edges) {
      if (e.y < scrollY - 200 || e.y > scrollY + VH + 200) continue;
      const q = e.el.getBoundingClientRect(), y = q.top + scrollY;
      if (!e.el.isConnected || Math.abs(q.width - e.w) > 1) { soonScan(0); if (!e.el.isConnected) e.gone = true; continue; }
      if (Math.abs(y - e.y) > .4 || Math.abs(q.left - e.x) > .4) { e.y = y; e.x = q.left; e.path = null; soonScan(90); }
    }
    if (edges.some((e) => e.gone)) edges = edges.filter((e) => !e.gone);
    clearLive();
    const main = lightsAt && document.getElementById("main");
    if (main && Math.abs(main.getBoundingClientRect().top + scrollY - lightsAt) > .4) { lamps = []; wire = null; soonScan(0); }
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
    let moved = false;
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
        if (fab && (el.classList.contains("is-dragging") || el.classList.contains("is-placed"))) continue;      // moved by hand it hangs from the top
        if (!fab) foot = r.bottom;
        fixed.push(edge(el, r.left, r.top, r.width, fab ? Math.min(parseFloat(st.borderTopLeftRadius) || 0, r.width / 2) : 0, fab ? 4 : 9));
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
    const want = mode !== "full" ? 0 : Math.round(clamp(W * VH / 3300, 50, 230) * quality * (1 - .3 * Math.min(1, busyText)));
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
      if (f.x < -4) f.x += W + 8; else if (f.x > W + 4) f.x -= W + 8;
      if (f.y > hi) { f.y -= hi - lo; f.x = rnd(0, W); f.a = 0; } else if (f.y < lo) f.y += hi - lo;
      else if (f.z > .35) {
        for (const e of edges) {
          if (f.x < e.x || f.x > e.x + e.w || f.y < e.y - 14 || y0 > e.y + 2) continue;
          const i = clamp(Math.round((f.x - e.x) / e.w * (e.h.length - 1)), 0, e.h.length - 1), at = e.y - e.h[i];
          if (y0 <= at + 1 && f.y > at) {
            if (e.h[i] < e.max * .95) { e.h[i] += .5; e.path = null; }
            f.y = lo - rnd(0, 30); f.x = rnd(0, W); f.a = 0;
            break;
          }
        }
      }
      const row = Math.floor((f.y - cellsTop) / 8), cell = (newsAt > readAt && cost > 12) || cellsPath !== location.pathname || row < 0 || row >= rows || cells[row * cols + clamp(Math.floor(f.x / 8), 0, cols - 1)];
      f.a += ((cell ? 0 : 1) - f.a) * Math.min(1, dt * (cell ? 12 : 3));
      for (const q of live) if (f.x > q[0] && f.x < q[2] && f.y > q[1] && f.y < q[3]) f.a = 0;
    }
  }
  const inScene = (x, y) => scene && x > scene.x && x < scene.x + scene.w && y > scene.y && y < scene.y + scene.h;
  function paintFlakes(g) {
    for (const f of flakes) {
      const y = f.y - top, a = f.a * fade;
      if (a < .03 || y < -4 || y > H + 4) continue;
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
    if (hit) { dirty = true; wake(); }
  }
  function puff(x, y, vx, vy) {
    if (still || puffs.length > 70) return;
    puffs.push({ x, y, vx: vx + rnd(-40, 40), vy: vy - rnd(20, 90), r: rnd(1, 2.6), l: rnd(.35, .8) });
  }
  function movePuffs(dt) {
    for (const p of puffs) { p.vy += 420 * dt; p.vx *= 1 - 1.5 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.l -= dt; }
    puffs = puffs.filter((p) => p.l > 0);
  }

  // ---- drawing --------------------------------------------------------------
  function draw() {
    const all = dirty, v0 = all ? 0 : Math.max(0, scrollY - top - 2), v1 = all ? H : Math.min(H, scrollY - top + VH + 2);
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, v0, W, v1 - v0);
    if (!all) { c.save(); c.beginPath(); c.rect(0, v0, W, v1 - v0); c.clip(); }
    for (const e of edges) {
      if (e.y - top > v1 + 20 || e.y - top < v0 - 20) continue;
      if (!e.path || e.at !== top) { outline(e, 0, -top); e.at = top; }
      paintEdge(c, e);
    }
    paintLights(c);
    if (fade > .02) paintFlakes(c);
    if (puffs.length) for (const p of puffs) {
      c.globalAlpha = Math.min(1, p.l * 3); c.fillStyle = dark || inScene(p.x, p.y) ? "#EEF3FF" : "#A9BBDD";
      disc(c, p.x, p.y - top, p.r);
    }
    c.globalAlpha = 1;
    if (!all) c.restore();
    dirty = false;
  }
  function frame(now) {
    s.raf = 0;
    if (document.hidden || blocked || !snow) return;
    const gap = now - last;
    if (gap < 30) { s.raf = requestAnimationFrame(tick); return; }        // 30 a second is enough for slow snow
    last = now;
    const dt = Math.min(gap, 80) / 1000, t0 = performance.now();
    t += dt;
    place(); follow();
    const quiet = still || typing || now - lastInput > IDLE_MS;
    fade = clamp(fade + (quiet ? -dt * 2 : dt), 0, 1);
    if (fade > 0) moveFlakes(dt);
    movePuffs(dt);
    draw();
    // Too slow for this phone: fewer flakes, then none.
    if (now > warm && gap < 400) {
      work += performance.now() - t0; gaps += gap; n++;
      if (n === 40) {
        if (work / n > 9 || gaps / n > 58) {
          quality /= 2;
          if (quality < .2) { still = true; }
          fill(); warm = now + 1500; calm = 0;
        } else if (quality < best && work / n < 4 && gaps / n < 48 && ++calm === 6 && again-- > 0) { quality = Math.min(best, quality * 2); calm = 0; fill(); }
        s.ms = work / n; s.gap = gaps / n; n = work = gaps = 0;
      }
    }
    if (!(quiet && fade <= 0 && !puffs.length)) s.raf = requestAnimationFrame(tick);
    else draw();
  }
  const tick = safe(frame);
  function wake() {
    if (s.raf || document.hidden || blocked || (still && !puffs.length)) return;
    last = performance.now() - 33; warm = last + 1200; n = work = gaps = 0;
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
  }
  s.second = () => {
    if (document.hidden) return;
    look();
    if (blocked) return;
    if (location.pathname !== pathSeen) { pathSeen = location.pathname; soonScan(60); }
    if (dark !== (root.dataset.theme === "dark")) soonScan(0);
    const resting = performance.now() - lastInput > IDLE_MS;
    if (!resting && !still) { grown = Math.min(GROW_S, grown + 1); if (grown % 10 === 0) write(sessionStorage, GROWN, grown); }
    if (mode === "full" && !resting) {
      for (const e of edges) grow(e, 1);
      for (const e of fixed) grow(e, 1);
      // Things move when a page loads or a list opens. A cheap look, once a second.
      if (performance.now() - scanAt > 5000) soonScan(0); else if (fixed.length) scanFixed();
    }
    if (!s.raf && !still && !resting && !typing) wake();
    if (still || !s.raf) { follow(); draw(); }
  };
  s.changed = () => {
    newsAt = performance.now();                    // where reading takes long, no flakes until the changed page has been read
    if (!s.raf) soonScan(40); else soonScan(180); };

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
  for (const q of [reduced, wide]) if (q.addEventListener) on(q, "change", () => { still = noMotion(); if (still) { rest(); puffs = []; } else wake(); fade = 0; dirty = true; draw(); });

  const ro = new ResizeObserver(safe(() => soonScan(120)));
  ro.observe(document.body);
  s.stop = () => { ac.abort(); ro.disconnect(); rest(); clearTimeout(scanTimer); clearTimeout(walk); clearTimeout(s.late); host.remove(); bar.remove(); cv.width = cv.height = bar.width = bar.height = 0; };

  size();
  scan();
  warm = performance.now() + 2500;                 // the page is still loading: do not judge the phone yet
  wake();
}
function stopSnow() { if (snow) { const s = snow; snow = null; s.stop(); } }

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
