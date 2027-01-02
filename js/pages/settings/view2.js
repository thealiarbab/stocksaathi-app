// =============================================================================
// Settings, new look: how the page and its two sheets look. What the controls
// do stays in js/pages/settings.js, which finds them by the same names in both
// looks: #push-toggle, #logout-btn2, #logout-all-btn, #export-btn,
// #delete-account-btn, [data-theme], [data-secnav] a, #profile-form, #pw-form.
// Drawn after the app's own page (handover/settings.md).
// =============================================================================

import { icon } from "../../components/icons.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";

export const CHIPS = [
  ["profile", "Profile"], ["account", "Account"], ["appearance", "Look"], ["notifications", "Alerts"],
  ["data", "Your data"], ["danger", "Danger zone"], ["about", "About"],
];

const FACTS = [["school", "School", "profile-school"], ["classCode", "Class code", "profile-class"], ["city", "City", "profile-city"], ["age", "Age", "profile-age"]];

const box = (name, tone = "") => `<span class="e2-ico${tone ? ` ${tone}` : ""}">${icon(name, { size: 20 })}</span>`;
const words = (title, sub) => `<span class="who"><b data-label>${title}</b>${sub ? `<span>${sub}</span>` : ""}</span>`;
const next = icon("next", { size: 20 });

export function profileCard2({ user, facts, initials, color, risk, risks }) {
  const joined = user.createdAt && Number.isFinite(new Date(user.createdAt).getTime())
    ? `<span>Joined ${new Date(user.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>` : "";
  const name = user.displayName || user.username;
  return `<section class="e2-card" id="profile">
    <button type="button" class="e2-me" data-edit="profile-name" data-track="settings_edit" aria-label="Edit profile, ${escapeAttr(name)}">
      <span class="e2-face ${color}" aria-hidden="true">${escapeHtml(initials)}</span>
      <span class="who"><b>${escapeHtml(name)}</b><span>@${escapeHtml(user.username)}</span>${joined}</span><span class="e2-pill">Edit</span>
    </button>
    <div class="e2-nums">
      <a href="/report-card" data-num="grade"><b class="u-num"><i class="skeleton"></i></b><span>Report card</span></a>
      <a href="/portfolio?view=trades" data-num="trades"><b class="u-num"><i class="skeleton"></i></b><span>Trades</span></a>
      <a href="/report-card#achievements" data-num="pins"><b class="u-num"><i class="skeleton"></i></b><span>Pins</span></a>
    </div>
    <div class="e2-facts">${FACTS.map(([k, label, field]) => {
      const v = facts[k];
      return `<div><span>${label}</span>${v == null || v === ""
        ? `<button type="button" data-edit="${field}" aria-label="Add ${label.toLowerCase()}">+ Add</button>`
        : `<button type="button" class="full" data-edit="${field}" aria-label="${label}: ${escapeAttr(v)}. Edit">${escapeHtml(String(v))}</button>`}</div>`;
    }).join("")}</div>
    <div class="e2-risk">
      <p id="e2-risk-l"><b>Risk style</b> Saathi tunes its coaching to this</p>
      <div class="e2-seg" role="radiogroup" aria-labelledby="e2-risk-l">
        ${risks.map(([v, l]) => `<button type="button" role="radio" aria-checked="${risk === v}" data-risk="${v}">${l}</button>`).join("")}
      </div>
      <p class="e2-small" data-riskline>${risks.find(([v]) => v === risk)?.[2] || "Pick the one that sounds like you"}</p>
    </div>
  </section>`;
}

// An account made with Google: hasPassword is null until the answer is in, and
// stays null when none came (failed).
export const waysWords = (user) => (!user.byGoogle ? "Email and password" : user.hasPassword ? "Google, or email and password" : "Google");
export const passwordWords = (user, failed) => (user.hasPassword === null
  ? words("Password", failed ? "We could not check if you have one. Tap to try again." : "Checking…")
  : user.hasPassword !== false ? words("Change password", "Signs out your other devices") : words("Set a password", "Lets you sign in with your email too"));

