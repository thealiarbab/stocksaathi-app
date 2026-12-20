// Google Analytics 4 (and Microsoft Clarity, at the bottom). Loaded as a file because the CSP (script-src 'self')
// blocks inline scripts, same as va.js.
//
// Admin slugs are secrets, so GA never builds its own page views: the router
// sends each one with the path already redacted (trackablePath in router.js),
// and GA's per-hit kill switch is on whenever the URL is under /a/. That also
// stops GA's automatic history-change page views if they get switched on in
// the GA admin.
// Third-party scripts wait until the page has painted and gone quiet. On
// budget phones over mobile data they were competing with our own CSS and JS
// for the same bandwidth (home page: 2.8 s to main content at p75, 18 Oct).
window.ssAfterLoad = function (fn) {
  function idle() { (window.requestIdleCallback || function (f) { setTimeout(f, 1); })(fn, { timeout: 2000 }); }
  if (document.readyState === "complete") idle();
  else window.addEventListener("load", idle, { once: true });
};

(function () {
  var ID = "G-65CB0CZ1PX"; // GA4 measurement ID. Empty = analytics off.

  var noop = function () {};
  window.ssGa = { guard: noop, page: noop };
  if (!ID) return;

  var OFF = "ga-disable-" + ID;
  function guard(path) {
    window[OFF] = String(path || location.pathname).indexOf("/a/") === 0;
  }

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = gtag;
  guard();
  gtag("js", new Date());
  gtag("config", ID, { send_page_view: false });

  window.ssGa = {
    guard: guard,
    page: function (path) {
      guard();
      if (window[OFF]) return;
      gtag("event", "page_view", {
        page_location: location.origin + path,
        page_title: document.title,
      });
    },
  };

  window.ssAfterLoad(function () {
    var s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtag/js?id=" + ID;
    document.head.appendChild(s);
  });
})();

// Microsoft Clarity: heatmaps and session recordings. It lives in this file
// so every page that already loads GA gets it without touching the HTML.
//
// Clarity records the page address itself (no redacted path to hand it), so
// it is never started in a tab that opens on an admin page. Nothing in the
// app links to /a/, so an admin page is only ever reached by a fresh load.
// Password fields are always masked by Clarity; how much other text is
// masked is the project's masking mode, set in the Clarity dashboard.
(function () {
  var ID = "yzb63jvdw1"; // Clarity project ID. Empty = Clarity off.
  if (!ID || location.pathname.indexOf("/a/") === 0) return;

  window.clarity = window.clarity || function () {
    (window.clarity.q = window.clarity.q || []).push(arguments);
  };
  window.ssAfterLoad(function () {
    var s = document.createElement("script");
    s.async = true;
    s.src = "https://www.clarity.ms/tag/" + ID;
    document.head.appendChild(s);
  });
})();

// Google AdSense. Was a <script async> in every page's <head>.
// Only content pages load it. Auto ads cannot be kept out of a form, the
// coach chat or admin, so every other route never fetches the script.
(function () {
  // The one switch for ads on the whole site.
  //   "off"    no AdSense script, no ad slots.
  //   "auto"   the script on the pages below (auto ads, set in the AdSense
  //            dashboard); no fixed slots.
  //   "manual" the same, plus the fixed slots js/ads.js places on each page.
  //            A slot with an empty ID in js/ads.js is never placed.
  var ADS_MODE = "auto";
  var CLIENT = "ca-pub-6383385864830785";

  var EXACT = { "/": 1, "/stocks": 1, "/portfolio": 1, "/learn-stock-market": 1 };
  // Stock pages (/stocks/X) are left out until AdSense approves the site:
  // 426 pages built from one layout and data. Add "/stocks" back here to
  // put ads on them. The /stocks list page stays in EXACT.
  var PREFIX = ["/crash-replay", "/learn"]; // the page itself and anything under it
  // Pages that are only a login form to a visitor who is not signed in.
  // They carry ads for signed-in users only, so nobody ever gets the ad
  // script on a screen with no content of ours (Google's rule for ads on
  // screens without publisher content). Same rule for every visitor.
  var SIGNED_IN_ONLY = { "/portfolio": 1 };
  // Pages that never carry ads, whatever list above they fall under. The
  // Buffett remembrance is one. navigation.js (FULL_LOAD) does a full page
  // load into and out of these, so no ad script is ever on the page.
  var NO_ADS = { "/learn/warren-buffett-investing-lessons": 1 };
  function signedIn() {
    try {
      var raw = window.localStorage.getItem("ss.sb.session.v1");
      if (!raw) return false;
      var s = JSON.parse(raw);
      return !!(s && (s.refresh_token || (s.currentSession && s.currentSession.refresh_token)));
    } catch (e) { return false; }
  }
  window.ssAdsAllowed = function (path) {
    path = String(path || "/").replace(/\/+$/, "") || "/";
    if (NO_ADS[path]) return false;
    if (SIGNED_IN_ONLY[path] && !signedIn()) return false;
    if (EXACT[path]) return true;
    for (var i = 0; i < PREFIX.length; i++) {
      if (path === PREFIX[i] || path.indexOf(PREFIX[i] + "/") === 0) return true;
    }
    return false;
  };

  function allowedHere() {
    return location.pathname.indexOf("/a/") !== 0 && window.ssAdsAllowed(location.pathname);
  }

  // The script is fetched once per page load, on the first page of the visit
  // that may carry ads: the landing page, or a later in-app move into one.
  // A "not found" or error screen (main holds only an .empty-state) has no
  // content of ours, so it never fetches the script; css/main.css hides any
  // auto ad on such a screen when the script came with an earlier page.
  function noContent() { return !!document.querySelector("#main > .empty-state"); }
  // The check runs when the page has gone quiet; an in-app move may not have
  // drawn the new page yet, so a "not found" seen then is looked at again.
  var requested = false;
  var pending = false;
  var retries = 0;
  function load() {
    if (requested || pending || ADS_MODE === "off" || !allowedHere()) return;
    pending = true;
    window.ssAfterLoad(function () {
      pending = false;
      if (requested || !allowedHere()) return;
      if (noContent()) {
        if (retries++ < 3) setTimeout(load, 1500);
        return;
      }
      requested = true;
      var s = document.createElement("script");
      s.async = true;
      s.crossOrigin = "anonymous";
      s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + CLIENT;
      document.head.appendChild(s);
    });
  }

  // js/ads.js reads the mode and the client from here.
  window.ssAds = {
    mode: ADS_MODE,
    client: CLIENT,
    requested: function () { return requested; },
  };

  // In-app navigation keeps the script and any auto-placed units in the
  // DOM. This class hides them (css/main.css) on routes the list blocks.
  function sync() {
    document.documentElement.classList.toggle("ss-noads", !window.ssAdsAllowed(location.pathname));
  }
  sync();
  window.addEventListener("ss:navigate", function () { sync(); retries = 0; load(); });
  load();
})();
