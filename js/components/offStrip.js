// New look: one line above the page while there is no internet, on the pages
// that show prices (Home, Markets, a stock). It says how old the prices are.
import { onQuotesUpdated } from "../data/marketData.js";
import { NAV_EVENT } from "../navigation.js";
import { u2View } from "../features/ui2.js";
import { icon } from "./icons.js";

let _at = 0;        // when the last price arrived in this visit
let _strip = null;

const clock = (ms) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
const hasPrices = () => /^\/(portfolio|stocks)(\/|$)/.test(location.pathname) && !u2View();

function draw() {
  const off = navigator.onLine === false && hasPrices();
  if (!off) { _strip?.remove(); _strip = null; return; }
  if (!_strip) {
    _strip = document.createElement("p");
    _strip.className = "n2-off";
    _strip.setAttribute("role", "status");
    document.getElementById("main")?.before(_strip);
  }
  _strip.innerHTML = `${icon("info", { size: 16 })}<span>No internet. ${_at ? `Prices are from ${clock(_at)}.` : "Prices are the last ones saved here."} Orders cannot be placed or cancelled.</span>`;
}

export function startOffStrip() {
  onQuotesUpdated(() => { if (navigator.onLine !== false) _at = Date.now(); });
  for (const name of ["online", "offline", NAV_EVENT]) window.addEventListener(name, draw);
  draw();
}
