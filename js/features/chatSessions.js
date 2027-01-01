// =============================================================================
// CHAT SESSIONS — Multiple named conversations for the Coach Chat page.
//
// Persistence: single localStorage key "ss.chat.sessions.v1" with shape:
//   { activeId: "<id>", sessions: [{ id, title, messages: [...], createdAt, updatedAt }, ...] }
//
// Migration: on first load of v1, if the legacy single-log key
// "ss.chatlog.v1" exists, its entire history becomes one session so the
// user's previous conversation is preserved — never wiped by the upgrade.
//
// Titles: derived from the first user message (up to 42 chars) the first
// time a message gets sent. Stays "New chat" for empty sessions. Title
// is regenerated from the latest first-user-message after the first one,
// so it stays meaningful even if the user deletes the original prompt.
// =============================================================================

import { yearIfOld } from "../dates.js";
import { byTurn, repairTurnOrder } from "./chatOrder.js";
import { allMessages, stripVers } from "./chatBranches.js";
export const SESSIONS_KEY = "ss.chat.sessions.v1";
// Renames, pins and deletions live in their own key. For a signed-in user the
// sessions envelope is rebuilt from coach_messages on every boot, which used
// to undo all three (a deleted chat came back on the next visit).
export const META_KEY = "ss.chat.meta.v1";

function readMeta() {
  try { return JSON.parse(localStorage.getItem(META_KEY) || "{}") || {}; } catch { return {}; }
}
function patchMeta(id, patch) {
  const meta = readMeta();
  meta[id] = { ...(meta[id] || {}), ...patch };
  for (const k of Object.keys(meta[id])) if (meta[id][k] === undefined) delete meta[id][k];
  try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch {}
}
function applyMeta(data) {
  const meta = readMeta();
  data.sessions = data.sessions.filter((x) => !meta[x.id]?.deleted);
  for (const x of data.sessions) {
    const m = meta[x.id];
    if (!m) continue;
    if (m.title) x.title = m.title;
    x.pinned = !!m.pinned;
    x.archived = !!m.archived;
    if ("folder" in m) x.folder = m.folder || null;
  }
}
const LEGACY_LOG_KEY = "ss.chatlog.v1";

function genId() {
  return "c_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function createBlank() {
  const now = Date.now();
  return {
    id: genId(),
    title: "New chat",
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function deriveTitle(messages) {
  if (!Array.isArray(messages)) return "New chat";
  const firstUser = messages.find(m => m && m.role === "user" && typeof m.text === "string" && m.text.trim());
  if (!firstUser) return "New chat";
  const clean = String(firstUser.text).replace(/\s+/g, " ").trim();
  return clean.slice(0, 42) || "New chat";
}

// Load sessions, migrating from legacy single-log if needed. ALWAYS returns
// a valid structure with at least one session.
export function loadSessions() {
  // Path 1: already on v1 — just load.
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (data && Array.isArray(data.sessions) && data.sessions.length) {
        // Repair: ensure every session has required fields + activeId exists
        data.sessions = data.sessions.filter(s => s && s.id && Array.isArray(s.messages));
        // Chats stored with a reply above its question (chatOrder.js).
        for (const s of data.sessions) repairTurnOrder(s.messages);
        applyMeta(data);
        if (!data.sessions.length) data.sessions = [createBlank()];
        if (!data.sessions.find(s => s.id === data.activeId)) {
          data.activeId = data.sessions[0].id;
        }
        return data;
      }
    }
  } catch {}

  // Path 2: legacy migration — pull the old single log into session #1.
  let migratedMessages = null;
  try {
    const legacy = localStorage.getItem(LEGACY_LOG_KEY);
    if (legacy) {
      const arr = JSON.parse(legacy);
      if (Array.isArray(arr) && arr.length) migratedMessages = arr;
    }
  } catch {}

  const firstSession = migratedMessages
    ? {
        id: genId(),
        title: deriveTitle(migratedMessages),
        messages: migratedMessages,
        createdAt: migratedMessages[0]?.ts || Date.now(),
        updatedAt: migratedMessages[migratedMessages.length - 1]?.ts || Date.now(),
      }
    : createBlank();

  const data = { activeId: firstSession.id, sessions: [firstSession] };
  saveSessions(data);
  return data;
}

