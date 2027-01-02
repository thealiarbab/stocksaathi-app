// =============================================================================
// APP ENTRY — Theme bootstrap, nav, coach, router, service worker.
// =============================================================================

import { getState, subscribe, setSetting, setSettings, switchUser, resolvedTheme } from "./state.js";
import { mountNav } from "./components/nav.js";
import { mountCoachLauncher } from "./components/coachLauncher.js";
import { mountEventMarquee } from "./components/eventMarquee.js";
import { mountRouter } from "./router.js";
import { installAds } from "./ads.js";
import { currentUser, refreshCurrentUser } from "./auth/accounts.js";
import { bootSync, loadAllFromDb } from "./db/sync.js";
import { sharesBehind } from "./data/splitDay.js";
import { getCachedQuotes, onQuotesUpdated, onSplitFound } from "./data/marketData.js";
import { startOrderEvents } from "./features/limitOrders.js";
import { startTelemetry } from "./features/telemetry.js";
import { installHumanCheck } from "./features/humanCheck.js";
import { showPendingNotices } from "./components/noticeModal.js";
import { mountAiExplainer } from "./features/aiExplainer.js";
import { mountCommandPalette, openCommandPalette } from "./components/commandPalette.js";
import { startServerTimeSync } from "./data/serverTime.js";
import { mountMarketStatusPopover } from "./features/marketStatusPopover.js";
import { ensureUniverseLoaded } from "./data/universe.js";
import { upgradeLegacyHash } from "./navigation.js";
import { ensureCoachStyles, ensureStylesheet, reloadForNewBuild } from "./features/styles.js";
import { toast } from "./components/toast.js";
import { captureOpen } from "./features/openTracking.js";
import { orderBusy, whenNoOrder } from "./features/orderWay.js";
import { applyRmLook, rmOwnerSwitch, rmLookOn, rmEnterPending, setOwnerRm } from "./features/realityLook.js";

// Old "#/…" links (bookmarks, shared URLs, emails sent before clean URLs) →
// clean path, before anything reads the URL. Runs ahead of the Supabase
// client's creation, so a legacy password-reset link's "#access_token=…"
// ends up in location.hash where supabase-js expects it.
upgradeLegacyHash();
// A push tap or email link (?ss_n= / ?ss_e=): count it, then clean the URL.
captureOpen();

// Theme ASAP to avoid flash
(function applyTheme() {
  document.documentElement.setAttribute("data-theme", resolvedTheme(getState().settings));
  // Follow the system switching (sunset, Control Centre) while nobody has
  // picked a theme; setSettings({}) re-renders the toggles' icons too.
  try {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (!getState().settings.themeChosen) setSettings({});
    });
  } catch {}
})();

// Load user-scoped state on boot (local immediately)
switchUser();
if (window.innerWidth < 1280 && getState().settings.coachPanelOpen) {
  setSetting("coachPanelOpen", false);
}

// Kick off the server-time sync early so the market-status badge has a
// trusted clock within a second of first paint. Non-blocking.
startServerTimeSync();

// Christmas 2026: snow, lights, hat, and until 28 December the closed shops card. It stays until Ali takes it out.
import("./features/snow.js").catch(() => {});

// Kick the Tier-2 universe fetch (universeFull.json, ~2700 rows / ~90 KB
// brotli'd). Non-blocking — pages can render curated-only immediately and
// listen for the ss:universe-loaded event to re-render when Tier-2 lands.
// SW-cached, so subsequent loads are free.
ensureUniverseLoaded();

// Visitor tracking (js/features/telemetry.js). Never allowed to break the app.
try { startTelemetry(); } catch (e) { console.warn("telemetry off:", e); }
// After telemetry (which also wraps fetch). Does nothing unless an AI call is
// answered "busy, challenge" during an abuse lockdown.
try { installHumanCheck(); } catch {}

let coachPanelLoad;
function canLoadCoachPanel() {
  const path = location.pathname || "/";
  return getState().isAuthed && !["", "/", "/login", "/register"].includes(path);
}

function syncCoachPanel() {
  if (!getState().settings.coachPanelOpen || !canLoadCoachPanel() || coachPanelLoad) return;
  coachPanelLoad = (async () => {
    const panelPromise = import("./components/coachPanel.js");
    await ensureCoachStyles();
    const panel = await panelPromise;
    panel.mountCoachPanel();
  })().catch((error) => {
    coachPanelLoad = undefined;
    // Tab still on the previous deploy: reload with the panel left open.
    if (reloadForNewBuild(error)) return;
    console.error("[coach] Failed to load Coach panel:", error);
    setSetting("coachPanelOpen", false);
    toast({ kind: "error", message: "Coach could not load. Please try again." });
  });
}

