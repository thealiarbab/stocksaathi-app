// The pictures of the news page in the new look: our own flat drawings, one for
// each kind of company, taken over from the approved design. A publisher's photo
// belongs to the publisher and is never shown. A new kind: a scene here, its
// categories in KINDS.
import { getInstrument, getCanonicalCategory } from "../../data/universe.js";

const INK = "#141B2E", r = (x, y, w, h, c, k, o) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${k || 0}" fill="${c}"${o || ""}/>`, c = (x, y, z, f) => `<circle cx="${x}" cy="${y}" r="${z}" fill="${f}"/>`, d = (path, f, o) => `<path d="${path}" fill="${f || "none"}"${o || ""}/>`;
const line = (path, col, w) => d(path, "none", ` stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`);
const SCENE = {
  bank: ["#2E3FA8", () => r(0, 118, 320, 120, "#1F2C7C") + c(262, 38, 17, "#FFC93C") + d("M160 22L240 58H80Z", "#FFF4DC") + c(160, 45, 7, "#FF8A2A") + r(84, 58, 152, 9, "#F3C77A") + [96, 130, 176, 210].map((x) => r(x, 67, 14, 46, "#FFF4DC")).join("") + r(149, 80, 22, 33, "#0F5A46", 3) + r(78, 113, 164, 9, "#F3C77A") + r(68, 122, 184, 9, "#FFF4DC") + [[40, 126], [52, 126], [46, 116]].map(([x, y]) => c(x, y, 7, "#FFC93C")).join("")],
  energy: ["#0E7C86", () => c(58, 40, 18, "#FFC93C") + r(0, 122, 320, 120, "#0A5A62") + r(190, 34, 16, 90, "#FFF4DC") + r(190, 48, 16, 9, "#F2554A") + r(190, 72, 16, 9, "#F2554A") + d("M198 10C207 19 208 26 198 32C188 26 189 19 198 10Z", "#FF8A2A") + r(222, 62, 26, 62, "#C9D2DC", 13) + r(254, 78, 30, 46, "#FFF4DC", 6) + r(96, 84, 74, 40, "#C9D2DC", 6) + r(96, 98, 74, 7, "#19B37A") + r(112, 66, 14, 20, "#FFF4DC") + line("M170 112H222", "#F3C77A", 6) + r(38, 92, 40, 32, "#FF8A2A", 4) + r(38, 102, 40, 5, "#A8521A")],
  car: ["#BF4512", () => c(262, 36, 16, "#FFC93C") + d("M0 112Q80 74 160 104T320 92V160H0Z", "#A83C10") + r(0, 126, 320, 120, "#2B3042") + line("M20 144H60M96 144H136M172 144H212M248 144H288", "#FFF4DC", 4) + d("M76 116V98Q76 90 86 88L112 84L132 64Q136 60 144 60H190Q198 60 203 66L220 86L240 90Q248 92 248 100V116Z", "#FFF4DC") + d("M124 84L139 69H160V84Z M168 69H188Q192 69 195 73L204 84H168Z", "#38BDF8") + c(112, 118, 16, INK) + c(112, 118, 7, "#C9D2DC") + c(212, 118, 16, INK) + c(212, 118, 7, "#C9D2DC") + r(240, 98, 8, 7, "#FFC93C", 2)],
  metal: ["#4B2A7A", () => r(0, 124, 320, 120, "#351B5A") + r(40, 40, 20, 84, "#8E6BC4") + r(70, 56, 16, 68, "#7A57B0") + d("M196 28H262L252 64H206Z", "#C9D2DC") + d("M229 62C240 80 236 96 236 110H222C222 96 220 80 229 62Z", "#FF8A2A") + d("M229 70C234 84 232 98 232 110H226C226 98 225 84 229 70Z", "#FFC93C") + r(196, 108, 66, 18, "#8E9AA8", 3) + [[92, 108], [112, 92], [134, 108]].map(([x, y]) => r(x, y, 42, 14, "#C9D2DC", 2) + r(x, y + 5, 42, 4, "#8E9AA8")).join("")],
  phone: ["#B32450", () => r(0, 126, 320, 120, "#861537") + line("M160 126L178 40L196 126M166 98H190M170 76H186", "#FFF4DC", 6) + c(178, 34, 8, "#FFC93C") + line("M154 20Q146 34 154 48M202 20Q210 34 202 48M138 12Q124 34 138 56M218 12Q232 34 218 56", "#FFC9D8", 5) + r(66, 62, 44, 74, INK, 8) + r(71, 69, 34, 56, "#38BDF8", 3) + r(77, 77, 22, 7, "#FFF4DC", 3) + r(77, 90, 15, 7, "#FFC93C", 3)],
  tech: ["#0F6B50", () => r(0, 126, 320, 120, "#0A4D39") + r(100, 38, 120, 78, INK, 8) + r(108, 46, 104, 62, "#10243B", 3) + line("M120 60H146M120 72H170M130 84H160M120 96H140", "#1FD1A1", 5) + line("M178 62L194 77L178 92", "#FFC93C", 6) + d("M84 116H236L246 128H74Z", "#C9D2DC") + r(38, 96, 24, 30, "#FF8A2A", 5) + line("M62 102Q72 102 72 110T62 118", "#FF8A2A", 5) + c(262, 40, 15, "#FFC93C")],
  market: ["#1E5AA8", () => c(54, 38, 16, "#FFC93C") + r(0, 124, 320, 120, "#164380") + [[84, 88, 36], [116, 74, 50], [148, 82, 42], [180, 58, 66], [212, 44, 80]].map(([x, y, h], i) => r(x, y, 22, h, i % 2 ? "#FFF4DC" : "#8FD8FF", 3)).join("") + line("M78 74L118 56L156 64L196 36L240 24", "#1FD1A1", 7) + d("M230 12L252 18L240 38Z", "#1FD1A1")],
};

const KINDS = {
  bank: ["Banking", "Financial Services"], energy: ["Oil & Gas", "Power"], car: ["Auto"],
  metal: ["Metals"], phone: ["Telecom"], tech: ["IT"],
};
/** Which picture stands for a stock. "" (no company in the story): the market. */
export function kindOf(sym) {
  const c = sym ? getCanonicalCategory(getInstrument(sym)) : "";
  return Object.keys(KINDS).find((k) => KINDS[k].includes(c)) || "market";
}
/** Every scene once per page. The cards point at them. */
export const scenesHtml = () => `<svg class="n2-scenes" width="0" height="0" aria-hidden="true"><defs>${Object.entries(SCENE).map(([k, [bg, draw]]) => `<g id="n2s-${k}">${r(-600, -600, 1600, 1600, bg)}${draw()}</g>`).join("")}</defs></svg>`;
/** near: the small card, which shows the middle of the drawing. */
export function sceneHtml(kind, near) {
  return `<span class="n2-pic" aria-hidden="true"><svg viewBox="${near ? `${kind === "metal" ? 84 : 62} -18 196 196` : "0 0 320 160"}" preserveAspectRatio="xMidYMid slice"><use href="#n2s-${kind}"/></svg></span>`;
}
