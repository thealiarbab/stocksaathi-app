// =============================================================================
// REALITY MODE LOOK: who gets the "armed" look, and with what settings.
//
// Two kinds of account get rm-on on <html> (the styles are in
// css/components.css):
//   1. an account an admin started on a different amount, once it has seen
//      the reveal (state.portfolio.realityMode): the look as designed;
//   2. an owner account that switched the look on for itself in the control
//      panel (js/features/capitalReveal.js, ?rm_debug=1). That is a preview
//      of the LOOK only: no balance, flag or database row changes, and the
//      choice lives in this browser's storage.
// Every tweak below (glow strength, hue, parts on or off) applies to the
// owner preview only. Nobody else is affected by anything in this file.
// =============================================================================

import { getState, setSettings } from "../state.js";

const KEY = "ss.rm.owner.v1";

export const RM_DEFAULTS = Object.freeze({
  on: false,        // the look, on this owner account, on this device
  line: true,       // lamp line across the top of the app
  badge: true,      // lit sign next to the balance
  tile: true,       // red line round the Cash tile
  glow: 1,          // 0 to 2: how far the light spreads (the lamps stay lit at 0)
  hue: 0,           // degrees: below 0 leans pink, above 0 leans orange
  sat: 1,           // colour strength
  breathe: 2,       // seconds for half a breath of the LED
  dim: 0.5,         // how far the room dims behind the reveal card
  speed: 1,         // reveal playback speed, 0.1 (slow motion) to 1
  amount: 100,      // rupees the reveal lands on
  reduced: false,   // play the reduced-motion version
  panel: false,     // keep the control panel on screen
  min: false,       // panel folded to a chip
});

let _prefs = null;
export function rmPrefs() {
  if (_prefs) return _prefs;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch {}
  _prefs = { ...RM_DEFAULTS };
  for (const k of Object.keys(RM_DEFAULTS)) if (typeof saved[k] === typeof RM_DEFAULTS[k]) _prefs[k] = saved[k];
  return _prefs;
}

/** Change settings, apply them, and let every page redraw (the badge is in the page's own markup). */
export function setRmPrefs(patch) {
  _prefs = { ...rmPrefs(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(_prefs)); } catch {}
  applyRmLook();
  try { setSettings({}); } catch {}
  return _prefs;
}
export function resetRmPrefs() {
  const keep = rmPrefs();
  return setRmPrefs({ ...RM_DEFAULTS, on: keep.on, panel: keep.panel, min: keep.min });
}

const isOwner = (s) => !!(s?.isAuthed && s.user?.isAdmin);

/** True when this account shows the look: a real Reality Mode account, or an owner previewing it. */
export function rmLookOn(s = getState()) {
  if (!s?.isAuthed) return false;
  return !!s.portfolio?.realityMode || (isOwner(s) && rmPrefs().on);
}

/** Put the look (and, for an owner, the tweaks) on <html>. Cheap: called on every state change. */
export function applyRmLook(s = getState()) {
  const root = document.documentElement;
  const on = rmLookOn(s);
  if (root.classList.contains("rm-on") !== on) root.classList.toggle("rm-on", on);
  const t = isOwner(s) ? rmPrefs() : null;      // tweaks are the owner's only
  const cls = { "rm-no-line": !!t && !t.line, "rm-no-badge": !!t && !t.badge, "rm-no-tile": !!t && !t.tile,
    "rm-tweak": !!t && (t.hue !== 0 || t.sat !== 1) };
  for (const [name, want] of Object.entries(cls)) if (root.classList.contains(name) !== want) root.classList.toggle(name, want);
  const vars = { "--rm-glow": t && t.glow !== 1 ? String(t.glow) : "", "--rm-hue": t && t.hue !== 0 ? `${t.hue}deg` : "",
    "--rm-sat": t && t.sat !== 1 ? String(t.sat) : "", "--rm-breathe": t && t.breathe !== 2 ? `${t.breathe}s` : "",
    "--rm-dim": t && t.dim !== 0.5 ? String(t.dim) : "" };
  for (const [name, val] of Object.entries(vars)) {
    if (root.style.getPropertyValue(name) === val) continue;
    if (val) root.style.setProperty(name, val); else root.style.removeProperty(name);
  }
}