const componentPreload = document.getElementById("components-css-preload");
const componentStylesReady = componentPreload
  ? ensureStylesheet("components-stylesheet", "/css/components.css", "components-css-preload")
  : Promise.resolve();

let appMounted = false;
function mountApp() {
  if (appMounted) return;
  appMounted = true;
  mountEventMarquee();   // hides itself when no active events
  mountNav();
  mountCoachLauncher();
  mountAiExplainer();
  mountCommandPalette();
  mountMarketStatusPopover();
  mountRouter();
  installAds();
  subscribe(syncCoachPanel);
  window.addEventListener("ss:navigate", syncCoachPanel);
  syncCoachPanel();
}

// Wait briefly for the component styles so the first paint does not jump,
// but never let a slow or failed stylesheet keep the app from opening: an
// unstyled page still works, a blank one does not.
const STYLE_WAIT_MS = 2500;
Promise.race([
  componentStylesReady,
  new Promise((resolve) => setTimeout(resolve, STYLE_WAIT_MS)),
]).then(mountApp, mountApp);
componentStylesReady.catch((error) => {
  console.error("[app] Component stylesheet failed to load:", error);
  mountApp();
  toast({ kind: "error", message: "Some styles didn't load. Pull to refresh if the page looks off." });
});

// If Supabase is configured, boot cross-device sync + start the limit-order
// fill listener (the server fills orders; the tab only hears about it).
(async () => {
  try {
    await refreshCurrentUser();
    await bootSync();
    switchUser();
    startOrderEvents();
  } catch (e) { console.warn("Supabase boot skipped:", e); }
})();

// The morning of a split: a page that was open before it still has the old number
// of shares. Read them again as soon as a price comes in: once a minute at most, or
// after ten seconds, three times, when the server says that it has changed them.
let splitReadAt = 0, splitFast = 0;
const splitCheck = () => {
  const behind = sharesBehind(getState());
  if (!behind.length) return;
  const done = splitFast < 3 && Object.values(getCachedQuotes(behind)).some((q) => q.splitDone);
  if (Date.now() - splitReadAt < (done ? 10_000 : 60_000)) return;
  if (done) splitFast++;
  splitReadAt = Date.now();
  loadAllFromDb().catch(() => {});
};
onQuotesUpdated(splitCheck);
// A split found this morning: read again, so that the sums on the page count with it.
onSplitFound(() => { if (!currentUser()) return; splitReadAt = Date.now(); loadAllFromDb().catch(() => {}); });
window.addEventListener("ss:navigate", splitCheck);

// PRIVACY: drop any cached coach transcript that does not belong to whoever
// is signed in on this device right now.
//
// The coach caches (ss.chat.sessions.v1 / ss.coachchat.v1) are unscoped
// localStorage keys, and `/chat` is a PUBLIC route — so a signed-out browser
// was still rendering the previous user's entire conversation with the coach.
// Logout now clears them, but this covers the cases logout never sees: a
// session that expired on its own, a cache written before this fix shipped,
// and signing in as a different person on a shared device.
//
// Runs before anything can paint the chat. The server copy in coach_messages
// is untouched and re-hydrates on sign-in.
(async () => {
  try {
    let uid = null;
    try {
      const raw = localStorage.getItem("ss.sb.session.v1");
      uid = raw ? (JSON.parse(raw)?.user?.id ?? null) : null;
    } catch { uid = null; }
    const { enforceChatCacheOwner } = await import("./db/sync.js");
    enforceChatCacheOwner(uid);
    const { sweepDeviceData } = await import("./auth/deviceData.js");
    sweepDeviceData(uid);
  } catch (e) { console.warn("chat-cache owner check skipped:", e); }
})();

// Personal notices run on their OWN chain, deliberately not sequenced behind
// bootSync().
//
// They were chained after it at first, and a live test on a flaky network
// showed the cost: bootSync() never settled — no throw, so nothing was even
// logged — and the notice simply never appeared. Gating an apology on the
// slowest, most failure-prone step of boot is exactly backwards: the users
// owed one are the ones whose network and session were already misbehaving.
//
// showPendingNotices() reads its own Supabase client, is a no-op when there
// is nothing unseen or nobody is logged in, and swallows its own errors.
// A small delay keeps it from competing with first paint.
setTimeout(() => { showPendingNotices(); }, 1200);

