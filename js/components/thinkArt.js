// =============================================================================
// THE DRAWING BESIDE SAATHI'S THINKING: Mumbai's market quarter in line art. The
// Sea Link with a taxi crossing it, the exchange tower and its neighbours, and a
// price line being drawn over the roofs. Every lookup that comes back lights two
// more windows, so the picture shows real progress, not a loop alone.
//
// One stroke width, flat colours from the page, no gradient and no glow. All
// movement is CSS (css/coach.css, "ts-art"), and stands still under "reduce motion".
// =============================================================================

// Windows in the order they light up, the tower first.
const WINDOWS = [
  [203, 24], [211, 32], [203, 40], [240, 50], [211, 48], [171, 54], [203, 56], [262, 44], [248, 58], [179, 62], [211, 64], [270, 52],
];

const cables = (x, top, deck, reach, n) => Array.from({ length: n }, (_, i) => {
  const d = ((i + 1) / n) * reach, y = top + i * 3;
  return `M${x} ${y}L${(x - d).toFixed(1)} ${deck}M${x} ${y}L${(x + d).toFixed(1)} ${deck}`;
}).join("");

export function thinkArt() {
  return `<svg class="ts-art" viewBox="0 0 300 80" aria-hidden="true" focusable="false">
    <path class="ta-line" pathLength="100" d="M2 44 18 38 30 42 46 28 60 34 76 22 92 30 108 18 124 26 140 14 156 22 172 16 188 24 204 10 220 18 238 8 254 16 272 6 298 12"/>
    <g class="ta-far"><path d="${cables(48, 30, 64, 34, 5)}${cables(112, 30, 64, 30, 5)}"/></g>
    <g class="ta-ink">
      <path d="M48 26 43 74M48 26 53 74M112 26 107 74M112 26 117 74M0 64H150"/>
      <path d="M164 74V48h22v26M197 74V18l5-4h13l5 4v56M197 28h23M197 36h23M197 44h23M197 52h23M197 60h23M208 14V7M232 74V44h22v30M256 74V38h20v36M256 38l10-7 10 7"/>
      <path d="M0 74H300"/>
    </g>
    <g class="ta-sea"><path d="M6 78h16M34 78h10M66 78h20M98 78h8M128 78h14"/></g>
    <g class="ta-win">${WINDOWS.map(([x, y], i) => `<rect x="${x}" y="${y - 2}" width="4" height="4" rx=".6" data-w="${i}"/>`).join("")}</g>
    <g class="ta-taxi"><path class="ta-cab" d="M0 62v-4h3l2-3h6l2 3h3v4z"/><circle cx="4" cy="62.4" r="1.5"/><circle cx="12" cy="62.4" r="1.5"/></g>
  </svg>`;
}

/** Two more windows for each lookup that came back. */
export function lightWindows(host, done) {
  host?.querySelectorAll("[data-w]").forEach((w) => {
    const on = Number(w.dataset.w) < 1 + done * 2;
    if (w.classList.contains("is-lit") !== on) w.classList.toggle("is-lit", on);
  });
}
