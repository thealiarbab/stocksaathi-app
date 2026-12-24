// Saathi's empty page in the new look for a student who owns nothing yet: four
// drawn posters, one question on each (the owner's pick of 24 December 2026,
// drawn in the Android app). A tap sends the question.
//
// This file draws them and moves them. ./empty2.js decides when they show.
// The sums on the coins poster are worked out here: ₹10,000.00 growing 8% a year.
import { formatPrice } from "../../money.js";
import { icon } from "../../components/icons.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";

// Every shape is made like a pin: a dark side wall under it, a light metal line
// round it, flat colour inside. One sheet is 300 x 380 and stands on the bottom
// edge of its poster; ground and water run on past the sheet.
const pv = (n) => `var(--pin-${n})`;
const NOL = ` stroke="none"`, d2 = (d, f, more) => `<path d="${d}" fill="${f ? pv(f) : "none"}"${more || ""}/>`, bx = (x, y, w, h, r, f, more) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${pv(f)}"${more || ""}/>`, ci = (x, y, r, f, more) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${pv(f)}"${more || ""}/>`;
const ln = (d, c, w, more) => `<path d="${d}" fill="none" stroke="${pv(c)}" stroke-width="${w}"${more || ""}/>`;
/** The body of a pin: the outline once more, lower and dark, then the metal, then what is painted on it. */
const pin = (outline, art, metal) => `<g class="wall${metal || ""}">${outline}</g><g class="metal${metal || ""}">${outline}</g>${art || ""}`;
const word = (x, y, s, size, f, more) => `<text x="${x}" y="${y}" font-size="${size}" fill="${pv(f)}" stroke="none" text-anchor="middle"${more || ""}>${escapeHtml(s)}</text>`;
const plate = (x, y, w, h, lines) => pin(bx(x - w / 2, y, w, h, 9, "navy"), bx(x - w / 2, y, w, h, 9, "navy") + lines);
const COIN = 10, CW = 35, rupee = (x, y) => `<g transform="translate(${x} ${y}) scale(1 0.34)">${ln("M-8-13H9M-8-4H9M-8-13H-3Q6-13 6-4.500T-3 5H-8L5 17", "umber", 4)}</g>`;
const coin = (x, y) => d2(`M${x - CW} ${y}v${COIN}a${CW} 10 0 0 0 ${2 * CW} 0v${-COIN}`, "gold", ` stroke="${pv("umber")}"`) + ln([-24, -14, -4, 6, 16, 25].map((a) => `M${x + a} ${(y + 10 * Math.sqrt(1 - (a / CW) ** 2) + 2).toFixed(1)}v6`).join(""), "umber", 1.5) + ln(`M${x - CW + 5} ${y + 7}v5`, "glint", 4);
const lid = (x, y) => `<ellipse cx="${x}" cy="${y}" rx="${CW}" ry="10" fill="${pv("mari")}" stroke="${pv("glint")}"/><ellipse cx="${x}" cy="${y}" rx="${CW - 8}" ry="6.500" fill="none" stroke="${pv("gold")}" stroke-width="2"/>${rupee(x, y)}`;
const SHIFT = [0, 1, -0.5, 0.5, 1.5, 0, -1, 0.5, 0, 1, -0.5, -1.5, 0, 0.5, -0.5, 1, 0, -1, 0], pile = (x, n, g) => Array.from({ length: n }, (_, i) => coin(x + SHIFT[(i + n) % 19], g - (i + 1) * COIN)).join("") + lid(x + SHIFT[(2 * n - 1) % 19], g - n * COIN);
const cloud = (x, y, k) => `<g transform="translate(${x} ${y}) scale(${k})">${d2("M10 40a13 13 0 0 1 1-26 19 19 0 0 1 36-3 15 15 0 0 1 24 12 9 9 0 0 1 1 17z", "blue", NOL)}${d2("M10 34a13 13 0 0 1 1-26 19 19 0 0 1 36-3 15 15 0 0 1 24 12 9 9 0 0 1 1 17z", "white", NOL)}</g>`;
/** The hill under the kite: a gentle drawn one, until the stock's own prices of the day are here. */
const HILL = [3, 2, 4, 3, 6, 5, 8, 7, 9, 12, 10, 13, 12, 15, 14, 17];
function hillOf(values) {
  const n = 16, p = Array.from({ length: n }, (_, i) => values[Math.round((i * (values.length - 1)) / (n - 1))]);
  const lo = Math.min(...p), hi = Math.max(...p), y = (v) => (312 - ((v - lo) / (hi - lo || 1)) * 78).toFixed(1);
  return p.map((v, i) => `${i ? "L" : "M"}${(-40 + (i * 340) / 15).toFixed(1)} ${y(v)}`).join("") + `L520 ${y(p[n - 1])}`;
}
const SCENES = {
  /** The three amounts are the ones in the answer; each coin is about ₹2,500.00, and the light hill behind is the same sum for every year between. The tall pile keeps growing: a coin lands, the pile sinks by one. */
  coins() {
    const G = 276, at = (n) => 1000000 * Math.pow(1.08, n), many = (v) => Math.round(v / 250000), a = [[52, 0, "Today"], [150, 10, "10 years"], [248, 20, "20 years"]], top = G - many(at(20)) * COIN;
    const curve = Array.from({ length: 34 }, (_, i) => { const x = -30 + i * 13; return `${i ? "L" : "M"}${x} ${(G - (at(((x - 52) * 20) / 196) / 250000) * COIN).toFixed(1)}`; }).join("");
    return d2(curve + `V${G}H-30Z`, "mint2", NOL) + a.map(([x, n], i) => `<g class="pile n${i}">${i === 2 ? `<g class="sink">${pile(x, many(at(n)), G)}</g><g class="fall"><g transform="rotate(-14 ${x} ${top - 58})">${coin(x, top - 58)}${lid(x, top - 58)}</g></g>` : pile(x, many(at(n)), G)}</g>`).join("")
      + d2(`M-200 ${G}H500V460H-200Z`, "deep", NOL) + ln(`M-200 ${G + 3}H500`, "umber", 6) + ln(`M-200 ${G}H500`, "mari2", 4)
      + a.map(([x, n, y]) => plate(x, G - 10, 87, 41, word(x, G + 7, y, 14, "mint2") + word(x, G + 23, formatPrice(Math.round(at(n))), 14, "white", ` letter-spacing="-0.5"`))).join("") + word(20, 352, "If it grows 8% a year", 15, "mint2").replace('"middle"', '"start"');
  },
  /** The kite stands over the last point of the hill. */
  kite(p = HILL) {
    const hill = hillOf(p), K = "M0-84L70 0 0 84-70 0z", T = "M0 78l-19 34h38z", sun = Array.from({ length: 10 }, (_, i) => { const a = (i * Math.PI) / 5, c = Math.cos(a), b = Math.sin(a); return `M${(54 + 33 * c).toFixed(1)} ${(58 + 33 * b).toFixed(1)}L${(54 + 41 * c).toFixed(1)} ${(58 + 41 * b).toFixed(1)}`; }).join("");
    return pin(ln(sun, "mari2", 7) + ci(54, 58, 21, "mari"), ci(54, 58, 21, "mari") + ln(sun, "saff", 3) + ln("M42 56a13 13 0 0 1 9-10", "glint", 4)) + `<g class="drift">${cloud(214, 206, 0.86)}</g><g class="drift late2">${cloud(14, 138, 0.7)}</g>`
      + d2(hill + "V460H-40Z", "green", NOL + ` data-hill="area"`) + `<g transform="translate(0 5)">${ln(hill, "deep", 6, ` data-hill="line"`)}</g>` + ln(hill, "mari2", 5, ` data-hill="line"`)
      + d2("M-60 460V352Q80 326 180 346T520 340V460Z", "deep", NOL)
      + pin(bx(8, 262, 34, 32, 6, "navy") + bx(-14, 294, 134, 20, 4, "pink") + bx(-8, 314, 122, 90, 2, "cream"), bx(8, 262, 34, 32, 6, "navy") + ln("M11 272h28M11 282h28", "iron", 2) + bx(-8, 314, 122, 90, 2, "cream") + bx(-14, 294, 134, 20, 4, "pink") + [4, 24, 44, 64, 84, 104].map((x) => ci(x, 304, 4, "grape", NOL)).join("") + bx(18, 332, 30, 34, 3, "sky") + ln("M33 332v34M18 349h30", "mari2", 2.5) + bx(66, 332, 30, 60, 3, "indigo") + ci(89, 362, 2.5, "mari2", NOL))
      + `<g class="fly"><path class="string" d="M90 268Q150 236 176 140"/><g transform="translate(188 108) rotate(20) scale(1.1)">${pin(d2(K, "red") + d2(T, "mari"), d2("M0-84L70 0 0 84-70 0z", "red") + d2("M0-84L70 0 0 84z", "cream") + d2("M0-84L22-58-22-58z", "mari") + d2("M-70 0L-44-31-44 31z", "mari") + d2("M70 0L44-31 44 31z", "indigo") + ci(0, 4, 24, "indigo") + ci(0, 4, 12, "mari") + ln("M-54-6L-10-59", "glint", 4) + ln("M0-84V84M-70 0Q0-46 70 0", "umber", 3) + d2(T, "mari") + ln("M-9 95h18M-13 103h26", "red", 3))}</g></g>`
      + pin(bx(68, 260, 44, 8, 4, "wood") + bx(68, 284, 44, 8, 4, "wood") + bx(75, 266, 30, 20, 2, "red"), bx(75, 266, 30, 20, 2, "red") + ln("M77 271h26M77 276h26M77 281h26", "pink", 2) + bx(68, 260, 44, 8, 4, "wood") + bx(68, 284, 44, 8, 4, "wood"));
  },
  /** A market order fills at the price on the board, and the board keeps changing. */
  stall() {
    const G = 338, fruit = (x, y, f) => ci(x, y, 14, f) + ln(`M${x - 8} ${y - 1}a8 8 0 0 1 6-7`, "glint", 2.5), heap = (x, f) => [[-27, 0], [0, 0], [27, 0], [-13.5, -22], [13.5, -22], [0, -44]].map(([a, b]) => fruit(x + a, 222 + b, f)).join("") + d2(`M${x + 1} 165q3-12 16-10q-2 12-16 10z`, "green"), W = 40, strip = (i) => i % 2 ? "cream" : "red";
    const top = (i) => `M${10 + i * W} 66L${30 + i * 34.3} 24h34.300L${10 + (i + 1) * W} 66z`, flap = (i) => `M${10 + i * W} 66h${W}v18a${W / 2} 17 0 0 1 ${-W} 0z`, all = Array.from({ length: 7 }, (_, i) => i), cart = "M12 236H288L272 296H28Z", wheel = (x) => pin(ci(x, 306, 31, "navy"), ci(x, 306, 31, "navy") + ci(x, 306, 20, "cream") + ln([0, 45, 90, 135].map((d) => { const r = (d * Math.PI) / 180, a = (20 * Math.cos(r)).toFixed(1), b = (20 * Math.sin(r)).toFixed(1); return `M${x - a} ${306 - b}L${x + +a} ${306 + +b}`; }).join(""), "chai", 3) + ci(x, 306, 6, "red"));
    return d2(`M-200 ${G}H500V460H-200Z`, "chai", NOL) + ln(`M-200 ${G + 3}H500`, "umber", 6) + ln(`M-200 ${G}H500`, "mari2", 4) + pin(bx(30, 60, 11, 178, 2, "wood") + bx(259, 60, 11, 178, 2, "wood"), bx(30, 60, 11, 178, 2, "wood") + bx(259, 60, 11, 178, 2, "wood"))
      + heap(68, "red") + heap(150, "mari") + heap(232, "mint")
      + pin(d2(cart, "indigo") + bx(6, 230, 288, 13, 5, "wood"), d2(cart, "indigo") + [62, 106, 150, 194, 238].map((x, i) => d2(`M${x} 246l14 11-14 11-14-11z`, i % 2 ? "mari" : "pink") + ci(x, 257, 3.5, i % 2 ? "red" : "indigo", NOL)).join("") + bx(6, 230, 288, 13, 5, "wood")) + wheel(76) + wheel(196)
      + `<g class="sign">${ln("M104 80v30M196 80v30", "umber", 3)}${plate(150, 111, 138, 40, ["₹120.00", "₹121.50", "₹119.00"].map((x, i) => word(150, 140, x, 26, "white", ` class="pr${i}"`)).join(""))}</g>`
      + pin(all.map((i) => d2(top(i), strip(i)) + d2(flap(i), strip(i))).join(""), all.map((i) => d2(top(i), strip(i))).join("") + all.map((i) => d2(flap(i), strip(i))).join("") + ln("M10 66H290", "mari2", 4));
  },
  /** The bait: a video that promises a return. */
  hook() {
    const wave = (y, d) => `M-240 ${y}` + Array.from({ length: 20 }, () => `q12-${d} 24 0t24 0`).join(""), ROD = "M340 126L144 8l-3 4L340 152z", HK = "M138 60V258a47 47 0 0 0 94 0V232", BARB = "M232 196l17 38-17-7-17 7z", rays = Array.from({ length: 12 }, (_, i) => { const p = (k) => { const r = ((i * 30 + k) * Math.PI) / 180; return `${(66 * Math.cos(r)).toFixed(1)} ${(66 * Math.sin(r)).toFixed(1)}`; }; return `M0 0L${p(0)}L${p(15)}z`; }).join("");
    return pin(d2(ROD, "wood"), d2(ROD, "wood") + ln("M193 36l-3 5M240 66l-5 8M278 90l-8 13M286 95l-8 13", "red", 5))
      + `<g class="swing"><path class="string" d="M142 12Q136 30 138 44"/>${pin(ci(138, 50, 8, "steel") + ln(HK, "steel", 13) + d2(BARB, "steel"), ci(138, 50, 8, "plum") + ln(HK, "steel", 11) + ln("M135 70V258a47 47 0 0 0 10 28", "white", 3) + d2(BARB, "steel", NOL), " iron")}
      <g transform="rotate(-7 138 174) translate(-10 -4)">${pin(bx(72, 76, 132, 200, 20, "navy"), bx(72, 76, 132, 200, 20, "navy") + bx(81, 88, 114, 176, 10, "cream", NOL) + bx(81, 88, 114, 108, 10, "red", NOL) + `<svg x="81" y="88" width="114" height="100" viewBox="-57 -52 114 100" class="cut">${d2(rays, "saff", NOL)}</svg>` + bx(81, 184, 114, 12, 0, "red", NOL) + ln("M90 190h96", "cream", 4) + ln("M90 190h40", "mari", 4) + ci(130, 190, 5, "mari", NOL) + ci(138, 138, 27, "navy", NOL) + ci(138, 134, 27, "white", ` stroke="${pv("mari2")}"`) + d2("M130 121v26l22-13z", "red", ` stroke="${pv("red")}"`) + word(138, 226, "Get 2X", 27, "navy") + word(138, 248, "in 7 days", 17, "rust"))}</g></g>`
      + `<g class="flow">${d2(wave(306, 12) + "V460H-240Z", "indigo", NOL)}<g transform="translate(0 5)">${ln(wave(306, 12), "navy", 5)}</g>${ln(wave(306, 12), "mari2", 4)}</g><g class="flow back">${d2(wave(334, 12) + "V460H-240Z", "plum", NOL)}${ln(wave(334, 12), "pink", 4)}</g>`;
  },
};

const POSTERS = [
  { q: "How does compounding work?", scene: "coins", look: "mint" },
  { q: "What's TCS at?", scene: "kite", look: "sky" },
  { q: "How do I spot a finfluencer scam?", scene: "hook", look: "pink" },
  { q: "What is a market order?", scene: "stall", look: "saff" },
];

export function postersHtml2() {
  return `<div class="k2-wrap">
      <div class="k2-posters" role="group" aria-label="Questions to start with">${POSTERS.map((p, i) => `<button type="button" class="k2-poster ${p.look}${i ? "" : " now"}" data-ask="${escapeAttr(p.q)}" data-track="k2_poster_${p.scene}"><b>${escapeHtml(p.q)}</b><span class="art" aria-hidden="true"><svg viewBox="0 0 300 380" preserveAspectRatio="xMidYMax meet">${SCENES[p.scene]()}</svg></span><span class="k2-go" aria-hidden="true">${icon("send", { size: 22 })}</span></button>`).join("")}</div>
      <div class="k2-dots" aria-hidden="true">${POSTERS.map((p, i) => `<i class="${p.look}${i ? "" : " now"}"></i>`).join("")}</div>
    </div>`;
}

/** The kite's poster asks about a real stock once its prices are known: its question, and its own day as the hill. */
export function setKite2(root, { q, values }) {
  const el = root?.querySelector(".k2-poster.sky");
  if (!el || el.dataset.ask === q) return;
  el.dataset.ask = q;
  el.querySelector("b").textContent = q;
  if (values?.length < 2) return;
  const line = hillOf(values);
  el.querySelectorAll("[data-hill]").forEach((p) => p.setAttribute("d", p.dataset.hill === "area" ? line + "V460H-40Z" : line));
}

/**
 * Swipe, or wait: by itself the row goes on to the next poster every 8 seconds,
 * once through, and stops for good at the first touch. A poster that only looks
 * in at the side comes to the front when tapped; the one in front asks.
 */
export function mountPosters2(root, ask) {
  const box = root?.querySelector(".k2-posters");
  if (!box || box.dataset.on) return;
  box.dataset.on = "1";
  const all = [...box.children], dots = [...box.nextElementSibling.children];
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const slides = () => box.scrollWidth > box.clientWidth + 4;   // a computer shows all four side by side
  const step = () => all[1].offsetLeft - all[0].offsetLeft || 1;
  const to = (i) => box.scrollTo({ left: i * step(), behavior: calm ? "auto" : "smooth" });
  let at = 0, timer = 0;
  const enough = () => clearInterval(timer);
  box.addEventListener("scroll", () => {
    const i = Math.max(0, Math.min(all.length - 1, Math.round(box.scrollLeft / step())));
    if (i === at) return;
    at = i;
    all.forEach((p, k) => { p.classList.toggle("now", k === i); dots[k].classList.toggle("now", k === i); });
  }, { passive: true });
  if (!calm) timer = setInterval(() => {
    if (!box.isConnected || at >= all.length - 1) return enough();
    if (!document.hidden && slides() && !/^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName || "")) to(at + 1);
  }, 8000);
  for (const n of ["pointerdown", "wheel", "keydown", "focusin"]) box.addEventListener(n, enough, { passive: true });
  all.forEach((p, i) => p.addEventListener("click", () => {
    if (slides() && i !== at) to(i);
    else ask(p.dataset.ask);
  }));
}
