// =============================================================================
// DEVICE DATA — what this browser keeps about a student, and how it is cleared.
//
// Students share school computers, so logging out removes their portfolio,
// trades, coach messages, projects and saved AI text from this browser. All of
// it is on the server and loads again at the next login. The exception is the
// list of crash replays they finished, which lives only here: logging out keeps
// that list, deleting the account does not.
//
// Device choices (theme, language, hints already shown) stay. So do the numbers
// of chats deleted here that the server has not heard of ("ss.chat.untold.v1."
// and the account's number, js/features/chatSessions.js): no title, no words. The
// same student's next sign-in here sends and removes them, and so does deleting
// the account.
// A new localStorage key that holds something about a person belongs here.
// Checked by scripts/test-logout-cleanup.mjs.
// =============================================================================

const STATE_PREFIX = "ss.userstate.";

// Written only while someone is signed in.
const ACCOUNT_KEYS = [
  "ss.portfolioDigest.v1", "ss.reportCardAi.v2", "ss.rcWeeks.v2", "ss.rcSignals.v1", "ss.chatlog.v1",
  "ss.orders.unclear.v1",
];
// Also written for a visitor who is not signed in, so only a logout clears them.
const PERSON_KEYS = [
  "ss.chat.sessions.v1", "ss.chat.meta.v1", "ss.coachchat.v1", "ss.chat.owner.v1",
  "ss.chat.projects.v1", "ss.search.recent.v1", "ss.guides.v1", "ss.refund.taken",
];
const TAB_KEYS = ["ss.sw-update-chat-draft.v1", "ss.verifyEmail", "ss.otpPending", "ss.wantedPage", "ss.signupSteps"];

const drop = (store, key) => { try { store.removeItem(key); } catch {} };
function keys() {
  const out = [];
  try { for (let i = 0; i < localStorage.length; i++) out.push(localStorage.key(i)); } catch {}
  return out.filter(Boolean);
}

/** Cut a saved portfolio down to the finished crash replays, or remove it. */
function reduceState(key) {
  let done = [];
  try {
    const list = JSON.parse(localStorage.getItem(key) || "null")?.demo?.crashReplayCompleted;
    if (Array.isArray(list)) done = list.filter((x) => typeof x === "string");
  } catch {}
  drop(localStorage, key);
  if (!done.length) return;
  try { localStorage.setItem(key, JSON.stringify({ demo: { crashReplayCompleted: done, firstTradeDone: false } })); } catch {}
}

/** After a logout. `eraseId`: that account was deleted, keep nothing of it. */
export function clearDeviceData({ eraseId = null } = {}) {
  for (const k of [...ACCOUNT_KEYS, ...PERSON_KEYS]) drop(localStorage, k);
  for (const k of TAB_KEYS) { try { sessionStorage.removeItem(k); } catch {} }
  for (const k of keys()) {
    if (eraseId && k.includes(eraseId)) drop(localStorage, k);
    else if (k.startsWith(STATE_PREFIX)) reduceState(k);
  }
  globalThis.dispatchEvent?.(new Event("ss:device-cleared"));      // for what a page still holds in memory
}

/** At start-up: clear what earlier students left here. `currentId`: who is signed in, or null. */
export function sweepDeviceData(currentId) {
  if (!currentId) for (const k of ACCOUNT_KEYS) drop(localStorage, k);
  for (const k of keys()) {
    if (k.startsWith(STATE_PREFIX) && k !== STATE_PREFIX + currentId) reduceState(k);
  }
}
