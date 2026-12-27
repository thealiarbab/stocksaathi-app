// =============================================================================
// NAV — StockSaathi top navigation, auth-aware + mobile drawer.
// =============================================================================

import { getState, subscribe, setSetting, setSettings, resolvedTheme, getPortfolioValue, pricesOnWay, accountKnown } from "../state.js";
import { PRICE_ON_ITS_WAY } from "../data/splitDay.js";
import { logoutAccount } from "../auth/accounts.js";
import { formatRupees } from "../money.js";
import { marketStatus } from "../data/prices.js";
import { onQuotesUpdated, getQuoteBatch } from "../data/marketData.js";
import { navigate, currentRoute } from "../router.js";
import { switchUser } from "../state.js";
import { go } from "../navigation.js";
import { layerSwitch } from "../layers.js";
import { isUi2, chooseLook, canSwitchLook, watchLogoTaps, u2View } from "../features/ui2.js";
import { icon as lineIcon } from "./icons.js";

// A line icon (js/components/icons.js). Both looks use them; the emoji that
// stood in for icons were taken out of the current look on 20 Dec 2026.
const mark = (name, size = 20) => lineIcon(name, { size });
// The total in the top bar and the drawer. New look: the full figure, two decimals.
// "…" until the account is in: every state starts from ₹1,00,000, and that is not this student's total.
const pfText = (paise) => !accountKnown(getState()) ? "…" : pricesOnWay().length ? PRICE_ON_ITS_WAY : formatRupees(paise, isUi2() ? { showDecimals: true } : { compact: true });
// New look: the word a phone's top bar shows for the page it is on.
const PAGE_TITLES = {
  portfolio: "Home", stocks: "Markets", chat: "Coach", news: "News", "crash-replay": "Time Travel",
  "report-card": "Report card", settings: "Settings", learn: "Guides", "learn-stock-market": "Guides",
};
const onMore = () => ["more", "inbox", "lately"].includes(u2View());
const pageTitle = (seg) => ((onMore() && "More") || (isUi2() && U2_LABELS[seg]) || PAGE_TITLES[seg] || "StockSaathi");
// New look: the coach is called Saathi everywhere, and the first page is Home.
const U2_LABELS = { portfolio: "Home", chat: "Saathi", "crash-replay": "Crash replay" };

// The second line of a phone's top bar on Home (new look): the market's hours,
// and the total once the big number has scrolled away. Set by portfolio.js.
let navSub = { text: "", bar: null };
export function setNavSub([text, short] = [], bar = null) {
  const narrow = window.innerWidth <= 340;   // no room for the long words
  navSub = { text: narrow ? short : text, bar: bar && narrow ? { ...bar, move: "" } : bar };
  if (!text) document.documentElement.removeAttribute("data-u2past");
  const el = document.querySelector("[data-nav-sub]");
  if (el) { const html = navSubHtml(); if (el.innerHTML !== html) el.innerHTML = html; }
}
const navSubHtml = () => (navSub.text
  ? `<span class="a">${escapeHtml(navSub.text)}</span>${navSub.bar ? `<span class="b u-num" aria-hidden="true">${escapeHtml(navSub.bar.total)}${navSub.bar.move ? ` <i class="${navSub.bar.cls}">${escapeHtml(navSub.bar.move)}</i>` : ""}</span>` : ""}` : "");

const LINKS_AUTH = [
  { route: "portfolio", label: "Portfolio", ic: "home" },
  { route: "stocks",    label: "Markets",   ic: "markets" },
  { route: "news",      label: "News",      ic: "news" },
  { route: "chat",      label: "Coach Chat", ic: "saathi" },
  { route: "crash-replay", label: "Time Travel", ic: "replay" },
  { route: "report-card", label: "Report Card", ic: "card" },
  { route: "learn",       label: "Guides",    ic: "book" },
];

const LINKS_PUBLIC = [
  { route: "chat",         label: "Coach Chat", ic: "saathi" },
  { route: "crash-replay", label: "Time Travel", ic: "replay" },
  { route: "news",         label: "News",       ic: "news" },
  { route: "learn",        label: "Guides",     ic: "book" },
];

// Top bar on desktop. Leaderboard removed Apr 24 2026 — see router.js
// for the full reasoning. Report card and Settings live in the
// avatar dropdown since they're less frequently accessed.
const DESKTOP_TOP_AUTH = ["portfolio", "stocks", "news", "chat", "crash-replay", "learn"];

