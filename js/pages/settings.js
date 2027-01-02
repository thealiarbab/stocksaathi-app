// =============================================================================
// SETTINGS — profile, account & security, appearance, notifications,
// data export, reset / delete. Sections with a sticky jump list.
// =============================================================================

import { getState, subscribe, accountKnown, setSetting, setSettings, switchUser } from "../state.js";
import { logoutAccount, deleteCurrentAccount, updateProfile, changePassword, askHasPassword, currentUser } from "../auth/accounts.js";
import { navigate } from "../router.js";
import { toast } from "../components/toast.js";
import { onBackdropClick } from "../components/backdrop.js";
import { openSheet, openPickSheet } from "../components/pickSheet.js";
import { openLayer } from "../layers.js";
import { isUi2 } from "../features/ui2.js";
import * as V2 from "./settings/view2.js";

const SECTIONS = [
  ["profile", "Profile"], ["account", "Account & security"], ["appearance", "Appearance"],
  ["notifications", "Notifications"], ["data", "Data & privacy"], ["danger", "Danger zone"], ["about", "About"],
];
const COLORS = ["green", "blue", "purple", "saffron"];
const RISKS = [
  ["cautious", "Cautious", "Protect what I have"],
  ["balanced", "Balanced", "Some ups and downs are fine"],
  ["bold", "Bold", "Happy to ride big swings"],
];