// Achievements (owner preview, 13 Nov): toasts for what the server awarded
// while the user was away, and live ones after. Loaded only for owner
// accounts; starts once the signed-in owner is known.
setTimeout(() => {
  const go = () => {
    if (!getState()?.user?.id) return false;
    import("./achievements/ui.js").then((m) => m.startAchievements()).catch(() => {});
    return true;
  };
  if (!go()) { const off = subscribe(() => { if (go()) off(); }); }
}, 2500);

// "How did you hear about StockSaathi?" (22 Nov): the admin ?heard_debug=1
// preview on any page, and the one-time ask on /portfolio for any account
// that skipped it. The card's code loads only when one of those can apply;
// heard_config() on the server decides the rest (admin, switches, eligibility).
const heardCheck = () => {
  const u = getState()?.user;
  if (!u?.id) return false;
  if (!new URLSearchParams(location.search).has("heard_debug")) {
    if (!/^\/portfolio\/?$/.test(location.pathname)) return true;
    if (u.heardFrom || u.heardBackfillShownAt || !u.onboarded) return true;
    // One card at a time: the starting-capital reveal has the screen (or is
    // about to). This ask waits for a later visit to the page.
    if (getState().portfolio?.revealPending || document.querySelector(".cr-overlay")) return true;
  }
  import("./components/heardPopup.js").then((m) => m.heardOnRoute()).catch(() => {});
  return true;
};
setTimeout(() => {
  if (!heardCheck()) { const off = subscribe(() => { if (heardCheck()) off(); }); }
  window.addEventListener("ss:navigate", () => setTimeout(heardCheck, 700));
}, 1800);

// Starting-capital reveal ("Reality Mode", 2 Dec): an admin can start ONE
// account on a different amount (set_starting_capital on the server); that
// account then gets an Enter Reality Mode button on /portfolio that plays a
// one-time reveal. The flag arrives with
// the portfolio row the app loads anyway, so this costs every other account
// two property reads per state change and no request. The reveal's code
// loads only when that button is pressed, or for the owner preview
// (?preview=capital-reveal, owner accounts; checked again on the server).
const revealCheck = () => {
  const s = getState();
  // The quiet "armed" look for an account in Reality Mode (css: html.rm-on).
  // Owner accounts get the look too, to see it (js/features/realityLook.js).
  applyRmLook(s);
  if (!s?.user?.id) return;
  // The reveal never starts by itself (owner's order, 3 Dec): an account with
  // a pending reveal presses Enter Reality Mode on its portfolio page (the
  // click handler below). Only the owner preview link starts from here.
  if (!s.user.isAdmin || !/[?&]preview=capital-reveal(?:&|$)/.test(location.search)) return;
  import("./features/capitalReveal.js").then((m) => m.revealOnRoute()).catch(() => {});
};
setTimeout(() => {
  revealCheck();
  subscribe(revealCheck);
  window.addEventListener("ss:navigate", () => setTimeout(revealCheck, 250));
  // Owner accounts: the Reality Mode button on the owner's own portfolio.
  // Nothing is saved (preview), and the server is asked is_admin() first.
  document.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-rm-toggle], [data-rm-enter]");
    if (!btn) return;
    // An account whose reveal is waiting: the real one, played once.
    if (btn.hasAttribute("data-rm-enter")) {
      if (rmEnterPending()) import("./features/capitalReveal.js").then((m) => m.enterReality()).catch(() => {});
      return;
    }
    if (!rmOwnerSwitch()) return;
    // The button is a switch: off plays the reveal and then themes the app,
    // on switches the theme off again.
    if (rmLookOn()) { setOwnerRm(false); return; }
    import("./features/capitalReveal.js").then((m) => m.ownerPreview())
      .then((result) => { if (result === "done") setOwnerRm(true); }).catch(() => {});
  });
}, 900);

// Reactively sync theme
subscribe((s) => {
  document.documentElement.setAttribute("data-theme", resolvedTheme(s.settings));
});

