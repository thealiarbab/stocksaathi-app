// Company logos for the pins in the new look.
//
// A pin is always drawn with its letters. For a stock on the checked list
// (js/data/logoList.js) the template adds a picture on top of them. The
// picture is shown once it has loaded and is taken away if it fails, so a
// slow or missing logo leaves the letters, never an empty box.
//
// The pictures go straight from the logo service to the visitor's browser.
// Its terms do not allow keeping copies on our own server, so there is no
// proxy, no download step and nothing to cache here; the browser keeps each
// one for a day. One address per stock, the same on every page, so a logo
// seen on Markets is already there on the stock page and on Home.
import { LOGO_ISIN, LOGO_SITE } from "../data/logoList.js";

const HOST = "https://cdn.brandfetch.io/";
// 128 px covers a 40 px pin on a 3x phone. "fallback/404" makes a missing
// logo fail instead of sending the service's own placeholder. The id at the
// end is public: the service's docs say it belongs in page code.
const TAIL = "/w/128/h/128/theme/dark/fallback/404/icon?c=1idlRo3wQEzhayMLDJF";

const shown = new Set();   // symbols whose picture has loaded since the page opened
const failed = new Set();  // symbols whose picture did not load

// The picture's address, or "" for a stock that keeps its letters.
export function logoSrc(symbol) {
  if (!symbol || failed.has(symbol)) return "";
  const site = LOGO_SITE[symbol];
  if (site) return `${HOST}domain/${site}${TAIL}`;
  const isin = LOGO_ISIN.get(symbol);
  return isin ? `${HOST}isin/${isin}${TAIL}` : "";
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