export function renderSettings(main) {
  let dirty = false;   // unsaved profile edits: never re-render over them
  let spy = null;      // section-in-view observer
  const u2 = isUi2();
  let saving = false;  // new look: a risk style is on its way
  const pw = {};       // an account made with Google: is there a password?
  const nums = {};     // new look: report card, trades and pins, kept over a redraw
  if (u2) document.documentElement.setAttribute("data-u2page", "settings");
  render();
  // Re-render only when something this page shows changes. It used to
  // re-render on EVERY state change (a price tick, the order poll), which
  // replaced the inputs and wiped whatever was being typed.
  const shown = (st) => JSON.stringify([st.settings, st.user, st.isAuthed]);
  let last = shown(getState());
  const unsub = subscribe((st) => {
    if (u2 && !nums.asked && accountKnown(st) && main.querySelector(".e2-nums")) drawNums();
    const now = shown(st);
    if (now === last) return;
    last = now;
    if (u2 && main.querySelector(".e2") && !!currentUser() === !!main.querySelector("#profile")) { patch2(); return; }
    if (dirty) return;
    if (main.contains(document.activeElement) && document.activeElement.matches("input, textarea, select")) return;
    render();
  });
  window.addEventListener("ss:navigate", () => {
    unsub?.(); spy?.disconnect();
    window.removeEventListener("online", netLine);
    window.removeEventListener("offline", netLine);
    if (u2 && !/^\/settings\/?$/.test(location.pathname)) document.documentElement.removeAttribute("data-u2page");
  }, { once: true });
  if (u2) { window.addEventListener("online", netLine); window.addEventListener("offline", netLine); }

  function render() {
    const state = getState();
    const user = currentUser();
    const signedIn = !!(user && state.isAuthed !== false);
    const sections = SECTIONS.filter(([id]) => signedIn || !["profile", "account", "notifications", "data", "danger"].includes(id));
    const scrollY = window.scrollY;
    if (u2) { render2(user, state, signedIn, scrollY); return; }
    main.innerHTML = `
      <div class="st-page">
        <header class="st-head">
          <h1>Settings</h1>
          <p class="muted">Your profile, sign-in, how StockSaathi looks and what it sends you.</p>
        </header>
        <div class="st-layout">
          <nav class="st-nav" data-secnav aria-label="Settings sections">
            ${sections.map(([id, label]) => `<a href="#${id}" data-sec="${id}" class="${id === "danger" ? "is-danger" : ""}">${label}</a>`).join("")}
          </nav>
          <div class="st-body">
            ${signedIn ? profileCard(user, state) + accountCard(user, pw.failed) : `<section class="card st-card"><p class="muted">Sign in to edit your profile and account.</p><a class="btn btn-primary" href="/login" style="margin-top: var(--sp-3);">Sign in</a></section>`}
            ${appearanceCard(state)}
            ${signedIn ? `<section class="card st-card" id="notifications">
              <h2 class="st-title">Notifications</h2>
              <p class="st-sub">The bell at the top always has everything. These control what reaches this device and your inbox.</p>
              <div id="notif-settings"><p class="muted text-sm">Loading…</p></div>
            </section>` : ""}
            ${signedIn ? dataCard() + dangerCard() : ""}
            ${aboutCard()}
          </div>
        </div>
      </div>
    `;
    window.scrollTo(0, scrollY);
    wireNav(sections);

    const notifBox = main.querySelector("#notif-settings");
    if (notifBox) { drawNotifSettings(notifBox); drawEmailRows(notifBox); }

    wireAppearance();
    // Hinglish lives on the English/Hinglish switch in the coach and /chat headers.

    if (!signedIn) return;
    pw.drawn = passwordPart(user, pw.failed);
    wireProfile(user, main, render);
    wireAccount();
    wirePassword(main);
    main.querySelector("#export-btn").addEventListener("click", (e) => exportMyData(e.currentTarget));
    main.querySelector("#delete-account-btn").addEventListener("click", onDelete);
  }

  function wireAppearance() {
    main.querySelectorAll("button[data-theme]").forEach((b) => b.addEventListener("click", () => {
      const t = b.dataset.theme;
      setSettings(t === "system" ? { themeChosen: false } : { theme: t, themeChosen: true });
    }));
    // Desktop-only; safe-navigated because the row is display:none on mobile.
    main.querySelector("#toggle-coach")?.addEventListener("change", (e) => setSetting("coachPanelOpen", e.target.checked));
  }

  // ---- New look (settings/view2.js): one page of cards, the forms as sheets -----
  function who() {
    const user = currentUser(), st = getState();
    return {
      user, risks: RISKS, colors: COLORS,
      color: COLORS.includes(user.avatarColor) ? user.avatarColor : "green",
      risk: user.riskProfile || st.user.riskProfile || "",
      initials: initials(user.displayName || user.username),
      facts: { school: st.user.school, classCode: st.user.classCode, city: user.city, age: st.user.age },
    };
  }
  function render2(user, state, signedIn, scrollY) {
    const about = aboutCard();
    const chips = V2.CHIPS.filter(([id]) => signedIn || ["appearance", "about"].includes(id));
    main.innerHTML = V2.page2({
      chips,
      cards: (signedIn ? V2.profileCard2(who()) + V2.accountCard2(user, pw.failed) : V2.signedOut2)
        + V2.lookCard2(state) + (signedIn ? V2.alertsCard2() + V2.dataCard2() + V2.dangerCard2() : ""),
      aboutHtml: about.slice(about.indexOf(">") + 1, about.lastIndexOf("</section>")),
    });
    window.scrollTo(0, scrollY);
    wireNav(chips);
    wireAppearance();
    netLine();
    main.firstElementChild.addEventListener("click", onTap2);
    if (!signedIn) return;
    drawNotifSettings(main.querySelector("#notif-settings"));
    drawEmailRows(main.querySelector("#mail-settings"));
    wireAccount();
    main.querySelector("#export-btn").addEventListener("click", (e) => exportMyData(e.currentTarget));
    main.querySelector("#delete-account-btn").addEventListener("click", onDelete);
    drawNums();
  }
  // Something this page shows has changed: only that part is redrawn.
  function patch2() {
    const st = getState();
    const t = !st.settings.themeChosen ? "system" : st.settings.theme;
    main.querySelectorAll("button[data-theme]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.theme === t)));
    const lang = main.querySelector("[data-lang] .e2-now");
    if (lang) lang.textContent = st.settings.hinglish ? "Hinglish" : "English";
    const card = main.querySelector("#profile");
    if (!card || !currentUser()) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = V2.profileCard2(who());
    // The same three numbers stay in their place.
    tmp.querySelector(".e2-nums").replaceWith(card.querySelector(".e2-nums"));
    card.replaceChildren(...tmp.firstElementChild.childNodes);
    drawNums();
  }
  async function onTap2(e) {
    const b = e.target.closest("[data-back], [data-lang], [data-copy], [data-edit], [data-password], [data-risk]");
    if (!b) return;
    if (b.matches("[data-back]")) {
      if (window.navigation?.canGoBack) { e.preventDefault(); history.back(); }
    } else if (b.matches("[data-lang]")) {
      const now = getState().settings.hinglish ? "hi" : "en";
      const v = await openPickSheet({ title: "Saathi's language", value: now, options: [{ value: "en", label: "English" }, { value: "hi", label: "Hinglish", hint: "Hindi in English letters" }] });
      if (v && v !== now) setSetting("hinglish", v === "hi");
    } else if (b.matches("[data-copy]")) {
      try { await navigator.clipboard.writeText(b.dataset.copy); toast({ message: `${b.dataset.what} copied.` }); }
      catch { toast({ kind: "error", message: "Could not copy." }); }
    } else if (b.matches("[data-edit]")) {
      editAt(b.dataset.edit);
    } else if (b.matches("[data-password]")) {
      if (currentUser()?.hasPassword === null) {
        if (pw.tapped) return;
        pw.tapped = true;
        await checkPassword();
        pw.tapped = false;
        const user = currentUser();
        if (!user || user.hasPassword === null || !main.contains(b)) return;      // no answer: the row says it
      }
      passwordSheet();
    } else if (b.matches("[data-risk]")) {
      // One tap saves the style; when the save fails the old one lights up again.
      const was = who().risk, v = b.dataset.risk;
      if (saving || v === was) return;
      saving = true;
      lightRisk(v);
      try { await updateProfile({ riskProfile: v }); toast({ kind: "success", message: `Risk style: ${RISKS.find(([k]) => k === v)[1]}.` }); }
      catch (err) { lightRisk(was); toast({ kind: "error", message: `Couldn't save: ${err.message}` }); }
      saving = false;
    }
  }
  function passwordSheet() {
    const first = currentUser()?.hasPassword === false;
    let shut = false;      // closed by hand while it was on its way: no new one opens
    const sheet = openSheet({ title: first ? "Set a password" : "Change password", className: "e2-sheet", html: V2.passwordForm2(!first) });
    wirePassword(sheet.card, () => { sheet.close(); drawPassword(); toast({ kind: "success", message: "Password changed." }); },
      () => { drawPassword(); if (shut) return null; sheet.close(); return passwordSheet(); });
    sheet.closed.then(() => { shut = true; });
    return sheet.card;
  }
  function lightRisk(v) {
    main.querySelectorAll("[data-risk]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.risk === v)));
    const line = main.querySelector("[data-riskline]");
    if (line) line.textContent = RISKS.find(([k]) => k === v)?.[2] || "Pick the one that sounds like you";
  }
  function editAt(id) {
    const sheet = openSheet({ title: "Edit profile", className: "e2-sheet", html: V2.profileForm2(who()) });
    wireProfile(currentUser(), sheet.card, () => { sheet.close(); patch2(); }, () => { sheet.close(); editAt(id); });
    sheet.card.querySelector(`#${id}`)?.focus();
    sheet.closed.then(() => { dirty = false; });
  }
  function drawNums() {
    const put = (key, value, word) => {
      const a = main.querySelector(`[data-num="${key}"]`);
      if (!a) return;
      if (value === null) { a.remove(); return; }
      if (value === undefined) return;
      a.firstElementChild.textContent = value;
      if (word) a.lastElementChild.textContent = word;
    };
    // Not a number before the account is in: "0 trades" and a grade without the trades would be wrong.
    const known = accountKnown(getState());
    const trades = getState().transactions?.length || 0;
    const none = nums.late ? "–" : undefined;   // no answer after 8 s, without internet for example
    put("trades", known ? String(trades) : none, trades === 1 ? "Trade" : "Trades");
    put("grade", nums.grade ?? none);
    put("pins", nums.pins === undefined ? none : nums.pins);
    if (!known) { nums.timer ??= setTimeout(() => { nums.late = true; drawNums(); }, 8000); return; }
    if (nums.asked) return;
    nums.asked = true;
    import("./reportCardV4.js").then((m) => m.gradeNow()).then((g) => {
      nums.grade = g.graded ? `${g.grade}, ${g.score}` : `${g.have}/${g.need}`; drawNums();
    }).catch(() => { nums.grade = "–"; drawNums(); });
    import("../achievements/ui.js").then((m) => m.pinCount()).then((p) => { nums.pins = p ? `${p.have}/${p.of}` : null; drawNums(); })
      .catch(() => { nums.pins = null; drawNums(); });
  }
  function netLine() {
    const el = main.querySelector(".e2 [data-off]");
    if (el) el.hidden = navigator.onLine !== false;
  }

  // ---- Section nav: jump + highlight the section in view ----------------------
  function wireNav(sections) {
    const links = [...main.querySelectorAll("[data-secnav] a")];
    links.forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const el = main.querySelector(`#${a.dataset.sec}`);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "start" });   // offset: .st-card scroll-margin-top
      history.replaceState(history.state, "", `#${a.dataset.sec}`);
    }));
    spy?.disconnect();
    const mark = (id) => links.forEach((a) => {
      a.classList.toggle(u2 ? "on" : "is-active", a.dataset.sec === id);
      if (a.dataset.sec !== id) return;
      // Only the row of chips slides; scrollIntoView could move the page too.
      if (u2) a.parentElement.scrollLeft = a.offsetLeft - (a.parentElement.clientWidth - a.offsetWidth) / 2;
      else if (window.innerWidth < 900) a.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    spy = new IntersectionObserver((ents) => {
      const vis = ents.filter((x) => x.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) mark(vis.target.id);
    }, { rootMargin: "-20% 0px -65% 0px" });
    sections.forEach(([id]) => { const el = main.querySelector(`#${id}`); if (el) spy.observe(el); });
    mark(sections[0][0]);
    const want = location.hash.slice(1);
    if (want && main.querySelector(`#${want}`)) setTimeout(() => main.querySelector(`[data-secnav] a[data-sec="${want}"]`)?.click(), 50);
  }

  // ---- Profile -------------------------------------------------------------------
  // root: the page in the old look, the sheet in the new one.
  function wireProfile(user, root, onSaved, onDiscard = onSaved) {
    const form = root.querySelector("#profile-form");
    const save = root.querySelector("#profile-save");
    const msg = root.querySelector("#profile-msg");
    const read = () => ({
      displayName: form.querySelector("#profile-name").value.trim(),
      school: form.querySelector("#profile-school").value.trim(),
      classCode: form.querySelector("#profile-class").value.trim(),
      city: form.querySelector("#profile-city").value.trim(),
      age: form.querySelector("#profile-age").value.trim(),
      riskProfile: form.querySelector("[name=risk]:checked")?.value || "",
      avatarColor: form.querySelector("[name=avatar]:checked")?.value || "green",
    });
    const initial = JSON.stringify(read());
    const sync = () => {
      const v = read();
      dirty = JSON.stringify(v) !== initial;
      save.disabled = !dirty;
      root.querySelector("#profile-discard").hidden = !dirty;
      const av = root.querySelector("#profile-avatar");
      av.classList.remove(...COLORS);
      av.classList.add(v.avatarColor);
      av.textContent = initials(v.displayName || user.username);
      msg.textContent = "";
    };
    form.addEventListener("input", sync);
    form.addEventListener("change", sync);
    root.querySelector("#profile-discard").addEventListener("click", () => { dirty = false; onDiscard(); });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = read();
      if (!v.displayName) { msg.innerHTML = `<span class="error-msg">Display name can't be empty.</span>`; return; }
      const age = v.age === "" ? null : Number(v.age);
      if (age !== null && !(Number.isInteger(age) && age >= 13 && age <= 120)) {
        msg.innerHTML = `<span class="error-msg">Age must be a whole number from 13 to 120.</span>`; return;
      }
      save.disabled = true; save.textContent = "Saving…";
      try {
        // Awaited: it said "Profile saved." before the save had run, even
        // when it then failed.
        await updateProfile({
          displayName: v.displayName, school: v.school || null, classCode: v.classCode || null,
          city: v.city || null, age, riskProfile: v.riskProfile || null, avatarColor: v.avatarColor,
        });
        dirty = false;
        toast({ kind: "success", message: "Profile saved." });
        onSaved();
      } catch (err) {
        save.disabled = false; save.textContent = "Save changes";
        msg.innerHTML = `<span class="error-msg">Couldn't save: ${escapeHtml(err.message)}</span>`;
      }
    });
  }

  // ---- Account & security ------------------------------------------------------
  function wireAccount() {
    const id = currentUser().id;
    if (pw.of !== id) { pw.of = id; checkPassword(); }
    main.querySelector("#logout-btn2").addEventListener("click", (e) => signOut(e.currentTarget, "local"));
    main.querySelector("#logout-all-btn").addEventListener("click", async (e) => {
      const ok = await confirmDialog({
        title: "Sign out everywhere?", icon: "warn",
        body: "<p>Every phone, tablet and computer signed in to this account is signed out, this one included. Use this if you signed in on a school or friend's computer and forgot to sign out.</p>",
        confirm: "Sign out everywhere",
      });
      if (ok) signOut(e.currentTarget, "global");
    });
  }
  // Asked once for the page and again by a tap. Only for an account made with
  // Google: of the others it is known.
  function checkPassword() {
    const me = currentUser();
    if (!me || (me.hasPassword !== null && me.hasPassword !== false)) return null;
    if (pw.asking?.of === me.id) return pw.asking.done;
    const mine = pw.asking = { of: me.id };      // another account may sign in meanwhile
    pw.failed = false;
    drawPassword();
    return mine.done = askHasPassword().then((now) => { if (pw.asking !== mine) return; pw.asking = null; pw.failed = now === null; drawPassword(); });
  }
  // Only the part about the password.
  function drawPassword() {
    const user = currentUser();
    if (!user) return;
    if (u2) {
      const row = main.querySelector("[data-password] .who"), ways = main.querySelector("[data-ways]");
      if (row) row.outerHTML = V2.passwordWords(user, pw.failed);
      if (ways) ways.textContent = V2.waysWords(user);
      return;
    }
    const box = main.querySelector("#pw-box"), html = passwordPart(user, pw.failed);
    // The same, or no answer while the form is there: what is being typed stays,
    // and the change itself asks again.
    if (!box || pw.drawn === html || (user.hasPassword === null && box.querySelector("#pw-form"))) return;
    box.innerHTML = pw.drawn = html;
    wirePassword(box);
  }
  // onSaved and onNeedsCurrent belong to the sheet of the new look.
  function wirePassword(root, onSaved = null, onNeedsCurrent = () => { drawPassword(); return main.querySelector("#pw-box"); }) {
    root.querySelector("#pw-again")?.addEventListener("click", checkPassword);
    const pwForm = root.querySelector("#pw-form");
    pwForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const cur = pwForm.querySelector("#pw-cur")?.value || "";
      // Without blanks at the ends, as at sign-up and at a reset.
      const nxt = pwForm.querySelector("#pw-new").value.trim();
      const rep = pwForm.querySelector("#pw-new2").value.trim();
      const msg = root.querySelector("#pw-msg");
      const btn = pwForm.querySelector("button[type=submit]"), word = btn.textContent;
      const first = !pwForm.querySelector("#pw-cur");
      if (!first && !cur) { msg.innerHTML = `<div class="error-msg">Enter your current password.</div>`; return; }
      if (nxt.length < 8) { msg.innerHTML = `<div class="error-msg">New password must be at least 8 characters.</div>`; return; }
      if (nxt !== rep) { msg.innerHTML = `<div class="error-msg">The two new passwords don't match.</div>`; return; }
      btn.disabled = true; btn.textContent = "Updating…";
      try {
        await changePassword({ currentPassword: cur, newPassword: nxt });
        pwForm.reset();
        if (onSaved) { onSaved(); return; }
        drawPassword();      // after the first one the current one is asked for
        (main.querySelector("#pw-box")?.querySelector("#pw-msg") || msg).innerHTML = `<div class="success-msg">Password changed.</div>`;
      } catch (err) {
        let at = root;
        if (currentUser()?.hasPassword === null) { pw.failed = true; if (u2) drawPassword(); }
        if (first && err.code === "needs_current") {
          at = onNeedsCurrent();
          if (!at?.querySelector("#pw-new")) {      // the sheet or the page is gone
            toast({ kind: "error", message: "Your password was not changed. Your account already has one." });
            return;
          }
          at.querySelector("#pw-new").value = nxt;
          at.querySelector("#pw-new2").value = rep;
        }
        at.querySelector("#pw-msg").innerHTML = `<div class="error-msg">${escapeHtml(err.message)}</div>`;
      }
      btn.disabled = false; btn.textContent = word;
    });
    root.querySelectorAll("[data-reveal]").forEach((b) => b.addEventListener("click", () => {
      const inp = root.querySelector(`#${b.dataset.reveal}`);
      inp.type = inp.type === "password" ? "text" : "password";
      b.textContent = inp.type === "password" ? "Show" : "Hide";
    }));
  }

  async function signOut(btn, scope) {
    if (btn.dataset.busy === "1") return;
    btn.dataset.busy = "1";
    labelOf(btn).textContent = "Signing out…";
    try {
      if (scope === "global") {
        const { sb } = await import("../db/supabase.js");
        const client = await sb();
        const { pausePushEverywhere } = await import("../features/notifications.js");
        await Promise.race([pausePushEverywhere(), new Promise((r) => setTimeout(r, 2500))]);
        try { await client?.auth.signOut({ scope: "global" }); } catch {}
      }
      await logoutAccount();
    } finally {
      switchUser();
      navigate("/");
    }
  }

  // ---- Danger zone -------------------------------------------------------------
  async function onDelete(e) {
    const btn = e.currentTarget;
    const ok = await confirmDialog({
      title: "Delete your account?", icon: "danger",
      body: "<p>This permanently deletes your StockSaathi account: your login, portfolio, trades, watchlist, coach chats and activity.</p><p><b>It cannot be undone.</b> If you might want your history, download your data first.</p>",
      confirm: "Delete my account", danger: true, typeToConfirm: "DELETE",
    });
    if (!ok) return;
    btn.disabled = true;
    labelOf(btn).textContent = "Deleting…";
    try {
      await deleteCurrentAccount();
    } catch (err) {
      toast({ kind: "error", message: err.message, duration: 10000 });
      btn.disabled = false;
      labelOf(btn).textContent = "Delete account";
      return;
    }
    toast({ kind: "success", message: "Your account and its data have been deleted." });
    switchUser();
    navigate("/");
  }
}