export function accountCard2(user, failed = false) {
  const line = (name, tone, label, value, copy, attr = "") => `<div class="e2-row">${box(name, tone)}
      <span class="who rev"><span>${label}</span><b${attr}>${escapeHtml(value)}</b></span>${copy ? `<button type="button" class="e2-copy" data-copy="${escapeAttr(value)}" data-what="${label}">Copy</button>` : ""}</div>`;
  return `<section class="e2-card" id="account">
    <h2>Account and security</h2>
    ${line("mail", "t1", "Email", user.email || "", true)}
    ${line("user", "t4", "Username", `@${user.username}`, true)}
    ${line("lock", "t5", "You sign in with", waysWords(user), false, " data-ways")}
    <p class="e2-small pad">Your email and username cannot be changed.</p>
    <button type="button" class="e2-row" data-password data-track="settings_password">${box("lock")}${passwordWords(user, failed)}${next}</button>
    <h3>Signing out</h3>
    <button type="button" class="e2-row" id="logout-btn2">${box("leave")}${words("Sign out", "This device only")}</button>
    <button type="button" class="e2-row" id="logout-all-btn">${box("leave")}${words("Sign out everywhere", "Every device, including school or friends' computers")}</button>
  </section>`;
}

const phone = (kind) => {
  const half = (k) => `<g class="${k}"><rect class="g" x="1" y="1" width="42" height="62" rx="7"/><rect class="w" x="8" y="10" width="28" height="5" rx="2.5"/><rect class="w f" x="8" y="20" width="18" height="4" rx="2"/><rect class="b" x="8" y="46" width="28" height="9" rx="3"/></g>`;
  return `<svg class="e2-ph" viewBox="0 0 44 64" width="44" height="64" aria-hidden="true">${kind === "light" ? half("lt") : half("dk")}${kind === "system" ? `<svg x="22" width="22" height="64" viewBox="22 0 22 64">${half("lt")}</svg>` : ""}<rect class="e" x="1" y="1" width="42" height="62" rx="7"/></svg>`;
};

export function lookCard2(state) {
  const t = !state.settings.themeChosen ? "system" : state.settings.theme;
  return `<section class="e2-card" id="appearance">
    <h2>Look and language</h2>
    <p class="e2-lab" id="e2-theme-l">Theme</p>
    <div class="e2-themes" role="radiogroup" aria-labelledby="e2-theme-l">
      ${[["system", "Follows device"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => `<button type="button" role="radio" aria-checked="${t === v}" data-theme="${v}">${phone(v)}<b>${l}</b></button>`).join("")}
    </div>
    <button type="button" class="e2-row" data-lang data-track="settings_language">${box("book")}${words("Saathi's language", "Hinglish changes Saathi's replies, its notes and the report card")}<span class="e2-now">${state.settings.hinglish ? "Hinglish" : "English"}</span>${next}</button>
    <div class="e2-row" data-desktop-only>${box("saathi")}${words("Saathi beside the page", "Keeps the chat open at the right on wide screens")}
      <label class="switch"><input type="checkbox" id="toggle-coach" aria-label="Saathi beside the page" ${state.settings.coachPanelOpen ? "checked" : ""} /><span class="slider"></span></label></div>
  </section>`;
}

export const alertsCard2 = () => `<section class="e2-card" id="notifications">
    <h2>Alerts</h2>
    <p class="e2-lab">The inbox behind the bell always has everything. These decide what reaches this device and your email.</p>
    <div id="notif-settings"><div class="e2-wait"><i class="skeleton"></i></div></div>
    <h3 id="mail-settings">By email</h3>
  </section>`;

export const dataCard2 = () => `<section class="e2-card" id="data">
    <h2>Your data</h2>
    <button type="button" class="e2-row" id="export-btn">${box("save")}${words("Download my data", "Your profile, trades, holdings, orders, watchlist, coach chats, notifications, activity, word meanings you opened and achievements in one JSON file")}${next}</button>
    <a class="e2-row" href="/privacy">${box("shield")}${words("What we keep and why", "The privacy policy")}${next}</a>
    <a class="e2-row" href="/grievance">${box("mail")}${words("Correct or erase something", "Write to the grievance officer")}${next}</a>
  </section>`;

