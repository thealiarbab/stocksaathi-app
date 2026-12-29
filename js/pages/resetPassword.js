// =============================================================================
// RESET PASSWORD — Step 2 of 2. Set the new password.
// This is where the "reset password" email lands. Current emails link here
// with ?token_hash=&type=recovery, exchanged by verifyEmailLink. Emails sent by
// Supabase itself go through its /verify and come back with the session in the
// fragment (takeResetReturn). We then call auth.updateUser({ password })
// to persist the new password and redirect to /portfolio.
// The form comes with such a link only. Somebody who is signed in and knows the
// password changes it in Settings.
// =============================================================================

import { setNewPassword, validatePassword, readEmailLinkParams, verifyEmailLink } from "../auth/accounts.js";
import { switchUser } from "../state.js";
import { navigate } from "../router.js";
import { takeResetReturn } from "../navigation.js";
import { wirePasswordToggle } from "./login.js";
import { icon as lineIcon } from "../components/icons.js";

// A link works once. The browser's entry for this page remembers that it was
// good, so a phone that loads the page again before the password is typed still
// shows the form. A new visit to the address has no such note.
const LINK_LASTS_MS = 60 * 60 * 1000;
function noteLink(userId) {
  history.replaceState({ ...history.state, resetLink: userId ? { userId, at: Date.now() } : null }, "", location.href);
}
function notedLink(userId) {
  const n = history.state?.resetLink;
  return !!n && n.userId === userId && Date.now() - n.at < LINK_LASTS_MS;
}