// The word on a button: in the new look a row holds an icon and a second line too.
const labelOf = (btn) => btn.querySelector("[data-label]") || btn;

// ---- Cards ---------------------------------------------------------------------

function profileCard(user, state) {
  const color = COLORS.includes(user.avatarColor) ? user.avatarColor : "green";
  const risk = user.riskProfile || state.user.riskProfile || "";
  return `<section class="card st-card" id="profile">
    <h2 class="st-title">Profile</h2>
    <p class="st-sub">Your name, picture colour, school and class.</p>
    <form id="profile-form" novalidate>
      <div class="st-id">
        <div id="profile-avatar" class="friend-avatar st-avatar ${color}">${escapeHtml(initials(user.displayName || user.username))}</div>
        <div class="st-id-text">
          <div class="st-name">${escapeHtml(user.displayName || user.username)}</div>
          <div class="dim text-xs">@${escapeHtml(user.username)}</div>
          <div class="st-swatches" role="radiogroup" aria-label="Avatar colour">
            ${COLORS.map((c) => `<label class="st-swatch ${c}" title="${c[0].toUpperCase() + c.slice(1)}"><input type="radio" name="avatar" value="${c}" ${c === color ? "checked" : ""} aria-label="${c}" /><span></span></label>`).join("")}
          </div>
        </div>
      </div>
      <div class="st-grid">
        <div class="field st-wide"><label class="label" for="profile-name">Display name</label>
          <input class="input" id="profile-name" maxlength="40" value="${escapeAttr(user.displayName || "")}" /></div>
        <div class="field"><label class="label" for="profile-school">School <span class="dim">(optional)</span></label>
          <input class="input" id="profile-school" maxlength="80" value="${escapeAttr(state.user.school ?? "")}" /></div>
        <div class="field"><label class="label" for="profile-class">Class code <span class="dim">(optional)</span></label>
          <input class="input" id="profile-class" maxlength="20" placeholder="From your teacher" value="${escapeAttr(state.user.classCode ?? "")}" /></div>
        <div class="field"><label class="label" for="profile-city">City <span class="dim">(optional)</span></label>
          <input class="input" id="profile-city" maxlength="60" value="${escapeAttr(user.city || "")}" /></div>
        <div class="field"><label class="label" for="profile-age">Age</label>
          <input class="input" id="profile-age" type="number" inputmode="numeric" min="13" max="120" value="${escapeAttr(state.user.age ?? "")}" /></div>
      </div>
      <fieldset class="st-risk">
        <legend class="label">Risk style <span class="dim">· Saathi tunes its coaching to this</span></legend>
        <div class="st-seg">
          ${RISKS.map(([v, l, d]) => `<label><input type="radio" name="risk" value="${v}" ${risk === v ? "checked" : ""} /><span><b>${l}</b><small>${d}</small></span></label>`).join("")}
        </div>
      </fieldset>
      <div class="st-actions">
        <button type="submit" class="btn btn-primary" id="profile-save" disabled>Save changes</button>
        <button type="button" class="btn btn-ghost" id="profile-discard" hidden>Discard</button>
        <span id="profile-msg" class="text-sm" aria-live="polite"></span>
      </div>
    </form>
  </section>`;
}

