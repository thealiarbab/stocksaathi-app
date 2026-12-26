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
  medicine: ["#0B6E8F", () => c(262, 36, 16, "#FFC93C") + r(0, 126, 320, 120, "#084F68") + r(96, 50, 56, 78, "#FFF4DC", 9) + r(103, 34, 42, 20, "#F2554A", 5) + r(96, 72, 56, 34, "#F2554A") + d("M120 77H128V85H136V93H128V101H120V93H112V85H120Z", "#FFF4DC") + r(172, 80, 74, 48, "#C9D2DC", 6) + [184, 209, 234].map((x) => c(x, 94, 7, "#38BDF8") + c(x, 114, 7, "#FFC93C")).join("") + d("M172 50L198 40A11 11 0 0 1 206 60L180 70A11 11 0 0 1 172 50Z", "#FF8A2A") + d("M189 43.5L198 40A11 11 0 0 1 206 60L197 63.5Z", "#FFF4DC") + r(40, 92, 34, 36, "#8FD8FF", 7) + r(46, 82, 22, 12, "#FFF4DC", 3)],
  food: ["#A3283C", () => c(56, 36, 16, "#FFC93C") + r(0, 126, 320, 120, "#7A1A2B") + d("M100 84Q100 48 142 48T184 84Z", "#F3A548") + [[122, 64], [142, 58], [162, 65]].map(([x, y]) => r(x, y, 8, 4, "#FFF4DC", 2)).join("") + d("M96 84H188Q188 94 178 93T160 93T142 93T124 93T106 93Q96 94 96 84Z", "#3FBF6A") + r(100, 93, 84, 13, "#6B3420", 6) + r(100, 107, 84, 19, "#F3A548", 8) + d("M206 62H250L244 126H212Z", "#FFF4DC") + d("M208.5 80H247.5L245.5 102H210.5Z", "#F2554A") + r(202, 55, 52, 9, "#C9D2DC", 4) + line("M230 55L236 30H248", "#8FD8FF", 5)],
  build: ["#8A5A12", () => c(268, 38, 16, "#FFC93C") + r(0, 126, 320, 120, "#66410A") + r(84, 58, 60, 70, "#FFF4DC", 3) + [70, 88, 106].map((y) => [93, 109, 125].map((x) => r(x, y, 10, 11, "#38BDF8", 2)).join("")).join("") + r(154, 84, 46, 44, "#F2A07A", 3) + [96, 112].map((y) => [162, 180].map((x) => r(x, y, 11, 10, "#FFF4DC", 2)).join("")).join("") + r(218, 22, 9, 106, "#FF8A2A") + r(150, 26, 104, 8, "#FF8A2A", 2) + r(240, 34, 13, 14, "#C9D2DC", 2) + line("M168 34V58", "#FFF4DC", 3) + r(158, 58, 20, 11, "#C9D2DC", 2) + d("M222 10L254 27H190Z", "none", ` stroke="#FF8A2A" stroke-width="3"`) + r(38, 104, 34, 24, "#C9D2DC", 3)],
  power: ["#2456B8", () => c(264, 40, 18, "#FFC93C") + d("M0 116Q90 86 176 112T320 104V240H0Z", "#1A3F8C") + r(0, 126, 320, 120, "#14326F") + line("M108 126L120 40L132 126M102 58H138M97 76H143M113 94H127", "#FFF4DC", 5) + line("M138 58Q180 76 224 62M143 76Q184 96 224 78M97 76Q60 92 20 80M102 58Q62 74 20 60", "#8FD8FF", 2.5) + r(203, 56, 6, 72, "#FFF4DC", 3) + [0, 120, 240].map((a) => d("M206 58Q214 40 206 20Q200 40 206 58Z", "#FFF4DC", ` transform="rotate(${a + 14} 206 58)"`)).join("") + c(206, 58, 6, "#FF8A2A") + d("M168 92L154 114H165L160 134L178 109H167Z", "#FFC93C")],
  shop: ["#6A3BA8", () => c(56, 34, 16, "#FFC93C") + r(0, 126, 320, 120, "#4B2780") + r(94, 62, 132, 66, "#FFF4DC", 3) + r(104, 78, 42, 34, "#8FD8FF", 3) + r(110, 92, 12, 20, "#FF8A2A", 2) + r(126, 98, 14, 14, "#F2554A", 2) + r(160, 80, 30, 48, "#0F5A46", 3) + c(184, 105, 2.5, "#FFC93C") + r(200, 80, 18, 24, "#8FD8FF", 3) + [0, 1, 2, 3, 4, 5].map((i) => d(`M${88 + i * 24} 40H${112 + i * 24}V60A12 12 0 0 1 ${88 + i * 24} 60Z`, i % 2 ? "#FFF4DC" : "#F2554A")).join("") + r(240, 100, 32, 28, "#F3A548", 3) + line("M248 100Q248 88 256 88T264 100", "#F3A548", 4)],
  move: ["#0E7490", () => c(262, 34, 15, "#FFC93C") + r(0, 118, 320, 130, "#0A546A") + d("M70 58H196Q236 60 250 94Q254 108 242 108H70Z", "#FFF4DC") + r(70, 92, 178, 8, "#F2554A") + d("M200 66Q222 68 232 86H200Z", INK) + [80, 108, 136, 164].map((x) => r(x, 67, 20, 18, "#38BDF8", 3)).join("") + d("M40 58H66V108H40Z", "#C9D2DC") + [90, 118, 190, 218].map((x) => c(x, 111, 8, INK) + c(x, 111, 3, "#C9D2DC")).join("") + r(0, 119, 320, 5, "#C9D2DC") + [10, 50, 90, 130, 170, 210, 250, 290].map((x) => r(x, 124, 14, 8, "#073F50", 1)).join("") + line("M96 58L108 42H124", "#FF8A2A", 4)],
  gold: ["#7C2A5C", () => c(58, 38, 15, "#FFC93C") + r(0, 126, 320, 120, "#5A1B42") + d("M106 82A54 48 0 0 0 214 82", "none", ` stroke="#FFC93C" stroke-width="8" stroke-linecap="round"`) + [[114, 103], [134, 120], [186, 120], [206, 103]].map(([x, y]) => c(x, y, 7, "#FFF4DC")).join("") + d("M160 116L174 130L160 150L146 130Z", "#38BDF8") + d("M160 116L174 130H146Z", "#8FD8FF") + d("M160 16L178 32L160 54L142 32Z", "#8FD8FF") + d("M142 32H178L160 54Z", "#38BDF8") + c(160, 70, 18, "none").replace("/>", ` stroke="#FFC93C" stroke-width="7"/>`)],
  office: ["#3B4A63", () => c(262, 36, 15, "#FFC93C") + r(0, 126, 320, 120, "#2A3649") + r(92, 34, 58, 94, "#8FD8FF", 3) + [46, 64, 82, 100].map((y) => [101, 117, 133].map((x) => r(x, y, 9, 10, "#2456B8", 2)).join("")).join("") + r(156, 62, 40, 66, "#FFF4DC", 3) + [74, 92, 110].map((y) => [163, 179].map((x) => r(x, y, 9, 9, "#FF8A2A", 2)).join("")).join("") + d("M212 96V90Q212 84 218 84H232Q238 84 238 90V96", "none", ` stroke="#6B3420" stroke-width="5"`) + r(198, 95, 54, 34, "#A65A2E", 5) + r(198, 107, 54, 4, "#6B3420") + r(220, 103, 10, 11, "#FFC93C", 2) + r(44, 92, 40, 36, "#C9D2DC", 3)],
  market: ["#2B4C7E", () => r(0, 126, 320, 120, "#203A61") + r(188, 46, 52, 84, "#C9D2DC", 4) + r(96, 34, 118, 96, "#FFF4DC", 4) + r(108, 45, 94, 12, INK, 2) + r(108, 65, 44, 30, "#8FD8FF", 2) + [66, 75, 84, 93].map((y) => r(160, y, 42, 4, "#A9B3C4", 2)).join("") + [104, 112, 120].map((y) => r(108, y, 44, 4, "#A9B3C4", 2) + r(160, y, 42, 4, "#A9B3C4", 2)).join("") + [60, 70, 80, 90, 100, 110].map((y) => r(220, y, 14, 4, "#8E9AA8", 2)).join("") + r(46, 100, 30, 28, "#F3A548", 5) + line("M46 106Q34 106 34 114T46 122", "#F3A548", 5)],
};