// Service worker (offline) — auto-update so users aren't stuck on a
// months-old cached JS bundle. When a new SW installs, tell it to activate
// immediately and reload the page once.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    try {
      // Absolute path: with clean URLs a page can load at /stocks/TCS, where
      // "./sw.js" would resolve to /stocks/sw.js (404) and scope the worker
      // to /stocks/.
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
      // Periodic update check — long-open tabs catch up to recent
      // deploys without waiting for the browser's own 24h-capped
      // background update cycle. Pre-fix reg.update() ran exactly once
      // on window.load, so a tab parked overnight could keep serving
      // stale cached bundles past several deploys.
      // Not on load: the browser already re-fetches /sw.js on every page
      // load, so a second check there was a second CDN request per view.
      // Each check is one CDN request, so: every 30 min, and never while the
      // tab is hidden (a tab left open in the background cost 12 a hour).
      // Pages are network-first, so a deploy reaches the user on their next
      // page load anyway; this only catches a tab sitting on one page.
      const CHECK_EVERY_MS = 30 * 60 * 1000;
      let lastCheck = Date.now();
      const checkForUpdate = () => {
        if (document.visibilityState !== "visible") return;
        // A little under the interval, so timer jitter never skips a tick.
        if (Date.now() - lastCheck < CHECK_EVERY_MS - 60 * 1000) return;
        lastCheck = Date.now();
        reg.update().catch(() => {});
      };
      setInterval(checkForUpdate, CHECK_EVERY_MS);
      // Re-check on tab refocus — most common path back from
      // background. Catches the "I left my tab open yesterday and you
      // shipped 5 hotfixes overnight" case without waiting for the next
      // interval tick.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") checkForUpdate();
      });
      reg.addEventListener("updatefound", () => {
        const sw = reg.installing;
        if (!sw) return;
        sw.addEventListener("statechange", () => {
          if (sw.state === "installed" && navigator.serviceWorker.controller) {
            sw.postMessage("SKIP_WAITING");
          }
        });
      });
      let reloaded = false;
      let reloadWaitingForChat = false;
      let reloadWaitingForOrder = false;
      // Only an UPDATE should reload. On a visitor's very first load the page
      // starts uncontrolled; the new worker's clients.claim() still fires
      // controllerchange, which used to reload the page a few seconds after
      // a first-time visitor arrived, often mid-read or mid-click.
      const hadController = !!navigator.serviceWorker.controller;
      const safeReload = () => {
        if (!hadController) return;
        if (reloaded) return;
        const ae = document.activeElement;
        // Never in the middle of an order: the page would start afresh and say
        // nothing about it.
        if (orderBusy()) {
          if (reloadWaitingForOrder) return;
          reloadWaitingForOrder = true;
          whenNoOrder(() => { reloadWaitingForOrder = false; safeReload(); });
          return;
        }
        if (document.getElementById("chat-stop")) {
          if (reloadWaitingForChat) return;
          reloadWaitingForChat = true;
          const observer = new MutationObserver(() => {
            if (!document.getElementById("chat-stop")) {
              observer.disconnect();
              reloadWaitingForChat = false;
              safeReload();
            }
          });
          observer.observe(document.body, { childList: true, subtree: true });
          return;
        }
        const typing = ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable);
        if (typing) {
          if (ae.id === "chat-input" && typeof ae.value === "string") {
            try {
              sessionStorage.setItem("ss.sw-update-chat-draft.v1", JSON.stringify({
                path: location.pathname,
                value: ae.value,
                start: ae.selectionStart,
                end: ae.selectionEnd,
              }));
            } catch {
              ae.addEventListener("blur", reloadSoon, { once: true });
              return;
            }
          } else {
            ae.addEventListener("blur", reloadSoon, { once: true });
            return;
          }
        }
        reloaded = true;
        window.location.reload();
      };
      // He often leaves a field by tapping the order button: let that tap come first.
      const reloadSoon = () => setTimeout(safeReload, 1000);
      navigator.serviceWorker.addEventListener("controllerchange", safeReload);
    } catch (err) {
      console.warn("SW registration failed (non-critical):", err);
    }
  });
}

// Keyboard shortcuts
document.addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea, select")) return;
  if (e.key === "/" && location.pathname.startsWith("/stocks")) {
    e.preventDefault();
    document.querySelector("#stocks-search")?.focus();
  }
  if (e.key === "c" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    setSetting("coachPanelOpen", !getState().settings.coachPanelOpen);
  }
});

console.log("%cStockSaathi", "color: #00B386; font-size: 22px; font-weight: 800;");
console.log("%cInvest virtually. Learn for real. No external deps, fully offline-capable.",
  "color: #5C6473; font-size: 12px;");
