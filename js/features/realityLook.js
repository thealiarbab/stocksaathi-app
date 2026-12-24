// =============================================================================
// REALITY MODE LOOK: who gets the themed app (css/components.css, html.rm-on).
//
//   1. An account an admin started on a different amount, once it has seen
//      the reveal (state.portfolio.realityMode). Always on, no switch. Before
//      that its portfolio page has an Enter Reality Mode button (rmEnterPending)
//      that plays the reveal; it works once and then becomes the badge.
//   2. An owner account that switched it on with the Reality Mode button on
//      its own portfolio page. Switching on plays the reveal as a preview and
//      then themes the app; the same button switches it off. That is the LOOK
//      only: no balance, flag or database row changes, and the choice is kept
//      in this browser (localStorage).
// Nobody else is affected by anything in this file.
// =============================================================================

import { getState, setSettings } from "../state.js";

const KEY = "ss.rm.owner.v1";

let _on = null, _ravines = false;
function ownerOn() {
  if (_on === null) {
    try { _on = localStorage.getItem(KEY) === "on"; } catch { _on = false; }
  }
  return _on;
}

/** Owner switch: on or off, kept on this device. Every page redraws. */
export function setOwnerRm(on) {
  _on = !!on;
  try { localStorage.setItem(KEY, _on ? "on" : "off"); } catch {}
  applyRmLook();
  try { setSettings({}); } catch {}
}

/**
 * True for an account whose reveal is waiting (an admin started it on another
 * amount and it has not watched the reveal yet). Its portfolio page shows the
 * Enter Reality Mode button; nothing plays until that button is pressed.
 */
export function rmEnterPending(s = getState()) {
  const pf = s?.portfolio;
  if (!s?.isAuthed || !pf || pf.revealPending !== true || pf.realityMode) return false;
  const start = Number(pf.startingCashPaise);
  return start > 0 && start !== 1_00_00_000;
}

/** True for an owner whose account is not really in Reality Mode. The portfolio
 *  page offers such an owner no way to turn the look on (hidden 24 Dec 2026, the
 *  owner's order); one who already has it on keeps the badge and can turn it off. */
export function rmOwnerSwitch(s = getState()) {
  return !!(s?.isAuthed && s.user?.isAdmin && !s.portfolio?.realityMode && !rmEnterPending(s));
}

/** True when this account shows the look. */
export function rmLookOn(s = getState()) {
  if (!s?.isAuthed) return false;
  return !!s.portfolio?.realityMode || (rmOwnerSwitch(s) && ownerOn());
}

/** Put the look on <html>. Cheap: called on every state change. */
export function applyRmLook(s = getState()) {
  const root = document.documentElement;
  const on = rmLookOn(s);
  if (root.classList.contains("rm-on") !== on) root.classList.toggle("rm-on", on);
  // The ravines split into the panels (js/features/realityCrack.js): loaded
  // only for an account that shows the look, so nobody else downloads it.
  // Its styles all sit under html.rm-on, so switching off needs nothing.
  if (!on || _ravines) return;
  _ravines = true;
  import("./realityCrack.js").then((m) => m.installRavines()).catch(() => { _ravines = false; });
}