// hasPassword is null for an account made with Google until the answer is in.
function passwordPart(user, failed) {
  const hasPw = user.hasPassword !== false;
  if (user.hasPassword === null) return `<h3 class="st-h3">Password</h3>
    <p class="st-sub" role="status">${failed ? "We could not check if your account has a password." : "Checking…"}</p>
    ${failed ? `<div class="st-actions"><button type="button" class="btn btn-outline" id="pw-again">Try again</button></div>` : ""}`;
  const pwField = (id, label, auto) => `<div class="field"><label class="label" for="${id}">${label}</label>
    <div class="st-pw"><input class="input" id="${id}" type="password" autocomplete="${auto}" /><button type="button" class="st-reveal" data-reveal="${id}">Show</button></div></div>`;
  return `<h3 class="st-h3">${hasPw ? "Change password" : "Set a password"}</h3>
    ${hasPw ? "" : `<p class="st-sub">You sign in with Google. Set a password to also sign in with your email.</p>`}
    <form id="pw-form" class="st-pwgrid" novalidate>
      ${hasPw ? pwField("pw-cur", "Current password", "current-password") : ""}
      ${pwField("pw-new", "New password", "new-password")}
      ${pwField("pw-new2", "Repeat new password", "new-password")}
      <div class="st-actions"><button type="submit" class="btn btn-outline">${hasPw ? "Update password" : "Set password"}</button></div>
      <div id="pw-msg" aria-live="polite"></div>
    </form>`;
}

