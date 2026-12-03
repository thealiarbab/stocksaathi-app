// =============================================================================
// REALITY MODE: ravines.
//
// The owner's brief, in his words: not glass cracks across the screen, but
// ravines; "3d deep and from there it should glow"; and near the UI, not in
// the middle of the screen.
//
// So each crack is a gap split into a panel, starting at one of the panel's
// corners and tapering as it runs in. You look down into it at an angle:
//   * the opening is near black;
//   * inside it, each deeper layer is drawn narrower and pushed a little
//     further to one side, so the far wall shows and the near wall hides.
//     That shift is what makes it read as deep;
//   * the walls get redder towards the bottom, and the floor is the lamp:
//     red, then hot red, then a pale core where the gap is wide enough;
//   * a little of that light lands on the surface along the lips (three
//     stacked strokes, never a blur), and the lips catch a thin rim of it;
//   * past the point where the gap closes, a lit hairline runs on.
// Every fill is one flat colour.
//
// The ravines are pictures painted into the background of the panels they
// split (the portfolio head, the stat tiles, cards, the reveal card), so they
// sit under the text, take no clicks and cost nothing per frame. This file is
// loaded only for an account that shows the look (js/features/realityLook.js)
// or is watching the reveal.
// =============================================================================

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Which way the eye looks into the gap (screen direction of "deeper").
const VIEW = [0.5, 0.87];

// One ravine and its forks: a list of spines. Each spine point is
// [x, y, nx, ny, widthLeft, widthRight].
function grow(rnd, x, y, ang, len, mouth, level, out) {
  const spine = [];
  let done = 0, a = ang;
  while (true) {
    const t = Math.min(1, done / len);
    const w = mouth * Math.pow(1 - t, 0.5) * (t >= 1 ? 0 : 0.7 + rnd() * 0.6);
    const split = 0.46 + rnd() * 0.08;
    spine.push([x, y, -Math.sin(a), Math.cos(a), w * split, w * (1 - split)]);
    if (t >= 1) break;
    if (level < 2 && spine.length > 2 && t > 0.15 && t < 0.75 && rnd() < (level ? 0.16 : 0.3)) {
      grow(rnd, x, y, a + (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd() * 0.5), (len - done) * (0.3 + rnd() * 0.3), w * 0.7, level + 1, out);
    }
    const step = Math.max(6, Math.min(len - done, mouth * (0.7 + rnd() * 1.5)));
    a = ang + (a - ang) * 0.35 + (rnd() - 0.5) * 1.25;    // sharp corners, but it keeps its heading
    x += Math.cos(a) * step; y += Math.sin(a) * step;
    done += step;
  }
  out.push(spine);
  return out;
}

const n1 = (v) => v.toFixed(1);

// The outline of every spine at depth f (1 = the opening, towards 0 = the floor).
function outline(spines, f) {
  let d = "";
  for (const sp of spines) {
    const L = [], R = [];
    for (const [x, y, nx, ny, wl, wr] of sp) {
      const push = (1 - f) * (wl + wr) * 0.42;
      const sx = x + VIEW[0] * push, sy = y + VIEW[1] * push;
      L.push(`${n1(sx + nx * wl * f)} ${n1(sy + ny * wl * f)}`);
      R.push(`${n1(sx - nx * wr * f)} ${n1(sy - ny * wr * f)}`);
    }
    d += "M" + L.join("L") + "L" + R.reverse().join("L") + "Z";
  }
  return d;
}

// The lit hairline: the last stretch of each spine, and a little past its end.
function hairline(spines) {
  let d = "";
  for (const sp of spines) {
    const from = Math.max(0, Math.floor(sp.length * 0.55));
    const pts = sp.slice(from).map((p) => `${n1(p[0])} ${n1(p[1])}`);
    const a = sp[sp.length - 2] || sp[0], b = sp[sp.length - 1];
    pts.push(`${n1(b[0] + (b[0] - a[0]) * 0.6)} ${n1(b[1] + (b[1] - a[1]) * 0.6)}`);
    if (pts.length > 1) d += "M" + pts.join("L");
  }
  return d;
}

/**
 * A picture of ravines for one panel corner, as a CSS url().
 *   w, h      size of the picture in px
 *   cuts      [{ corner: "tl"|"tr"|"bl"|"br", deg, len, mouth }]: where each
 *             ravine starts, its angle away from the horizontal edge, its
 *             length and how wide it is at the edge
 *   lit       false = the power is off: the gap and its walls, no light
 */
