// What the buy/sell form on a stock page holds right now, and the quantity
// box. One copy, shared by the page (js/pages/stockDetail.js) and the order
// code (./orderFlow.js, ./headsUp.js). Both read these names directly: an
// imported `let` always shows its newest value. Only this file can replace
// one, so the page calls setUi() and setQtySelectorHandle() to do it.
export let ui = {
  side: "BUY", qty: 1,
  timeframe: "1M",
  chartMode: "candle",   // "candle" | "area"
  orderType: "MARKET", limitPrice: 0,
  // Zoom state — only meaningful on the 1D intraday chart. scale=1 means
  // the whole session (09:15-15:30 IST) is visible. scale>1 zooms in,
  // centered on centerMs. manualPan=true once the user has explicitly
  // panned horizontally; disables the sticky-right-edge auto-follow.
  zoom: { scale: 1, centerMs: null, manualPan: false },
  // When zoomed in, overrides TF_MAP[timeframe].interval with a finer
  // granularity ("5m" default → "2m" → "1m" as scale climbs). null =
  // use the timeframe's default interval.
  interval: null,
};
export function setUi(next) { ui = next; }

export let qtySelectorHandle = null;
export function setQtySelectorHandle(handle) { qtySelectorHandle = handle; }