// Two tabs used to overwrite each other (C17): each holds its own copy and
// wrote the whole envelope back, so the tab that saved last erased the
// other tab's new messages. Every save now merges what is stored first, IN
// PLACE (chat.js holds references to session objects and message arrays
// while a reply streams). Messages match on role + timestamp: the text of
// a streaming reply grows, its ts does not. Deleted sessions and cleared
// chats leave tombstones so a merge cannot bring them back.
const msgKey = (m) => `${m?.role}:${m?.ts}`;

// The words under a question whose answer was stopped before it had any.
export const STOPPED = "I stopped that reply.";
// Two tabs, one chat: this tab may hold only the "still working" or stopped
// copy of an answer that the other tab has finished since.
const nVers = (m) => (Array.isArray(m.vers) ? m.vers.length : 0);
const isHalf = (m) => m.streaming || m.failed || m.text === STOPPED;
// 0: no answer, 1: part of one, 2: the whole answer.
const done = (m) => (isHalf(m) || !m.text ? 0 : m.unfinished ? 1 : 2);
// The bubbles this tab is writing into right now (chat.js). No copy may take their place.
export const writing = new WeakSet();
const finishes = (theirs, mine) => theirs.role === "assistant" && !writing.has(mine) && nVers(theirs) >= nVers(mine) &&
  (done(theirs) > done(mine) || (done(theirs) === 1 && done(mine) === 1 && theirs.text.length > mine.text.length));

/** Does `theirs` hold all of `mine`, old versions counted, each whole answer word for word? */
function holdsAll(theirs, mine) {
  const all = allMessages(theirs), keys = new Set(all.map(msgKey)), words = new Set(all.map((m) => msgKey(m) + m.text));
  return allMessages(mine).every((m) => m.streaming || (done(m) === 2 ? words.has(msgKey(m) + m.text) : keys.has(msgKey(m))));
}
// Nearly every chat is the same in both copies: say so without building any list.
const same = (a, b) => a.length === b.length && a.every((m, i) => {
  const x = b[i];
  return m === x || (!!m && !!x && m.ts === x.ts && m.role === x.role && m.text === x.text && nVers(m) === nVers(x) &&
    (!nVers(m) || m.vers.every((v, j) => same(v || [], x.vers[j] || []))));
});
const isNewer = (theirs, mine) => !same(theirs, mine) && holdsAll(theirs, mine) && !holdsAll(mine, theirs);

// The other tab has edited a question or answered again while this one was busy
// and did not hear of it: `head` holds old versions this tab still shows. Those
// leave the screen here too, but only what is really in `head`.
function takeOffScreen(s, head, pruned) {
  if (s.messages.some((m) => m?.streaming)) return;     // an answer is being written here
  const word = (m) => msgKey(m) + m.text;     // an answer and its "Answer again" have the same key
  const inside = new Set(allMessages([head]).slice(1).map(word));
  for (let i = s.messages.length - 1; i >= 0; i--) {
    const m = s.messages[i];
    if (m && m !== head && !nVers(m) && pruned.has(msgKey(m)) && inside.has(word(m))) s.messages.splice(i, 1);
  }
}

// Both tabs changed the same chat at once and each has something the other
// lacks: what the other one has becomes a version at the message where the two part.
function keepBranch(s, theirs) {
  if (holdsAll(s.messages, theirs)) return;
  const i = theirs.findIndex((m, j) => m && s.messages[j] && !same([m], [s.messages[j]]));
  if (i < 0) return;
  const head = theirs[i], mine = s.messages[i], now = [stripVers(head), ...theirs.slice(i + 1)];
  const all = nVers(head) > 1 ? head.vers.map((v, j) => (j === (head.vi ?? 0) ? now : v)) : [now];
  for (const v of all) {
    if (!v?.[0] || holdsAll(s.messages, v)) continue;
    if (nVers(mine) < 2) { mine.vers = [[stripVers(mine), ...s.messages.slice(i + 1)]]; mine.vi = 0; }
    mine.vers = [...mine.vers, v];
  }
}