export function ravineUrl({ w, h, cuts, seed, lit = true }) {
  const rnd = rng(seed);
  const spines = [];
  for (const c of cuts) {
    const th = (c.deg * Math.PI) / 180;
    const right = c.corner[1] === "r", bottom = c.corner[0] === "b";
    const ang = right ? (bottom ? Math.PI + th : Math.PI - th) : (bottom ? -th : th);
    // Start just outside the corner, so the mouth is open at the edge.
    grow(rnd, (right ? w : 0) - Math.cos(ang) * 6, (bottom ? h : 0) - Math.sin(ang) * 6, ang, c.len, c.mouth, 0, spines);
  }
  const lip = outline(spines, 1);
  const body = lit
    ? `<g fill="none" stroke="#F03E3E" stroke-linejoin="round"><path d="${lip}" stroke-width="18" stroke-opacity=".06"/><path d="${lip}" stroke-width="9" stroke-opacity=".13"/><path d="${lip}" stroke-width="3.5" stroke-opacity=".3"/></g>`
      + `<path d="${lip}" fill="#050102"/>`
      + `<path d="${outline(spines, 0.84)}" fill="#2A070A"/>`
      + `<path d="${outline(spines, 0.66)}" fill="#5C0F13"/>`
      + `<path d="${outline(spines, 0.46)}" fill="#A31D1F"/>`
      + `<path d="${outline(spines, 0.28)}" fill="#F03E3E"/>`
      + `<path d="${outline(spines, 0.16)}" fill="#FF8A75"/>`
      + `<path d="${outline(spines, 0.07)}" fill="#FFE1DA"/>`
      + `<path d="${lip}" fill="none" stroke="#FF8A75" stroke-width=".8" stroke-opacity=".6"/>`
      + `<path d="${hairline(spines)}" fill="none" stroke="#FF5A48" stroke-width="1" stroke-opacity=".85" stroke-linecap="round"/>`
    : `<path d="${lip}" fill="#050506"/>`
      + `<path d="${outline(spines, 0.84)}" fill="#1B1C21"/>`
      + `<path d="${outline(spines, 0.66)}" fill="#121317"/>`
      + `<path d="${outline(spines, 0.48)}" fill="#0A0B0D"/>`
      + `<path d="${lip}" fill="none" stroke="#3A3D48" stroke-width=".7"/>`
      + `<path d="${hairline(spines)}" fill="none" stroke="#050506" stroke-width="1" stroke-linecap="round"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** The reveal card: one ravine up from its bottom left corner, one down from its top right. */
export function cardRavines(lit) {
  return [
    ravineUrl({ w: 240, h: 130, seed: 31, lit, cuts: [{ corner: "bl", deg: 20, len: 200, mouth: 24 }] }),
    ravineUrl({ w: 150, h: 140, seed: 58, lit, cuts: [{ corner: "tr", deg: 55, len: 130, mouth: 18 }] }),
  ].join(",");
}

/**
 * Paint the ravines into the panels of the app. One style element, every rule
 * under html.rm-on, so it does nothing the moment the look is switched off.
 */
export function installRavines() {
  if (document.getElementById("rmc-style")) return;
  const at = (pos) => `background-repeat:no-repeat;background-position:${pos}`;
  const hero = [
    ravineUrl({ w: 460, h: 110, seed: 7, cuts: [{ corner: "br", deg: 7, len: 400, mouth: 26 }] }),
    ravineUrl({ w: 170, h: 160, seed: 19, cuts: [{ corner: "tr", deg: 60, len: 140, mouth: 20 }] }),
  ];
  const tile = [
    ["4n+1", "right bottom", ravineUrl({ w: 120, h: 80, seed: 101, cuts: [{ corner: "br", deg: 30, len: 92, mouth: 15 }] })],
    ["4n+2", "right top", ravineUrl({ w: 100, h: 80, seed: 202, cuts: [{ corner: "tr", deg: 38, len: 80, mouth: 13 }] })],
    ["4n+3", "right bottom", ravineUrl({ w: 110, h: 70, seed: 303, cuts: [{ corner: "br", deg: 18, len: 88, mouth: 14 }] })],
    ["4n", "right top", ravineUrl({ w: 100, h: 90, seed: 404, cuts: [{ corner: "tr", deg: 52, len: 84, mouth: 13 }] })],
  ];
  // Ordinary panels (main .card) get no ravine. The image sits under the
  // panel's content, and a chart drawn as SVG is see-through: on 3 Dec the
  // ravine ran across the price line on the stock page and the portfolio
  // chart, over table rows and over the Settings form. A short one kept to
  // the bottom padding was mostly covered by the rows and left a stray
  // sliver. The header and the tiles have empty corners by design.
  const s = document.createElement("style");
  s.id = "rmc-style";
  s.textContent = `html.rm-on .portfolio-hero{background-image:${hero.join(",")};${at("right bottom,right top")}}\n`
    + tile.map(([n, pos, url]) => `html.rm-on .portfolio-stats .stat-tile:nth-child(${n}){background-image:${url};${at(pos)}}`).join("\n")
    // Phone: a tile is about 165px wide, and the full-size ravine reached under
    // the digits of a longer amount (the Cash tile at 320 wide). Drawn smaller.
    + `\n@media (max-width:520px){html.rm-on .portfolio-stats .stat-tile{background-size:74px auto}}`
    + `\n@media print{html.rm-on .portfolio-hero,html.rm-on .portfolio-stats .stat-tile{background-image:none}}`;
  document.head.appendChild(s);
}