function accountCard(user, failed) {
  return `<section class="card st-card" id="account">
    <h2 class="st-title">Account &amp; security</h2>
    <div class="settings-row">
      <div class="label-wrap"><div class="title">Email</div><div class="desc">${escapeHtml(user.email || "")}</div></div>
    </div>
    <div class="settings-row">
      <div class="label-wrap"><div class="title">Username</div><div class="desc">@${escapeHtml(user.username)}</div></div>
    </div>
    ${user.createdAt ? `<div class="settings-row"><div class="label-wrap"><div class="title">Member since</div><div class="desc">${new Date(user.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</div></div></div>` : ""}

    <div id="pw-box">${passwordPart(user, failed)}</div>

    <h3 class="st-h3">Sessions</h3>
    <div class="settings-row">
      <div class="label-wrap"><div class="title">Sign out</div><div class="desc">Sign out of this device.</div></div>
      <button class="btn btn-ghost btn-sm" id="logout-btn2">Sign out</button>
    </div>
    <div class="settings-row">
      <div class="label-wrap"><div class="title">Sign out everywhere</div><div class="desc">Every device signed in to this account, including school or friends' computers.</div></div>
      <button class="btn btn-outline btn-sm" id="logout-all-btn">Sign out everywhere</button>
    </div>
  </section>`;
}

function appearanceCard(state) {
  const t = !state.settings.themeChosen ? "system" : state.settings.theme;
  return `<section class="card st-card" id="appearance">
    <h2 class="st-title">Appearance</h2>
    <div class="settings-row st-stack">
      <div class="label-wrap"><div class="title">Theme</div><div class="desc">System follows your phone or computer.</div></div>
      <div class="st-themes" role="radiogroup" aria-label="Theme">
        ${[["system", "System"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => `
          <button type="button" role="radio" aria-checked="${t === v}" class="st-theme ${t === v ? "is-on" : ""}" data-theme="${v}">
            <span class="st-theme-art st-art-${v}"><i></i><i></i></span>${l}</button>`).join("")}
      </div>
    </div>
    <div class="settings-row" data-desktop-only>
      <div class="label-wrap"><div class="title">Coach panel docked</div><div class="desc">Pin the coach as a right-hand rail on wide screens. On phones the coach opens from the chat button in the corner.</div></div>
      <label class="switch"><input type="checkbox" id="toggle-coach" ${state.settings.coachPanelOpen ? "checked" : ""} /><span class="slider"></span></label>
    </div>
  </section>`;
}

function dataCard() {
  return `<section class="card st-card" id="data">
    <h2 class="st-title">Data &amp; privacy</h2>
    <div class="settings-row">
      <div class="label-wrap"><div class="title">Download my data</div><div class="desc">Your profile, trades, holdings, orders, watchlist, coach chats, notifications, activity, word meanings you opened and achievements in one JSON file.</div></div>
      <button class="btn btn-outline btn-sm" id="export-btn">Download</button>
    </div>
    <div class="settings-row">
      <div class="label-wrap"><div class="title">What we keep and why</div><div class="desc">Read the privacy policy, or write to us to correct or erase anything.</div></div>
      <div class="flex gap-2 wrap"><a href="/privacy" class="btn btn-ghost btn-sm">Privacy policy</a><a href="/grievance" class="btn btn-ghost btn-sm">Contact</a></div>
    </div>
  </section>`;
}

function dangerCard() {
  return `<section class="card st-card st-danger" id="danger">
    <h2 class="st-title">Danger zone</h2>
    <div class="settings-row">
      <div class="label-wrap"><div class="title">Delete account</div><div class="desc">Permanently delete your account and everything in it. Cannot be undone.</div></div>
      <button class="btn btn-danger" id="delete-account-btn">Delete account</button>
    </div>
  </section>`;
}

function aboutCard() {
  const u2 = isUi2();
  const html = `<section class="card st-card st-about" id="about">
    <h2 class="st-title">${u2 ? "About and legal" : "About &amp; legal"}</h2>
    <p class="text-sm" style="line-height: 1.7;">${u2 ? `<strong>StockSaathi</strong> is an investment simulator for Indian teens with an AI coach. Real stock data, virtual money.` : `<strong>StockSaathi</strong> — an AI-coached investment simulator for Indian teens. Real stock data, virtual money, behavioural coach. Zero setup — just sign up and start.`}</p>
    <p class="dim text-xs" style="line-height: 1.7; margin-top: var(--sp-3);">
      <strong style="color: var(--text-muted);">Educational paper-trading simulator · Virtual money only.</strong>
      All trades and portfolios are simulated — no real securities
      are bought, sold, or held. StockSaathi is
      <strong style="color: var(--text-muted);">not a SEBI-registered broker, investment
      adviser, research analyst, or portfolio manager</strong>, and is not affiliated with
      SEBI, NSE, BSE, or any broker. Nothing on this site is investment advice or a
      recommendation to buy or sell any security. Users are not covered by SEBI's investor
      protection or grievance-redressal mechanisms for any activity on this app. Past
      performance does not guarantee future returns.
    </p>
    <p class="dim text-xs" style="line-height: 1.7; margin-top: var(--sp-2);">
      Price data is sourced from public feeds (Yahoo Finance, CoinGecko, AMFI/MFAPI) and
      shown for educational illustration only. StockSaathi does not hold an exchange data
      licence. Coach commentary is generated by an AI model and may contain errors — treat
      it as behavioural reflection, not guidance.
    </p>
    <div class="flex gap-2" style="margin-top: var(--sp-4); flex-wrap: wrap;">
      <a href="/privacy" class="btn btn-ghost btn-sm">Privacy Policy</a>
      <a href="/terms" class="btn btn-ghost btn-sm">Terms of Use</a>
      <a href="/grievance" class="btn btn-ghost btn-sm">Grievance contact</a>
    </div>
  </section>`;
  return u2 ? html.replace("simulator · Virtual", "simulator. Virtual").replace("simulated — no", "simulated: no").replace(/errors — treat\s+it/, "errors. Treat it") : html;
}

// ---- In-page confirm (replaces prompt()/confirm()) -----------------------------
function confirmDialog({ title, body, confirm, danger = false, icon = "warn", typeToConfirm = "" }) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `<div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="st-dlg-t">
      <div class="modal-head"><div class="modal-icon ${icon}">!</div><h2 id="st-dlg-t">${escapeHtml(title)}</h2></div>
      <div class="modal-body">${body}
        ${typeToConfirm ? `<label class="label" for="st-dlg-in" style="margin-top: var(--sp-4); display:block;">Type <b>${typeToConfirm}</b> to confirm</label>
        <input class="input" id="st-dlg-in" autocomplete="off" autocapitalize="characters" spellcheck="false" />` : ""}
      </div>
      <div class="modal-foot">
        <button type="button" class="btn btn-ghost" data-act="no">Cancel</button>
        <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}" data-act="yes" ${typeToConfirm ? "disabled" : ""}>${escapeHtml(confirm)}</button>
      </div>
    </div>`;
    document.body.appendChild(overlay);
    const yes = overlay.querySelector("[data-act=yes]");
    const input = overlay.querySelector("#st-dlg-in");
    const done = (v) => {
      document.removeEventListener("keydown", onKey, true);
      gone();
      overlay.remove();
      try { prevFocus?.focus?.(); } catch {}
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); done(false); }
      if (e.key === "Enter" && !yes.disabled && (!input || document.activeElement === input)) { e.preventDefault(); done(true); }
    };
    document.addEventListener("keydown", onKey, true);
    input?.addEventListener("input", () => { yes.disabled = input.value.trim().toUpperCase() !== typeToConfirm; });
    overlay.querySelector("[data-act=no]").addEventListener("click", () => done(false));
    yes.addEventListener("click", () => done(true));
    onBackdropClick(overlay, () => done(false));
    const gone = openLayer(() => done(false), { alive: () => overlay.isConnected });
    (input || overlay.querySelector("[data-act=no]")).focus();
  });
}