function mergeStored(data) {
  let stored;
  try { stored = JSON.parse(localStorage.getItem(SESSIONS_KEY) || "null"); } catch { return; }
  if (!stored || !Array.isArray(stored.sessions)) return;
  const deleted = new Set([...(data.deleted || []), ...(stored.deleted || [])]);
  data.deleted = [...deleted].slice(-100);
  for (let i = data.sessions.length - 1; i >= 0; i--) {
    if (deleted.has(data.sessions[i]?.id)) data.sessions.splice(i, 1);
  }
  const mine = new Map(data.sessions.map((s) => [s.id, s]));
  for (const other of stored.sessions) {
    if (!other?.id || !Array.isArray(other.messages) || deleted.has(other.id)) continue;
    const s = mine.get(other.id);
    if (!s) { data.sessions.push(other); continue; }        // a chat started in another tab
    const clearedAt = Math.max(s.clearedAt || 0, other.clearedAt || 0);
    if (clearedAt) {
      s.clearedAt = clearedAt;
      for (let i = s.messages.length - 1; i >= 0; i--) {
        if ((s.messages[i]?.ts || 0) <= clearedAt) s.messages.splice(i, 1);
      }
    }
    // Branch tombstones (chatBranches.js): a message moved off screen by an
    // edit or a regenerate lives in its branch point's `vers`, not in the
    // flat list. Without this, the copy still in storage came straight back.
    const pruned = new Set([...(s.pruned || []), ...(other.pruned || [])]);
    if (pruned.size) s.pruned = [...pruned].slice(-500);
    // This tab was busy and did not hear what the other one did here since: its
    // copy is the same chat, only older.
    if (!clearedAt && other.messages.some((m) => nVers(m || {}) > 1) && !s.messages.some((m) => writing.has(m)) &&
        isNewer(other.messages, s.messages) && !allMessages(other.messages).some((m) => m.streaming)) {
      s.messages.splice(0, s.messages.length, ...other.messages);
      s.pruned = other.pruned || [];
      s.updatedAt = Math.max(s.updatedAt || 0, other.updatedAt || 0);
      continue;
    }
    const have = new Map(s.messages.map((m) => [msgKey(m), m]));
    let held = null;       // every message of this chat, old versions too
    const holds = (key) => (held ||= new Set(allMessages(s.messages).map(msgKey))).has(key);
    let added = false;
    for (const m of other.messages) {
      if (!m || (m.ts || 0) <= clearedAt) continue;
      const existing = have.get(msgKey(m));
      // A tombstone hides what this chat holds as an old version, and a bubble
      // that never got an answer. A finished message it holds nowhere is kept:
      // the bubble cleared away here may be the answer the other tab has now.
      if (pruned.has(msgKey(m)) && !existing && (isHalf(m) || holds(msgKey(m)))) continue;
      if (existing) {
        if (nVers(m) > 1 && !isHalf(m) && !writing.has(existing) && isNewer([m], [existing])) {
          s.messages[s.messages.indexOf(existing)] = m; have.set(msgKey(m), m);   // it has more versions
          takeOffScreen(s, m, new Set(other.pruned || []));
          continue;
        }
        if (finishes(m, existing)) { s.messages[s.messages.indexOf(existing)] = m; have.set(msgKey(m), m); continue; }
        if ((!Array.isArray(existing.lookupProvenance) || !existing.lookupProvenance.length) &&
            Array.isArray(m.lookupProvenance) && m.lookupProvenance.length) {
          existing.lookupProvenance = m.lookupProvenance;
        }
        continue;
      }
      s.messages.push(m);
      have.set(msgKey(m), m);
      added = true;
      if (nVers(m) > 1) takeOffScreen(s, m, new Set(other.pruned || []));
    }
    if (!clearedAt && other.messages.some((m) => nVers(m || {}) > 1)) keepBranch(s, other.messages);
    if (added) {
      s.messages.sort(byTurn);
      repairTurnOrder(s.messages);
      if (!s.title || s.title === "New chat") s.title = deriveTitle(s.messages);
    }
    s.updatedAt = Math.max(s.updatedAt || 0, other.updatedAt || 0);
  }
  if (!data.sessions.length) {
    const blank = createBlank();
    data.sessions.push(blank);
    data.activeId = blank.id;
  } else if (!data.sessions.some((s) => s.id === data.activeId)) {
    data.activeId = data.sessions[0].id;
  }
}

