// =============================================================================
// VALUE CHART: the line of the student's own total (new look). Used on Home
// and in "Value over time" (pages/portfolio/valueSheet.js).
//
//   const c = mountValueChart(host, { pts, span, start, label, stamp, format, onScrub, zoom, onZoom })
//   c.set({ pts, ... , still: true })   the line glides to the new points
//   c.unzoom()   c.destroy()
//
//   pts      [{ t, v }] oldest first
//   span     { fromMs, toMs } for a chart by the clock (1D), else null
//   start    the value the dashed line and the colour compare with
//   onScrub  (point or null): what the finger is on
//
// The host carries data-keep in the page's HTML, so the 15 s redraw of the page
// never touches it (components/morph.js). Colours come from css/ui.css.
// =============================================================================
import { placePoints, valueBand } from "../data/valueLine.js";

const easeOut = (k) => 1 - Math.pow(1 - k, 3);
const calm = () => document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches;

export function mountValueChart(host, first) {
  let o = { label: "Your total", format: String, stamp: String, tip: true, ...first };
  let W = 0, H = 0, X = [], G = null, at = null, raf = 0, held = false, view = { a: 0, b: 1 };
  host.classList.add("vc");
  host.tabIndex = 0;
  host.setAttribute("role", "img");
  host.innerHTML = `<canvas></canvas><canvas></canvas><div class="vc-tip u-num" aria-hidden="true"></div><span class="vc-note">Paper trading, virtual money</span>`;
  const [c1, c2] = host.querySelectorAll("canvas"), g = c1.getContext("2d"), h = c2.getContext("2d"), tip = host.querySelector(".vc-tip");
  const ink = (name) => getComputedStyle(host).getPropertyValue(name).trim();
  const side = () => Math.max(6, parseFloat(ink("--vc-side")) || 0);
  const zoomed = () => view.b - view.a < 0.999;

  /** Sizes and scales. y is fitted to the points in view. */
  function measure() {
    X = placePoints(o.pts, o.span);
    const L = side(), R = W - side(), T = 12, B = H - 24, w = view.b - view.a;
    const seen = o.pts.filter((_, i) => X[i] >= view.a - 1e-9 && X[i] <= view.b + 1e-9).map((p) => p.v);
    const start = zoomed() ? null : o.start;
    const band = valueBand([...(Number.isFinite(start) ? [start] : []), ...(seen.length > 1 ? seen : o.pts.map((p) => p.v))], { day: !!o.span });
    G = {
      L, R, T, B, start,
      x: (i) => (o.pts.length === 1 ? R : L + ((X[i] - view.a) / w) * (R - L)),
      y: (v) => B - ((v - band.lo) / (band.hi - band.lo)) * (B - T),
      ys: null,
    };
    G.ys = o.pts.map((p) => G.y(p.v));
  }
  const tone = () => (o.pts[o.pts.length - 1].v >= (Number.isFinite(o.start) ? o.start : o.pts[0].v) ? "--up-ink" : "--down-ink");

  function paint(k = 1, ys = G.ys) {
    g.clearRect(0, 0, W, H);
    if (Number.isFinite(G.start)) {
      const y = Math.round(G.y(G.start)) + 0.5;
      g.save(); g.strokeStyle = ink("--dim"); g.globalAlpha = 0.55; g.setLineDash([3, 4]); g.lineWidth = 1;
      g.beginPath(); g.moveTo(G.L, y); g.lineTo(G.R, y); g.stroke(); g.restore();
    }
    const n = o.pts.length, color = ink(tone()), pad = zoomed() ? 0 : 3;
    g.save();
    g.beginPath(); g.rect(G.L - pad, 0, (G.R - G.L) * k + 2 * pad, H); g.clip();
    g.strokeStyle = color; g.lineWidth = 1.75; g.lineJoin = g.lineCap = "round";
    g.beginPath();
    for (let i = 0; i < n; i++) (i ? g.lineTo(G.x(i), ys[i]) : g.moveTo(G.x(i), ys[i]));
    g.stroke(); g.restore();
    // A new account: a dot, because the line has no length yet.
    if (G.x(n - 1) - G.x(0) < 8) { g.fillStyle = color; g.beginPath(); g.arc(G.x(n - 1), ys[n - 1], 4, 0, 7); g.fill(); }
  }
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  function run(ms, draw) {
    stop();
    if (calm()) return draw(1);
    const t0 = performance.now();
    const step = (now) => { const k = Math.min(1, Math.max(0, (now - t0) / ms)); draw(k); raf = k < 1 ? requestAnimationFrame(step) : 0; };
    draw(0); raf = requestAnimationFrame(step);
  }

  function fit() {
    const w = host.clientWidth, hh = host.clientHeight;
    if (!w || !hh || (w === W && hh === H)) return false;
    W = w; H = hh;
    const d = Math.min(3, window.devicePixelRatio || 1);
    for (const c of [c1, c2]) { c.width = Math.round(W * d); c.height = Math.round(H * d); c.getContext("2d").setTransform(d, 0, 0, d, 0, 0); }
    return true;
  }
  const say = () => host.setAttribute("aria-label", `${o.label}. From ${o.format(o.pts[0].v)} on ${o.stamp(o.pts[0].t)} to ${o.format(o.pts[o.pts.length - 1].v)} now.`);

  // ---- the finger ----------------------------------------------------------
  function mark(i) {
    if (i === at) return;
    at = i; h.clearRect(0, 0, W, H);
    if (i == null) { tip.classList.remove("on"); o.onScrub?.(null); return; }
    const p = o.pts[i], x = G.x(i), y = G.ys[i], color = ink(tone());
    h.strokeStyle = ink("--text"); h.globalAlpha = 0.7; h.lineWidth = 1.5;
    h.beginPath(); h.moveTo(x, G.T - 6); h.lineTo(x, G.B + 4); h.stroke();
    const dot = (r, fill, a = 1) => { h.globalAlpha = a; h.fillStyle = fill; h.beginPath(); h.arc(x, y, r, 0, 7); h.fill(); };
    dot(10, color, 0.18); dot(6.5, ink("--bg")); dot(4.5, color); h.globalAlpha = 1;
    if (o.tip) {
      tip.innerHTML = "<b></b><small></small>";
      tip.firstChild.textContent = o.format(p.v); tip.lastChild.textContent = o.stamp(p.t);
      tip.classList.add("on");
      const w = tip.offsetWidth, left = x + 12 + w <= W - 4 ? x + 12 : Math.max(4, x - 12 - w);
      tip.style.transform = `translate(${Math.round(left)}px, 2px)`;
    }
    o.onScrub?.(p);
  }
  const nearest = (px) => {
    let best = null, d = Infinity;
    for (let i = 0; i < o.pts.length; i++) {
      if (X[i] < view.a - 1e-9 || X[i] > view.b + 1e-9) continue;
      const e = Math.abs(G.x(i) - px); if (e < d) { d = e; best = i; }
    }
    return best;
  };
  const px = (e) => e.clientX - host.getBoundingClientRect().left;

  // ---- zoom: pinch, Ctrl and the wheel, + and -; a double tap goes back ----
  const fingers = new Map(); let grab = null, tap = null;
  const share = (x) => Math.max(0, Math.min(1, (x - G.L) / Math.max(1, G.R - G.L)));
  function zoomTo(a, w) {
    w = Math.max(Math.min(1, Math.max(11 / Math.max(1, o.pts.length - 1), 1 / 8)), Math.min(1, w));
    a = Math.max(0, Math.min(1 - w, a));
    view = w > 0.999 ? { a: 0, b: 1 } : { a, b: a + w };
    mark(null); stop(); measure(); paint();
    o.onZoom?.(1 / (view.b - view.a));
  }
  const unzoom = () => { if (zoomed()) zoomTo(0, 1); };

  const down = (e) => {
    if (!G) return;
    if (o.zoom) {
      fingers.set(e.pointerId, px(e));
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()], w = view.b - view.a;
        grab = { two: true, d: Math.max(24, Math.abs(a - b)), a: view.a, w, r: share((a + b) / 2) };
        held = false; mark(null); return;
      }
      if (tap && e.timeStamp - tap.t < 300 && Math.abs(px(e) - tap.x) < 20 && zoomed()) { tap = null; unzoom(); return; }
      tap = { t: e.timeStamp, x: px(e) };
      if (zoomed()) { grab = { x: px(e), a: view.a, w: view.b - view.a }; return; }
    }
    held = true; mark(nearest(px(e)));
  };
  const move = (e) => {
    if (!G) return;
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, px(e));
    if (grab?.two) {
      if (fingers.size < 2) return;
      const [a, b] = [...fingers.values()], w = (grab.w * grab.d) / Math.max(24, Math.abs(a - b));
      return zoomTo(grab.a + grab.w * grab.r - w * grab.r, w);
    }
    if (grab) { if (Math.abs(px(e) - grab.x) > 3) zoomTo(grab.a - ((px(e) - grab.x) / Math.max(1, G.R - G.L)) * grab.w, grab.w); return; }
    if (held || e.pointerType === "mouse") mark(nearest(px(e)));
  };
  const up = (e) => {
    fingers.delete(e.pointerId); held = false;
    if (fingers.size) grab = grab?.two ? { x: [...fingers.values()][0], a: view.a, w: view.b - view.a } : grab;
    else grab = null;
    if (e.pointerType !== "mouse" || e.type !== "pointerup") mark(null);
  };
  const wheel = (e) => {
    if (!o.zoom || !e.ctrlKey || !G) return;
    e.preventDefault();
    const w0 = view.b - view.a, w = Math.min(1, w0 * Math.exp(e.deltaY * 0.01)), r = share(px(e));
    zoomTo(view.a + w0 * r - w * r, w);
  };
  const key = (e) => {
    if (!G) return;
    const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key], w = view.b - view.a;
    if (s) { e.preventDefault(); mark(Math.max(0, Math.min(o.pts.length - 1, (at == null ? o.pts.length : at) + s))); }
    else if (e.key === "Escape" && at != null) { e.stopPropagation(); mark(null); }
    else if (o.zoom && (e.key === "+" || e.key === "=")) zoomTo(view.a + w / 6, w / 1.5);
    else if (o.zoom && e.key === "-") zoomTo(view.a - w / 4, w * 1.5);
    else if (o.zoom && e.key === "0") unzoom();
  };
  const blur = () => mark(null);
  const EV = [["pointerdown", down], ["pointermove", move], ["pointerup", up], ["pointercancel", up], ["pointerleave", up], ["keydown", key], ["blur", blur]];
  for (const [n, f] of EV) host.addEventListener(n, f);
  host.addEventListener("wheel", wheel, { passive: false });

  // The theme changed, or the box got another size: draw again, no movement.
  const again = () => { if (!G) return; const i = at; at = null; stop(); measure(); paint(); if (i != null) mark(i); };
  const look = new MutationObserver(again);
  look.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const box = new ResizeObserver(() => { if (fit()) again(); });

  say();
  if (fit()) {
    measure();
    const r = host.getBoundingClientRect();
    if (!o.still && r.top < innerHeight && r.bottom > 0) run(700, (k) => paint(easeOut(k)));
    else paint();
  }
  box.observe(host);

  return {
    set(more) {
      const old = G && !zoomed() ? { x: o.pts.map((_, i) => G.x(i)), y: G.ys } : null;
      const finger = at != null ? o.pts[at].t : null;
      const still = more.still;
      if (!still) { view = { a: 0, b: 1 }; o.onZoom?.(1); }
      o = { ...o, ...more };
      say();
      if (!G) { if (fit()) { measure(); paint(); } return; }
      at = null; h.clearRect(0, 0, W, H);
      measure();
      if (still || !old) { stop(); paint(); }
      else {
        // Glide: read the old line's height at each new point.
        let j = 0;
        const from = o.pts.map((_, i) => {
          const x = G.x(i);
          while (j < old.x.length - 2 && old.x[j + 1] < x) j++;
          const a = old.x[j], b = old.x[Math.min(j + 1, old.x.length - 1)], r = b > a ? Math.max(0, Math.min(1, (x - a) / (b - a))) : 0;
          return old.y[j] + (old.y[Math.min(j + 1, old.y.length - 1)] - old.y[j]) * r;
        });
        const to = G.ys;
        run(260, (k) => { const e = easeOut(k); paint(1, to.map((v, i) => from[i] + (v - from[i]) * e)); });
      }
      // A price that moves must not take the point away from under the finger.
      if (still && finger != null) mark(o.pts.reduce((b, p, i) => (Math.abs(p.t - finger) < Math.abs(o.pts[b].t - finger) ? i : b), 0));
      else { tip.classList.remove("on"); o.onScrub?.(null); }
    },
    unzoom,
    destroy() {
      stop(); look.disconnect(); box.disconnect();
      for (const [n, f] of EV) host.removeEventListener(n, f);
      host.removeEventListener("wheel", wheel);
    },
  };
}