export function mountNav() {
  const root = document.getElementById("nav-root");
  if (!root) return;
  let lastStateKey = null;
  // The bar fits itself to the space it really has (13 Nov). Width breakpoints
  // kept failing: 1920px at 150% zoom is a 1280px page, and the same page
  // needs more room on one machine than another (fonts, browser font size,
  // a bigger portfolio number, the bell's badge). So nothing is decided by
  // screen width any more: after each render, resize or font load the bar
  // starts with everything shown and drops the least useful piece, one step
  // at a time, until nothing overflows. Steps (CSS: .nav-inner[data-fit]):
  //   1 shortcut hint  2 NSE pill  3 tighter links  4 portfolio pill
  //   5 "Ask" label    6 links move into the menu button
  const FIT_MAX = 6;
  const overflowing = (inner) => {
    const links = inner.querySelector(".nav-links");
    return inner.scrollWidth > inner.clientWidth + 1 ||
      (links && links.offsetParent !== null && links.scrollWidth > links.clientWidth + 1);
  };
  // A narrow phone shows the page's whole name: the Beta tag gives way, then the letters.
  function fitTitle() {
    const title = root.querySelector("[data-nav-title]"), tag = root.querySelector(".nav-head .nav-beta");
    if (!title || !tag) return;
    const cut = () => title.scrollWidth > title.clientWidth + 1;
    tag.hidden = false; title.classList.remove("long");
    if (cut()) tag.hidden = true;
    if (cut()) title.classList.add("long");
  }
  function fitNav() {
    const inner = root.querySelector(".nav-inner");
    if (!inner) return;
    let level = 0;
    inner.dataset.fit = "0";
    inner.dataset.tight = "0";
    while (level < FIT_MAX && overflowing(inner)) inner.dataset.fit = String(++level);
    // Phones, signed in (24 Nov): logo + Ask + theme + bell + account + menu
    // need 406px, so on a 360px phone the menu button sat off the screen and
    // none of the six steps above applies below 821px. Three more steps
    // (CSS: .nav-inner[data-tight]): 1 tighter gaps, 2 the theme button goes
    // (the account menu has a theme item), 3 the Ask button goes.
    let tight = 0;
    while (tight < 3 && overflowing(inner)) inner.dataset.tight = String(++tight);
    fitTitle();
  }
  let fitQueued = false;
  const queueFit = () => {
    if (fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(() => { fitQueued = false; fitNav(); });
  };
  const fitObserver = typeof ResizeObserver === "function" ? new ResizeObserver(queueFit) : null;
  fitObserver?.observe(root);
  // Zoom changes fire "resize": fit straight away (at most 7 layouts). The
  // observer above waits a frame, since changing the bar inside its own
  // callback logs a "ResizeObserver loop" error.
  window.addEventListener("resize", fitNav);
  watchLogoTaps();
  if (isUi2()) import("./offStrip.js").then((m) => m.startOffStrip()).catch(() => {});
  document.fonts?.ready?.then(fitNav).catch(() => {});
  // (Set up above the first render: render() calls fitNav.)
  render();
  // The portfolio figure (top bar pill and drawer card) is patched in place:
  // a trade, a price or a fund NAV arriving changes one text node, never the
  // whole bar. Prices do not go through state, so they have their own hook.
  subscribe((state) => {
    if (navStateKey(state) !== lastStateKey) render();
    else patchPortfolioValue();
  });
  onQuotesUpdated(patchPortfolioValue);
  window.addEventListener("ss:universe-loaded", patchPortfolioValue);
  window.addEventListener("ss:mf-universe-loaded", patchPortfolioValue);
  window.addEventListener("ss:navigate", updateActiveLinks);

  // Click-outside closes user dropdown
  document.addEventListener("click", (e) => {
    const dd = root.querySelector(".dropdown");
    if (dd && !dd.contains(e.target)) dd.classList.remove("open");
    const drawer = document.getElementById("nav-drawer");
    if (drawer?.classList.contains("open") &&
        !drawer.querySelector(".nav-drawer-panel").contains(e.target) &&
        !e.target.closest(".nav-burger") &&
        !e.target.closest("[data-mobile-menu]")) {
      // ^ also exclude the mobile bottom-nav "More" button — otherwise the
      // same click that opens the drawer bubbles up and closes it
      // immediately, making the button appear broken.
      closeDrawer();
    }
  });

  // Close drawer on escape + on hashchange
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDrawer();
  });
  window.addEventListener("ss:navigate", closeDrawer);

  function render() {
    const state = getState();
    lastStateKey = navStateKey(state);
    const active = currentRoute().name;
    // U3: tabs match on the first path segment. Matching the route NAME
    // never lit Home (route "") and never lit Markets on /stocks/TCS
    // ("stock-detail") or Replay on /crash-replay/COVID_2020.
    const seg = (location.pathname || "/").replace(/^\/+/, "").split("/")[0];
    const allLinks = state.isAuthed ? LINKS_AUTH
      : isUi2() ? [{ route: "stocks", label: "Markets", ic: "markets" }, ...LINKS_PUBLIC] : LINKS_PUBLIC;
    const topLinks = state.isAuthed
      ? allLinks.filter(l => DESKTOP_TOP_AUTH.includes(l.route))
      : allLinks;
    const pfValue = state.isAuthed ? getPortfolioValue(state) : 0;
    const ms = marketStatus();

    // Mobile bottom nav — 5 primary destinations (or 4 + a menu button).
    // CSS hides this on desktop (≥821px). The same `active` state highlights
    // the current route. Taps go directly to the route — no burger → drawer
    // → item indirection, which is what was causing the "laggy nav" feel on
    // Android phones.
    // Logged-out users don't have the Settings route or a dropdown, so the
    // only top-bar theme toggle we can offer them is the 36px nav-theme-toggle
    // button — which on narrow phones competes for space with Log in / Sign
    // up buttons in nav-right. To make dark-mode guaranteed-reachable in the
    // thumb-zone on mobile, slot a dedicated theme toggle into the mobile
    // bottom-nav for unauthed users (route === "__theme" is handled below
    // as a button instead of an anchor). Authed users already have the
    // drawer's "More" entry + Settings page + Settings → Appearance, so we
    // don't add a 6th item to their bottom nav.
    const themeIsDark = resolvedTheme(state.settings) === "dark";
    const themeLabel = themeIsDark ? "Light" : "Dark";
    const u2 = isUi2();
    // ui.css shortens the site footer for a signed-in student (data-in).
    document.documentElement.toggleAttribute("data-in", u2 && !!state.isAuthed);
    // New look: four tabs. Replay moves into More; signed out, Log in is the fourth.
    const mobileNavItems = u2
      ? (state.isAuthed
        ? [
            { route: "portfolio", label: "Home",    icon: lineIcon("home", { size: 22 }) },
            { route: "stocks",    label: "Markets", icon: lineIcon("markets", { size: 22 }) },
            { route: "chat",      label: "Saathi",  icon: lineIcon("saathi", { size: 22 }) },
            { route: "__menu",    label: "More",    icon: lineIcon("more", { size: 22 }) },
          ]
        : [
            { route: "",       label: "Home",    icon: lineIcon("home", { size: 22 }) },
            { route: "stocks", label: "Markets", icon: lineIcon("markets", { size: 22 }) },
            { route: "chat",   label: "Saathi",  icon: lineIcon("saathi", { size: 22 }) },
            { route: "login",  label: "Log in",  icon: lineIcon("user", { size: 22 }) },
          ])
      : state.isAuthed
      ? [
          { route: "portfolio",    label: "Home",    icon: lineIcon("home", { size: 22 }) },
          { route: "stocks",       label: "Markets", icon: lineIcon("markets", { size: 22 }) },
          { route: "chat",         label: "Coach",   icon: lineIcon("saathi", { size: 22 }) },
          { route: "crash-replay", label: "Replay",  icon: lineIcon("replay", { size: 22 }) },
          { route: "__menu",       label: "More",    icon: lineIcon("more", { size: 22 }) },
        ]
      : [
          // The header's theme toggle only looked "missing" because this bar
          // used to render inside the header and cover it (see below), so the
          // bar no longer needs its own Dark/Light slot.
          { route: "",             label: "Home",    icon: lineIcon("home", { size: 22 }) },
          { route: "stocks",       label: "Markets", icon: lineIcon("markets", { size: 22 }) },
          { route: "chat",         label: "Coach",   icon: lineIcon("saathi", { size: 22 }) },
          { route: "crash-replay", label: "Replay",  icon: lineIcon("replay", { size: 22 }) },
          { route: "login",        label: "Log in",  icon: lineIcon("user", { size: 22 }) },
        ];
    const mobileNavHtml = `
      <nav class="mobile-bottom-nav" aria-label="Primary">
        ${mobileNavItems.map(item => {
          const isActive = item.route === seg && !onMore();
          if (item.route === "__menu") {
            return `<button type="button" class="mbn-link ${onMore() ? "active" : ""}" data-mobile-menu aria-label="${isUi2() && getState().isAuthed ? "More" : "Open menu"}">
              <span class="mbn-link-icon" aria-hidden="true">${item.icon}</span>
              <span class="mbn-link-label">${item.label}</span>
            </button>`;
          }
          if (item.route === "__theme") {
            return `<button type="button" class="mbn-link" data-mobile-theme aria-label="Toggle dark mode">
              <span class="mbn-link-icon" aria-hidden="true">${item.icon}</span>
              <span class="mbn-link-label">${item.label}</span>
            </button>`;
          }
          return `<a href="/${item.route}" class="mbn-link ${isActive ? "active" : ""}">
            <span class="mbn-link-icon" aria-hidden="true">${item.icon}</span>
            <span class="mbn-link-label">${item.label}</span>
          </a>`;
        }).join("")}
      </nav>
    `;

    // The bottom tab bar lives OUTSIDE the header: .nav has backdrop-filter,
    // which makes it the containing block for position:fixed descendants, so
    // inside it the "bottom" bar was pinned to the header and covered the
    // logo, Ask and menu buttons on every phone.
    let mobileRoot = document.getElementById("mobile-nav-root");
    if (!mobileRoot) {
      mobileRoot = document.createElement("div");
      mobileRoot.id = "mobile-nav-root";
      document.body.appendChild(mobileRoot);
    }
    mobileRoot.innerHTML = mobileNavHtml;

    root.innerHTML = `
      <div class="nav-inner${u2 && state.isAuthed ? " nav-u2-in" : ""}">
        <a href="${state.isAuthed ? "/portfolio" : "/"}" class="brand-logo" aria-label="StockSaathi home">
          <span class="logo-mark" aria-hidden="true"><svg viewBox="0 0 64 64" width="22" height="22" style="display:block;"><path d="M16 40 L26 28 L34 36 L48 20" stroke="white" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="48" cy="20" r="3.5" fill="white"/></svg></span>
          <span>StockSaathi</span>
        </a>
        ${u2 && state.isAuthed ? `<div class="nav-head"><span class="nav-title" data-nav-title>${escapeHtml(pageTitle(seg))}</span>` : ""}
        ${u2 ? `<button type="button" class="nav-beta" data-look-info aria-label="New look, Beta. About it, and the way back to the old look" data-track="nav_beta">Beta</button>` : ""}
        ${u2 && state.isAuthed ? `<span class="nav-sub" data-nav-sub>${navSubHtml()}</span></div>` : ""}

        <nav class="nav-links" aria-label="Main navigation">
          ${topLinks.map(l => `
            <a href="/${l.route}" class="nav-link ${seg === l.route && !onMore() ? "active" : ""}">${(u2 && U2_LABELS[l.route]) || l.label}</a>
          `).join("")}
          ${!u2 && !state.isAuthed && canSwitchLook() ? `<button type="button" class="nav-link" data-look-switch data-track="look_switch_top">Try the new look</button>` : ""}
        </nav>

        <div class="nav-right">
          ${u2 ? `<a class="u-tap nav-u2-search" href="/stocks" aria-label="Search stocks" data-track="nav_search">${lineIcon("search")}</a>` : ""}
          <button id="cmdk-open-btn" class="nav-cmdk-btn" type="button" aria-label="Ask Saathi (Ctrl+K)" title="Ask Saathi  ⌘K">
            ${u2 ? `<span aria-hidden="true">${mark("saathi", 18)}</span>` : ""}
            <span class="nav-cmdk-label">Ask</span>
            <kbd class="nav-cmdk-kbd">⌘K</kbd>
          </button>
          ${themeToggleHtml(resolvedTheme(state.settings))}
          ${state.isAuthed ? `
            <div class="market-status" tabindex="0" aria-label="NSE market status" data-ms-state="${ms.state}">
              <span class="dot ${ms.open ? "" : ms.state === "pre-open" ? "preopen" : "closed"}"></span>
              <span class="muted">${isUi2() ? `NSE ${ms.state === "open" ? "open" : ms.state === "pre-open" ? "pre-open" : "closed"}` : `NSE · ${ms.state === "open" ? "Live" : ms.state === "pre-open" ? "Pre-open" : "Closed"}`}</span>
              <span class="dim text-xs" style="margin-left: 6px;">${escapeHtml(ms.istTime)}</span>
              <div class="market-status-pop" role="tooltip">
                <div class="ms-pop-head">
                  <span class="ms-pop-label">NSE · ${ms.state === "open" ? "Live" : ms.state === "pre-open" ? "Pre-open" : "Closed"}</span>
                  ${ms.degraded ? '<span class="ms-pop-dim">~</span>' : ""}
                </div>
                <div class="ms-pop-row"><span class="ms-pop-key">Now</span><span>${escapeHtml(ms.istDate)} · ${escapeHtml(ms.istTime)}</span></div>
                ${ms.state === "open"
                  ? `<div class="ms-pop-row"><span class="ms-pop-key">Closes</span><span>3:30 PM IST today</span></div>`
                  : `<div class="ms-pop-row"><span class="ms-pop-key">${ms.state === "pre-open" ? "Opens" : "Last close"}</span><span>${ms.state === "pre-open" ? "9:15 AM IST today" : escapeHtml(ms.lastCloseLabel || "—")}</span></div>`
                }
                ${ms.state !== "open" && ms.nextOpenLabel ? `<div class="ms-pop-row"><span class="ms-pop-key">Next open</span><span>${escapeHtml(ms.nextOpenLabel)}</span></div>` : ""}
                ${ms.isHoliday ? `<div class="ms-pop-row"><span class="ms-pop-key">Holiday</span><span>Yes</span></div>` : ""}
                <div class="ms-pop-row"><span class="ms-pop-key">Hours</span><span>Mon–Fri · 9:15 AM – 3:30 PM IST</span></div>
                <div class="ms-pop-foot">Clock is server-trusted. Changing your system time won't move it.</div>
              </div>
            </div>
            <div class="nav-cash" aria-label="Portfolio value">
              <span class="label">Portfolio</span>
              <span class="val tabular" data-pf-value>${pfText(pfValue)}</span>
            </div>
            <span id="nav-bell-slot" class="nav-bell-slot"></span>
            <div class="dropdown" id="user-dd">
              <button class="nav-avatar" id="user-avatar" aria-label="Account menu" aria-expanded="false">
                ${initials(state.user.displayName || state.user.username)}
              </button>
              <div class="dropdown-menu" role="menu">
                <div style="padding: 10px 12px;">
                  <div class="font-semi">${escapeHtml(state.user.displayName || "")}</div>
                  <div class="muted text-xs">@${escapeHtml(state.user.username || "")}</div>
                </div>
                <div class="dropdown-divider"></div>
                <a class="dropdown-item" href="/report-card">${mark("card", 18)} Report card</a>
                ${state.user.id ? `<a class="dropdown-item" href="/report-card#achievements"><svg class="nav-pin" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" style="vertical-align:-3px;margin-right:2px"><circle cx="8" cy="8.6" r="6.6" fill="#8A6110"/><circle cx="8" cy="7.6" r="6.6" fill="#E8B62E"/><circle cx="8" cy="7.6" r="4.9" fill="#1FD1A1"/><path d="M5.2 7.8 7.2 9.8 10.9 5.6" fill="none" stroke="#FFF4DC" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg> Achievements</a>` : ""}
                <a class="dropdown-item" href="/settings">${mark("tune", 18)} Settings</a>
                <button class="dropdown-item" type="button" data-theme-item>${resolvedTheme(state.settings) === "dark" ? `${mark("sun", 18)} Light mode` : `${mark("moon", 18)} Dark mode`}</button>
                ${canSwitchLook() ? `<button class="dropdown-item" type="button" data-look-switch data-track="look_switch_menu">${mark("replay", 18)} ${u2 ? "Back to the old look" : "Try the new look (Beta)"}</button>` : ""}
                <div class="dropdown-divider"></div>
                <button class="dropdown-item danger" id="logout-btn">Log out</button>
              </div>
            </div>
          ` : `
            <a href="/login" class="btn btn-ghost btn-sm nav-auth-btn">Log in</a>
            <a href="/register" class="btn btn-primary btn-sm nav-auth-btn">Sign up</a>
          `}
          <button class="nav-burger" aria-label="Open menu" id="nav-burger-btn">
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M4 7h16M4 12h16M4 17h16"/>
            </svg>
          </button>
        </div>
      </div>
    `;

    ensureDrawer();
    renderDrawer(state, allLinks, seg, pfValue, ms);

    // Fit now (before paint, no flash) and again whenever the right side
    // changes size: the bell mounts later, the portfolio number changes.
    fitNav();
    if (fitObserver) {
      if (render.right) fitObserver.unobserve(render.right);
      render.right = root.querySelector(".nav-right");
      if (render.right) fitObserver.observe(render.right);
    }

    // Notification bell (owner preview): loaded only for those accounts.
    const bellSlot = root.querySelector("#nav-bell-slot");
    if (bellSlot) import("./bell.js").then((m) => m.mountBell(bellSlot)).catch(() => {});

    const avatar = root.querySelector("#user-avatar");
    const dd = root.querySelector("#user-dd");
    avatar?.addEventListener("click", (e) => {
      e.stopPropagation();
      dd.classList.toggle("open");
      avatar.setAttribute("aria-expanded", dd.classList.contains("open"));
    });
    root.querySelector("#logout-btn")?.addEventListener("click", async (e) => {
      // Disable while pending so a double-click can't fire two parallel
      // signOut requests + race the navigation. Logout button text gets
      // a brief 'Signing out...' so the user has feedback if signOut
      // happens to be slow (sub-3s expected, 3s hard timeout in
      // logoutAccount itself).
      const btn = e.currentTarget;
      if (btn.dataset.busy === "1") return;
      btn.dataset.busy = "1";
      const orig = btn.textContent;
      btn.textContent = "Signing out…";
      try {
        await logoutAccount();
      } finally {
        import("../features/notifications.js").then((m) => m.resetInbox()).catch(() => {});
        switchUser();
        navigate("/");
        // Best-effort restore (the nav re-renders on navigate so this
        // is mostly defensive in case the nav-rerender doesn't fire).
        try { btn.textContent = orig; btn.dataset.busy = "0"; } catch {}
      }
    });
    root.querySelector("#nav-burger-btn")?.addEventListener("click", openDrawer);
    // Mobile bottom nav "More" button opens the same drawer as the top-bar
    // burger — keeps the full nav menu reachable in one tap from anywhere.
    mobileRoot.querySelector("[data-mobile-menu]")?.addEventListener("click", openMenu);
    mobileRoot.querySelector("[data-mobile-theme]")?.addEventListener("click", toggleTheme);
    root.querySelector("#theme-toggle-btn")?.addEventListener("click", toggleTheme);
    root.querySelector("[data-theme-item]")?.addEventListener("click", toggleTheme);
    root.querySelector("[data-look-switch]")?.addEventListener("click", () => chooseLook(!isUi2()));
    root.querySelector("[data-look-info]")?.addEventListener("click", aboutNewLook);
    root.querySelector("#cmdk-open-btn")?.addEventListener("click", () => {
      import("./commandPalette.js").then(m => m.openCommandPalette());
    });
  }

  function updateActiveLinks() {
    const seg = (location.pathname || "/").replace(/^\/+/, "").split("/")[0];
    const links = [
      ...root.querySelectorAll(".nav-link"),
      ...document.querySelectorAll("#nav-drawer .drawer-link[href]"),
    ];
    for (const link of links) {
      const linkSeg = new URL(link.href, location.origin).pathname.replace(/^\/+/, "").split("/")[0];
      const active = linkSeg === seg && !onMore();
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    const title = root.querySelector("[data-nav-title]");
    if (title) { title.textContent = pageTitle(seg); fitTitle(); }
    const mobileRoot = document.getElementById("mobile-nav-root");
    for (const link of mobileRoot?.querySelectorAll(".mbn-link[href]") || []) {
      const linkSeg = new URL(link.href, location.origin).pathname.replace(/^\/+/, "").split("/")[0];
      link.classList.toggle("active", linkSeg === seg && !onMore());
    }
    mobileRoot?.querySelector("[data-mobile-menu]")?.classList.toggle("active", onMore());
  }
}

