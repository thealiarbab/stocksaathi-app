// =============================================================================
// NAVIGATION — History-API primitives. One import, and that file has none
// itself: any module (including db/sync.js, which the router transitively
// imports) can move the user without creating an import cycle.
//
// Every route change is announced as a window "ss:navigate" event. It replaces
// the old "hashchange" contract one-for-one: the router listens for it to
// render, and pages listen for it (usually { once: true }) to tear down timers
// and subscriptions when the user leaves. Like hashchange it is dispatched as a
// separate task, so a caller that navigates and then keeps running still sees
// the old page's DOM, exactly as before.
// =============================================================================

import { whenReady, onLayerEntry, pageLoads } from "./layers.js";

export const NAV_EVENT = "ss:navigate";

// URL of the last route announced. A popstate that lands on the same URL
// only went over a step inside the page (the full list on Markets) or a sheet
// (layers.js); re-rendering the page for it would rebuild whatever is on it.
let _lastUrl = typeof location !== "undefined" ? location.pathname + location.search : "";

// Pages the SPA never swaps in or out: moving into or out of one is a full
// page load. They carry no ads (ga.js NO_ADS), and an in-app move would keep
// the ad script and its auto-placed units from the previous page.
const FULL_LOAD = /^\/learn\/warren-buffett-investing-lessons\/?$/;

function announce() {
  _lastUrl = location.pathname + location.search;
  setTimeout(() => window.dispatchEvent(new Event(NAV_EVENT)), 0);
}

/**
 * Convert a legacy "#/path?q#frag" fragment into a clean URL string.
 * Returns null when the fragment is not a legacy route.
 *
 * Password-reset and signup emails sent before the switch point at
 * "/#/reset-password"; Supabase appends its own "#access_token=…&type=…"
 * fragment after that, so the legacy fragment can carry a second "#" (or a
 * "&" in older GoTrue builds). Everything from the token onwards is kept as the
 * new fragment, which is where supabase-js looks for it.
 */
export function cleanUrlFromLegacyHash(hash) {
  if (!hash || !hash.startsWith("#/")) return null;
  let rest = hash.slice(1);
  let frag = "";
  const tok = rest.search(/[#&](access_token|error|error_description|type|refresh_token)=/);
  if (tok !== -1) {
    frag = "#" + rest.slice(tok + 1);
    rest = rest.slice(0, tok);
  } else {
    const h = rest.indexOf("#");
    if (h !== -1) { frag = rest.slice(h); rest = rest.slice(0, h); }
  }
  const q = rest.indexOf("?");
  const path = (q === -1 ? rest : rest.slice(0, q)) || "/";
  const search = q === -1 ? "" : rest.slice(q);
  return path + search + frag;
}

// Google's own page sends people back to /login with the session, or the reason
// it did not work, in the fragment. supabase-js reads and clears it as soon as
// it starts, which can be before the login page's file has arrived: the page
// then found nothing and left a signed-in student on the login form. So it is
// noted here, when the first scripts run. Never the tokens.
let handoff = typeof location !== "undefined" && location.pathname === "/login" && /access_token=|error_description=/.test(location.hash)
  ? { why: new URLSearchParams(location.hash.slice(1)).get("error_description") } : null;

/** Did this page load come back from Google? Answers once: { why } or null. */
export function takeGoogleReturn() {
  const h = handoff;
  handoff = null;
  return h;
}

// The same for a reset email that goes over the sign-in service: it comes back
// to /reset-password with the session, or the reason there is none, in the
// fragment. The page compares the token with the session it finds.
let resetReturn = null;
if (typeof location !== "undefined" && location.pathname === "/reset-password" && /[#&](access_token|error|error_code|error_description)=/.test(location.hash)) {
  const p = new URLSearchParams(location.hash.slice(1));
  resetReturn = { token: (p.get("type") === "recovery" && p.get("access_token")) || "" };
}

/** Did this page load come back from a reset email? Answers once: { token } or null. */
export function takeResetReturn() {
  const r = resetReturn;
  resetReturn = null;
  return r;
}

/**
 * Rewrite a legacy "#/…" URL in place. Returns true if it did.
 * Uses replaceState so the old form never lands in the back stack.
 */
export function upgradeLegacyHash() {
  const clean = cleanUrlFromLegacyHash(location.hash);
  if (clean == null) return false;
  history.replaceState(history.state, "", clean);
  return true;
}

/**
 * Navigate to an in-app path ("/stocks/TCS", "/login?email=x"). A leading
 * "#" (legacy "#/x" callers, LLM-written links) is tolerated.
 *
 * Navigating to the URL you are already on is a no-op, matching the old
 * `location.hash = sameValue` behaviour that some pages rely on.
 */
export function go(path, { replace = false } = {}) {
  let target = String(path || "/");
  if (target.startsWith("#")) target = target.slice(1);
  if (!target.startsWith("/")) target = "/" + target;
  const here = location.pathname + location.search;
  if (target === here) return;
  whenReady(() => move(target, replace), replace);
}

function move(target, replace) {
  if (FULL_LOAD.test(location.pathname) || FULL_LOAD.test(target.split(/[?#]/)[0])) {
    pageLoads();
    if (replace || onLayerEntry()) location.replace(target); else location.assign(target);
    return;
  }
  // Before the URL changes, so no GA hit can carry an admin slug.
  window.ssGa?.guard(target);
  if (replace) history.replaceState(null, "", target);
  else history.pushState(null, "", target);
  announce();
}

let installed = false;

/**
 * Wire back/forward, legacy-hash upgrades after load (e.g. a "#/stocks/X"
 * link written by the coach), and same-origin link interception.
 *
 * `isAppPath(pathname)` tells us whether the SPA owns a path. Anything it does
 * not own (static files, /api, unknown paths) keeps a normal full navigation,
 * so the server stays the source of truth for 404s and assets.
 */
export function installNavigation(isAppPath) {
  if (installed) return;
  installed = true;

  window.addEventListener("popstate", () => {
    if (location.pathname + location.search === _lastUrl) return;
    if (FULL_LOAD.test(location.pathname) || FULL_LOAD.test(_lastUrl.split("?")[0])) {
      location.reload();
      return;
    }
    announce();
  });

  window.addEventListener("hashchange", () => {
    if (upgradeLegacyHash()) announce();
  });

  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.("a[href]");
    if (!a) return;
    if (a.hasAttribute("download")) return;
    const tgt = (a.getAttribute("target") || "").toLowerCase();
    if (tgt && tgt !== "_self") return;
    const raw = a.getAttribute("href");
    if (!raw) return;

    let target;
    if (raw.startsWith("#/")) {
      target = cleanUrlFromLegacyHash(raw);
    } else if (raw.startsWith("#")) {
      return;                               // in-page anchor (e.g. skip link)
    } else {
      let url;
      try { url = new URL(a.href, location.href); } catch { return; }
      if (url.origin !== location.origin) return;
      if (url.hash && url.pathname === location.pathname && url.search === location.search) return;
      target = url.pathname + url.search + url.hash;
    }
    if (!target) return;
    const pathname = target.split(/[?#]/)[0];
    if (!isAppPath(pathname)) return;
    e.preventDefault();
    go(target);
  });
}