// By the category the Markets page uses. Food has no category of its own there.
const KINDS = {
  bank: ["Banking", "Financial Services", "NBFC", "Insurance"], energy: ["Oil & Gas", "Chemicals"], power: ["Power"], car: ["Auto"],
  metal: ["Metals"], phone: ["Telecom"], tech: ["IT"], medicine: ["Pharma", "Healthcare"], build: ["Cement", "Construction", "Real Estate", "Infrastructure"],
  shop: ["Retail", "FMCG", "Consumer Durables", "Textiles"], move: ["Aviation"], gold: ["Jewellery"],
};
// Companies whose category says too little: railways and ports stand under
// Infrastructure, food and jewellery makers under FMCG and Consumer Durables.
const OWN = Object.fromEntries(Object.entries({
  move: "IRCTC CONCOR ADANIPORTS JSWINFRA GMRAIRPORT DELHIVERY BLUEDART RVNL IRCON IRFC RITES RAILTEL TITAGARH JWL SCI VRLLOG TCI TVSSCS WCIL",
  food: "NESTLEIND BRITANNIA TATACONSUM VBL ETERNAL SWIGGY UBL UNITDSPR CARLINDIA", gold: "TITAN KALYANKJIL", tech: "LTIM", car: "TATAMOTORS",
}).flatMap(([k, list]) => list.split(" ").map((s) => [s, k])));
/** Which picture stands for a stock. No company in the story: a newspaper. A
 *  company without a clear kind: the office. */
export function kindOf(sym) {
  const it = sym && getInstrument(sym);
  if (!it || it.kind === "ETF" || it.kind === "MF") return "market";
  if (OWN[sym]) return OWN[sym];
  if (it.sector === "Food") return "food";
  const c = getCanonicalCategory(it);
  return Object.keys(KINDS).find((k) => KINDS[k].includes(c)) || "office";
}
// Where the small card starts to look, so that the main thing stands in its middle.
const FROM = { metal: 84, food: 78, medicine: 78, phone: 44, office: 74, market: 70 };
/** Every scene once per page. The cards point at them. */
export const scenesHtml = () => `<svg class="n2-scenes" width="0" height="0" aria-hidden="true"><defs>${Object.entries(SCENE).map(([k, [bg, draw]]) => `<g id="n2s-${k}">${r(-600, -600, 1600, 1600, bg)}${draw()}</g>`).join("")}</defs></svg>`;
/** near: the small card, which shows the middle of the drawing. */
export function sceneHtml(kind, near) {
  return `<span class="n2-pic" aria-hidden="true"><svg viewBox="${near ? `${FROM[kind] || 62} -18 196 196` : "0 0 320 160"}" preserveAspectRatio="xMidYMid slice"><use href="#n2s-${kind}"/></svg></span>`;
}