// ---- Download my data ------------------------------------------------------------
// Every query filters on the caller's id as well as relying on RLS, so a table
// that is readable more widely (leaderboards) still only exports this user.
// The third entry is each table's own key: without a fixed order the pages of
// 1,000 rows can skip or repeat some.
const EXPORT_TABLES = [
  ["portfolios", "user_id", "user_id"], ["holdings", "user_id", "id"], ["transactions", "user_id", "id"],
  ["limit_orders", "user_id", "id"], ["dividend_payouts", "user_id", "id"], ["watchlist", "user_id", "symbol"], ["portfolio_history", "user_id", "id"],
  ["chat_threads", "user_id", "id"], ["chat_projects", "user_id", "id"], ["coach_messages", "user_id", "id"],
  ["chat_feedback", "user_id", "id"], ["chat_shares", "user_id", "id"], ["notifications", "user_id", "id"],
  ["user_notices", "user_id", "id"],
  ["user_events", "user_id", "id"], ["learn_events", "user_id", "id"], ["user_achievements", "user_id", "code"],
];
const EXPORT_NAMES = {
  portfolios: "cash", limit_orders: "orders", dividend_payouts: "dividends", portfolio_history: "portfolio history", chat_threads: "chats",
  chat_projects: "chat projects", coach_messages: "coach messages", chat_feedback: "chat feedback",
  chat_shares: "shared chats", user_notices: "notices", user_events: "activity", learn_events: "word meanings",
  user_achievements: "achievements",
};
async function exportMyData(btn) {
  const label = labelOf(btn), was = label.textContent;
  btn.disabled = true; label.textContent = "Preparing…";
  try {
    const { sb } = await import("../db/supabase.js");
    const client = await sb();
    const uid = (await client?.auth.getSession())?.data?.session?.user?.id;
    if (!uid) throw new Error("Sign in again first.");
    const out = { exported_at: new Date().toISOString(), app: "StockSaathi", note: "Virtual money only. All amounts in paise unless a column says otherwise." };
    const missing = [];
    const { data: profile, error: profileErr } = await client.from("profiles").select("*").eq("id", uid).maybeSingle();
    if (profileErr) missing.push("profile");
    out.profile = profile;
    const results = await Promise.all(EXPORT_TABLES.map(async ([t, col, key]) => {
      const rows = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await client.from(t).select("*").eq(col, uid).order(key).range(from, from + 999);
        if (error) { missing.push(EXPORT_NAMES[t] || t); return [t, { error: error.message }]; }
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      return [t, rows];
    }));
    for (const [t, rows] of results) out[t] = rows;
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `stocksaathi-${profile?.username || "my-data"}-${new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    if (missing.length) toast({ kind: "error", message: `Your file is downloading, but these parts are missing: ${missing.join(", ")}. Try again later.`, duration: 10000 });
    else toast({ kind: "success", message: "Your data is downloading." });
  } catch (err) {
    toast({ kind: "error", message: `Couldn't export: ${err?.message || err}` });
  }
  btn.disabled = false; label.textContent = was;
}

