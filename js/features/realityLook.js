// =============================================================================
// REALITY MODE LOOK: who gets the "armed" look (css/components.css, html.rm-on).
//
//   1. An account an admin started on a different amount, once it has seen
//      the reveal (state.portfolio.realityMode).
//   2. An owner account, so the owner can see the look on his own portfolio.
//      That is the LOOK only: no balance, flag or database row changes.
//      /portfolio?rm=off hides it on this device, ?rm=on brings it back.
//      Tapping the badge plays the reveal as a preview (js/app.js).
// Nobody else is affected by anything in this file.
// =============================================================================

import { getState } from "../state.js";

const KEY = "ss.rm.owner.v1";

let _hidden = null;
function ownerHidden() {
  if (_hidden === null) {
    try {
      const q = new URLSearchParams(location.search).get("rm");
      if (q === "off" || q === "on") localStorage.setItem(KEY, q);
      _hidden = localStorage.getItem(KEY) === "off";
    } catch { _hidden = false; }
  }
  return _hidden;
}

/** True when an owner is looking at the look on an account that is not really in Reality Mode. */
export function rmOwnerPreview(s = getState()) {
  return !!(s?.isAuthed && s.user?.isAdmin && !s.portfolio?.realityMode && !ownerHidden());
}

/** True when this account shows the look. */
export function rmLookOn(s = getState()) {
  if (!s?.isAuthed) return false;
  return !!s.portfolio?.realityMode || rmOwnerPreview(s);
}

/** Put the look on <html>. Cheap: called on every state change. */
export function applyRmLook(s = getState()) {
  const root = document.documentElement;
  const on = rmLookOn(s);
  if (root.classList.contains("rm-on") !== on) root.classList.toggle("rm-on", on);
}