export const dangerCard2 = () => `<section class="e2-card e2-danger" id="danger">
    <h2>Danger zone</h2>
    <button type="button" class="e2-row" id="delete-account-btn">${box("close", "bad")}${words("Delete account", "Permanently delete your account and everything in it. Cannot be undone.")}${next}</button>
  </section>`;

export const page2 = ({ chips, cards, aboutHtml }) => `<div class="e2">
    <header class="t2-bar"><a class="u-tap" href="/portfolio" data-back aria-label="Back">${icon("back")}</a><h1>Settings</h1></header>
    <nav class="e2-chips" data-secnav aria-label="Settings sections">${chips.map(([id, l]) => `<a class="u-chip" href="#${id}" data-sec="${id}">${l}</a>`).join("")}</nav>
    <p class="n2-off" data-off role="status" hidden>${icon("info", { size: 16 })}<span>No internet. The theme, Saathi's language and signing out still work.</span></p>
    <div class="e2-body">${cards}<section class="e2-card e2-about" id="about">${aboutHtml}</section></div>
  </div>`;

export const signedOut2 = `<section class="e2-card"><h2>Your account</h2><p class="e2-lab">Sign in to edit your profile and account.</p><a class="u-pb plain" href="/login">Log in</a></section>`;

// ---- The two sheets --------------------------------------------------------------
const field = (id, label, value, attrs = "", opt = false) => `<div class="e2-field"><label for="${id}">${label}${opt ? ` <small>(optional)</small>` : ""}</label><input class="input" id="${id}" value="${escapeAttr(value ?? "")}" ${attrs} /></div>`;

export const profileForm2 = ({ user, facts, initials, color, risk, risks, colors }) => `<form id="profile-form" class="e2-form" novalidate>
    <div class="e2-hero"><span id="profile-avatar" class="e2-face big ${color}" aria-hidden="true">${escapeHtml(initials)}</span>
      <div class="e2-dots" role="radiogroup" aria-label="Colour of the circle">${colors.map((c) => `<label title="${c[0].toUpperCase() + c.slice(1)}"><input type="radio" name="avatar" value="${c}" ${c === color ? "checked" : ""} aria-label="${c}" /><i class="${c}"></i></label>`).join("")}</div></div>
    ${field("profile-name", "Display name", user.displayName, 'maxlength="40" autocomplete="off"')}
    ${field("profile-school", "School", facts.school, 'maxlength="80"', true)}
    <div class="e2-pair">${field("profile-class", "Class code", facts.classCode, 'maxlength="20" placeholder="From your teacher"', true)}${field("profile-age", "Age", facts.age, 'type="number" inputmode="numeric" min="13" max="120"')}</div>
    ${field("profile-city", "City", facts.city, 'maxlength="60"', true)}
    <fieldset class="e2-opts"><legend>Risk style</legend>${risks.map(([v, l, d]) => `<label><input type="radio" name="risk" value="${v}" ${risk === v ? "checked" : ""} /><i></i><span><b>${l}</b><span>${d}</span></span></label>`).join("")}</fieldset>
    <div class="n2-foot e2-foot"><p id="profile-msg" aria-live="polite"></p><button type="button" class="u-pb line" id="profile-discard" hidden>Discard</button><button type="submit" class="u-pb plain" id="profile-save" disabled>Save changes</button></div>
  </form>`;

export function passwordForm2(hasPw) {
  const pw = (id, label, auto) => `<div class="e2-field e2-secret"><label for="${id}">${label}</label><input class="input" id="${id}" type="password" autocomplete="${auto}" /><button type="button" data-reveal="${id}">Show</button></div>`;
  return `<form id="pw-form" class="e2-form" novalidate>
    <p class="e2-lab">${hasPw ? "At least 8 characters. A new password signs out your other devices." : "You sign in with Google. Set a password to also sign in with your email. At least 8 characters."}</p>
    ${hasPw ? pw("pw-cur", "Current password", "current-password") : ""}${pw("pw-new", "New password", "new-password")}${pw("pw-new2", "Repeat new password", "new-password")}
    <div class="n2-foot e2-foot"><div id="pw-msg" aria-live="polite"></div><button type="submit" class="u-pb plain">${hasPw ? "Update password" : "Set password"}</button></div>
  </form>`;
}