export function renderResetPassword(main) {
  main.innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <h1>Set a new password</h1>
        <p class="sub" id="rp-sub">Choose something only you'll remember.</p>

        <form class="auth-form" id="rp-form" autocomplete="off">
          <div class="field">
            <label class="label" for="rp-pw">New password</label>
            <div class="auth-pw-wrap">
              <input class="input" id="rp-pw" type="password" disabled required autocomplete="new-password" minlength="8" placeholder="At least 8 characters" />
              <button type="button" class="auth-pw-toggle" id="rp-pw-toggle" aria-label="Show password" aria-pressed="false" tabindex="0">${lineIcon("eye", { size: 20 })}</button>
            </div>
            <div class="muted text-xs" style="margin-top: 4px;">At least 8 characters. Tap the eye icon to check what you typed.</div>
          </div>
          <div class="field">
            <label class="label" for="rp-pw2">Confirm new password</label>
            <div class="auth-pw-wrap">
              <input class="input" id="rp-pw2" type="password" disabled required autocomplete="new-password" minlength="8" placeholder="Type it again" />
              <button type="button" class="auth-pw-toggle" id="rp-pw2-toggle" aria-label="Show password" aria-pressed="false" tabindex="0">${lineIcon("eye", { size: 20 })}</button>
            </div>
          </div>
          <div id="rp-error" role="alert"></div>
          <button type="submit" class="btn btn-primary btn-block btn-lg" id="rp-btn" disabled>Checking your link…</button>
        </form>

        <div id="rp-expired" style="display:none;">
          <div class="error-msg" id="rp-dead" style="margin-bottom: var(--sp-3);">
            This reset link has expired or is invalid. They're single-use and last 60 minutes.
          </div>
          <a href="/reset-password-request" class="btn btn-primary btn-block" id="rp-mail">Request a new link</a>
          <p class="auth-switch" id="rp-known" hidden>Know your password? <a href="/settings">Change it in Settings</a></p>
        </div>

        <div id="rp-offline" hidden>
          <div class="error-msg">
            We could not check your reset link. Check your internet and try again. Your link may still work.
          </div><br>
          <button type="button" class="btn btn-primary btn-block" id="rp-retry">Try again</button>
        </div>

        <div class="auth-switch">
          Back to <a href="/login">log in</a>
        </div>
      </div>
    </div>
  `;

  const form = main.querySelector("#rp-form");
  const expired = main.querySelector("#rp-expired");
  const errBox = main.querySelector("#rp-error");
  const btn = main.querySelector("#rp-btn");

  // Links from our reset email: /reset-password?token_hash=…&type=recovery.
  // Read and cleared from the address bar before anything else runs.
  const emailLink = readEmailLinkParams();
  const cameBack = takeResetReturn();
  const checkLink = async () => {
    const { sb } = await import("../db/supabase.js");
    const client = await sb();
    if (!client) { showOffline(); return; }

    if (emailLink) {
      if (emailLink.type !== "recovery") { showExpired(); return; }
      try {
        const { user } = await verifyEmailLink(emailLink);
        noteLink(user?.id);
        showForm();
      } catch (err) {
        if (err?.code === "no_answer") showOffline();
        else showExpired();
      }
      return;
    }

    // supabase-js has read the fragment by the time this answers. The link was
    // good when the session here is the one the fragment brought.
    const { data } = await client.auth.getSession();
    const userId = data?.session?.user?.id;
    if (userId && cameBack?.token && cameBack.token === data.session.access_token) noteLink(userId);
    if (userId && notedLink(userId)) showForm();
    else if (cameBack) showExpired();
    else showNoLink(!!userId);
  };
  const startCheck = () => checkLink().catch(showOffline);   // the script itself did not load

  // The form is drawn at once with its inputs and button disabled while the
  // link is checked, so a good link only flips the button text instead of
  // the card growing from one line to the full form.
  let formShown = false;
  function showForm() {
    if (formShown) return;
    formShown = true;
    form.style.display = "";
    expired.style.display = "none";
    main.querySelector("#rp-pw").disabled = false;
    main.querySelector("#rp-pw2").disabled = false;
    btn.disabled = false;
    btn.textContent = "Set new password";
    main.querySelector("#rp-pw")?.focus();
    // Wire show/hide toggles on both new-password fields. Critical on
    // mobile for verifying what swipe-input actually typed.
    wirePasswordToggle(main, "#rp-pw", "#rp-pw-toggle");
    wirePasswordToggle(main, "#rp-pw2", "#rp-pw2-toggle");
  }
  function showExpired() {
    if (formShown) return;
    form.style.display = "none";
    expired.style.display = "";
  }
  // Opened without a link from our email.
  function showNoLink(signedIn) {
    main.querySelector("#rp-sub").textContent = "To set a new password, open the link in our reset email.";
    main.querySelector("#rp-dead").hidden = true;
    main.querySelector("#rp-mail").textContent = "Email me a link";
    main.querySelector("#rp-known").hidden = !signedIn;
    showExpired();
  }
  const offline = main.querySelector("#rp-offline");
  function showOffline() {
    if (formShown) return;
    form.style.display = "none";
    offline.hidden = false;
  }
  main.querySelector("#rp-retry").addEventListener("click", () => {
    offline.hidden = true;
    form.style.display = "";
    startCheck();
  });
  startCheck();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errBox.innerHTML = "";
    // Trim BOTH ends — mobile autofill / swipe-input frequently leaves
    // trailing spaces that the user can't see.
    const pw = main.querySelector("#rp-pw").value.trim();
    const pw2 = main.querySelector("#rp-pw2").value.trim();
    const vErr = validatePassword(pw);
    if (vErr) return showErr(vErr);
    if (pw !== pw2) return showErr("Passwords don't match.");
    btn.disabled = true;
    btn.textContent = "Saving…";
    try {
      await setNewPassword(pw);
      noteLink(null);
      const { refreshCurrentUser } = await import("../auth/accounts.js");
      await refreshCurrentUser();
      const { bootSync, loadAllFromDb } = await import("../db/sync.js");
      await bootSync();
      await loadAllFromDb();
      switchUser();
      navigate("/portfolio");
    } catch (err) {
      showErr(err.message || "Couldn't save password.");
      btn.disabled = false;
      btn.textContent = "Set new password";
    }
  });

  function showErr(msg) { errBox.innerHTML = `<div class="error-msg">${escapeHtml(msg)}</div>`; }
}

function escapeHtml(s) { const d = document.createElement("div"); d.textContent = String(s ?? ""); return d.innerHTML; }