export function saveSessions(data) {
  mergeStored(data);
  try { localStorage.setItem(SESSIONS_KEY, JSON.stringify(data)); } catch {}
  // v142: no DB push here. Each chat turn is written per-row to
  // coach_messages via logChatTurn → dbAddCoachMessage at send time,
  // and rebuildChatSessionsFromDb rebuilds this envelope on next boot.
  // localStorage is now a cache, not the source of truth.
}

export function getActiveSession(data) {
  return data.sessions.find(s => s.id === data.activeId) || data.sessions[0];
}

export function setActiveSession(data, id) {
  const match = data.sessions.find(s => s.id === id);
  if (!match) return false;
  data.activeId = id;
  saveSessions(data);
  return true;
}

// Create a fresh session and make it active. Returns the new session.
export function createNewSession(data) {
  const s = createBlank();
  data.sessions.unshift(s);
  data.activeId = s.id;
  saveSessions(data);
  return s;
}

// Deleted here, and the server has not confirmed it yet: the numbers of those
// chats, one list per account. No title and no words. It outlives a logout
// (js/auth/deviceData.js), so that the server is told when the same student
// signs in here again (tellDeleted in chatCloud.js).
const UNTOLD_KEY = "ss.chat.untold.v1.";      // + the account's number
export const signedInId = () => { try { return JSON.parse(localStorage.getItem("ss.sb.session.v1"))?.user?.id || null; } catch { return null; } };
export function untoldDeleted(uid = signedInId()) {
  try { return uid ? JSON.parse(localStorage.getItem(UNTOLD_KEY + uid) || "[]").filter((x) => typeof x === "string") : []; } catch { return []; }
}
function keepUntold(uid, ids) {
  try { if (ids.length) localStorage.setItem(UNTOLD_KEY + uid, JSON.stringify(ids.slice(-100))); else localStorage.removeItem(UNTOLD_KEY + uid); } catch {}
}
export function noteUntold(id, uid = signedInId()) {
  if (uid) keepUntold(uid, [...untoldDeleted(uid).filter((x) => x !== id), id]);
}
/** The server knows: off the list. The mark stays while this student is signed in, a list read a moment ago may still hold the chat. */
export function wasTold(id, uid) {
  if (uid === signedInId()) patchMeta(id, { deleted: true });
  keepUntold(uid, untoldDeleted(uid).filter((x) => x !== id));
}

/** The ids of the chats deleted on this device. The server may not have heard of all of them. */
export function deletedHere() { return new Set([...Object.entries(readMeta()).filter(([, x]) => x?.deleted).map(([id]) => id), ...untoldDeleted()]); }

// Delete a session by id. If it was active, pick the next one. If it was
// the last one, a fresh empty session replaces it so the UI always has
// something to render.
export function deleteSessionById(data, id) {
  const idx = data.sessions.findIndex(s => s.id === id);
  if (idx === -1) return;
  const wasActive = data.activeId === id;
  data.sessions.splice(idx, 1);
  data.deleted = [...(data.deleted || []), id].slice(-100);   // tombstone, see mergeStored
  // Only the mark: the name a student gave the chat goes too, and so does the
  // old single log this chat may have been made from.
  patchMeta(id, { deleted: true, title: undefined, pinned: undefined, archived: undefined, folder: undefined });
  try { localStorage.removeItem(LEGACY_LOG_KEY); } catch {}
  if (!data.sessions.length) {
    const blank = createBlank();
    data.sessions = [blank];
    data.activeId = blank.id;
  } else if (wasActive) {
    data.activeId = data.sessions[0].id;
  }
  saveSessions(data);
}

// Call this after every append to the active session's messages. It updates
// the updatedAt timestamp and regenerates the title if it's still "New chat".
export function touchActive(data) {
  const s = getActiveSession(data);
  if (!s) return;
  s.updatedAt = Date.now();
  if (!s.title || s.title === "New chat") {
    s.title = deriveTitle(s.messages);
  }
  saveSessions(data);
}

