// The steps of signing up, one "signup_step" event each (telemetry.js,
// web_events): where people stop, and whether the new look changes that.
//
// The target is "<step>/ui<look>", because the daily sums in web_event_daily
// keep the target and not the props. Steps, in order:
//   open          the sign-up page was opened
//   pick_google, pick_email   the way they chose, each once
//   google_open   Google's window (or page) was opened
//   google_back   Google said who it is
//   google_known  that Google account was already a student's: a login
//   email_sent    the form passed our checks and went out
//   code_sent, code_wrong, code_ok
//   ready_google, ready_email   the account is there
//   error_<name>  stopped: a short name of ours, never the message
// Props: ui, ms since the page was first opened, n from the second time on.
// Never what was typed, and never how long it was.
import { logEvent } from "./telemetry.js";
import { isUi2 } from "./ui2.js";

// This tab only. It outlives Google's page and a reload of the code screen,
// and holds nothing about the person: { at, n: { step: times }, google, done }.
const KEY = "ss.signupSteps";
const MAX_MS = 60 * 60_000;       // the code screen is kept as long (register.js)
let mem = null;                   // for a browser that refuses sessionStorage

function raw() { try { return JSON.parse(sessionStorage.getItem(KEY) || "null"); } catch { return mem; } }
function read() {
  const r = raw();
  return r && r.n && !r.done && Date.now() - r.at < MAX_MS ? r : null;
}
function write(r) { try { sessionStorage.setItem(KEY, JSON.stringify(r)); } catch { mem = r; } }

function log(step, r) {
  const n = r ? (r.n[step] = (r.n[step] || 0) + 1) : 1;
  const ui = isUi2() ? 2 : 1;
  logEvent("signup_step", `${step}/ui${ui}`, { ui, ...(r ? { ms: Math.max(0, Date.now() - r.at) } : {}), ...(n > 1 ? { n } : {}) });
}

export function openSignup() {
  const r = read() || { at: Date.now(), n: {} };
  log("open", r);
  write(r);
}

/** A step that can happen again (a second code, another wrong one). */
export function signupStep(step) {
  const r = read();
  if (!r) return;
  if (step === "google_open") r.google = 1;
  if (step === "google_back") delete r.google;
  log(step, r);
  write(r);
}

/** A step that counts once however often the code comes past it. */
export function signupStepOnce(step) {
  if (!read()?.n[step]) signupStep(step);
}

/** The account is there. Also said on the login page, where Google makes an
 *  account for somebody who has none; there may be no opened page then. */
export function signupReady(way) {
  let r = raw();
  if (r?.done && Date.now() - r.done < 60_000) return;      // said a moment ago by the other path
  r = read();
  log(`ready_${way}`, r);
  write({ at: 0, n: {}, done: Date.now() });
}

/** Did this tab leave the sign-up page for Google's own page? */
export const backFromGoogle = () => !!read()?.google;

/** An account Supabase made in this very sign-in (both times are its own). */
export function justMade(user) {
  const made = Date.parse(user?.created_at), now = Date.parse(user?.last_sign_in_at);
  return Number.isFinite(made) && Number.isFinite(now) && now - made < 60_000;
}

/** `other`: the name for an error none of these names fits. */
export function signupError(err, other = "other") {
  const code = String(err?.code || ""), msg = String(err?.message || "");
  const name = code === "email_already_registered" || /already exists|already registered/i.test(msg) ? "email_taken"
    : /already taken/i.test(msg) ? "username_taken"
    : code === "locked" ? "locked"
    : /data leaks/i.test(msg) ? "password_leaked"
    : /too many/i.test(msg) ? "too_many"
    : code === "no_answer" || /no answer|connection|servers|fetch/i.test(msg) ? "no_answer"
    : other;
  signupStep(`error_${name}`);
}
