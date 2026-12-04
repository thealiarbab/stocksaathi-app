// Company logos for the pins in the new look.
//
// Every picture is our own file on our own site: /logos/<SYMBOL>.webp for a
// stock, /logos/amc/<house>.webp for a fund or an ETF (one per fund house).
// scripts/logos/ makes them from each company's own website, and each one is
// looked at before it ships. Nothing is asked of any other service.
//
// A pin is always drawn with its letters. The picture is laid over them once
// it has loaded and is taken away if it fails, so a slow or missing logo
// leaves the letters, never an empty box.
//
// The files are served to be kept for a year. LOGO_SET is in every address,
// so a new set of files is a new address and reaches everyone at once.
import { LOGO_SET, NO_LOGO, AMC_FILE, ETF_HOUSE } from "../data/logoList.js";

const shown = new Set();   // symbols whose picture has loaded since the page opened
const failed = new Set();  // symbols whose picture did not load

// "M&M" -> "M_M": the file name scripts/logos/publish.py writes.
const fileName = (symbol) => String(symbol).toUpperCase().replace(/[^A-Z0-9]/g, "_");
const house = (name) => (name ? `/logos/amc/${name}.webp?v=${LOGO_SET}` : "");

// The picture's address, or "" for a pin that keeps its letters.
export function logoSrc(symbol, inst) {
  if (!symbol || failed.has(symbol)) return "";
  if (inst?.kind === "MF") return house(AMC_FILE[inst.amc]);
  const etf = ETF_HOUSE.get(symbol);
  if (etf) return house(etf);
  if (inst?.kind === "ETF" || NO_LOGO.has(symbol)) return "";
  return `/logos/${fileName(symbol)}.webp?v=${LOGO_SET}`;
}

// True once the picture has loaded. A template reads this so that a redraw
// writes the same markup the page already has, and nothing blinks.
export function logoShown(symbol) {
  return shown.has(symbol);
}

// load and error do not bubble, so one listener in the capture phase serves
// every pin on every page.
function settle(e) {
  const img = e.target;
  if (!img || img.tagName !== "IMG" || !img.classList.contains("u-logo")) return;
  const symbol = img.dataset.logo;
  if (e.type === "load" && img.naturalWidth > 1) {
    shown.add(symbol);
    img.parentElement?.classList.add("has-logo");
  } else {
    failed.add(symbol);
    shown.delete(symbol);
    img.parentElement?.classList.remove("has-logo");
    img.remove();
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("load", settle, true);
  document.addEventListener("error", settle, true);
}