// Site-wide theme toggle. Accessible from every page without diving into
// Settings. State change propagates via the existing subscribe() wired
// in app.js, which flips the <html data-theme="…"> attribute, which all
// CSS vars are keyed off.
function toggleTheme() {
  const next = resolvedTheme(getState().settings) === "dark" ? "light" : "dark";
  setSettings({ theme: next, themeChosen: true });
}

// The Beta tag beside the logo: what it is, and the way back.
async function aboutNewLook() {
  const { openSheet } = await import("./pickSheet.js");
  openSheet({
    title: "New look, Beta",
    className: "nav-beta-sheet",
    html: `<p>This is the new StockSaathi. We are still finishing some pages. Your portfolio, trades and chats are the same in both looks.</p>
      <button type="button" class="u-pb" data-look-stay>Keep the new look</button>
      <button type="button" class="nav-beta-back" data-look-back data-track="look_switch_beta">Back to the old look</button>`,
    onMount: (card, close) => {
      card.querySelector("[data-look-stay]").addEventListener("click", () => close(null));
      card.querySelector("[data-look-back]").addEventListener("click", () => chooseLook(false));
    },
  });
}

function themeToggleHtml(theme) {
  const isDark = (theme || "light") === "dark";
  // Sun icon when dark (click → go light), moon when light (click → go dark).
  const icon = isDark
    ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`
    : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
  return `<button id="theme-toggle-btn" class="nav-theme-toggle" type="button" aria-label="${isDark ? "Switch to light mode" : "Switch to dark mode"}" title="${isDark ? "Switch to light mode" : "Switch to dark mode"}">${icon}</button>`;
}

// ---------------------------------------------------------------------------
// Mobile drawer
// ---------------------------------------------------------------------------

function ensureDrawer() {
  if (document.getElementById("nav-drawer")) return;
  const drawer = document.createElement("div");
  drawer.id = "nav-drawer";
  drawer.className = "nav-drawer";
  drawer.setAttribute("role", "dialog");
  drawer.setAttribute("aria-modal", "true");
  drawer.setAttribute("aria-hidden", "true");
  drawer.innerHTML = `
    <div class="nav-drawer-backdrop" data-close></div>
    <div class="nav-drawer-panel"></div>
  `;
  document.body.appendChild(drawer);
  drawer.querySelector("[data-close]").addEventListener("click", closeDrawer);
}

function navStateKey(state) {
  return JSON.stringify([
    state.isAuthed,
    state.user?.id,
    state.user?.displayName,
    state.user?.username,
    state.user?.isAdmin,      // owners get the Achievements menu item
    // Not the portfolio value: that is patched in place (patchPortfolioValue).
    resolvedTheme(state.settings),
  ]);
}

// The portfolio figure in the top bar and the drawer: the same total as the
// portfolio page (getPortfolioValue: cash + holdings at real prices + cash
// held for pending orders). Rewrites the text only when it changed.
function patchPortfolioValue() {
  const state = getState();
  if (!state.isAuthed) return;
  const text = pfText(getPortfolioValue(state));
  for (const el of document.querySelectorAll("[data-pf-value]")) {
    if (el.textContent !== text) el.textContent = text;
  }
}

function renderDrawer(state, allLinks, active, pfValue, ms) {
  const drawer = document.getElementById("nav-drawer");
  if (!drawer) return;
  const panel = drawer.querySelector(".nav-drawer-panel");
  panel.innerHTML = `
    <div class="drawer-head">
      <div class="brand-logo">
        <span class="logo-mark" aria-hidden="true"><svg viewBox="0 0 64 64" width="22" height="22" style="display:block;"><path d="M16 40 L26 28 L34 36 L48 20" stroke="white" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="48" cy="20" r="3.5" fill="white"/></svg></span>
        <span>StockSaathi</span>
      </div>
      <button class="btn btn-ghost btn-icon" aria-label="Close menu" data-close-drawer>${mark("close")}</button>
    </div>

    ${state.isAuthed ? `
      <div class="drawer-stat">
        <div class="muted text-xs" style="text-transform: uppercase; letter-spacing: 0.05em;">Portfolio</div>
        <div class="val" data-pf-value>${pfText(pfValue)}</div>
        <div class="text-xs ${ms.open ? "up" : "muted"}" style="margin-top: 4px;">
          ${ms.open ? "● NSE open" : ms.state === "pre-open" ? "◐ NSE pre-open" : "○ NSE closed"} · ${ms.istDate} · ${ms.istTime}
          ${ms.state !== "open" && ms.nextOpenLabel ? `<br><span class="dim">${ms.nextOpenLabel}</span>` : ""}
          ${ms.isHoliday ? '<br><span class="dim">Holiday today</span>' : ""}
        </div>
      </div>
    ` : ""}

    <div class="drawer-section">Navigate</div>
    ${allLinks.map(l => `
      <a href="/${l.route}" class="drawer-link ${active === l.route ? "active" : ""}" data-close-on-click>
        <span>${mark(l.ic)} ${(isUi2() && U2_LABELS[l.route]) || l.label}</span>
        <span class="muted">${mark("next", 18)}</span>
      </a>
    `).join("")}

    <div class="drawer-divider"></div>
    <button class="drawer-link" id="drawer-theme-toggle" type="button" style="text-align: left;">
      <span>${resolvedTheme(state.settings) === "dark" ? `${mark("sun")} Light mode` : `${mark("moon")} Dark mode`}</span>
      <span class="muted">${isUi2() ? "" : "↔"}</span>
    </button>
    ${canSwitchLook() ? `<button class="drawer-link" data-look-switch data-track="look_switch_drawer" type="button">
      <span>${mark("replay")} ${isUi2() ? "Back to the old look" : "Try the new look (Beta)"}</span>
    </button>` : ""}

    ${state.isAuthed ? `
      <div class="drawer-divider"></div>
      <div class="drawer-section">${escapeHtml(state.user.displayName || state.user.username || "")}</div>
      ${state.user.id ? `<a href="/report-card#achievements" class="drawer-link" data-close-on-click>
        <span><svg class="nav-pin" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" style="vertical-align:-3px;margin-right:2px"><circle cx="8" cy="8.6" r="6.6" fill="#8A6110"/><circle cx="8" cy="7.6" r="6.6" fill="#E8B62E"/><circle cx="8" cy="7.6" r="4.9" fill="#1FD1A1"/><path d="M5.2 7.8 7.2 9.8 10.9 5.6" fill="none" stroke="#FFF4DC" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg> Achievements</span>
        <span class="muted">›</span>
      </a>` : ""}
      <a href="/settings" class="drawer-link" data-close-on-click>
        <span>${mark("tune")} Settings</span>
        <span class="muted">›</span>
      </a>
      <button class="drawer-link" id="drawer-logout" style="text-align: left; color: var(--down-ink);">
        <span>${mark("leave")} Log out</span>
      </button>
    ` : `
      <div class="drawer-divider"></div>
      <a href="/login" class="drawer-link" data-close-on-click>
        <span>Log in</span>
        <span class="muted">›</span>
      </a>
      <a href="/register" class="drawer-link" data-close-on-click style="color: var(--brand);">
        <span>Create account</span>
        <span class="muted">›</span>
      </a>
    `}
  `;

  panel.querySelectorAll("[data-close-on-click]").forEach(el =>
    el.addEventListener("click", closeDrawer)
  );
  panel.querySelector("[data-close-drawer]")?.addEventListener("click", closeDrawer);
  panel.querySelector("#drawer-theme-toggle")?.addEventListener("click", toggleTheme);
  panel.querySelector("[data-look-switch]")?.addEventListener("click", () => chooseLook(!isUi2()));
  panel.querySelector("#drawer-logout")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.busy === "1") return;
    btn.dataset.busy = "1";
    const orig = btn.textContent;
    btn.textContent = "Signing out…";
    try {
      await logoutAccount();
    } finally {
      switchUser();
      closeDrawer();
      navigate("/");
      try { btn.textContent = orig; btn.dataset.busy = "0"; } catch {}
    }
  });
}

/** The fourth tab. New look, signed in: the page More. Else the drawer. */
function openMenu() {
  if (!isUi2() || !getState().isAuthed) { openDrawer(); return; }
  if (u2View() !== "more") { go("/portfolio?view=more"); return; }
  window.scrollTo({ top: 0 });
}
/** Log out from a page (More). */
export async function logOut() {
  try { await logoutAccount(); } finally {
    import("../features/notifications.js").then((m) => m.resetInbox()).catch(() => {});
    switchUser();
    navigate("/");
  }
}

function openDrawer() {
  const drawer = document.getElementById("nav-drawer");
  if (!drawer) return;
  drawer.classList.add("open");
  drawerLayer(true);
  drawer.setAttribute("aria-hidden", "false");
  document.body.classList.add("scroll-lock");
  // Opened from a page that never asked for the holdings' prices: ask once.
  // What comes back lands in the quote cache and patches the figure.
  const st = getState();
  const syms = st.isAuthed ? Object.keys(st.holdings || {}) : [];
  if (syms.length) getQuoteBatch(syms).catch(() => {});
}
const drawerLayer = layerSwitch(() => closeDrawer());
function closeDrawer() {
  drawerLayer(false);
  const drawer = document.getElementById("nav-drawer");
  if (!drawer) return;
  drawer.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
  document.body.classList.remove("scroll-lock");
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
function initials(name) {
  if (!name) return "S";
  const parts = String(name).trim().split(/\s+/);
  return (parts[0][0] + (parts[1]?.[0] || "")).toUpperCase();
}

function escapeHtml(s) { const d = document.createElement("div"); d.textContent = String(s ?? ""); return d.innerHTML; }