// Force-rename the active session (e.g. if we want to regenerate title
// after significant edits). Currently unused but exported for future UI.
export function renameActive(data, title) {
  const s = getActiveSession(data);
  if (!s) return;
  s.title = String(title || "").slice(0, 80) || "New chat";
  saveSessions(data);
}

// Rename any session. An empty title goes back to the automatic one.
export function renameSession(data, id, title) {
  const s = data.sessions.find((x) => x.id === id);
  if (!s) return;
  const t = String(title || "").replace(/\s+/g, " ").trim().slice(0, 80);
  s.title = t || deriveTitle(s.messages);
  patchMeta(id, { title: t || undefined });
  saveSessions(data);
}

export function togglePin(data, id) {
  const s = data.sessions.find((x) => x.id === id);
  if (!s) return;
  s.pinned = !s.pinned;
  patchMeta(id, { pinned: s.pinned || undefined });
  saveSessions(data);
}

export function setArchived(data, id, archived) {
  const s = data.sessions.find((x) => x.id === id);
  if (!s) return;
  s.archived = !!archived;
  patchMeta(id, { archived: s.archived || undefined });
  saveSessions(data);
}

/** Put a chat in a project (chatProjects.js), or take it out with null. */
export function setFolder(data, id, folder) {
  const s = data.sessions.find((x) => x.id === id);
  if (!s) return;
  s.folder = folder || null;
  patchMeta(id, { folder: s.folder });
  saveSessions(data);
}

/** Record messages that left the screen, and clear ones that came back. */
export function notePruned(session, removed, visible) {
  if (!session) return;
  const set = new Set(session.pruned || []);
  for (const m of removed || []) set.add(msgKey(m));
  for (const m of visible || []) set.delete(msgKey(m));
  session.pruned = [...set].slice(-500);
}

// Clear all messages in the active session (keeps the session, wipes history).
export function clearActiveMessages(data) {
  const s = getActiveSession(data);
  if (!s) return;
  s.messages = [];
  s.title = "New chat";
  s.updatedAt = Date.now();
  s.clearedAt = s.updatedAt;   // tombstone, see mergeStored
  patchMeta(s.id, { title: undefined });
  saveSessions(data);
}

// Pretty relative timestamp for the session picker list.
export function formatRelative(ts) {
  if (!ts) return "";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "just now";
  if (diff < 3600_000) return Math.floor(diff / 60_000) + "m ago";
  if (diff < 86400_000) return Math.floor(diff / 3600_000) + "h ago";
  if (diff < 7 * 86400_000) return Math.floor(diff / 86400_000) + "d ago";
  return new Date(ts).toLocaleDateString("en-IN", { day: "numeric", month: "short", ...yearIfOld(ts) });
}


// Display order for a chat. Before 19 Oct 2026 a reply was timestamped when
// it FINISHED, so asking a second question before the first answer arrived
// could store Q1 Q2 A2 A1. This pairs each run of k questions followed by k
// answers back up (by shared words, else in order) for display only; stored
// history is not rewritten, so syncing cannot duplicate anything.
const _words = (t) => new Set(String(t || "").toLowerCase().match(/[a-z0-9ऀ-ॿ]{3,}/g) || []);
export function displayOrder(messages) {
  if (!Array.isArray(messages) || messages.length < 4) return messages || [];
  const out = [];
  let i = 0;
  while (i < messages.length) {
    let j = i;
    while (j < messages.length && messages[j]?.role === "user") j++;
    let k = j;
    while (k < messages.length && messages[k]?.role === "assistant") k++;
    const qs = messages.slice(i, j), as = messages.slice(j, k);
    if (qs.length >= 2 && qs.length === as.length) {
      const left = as.slice();
      for (const q of qs) {
        const qw = _words(q.text);
        let best = 0, score = -1;
        left.forEach((a, n) => {
          const aw = _words(a.text);
          let sc = 0; qw.forEach((w) => { if (aw.has(w)) sc++; });
          if (sc > score) { score = sc; best = n; }
        });
        out.push(q, left.splice(score > 0 ? best : 0, 1)[0]);
      }
    } else {
      out.push(...messages.slice(i, Math.max(k, i + 1)));
    }
    i = Math.max(k, i + 1);
  }
  return out;
}
