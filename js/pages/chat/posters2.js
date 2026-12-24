// Saathi's empty page in the new look: three drawn posters, one question on
// each (the owner's pick of 24 December 2026). A tap sends the question.
//
// This file only draws, plus one listener that lights the dot of the poster in
// front. The data-q buttons are wired by ../chat.js like every other starter.
// The sums on the coins poster are worked out here: ₹10,000.00 growing 8% a year.
import { formatPrice } from "../../money.js";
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
const SCENES = {
  /** The three amounts are the ones in the answer; each coin is about ₹2,500.00, and the light hill behind is the same sum for every year between. The tall pile keeps growing: a coin lands, the pile sinks by one. */
  coins() {
    const G = 276, at = (n) => 1000000 * Math.pow(1.08, n), many = (v) => Math.round(v / 250000), a = [[52, 0, "Today"], [150, 10, "10 years"], [248, 20, "20 years"]], top = G - many(at(20)) * COIN;
    const curve = Array.from({ length: 34 }, (_, i) => { const x = -30 + i * 13; return `${i ? "L" : "M"}${x} ${(G - (at(((x - 52) * 20) / 196) / 250000) * COIN).toFixed(1)}`; }).join("");
    return d2(curve + `V${G}H-30Z`, "mint2", NOL) + a.map(([x, n], i) => `<g class="pile n${i}">${i === 2 ? `<g class="sink">${pile(x, many(at(n)), G)}</g><g class="fall"><g transform="rotate(-14 ${x} ${top - 58})">${coin(x, top - 58)}${lid(x, top - 58)}</g></g>` : pile(x, many(at(n)), G)}</g>`).join("")
      + d2(`M-200 ${G}H500V460H-200Z`, "deep", NOL) + ln(`M-200 ${G + 3}H500`, "umber", 6) + ln(`M-200 ${G}H500`, "mari2", 4)
      + a.map(([x, n, y]) => plate(x, G - 10, 87, 41, word(x, G + 7, y, 14, "mint2") + word(x, G + 23, formatPrice(Math.round(at(n))), 14, "white", ` letter-spacing="-0.5"`))).join("") + word(20, 352, "If it grows 8% a year", 15, "mint2").replace('"middle"', '"start"');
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
  { q: "How do I spot a finfluencer scam?", scene: "hook", look: "pink" },
  { q: "What is a market order?", scene: "stall", look: "saff" },
];

/** Is this question already on a poster? Then the short list below leaves it out. */
export const onPoster2 = (q) => POSTERS.some((p) => p.q === q);

export function postersHtml2() {
  return `<div class="k2-wrap" data-keep>
      <div class="k2-posters" role="group" aria-label="Questions to start with">${POSTERS.map((p, i) => `<button type="button" class="k2-poster ${p.look}${i ? "" : " now"}" data-q="${escapeAttr(p.q)}" data-track="k2_poster_${p.scene}"><b>${escapeHtml(p.q)}</b><span class="art" aria-hidden="true"><svg viewBox="0 0 300 380" preserveAspectRatio="xMidYMax meet">${SCENES[p.scene]()}</svg></span><span class="go" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg></span></button>`).join("")}</div>
      <div class="k2-dots" aria-hidden="true">${POSTERS.map((p, i) => `<i class="${p.look}${i ? "" : " now"}"></i>`).join("")}</div>
    </div>`;
}

/** The dot under the poster in front lights up; only that poster moves. */
export function mountPosters2(root) {
  const box = root?.querySelector(".k2-posters");
  if (!box || box.dataset.on) return;
  box.dataset.on = "1";
  const all = [...box.children], dots = [...box.nextElementSibling.children];
  let at = 0;
  box.addEventListener("scroll", () => {
    const step = all[1].offsetLeft - all[0].offsetLeft || 1;
    const i = Math.max(0, Math.min(all.length - 1, Math.round(box.scrollLeft / step)));
    if (i === at) return;
    at = i;
    all.forEach((p, k) => { p.classList.toggle("now", k === i); dots[k].classList.toggle("now", k === i); });
  }, { passive: true });
}