function initials(n) {
  if (!n) return "SS";
  const p = String(n).trim().split(/\s+/);
  return (p[0][0] + (p[1]?.[0] || "")).toUpperCase();
}
function escapeAttr(s) { return String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }
function escapeHtml(s) { const d = document.createElement("div"); d.textContent = String(s ?? ""); return d.innerHTML; }

// ---- Notifications (owner preview; features/notifications.js) -----------------
// Push is per device: this lists what THIS phone or browser receives. The bell
// inbox always has everything.
async function drawNotifSettings(box) {
  const N = await import("../features/notifications.js");
  const state = await N.pushState();
  const cats = state === "on" ? await N.pushCategories() : [];
  if (!box.isConnected) return;
  const head = state === "unsupported"
    ? `<p class="muted text-sm">This browser can't receive push alerts. The bell at the top still shows everything.</p>`
    : state === "blocked"
    ? `<p class="muted text-sm">Alerts are blocked for this site. Allow notifications in your browser's site settings, then come back here.</p>`
    : N.needsHomeScreen()
    ? `<p class="muted text-sm">On iPhone and iPad, alerts only work in the app added to your Home Screen: tap Share, then "Add to Home Screen", and open StockSaathi from there.</p>`
    : `<div class="settings-row">
        <div class="label-wrap"><div class="title">Alerts on this device</div><div class="desc">Order fills and other updates, even with the app closed. ${isUi2() ? "Nothing is sent between 22:00 and 07:00. Those arrive after 07:00." : "Nothing is sent between 10 pm and 7 am; those arrive at 7."}</div></div>
        <label class="switch"><input type="checkbox" id="push-toggle" ${state === "on" ? "checked" : ""} /><span class="slider"></span></label>
      </div>`;
  box.innerHTML = head + (state === "on" ? N.CATEGORIES.map((c) => `
      <div class="settings-row settings-sub">
        <div class="label-wrap"><div class="title">${c.label}</div><div class="desc">${c.hint}</div></div>
        <label class="switch"><input type="checkbox" data-cat="${c.key}" ${cats.includes(c.key) ? "checked" : ""} /><span class="slider"></span></label>
      </div>`).join("") : "");
  box.querySelector("#push-toggle")?.addEventListener("change", async (e) => {
    e.target.disabled = true;
    try {
      const st = e.target.checked ? await N.enablePush() : await N.disablePush();
      if (e.target.checked && st !== "on") toast({ kind: "info", message: st === "blocked" ? "Notifications are blocked for this site in your browser settings." : "Alerts weren't turned on." });
    } catch (err) { toast({ kind: "error", message: `Couldn't change alerts: ${err?.message || err}` }); }
    drawNotifSettings(box);
  });
  box.querySelectorAll("[data-cat]").forEach((el) => el.addEventListener("change", async () => {
    const on = [...box.querySelectorAll("[data-cat]")].filter((x) => x.checked).map((x) => x.dataset.cat);
    try { await N.setPushCategories(on); } catch (err) { toast({ kind: "error", message: `Couldn't save: ${err?.message || err}` }); }
  }));
}

