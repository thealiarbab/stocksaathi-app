// The new look (UI revamp, December 2026). One switch, read once per page
// load: the inline script at the top of index.html copies
// localStorage["ss.ui2"] onto <html data-ui="2"> before the first paint, and
// css/ui.css styles only under that attribute. isUi2() reads the attribute,
// so the stylesheet and the page code cannot disagree inside one load.
//
//   seven quick taps on the logo   the other look, on this phone or computer.
//     No link and no account: signing in or out does not change it.
//   ?ui2=1 and ?ui2=0   on and off while working on the code. build/bundle.mjs
//     takes this out of the deployed pages.
//
// Without a choice in this browser, the page's inline script decides: off in
// the source files, on in the deployed pages when NEW_LOOK_FOR_ALL in
// build/bundle.mjs is true. A choice made here always wins.
import { pageLoads } from "../layers.js";
import { orderSending, whenNoOrder } from "./orderWay.js";

export const UI2_KEY = "ss.ui2";

export function isUi2() {
  try { return document.documentElement.getAttribute("data-ui") === "2"; } catch { return false; }
}

// New look: the pages that live under /portfolio?view= ("trades", "more",
// "inbox", "lately"); "" on Home and on every other address.
export function u2View() {
  return isUi2() && /^\/portfolio\/?$/.test(location.pathname) ? new URLSearchParams(location.search).get("view") || "" : "";
}

/** Offer the switch? In the new look always; in the old one only to a browser
 *  that came back from the new one, so nobody hears of it before a release. */
export function canSwitchLook() {
  if (isUi2()) return true;
  try { return localStorage.getItem(UI2_KEY) === "0"; } catch { return false; }
}

/** The student's own choice, kept in this browser. Loads the page again. */
let lookWaits = false;
export function chooseLook(on) {
  // Not in the middle of an order: the new page would say nothing about it.
  if (orderSending()) {
    if (lookWaits) return;
    lookWaits = true;
    import("../components/toast.js").then(({ toast }) => toast({ message: "One moment for your order. The look changes right after.", duration: 5000 })).catch(() => {});
    whenNoOrder(() => { lookWaits = false; chooseLook(on); }, { sendingOnly: true });
    return;
  }
  // telemetry.js writes the switch down before the page goes.
  try { dispatchEvent(new CustomEvent("ss:look", { detail: { from: isUi2() ? 2 : 1, to: on ? 2 : 1 } })); } catch {}
  try { localStorage.setItem(UI2_KEY, on ? "1" : "0"); } catch {}
  const u = new URL(location.href);
  u.searchParams.delete("ui2");
  pageLoads();
  if (u.href === location.href) location.reload();
  else location.replace(u.href);
}

const TAPS = 7, GAP_MS = 700;
let taps = 0, lastTap = 0;
/** Seven taps on the logo, each within 0.7 s of the one before, switch the
 *  look on this device. Listens on the page, so a redrawn top bar keeps it. */
export function watchLogoTaps() {
  document.addEventListener("click", (e) => {
    if (!e.target.closest?.(".brand-logo")) { taps = 0; return; }
    const now = Date.now();
    taps = now - lastTap <= GAP_MS ? taps + 1 : 1;
    lastTap = now;
    if (taps < TAPS) return;
    taps = 0;
    e.preventDefault();
    e.stopPropagation();
    chooseLook(!isUi2());
  }, true);
}