// Emails, per account rather than per device, so these switches stay on the
// page whatever this device can do. Order emails (handlers/fill-email.py) go
// only when push didn't reach the user; the weekly report
// (handlers/weekly-report.py) goes on Sunday morning.
const EMAIL_ROWS = [
  { col: "order_emails", title: "Email me when an order fills", desc: "Only when alerts on this device didn't already tell you.", name: "Order emails" },
  { col: "recap_emails", title: "Weekly report by email", desc: "Sunday morning: your week, your best and worst stock, and your report card.", name: "Weekly emails" },
];
async function drawEmailRows(box) {
  let client, prof = null;
  try {
    client = await (await import("../db/supabase.js")).sb();
    const { data, error } = await client.from("profiles").select(EMAIL_ROWS.map((r) => r.col).join(",")).maybeSingle();
    if (!error) prof = data;
  } catch {}
  if (!box.isConnected) return;
  // Switches that were not read must not stand there as "on".
  if (!prof) {
    const row = document.createElement("div");
    row.className = "settings-row";
    row.innerHTML = `
      <div class="label-wrap"><div class="title">Emails</div><div class="desc">Your email choices did not load.</div></div>
      <button type="button" class="btn btn-ghost btn-sm">Try again</button>`;
    row.querySelector("button").addEventListener("click", () => { row.remove(); drawEmailRows(box); });
    box.after(row);
    return;
  }
  let prev = box;
  for (const r of EMAIL_ROWS) {
    const row = document.createElement("div");
    row.className = "settings-row";
    row.innerHTML = `
      <div class="label-wrap"><div class="title">${r.title}</div><div class="desc">${r.desc}</div></div>
      <label class="switch"><input type="checkbox" ${prof[r.col] === false ? "" : "checked"} /><span class="slider"></span></label>`;
    prev.after(row);
    prev = row;
    row.querySelector("input").addEventListener("change", (e) => saveEmailPref(client, r, e.target));
  }
}
async function saveEmailPref(client, r, input) {
  const v = input.checked;
  input.disabled = true;
  try {
    const uid = (await client.auth.getSession()).data.session?.user?.id;
    const { error } = await client.from("profiles").update({ [r.col]: v }).eq("id", uid);
    if (error) throw error;
    toast({ kind: "success", message: `${r.name} ${v ? "on" : "off"}.` });
  } catch (err) {
    input.checked = !v;
    toast({ kind: "error", message: `Couldn't save: ${err?.message || err}` });
  }
  input.disabled = false;
}
