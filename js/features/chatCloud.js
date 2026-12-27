// =============================================================================
// CHAT CLOUD — conversations as documents in public.chat_threads (migration
// 2026-10-19c), plus share links and reply feedback.
//
// Why a document: coach_messages stores one flat line of turns, and the chat
// page is rebuilt from it on every visit, which would throw away every edited
// question and regenerated answer (see chatBranches.js). A thread row holds the
// whole tree, so versions survive reloads and other devices. coach_messages is
// still written per turn for the admin views.
//
// Every call is best-effort: the chat keeps working from localStorage if the
// network or the table is unavailable.
// =============================================================================

import { sb, sbSignedIn } from "../db/supabase.js";
import { stripVers } from "./chatBranches.js";
import { noteUntold, signedInId, untoldDeleted, wasTold } from "./chatSessions.js";

const _timers = new Map();
const _waiting = new Map();   // thread id -> its save, until it runs

function threadRow(s) {
  return {
    id: s.id,
    title: String(s.title || "New chat").slice(0, 120),
    pinned: !!s.pinned,
    archived: !!s.archived,
    trashed: !!s.trashed,
    folder: s.folder || null,
    doc: { v: 1, messages: s.messages || [], pruned: (s.pruned || []).slice(-500) },
    created_at: new Date(s.createdAt || Date.now()).toISOString(),
    updated_at: new Date(s.updatedAt || Date.now()).toISOString(),
  };
}

/** Save a conversation (debounced per thread). With `now`: true when the server has it. */
export function pushThread(session, { now = false } = {}) {
  if (!session?.id) return;
  if (!(session.messages || []).length && !session.trashed) return;
  clearTimeout(_timers.get(session.id));
  const run = async () => {
    _timers.delete(session.id);
    _waiting.delete(session.id);
    try {
      const row = threadRow(session);
      const client = await sbSignedIn();
      if (!client) return false;
      const { error } = await client.from("chat_threads").upsert(row, { onConflict: "id" });
      if (error) console.warn("[chat-cloud] save failed:", error.message);
      return !error;
    } catch (e) { console.warn("[chat-cloud] save failed:", e?.message || e); return false; }
  };
  if (now) return run();
  _waiting.set(session.id, run);
  _timers.set(session.id, setTimeout(run, 1200));
}

/** Save everything still waiting on its timer now, and tell of deleted chats (called at logout). */
export function flushThreads() {
  const runs = [..._waiting.values()];
  for (const t of _timers.values()) clearTimeout(t);
  return Promise.all([...runs.map((run) => run()), tellDeleted()]);
}

/** All of the user's conversations, newest first. null when they could not be read: that is not "none". */
export async function pullThreads() {
  try {
    const client = await sbSignedIn();
    if (!client) return null;
    const { data, error } = await client.from("chat_threads")
      .select("id,title,pinned,archived,trashed,folder,doc,created_at,updated_at")
      .order("updated_at", { ascending: false }).limit(300);
    if (error) { console.warn("[chat-cloud] load failed:", error.message); return null; }
    return (data || []).map((r) => ({
      id: r.id,
      title: r.title || "New chat",
      pinned: !!r.pinned,
      archived: !!r.archived,
      trashed: !!r.trashed,
      folder: r.folder || null,
      messages: Array.isArray(r.doc?.messages) ? r.doc.messages : [],
      pruned: Array.isArray(r.doc?.pruned) ? r.doc.pruned : [],
      createdAt: Date.parse(r.created_at) || Date.now(),
      updatedAt: Date.parse(r.updated_at) || Date.now(),
    }));
  } catch (e) {
    console.warn("[chat-cloud] load failed:", e?.message || e);
    return null;
  }
}

// ---- Share links -------------------------------------------------------------

const AMOUNT_RE = /₹\s?[\d,]+(?:\.\d+)?(?:\s?(?:lakhs?|crores?|L|Cr|k)\b)*/gi;

/** The on-screen branch as a public snapshot. hideAmounts masks every ₹ figure. */
export function shareSnapshot(messages, { hideAmounts = false } = {}) {
  return (messages || [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && !m.streaming && !m.status && String(m.text || "").trim())
    .map((m) => {
      const x = stripVers(m);
      let text = String(x.text || "");
      if (hideAmounts) text = text.replace(AMOUNT_RE, "₹•••");
      const out = { role: x.role, text, ts: x.ts };
      if (x.card && !hideAmounts) out.card = x.card;
      if (out.card && x.cardWithText) out.cardWithText = true;
      if (x.unfinished) out.unfinished = true;
      if (x.chart && !hideAmounts) out.chart = x.chart;
      return out;
    });
}

// A link that was turned off stays dead: nothing turns it on again, sharing the
// chat again makes a new one. A deleted chat has no link.

/** Create or refresh the share link for a thread. Returns { id, url } or throws. */
export async function upsertShare({ threadId, title, messages, hideAmounts, showUsername, existingId }) {
  const client = await sb();
  if (!client) throw new Error("Sign in to share a chat.");
  // Deleted on another device or in another tab, and still open here.
  const { data: thread } = await client.from("chat_threads").select("trashed").eq("id", threadId).maybeSingle();
  if (thread?.trashed) throw new Error("This chat was deleted, so it can't be shared.");
  const row = {
    thread_id: threadId,
    title: String(title || "StockSaathi chat").slice(0, 120),
    messages: shareSnapshot(messages, { hideAmounts }),
    hide_amounts: !!hideAmounts,
    show_username: !!showUsername,
    updated_at: new Date().toISOString(),
  };
  const done = ({ data, error }) => {
    if (error) throw new Error(error.message);
    return data && { id: data.id, url: `${location.origin}/share/${data.id}` };
  };
  return (existingId && done(await client.from("chat_shares").update(row).eq("id", existingId).eq("revoked", false).select("id").maybeSingle()))
    || done(await client.from("chat_shares").insert(row).select("id").single());
}

/** The links that are on. null when they could not be read. */
export async function listShares() {
  const client = await sb();
  if (!client) return null;
  const { data, error } = await client.from("chat_shares")
    .select("id,thread_id,title,hide_amounts,show_username,revoked,views,created_at,updated_at")
    .eq("revoked", false).order("created_at", { ascending: false }).limit(100);
  return error ? null : (data || []);
}

/** Username or Anonymous on a link that is on; the chat in it stays as it was shared. */
export async function setShareName(id, on) {
  const client = await sb();
  if (!client) return false;
  const { error } = await client.from("chat_shares").update({ show_username: !!on }).eq("id", id);
  return !error;
}

export async function revokeShare(id) {
  const client = await sb();
  if (!client) return false;
  const { error } = await client.from("chat_shares").update({ revoked: true, updated_at: new Date().toISOString() }).eq("id", id);
  return !error;
}

/** Delete a chat on the server: it goes to the bin and its links go off. Not reached: tellDeleted() does it later. */
export async function deleteThread(session) {
  const uid = signedInId();
  noteUntold(session.id, uid);
  const done = await Promise.all([unlinkThread(session.id), pushThread({ ...session, trashed: true }, { now: true })]);
  if (uid && done.every(Boolean) && signedInId() === uid) wasTold(session.id, uid);
}

/** Tell the server of chats this student deleted here while it could not be
 *  reached, also before a logout. Called at sign-in, at each start and at logout. */
let _telling = null;
export function tellDeleted() {
  const uid = signedInId();
  if (!untoldDeleted(uid).length) return Promise.resolve();
  return (_telling ||= tellNow(uid).catch((e) => console.warn("[chat-cloud] deleted chats not told:", e?.message || e)).finally(() => { _telling = null; }));
}
async function tellNow(uid) {
  const client = await sbSignedIn();
  // The list belongs to one account: never told in the name of another.
  const mine = async () => (await client.auth.getSession()).data?.session?.user?.id === uid;
  if (!client || !(await mine())) return;
  for (const id of untoldDeleted(uid)) {
    const { data, error } = await client.from("chat_threads").update({ trashed: true, updated_at: new Date().toISOString() }).eq("id", id).select("id");
    if (error) continue;
    // The server never had the whole chat: only the mark, without words.
    if (!data?.length && !((await mine()) && await pushThread({ id, trashed: true }, { now: true }))) continue;
    // Asked in the name of another student it changes nothing, and says so to nobody.
    if (await unlinkThread(id) && signedInId() === uid) wasTold(id, uid);
  }
}

/** Every link of this chat goes off. */
export async function unlinkThread(threadId) {
  try {
    const client = await sbSignedIn();
    if (!client) return false;
    const { error } = await client.from("chat_shares").update({ revoked: true, updated_at: new Date().toISOString() }).eq("thread_id", threadId).eq("revoked", false);
    return !error;
  } catch { return false; }
}

/** Links that are still on although their chat is deleted: here (`gone`, a set of ids), on another device or in the app. */
export async function deadLinksOff(gone) {
  try {
    const client = await sbSignedIn();
    if (!client) return;
    const { data: on } = await client.from("chat_shares").select("id,thread_id").eq("revoked", false).limit(1000);
    if (!on?.length) return;
    const { data: bin } = await client.from("chat_threads").select("id").in("id", [...new Set(on.map((x) => x.thread_id))]).eq("trashed", true);
    const deleted = new Set([...gone, ...(bin || []).map((x) => x.id)]);
    const dead = on.filter((x) => deleted.has(x.thread_id)).map((x) => x.id);
    if (dead.length) await client.from("chat_shares").update({ revoked: true, updated_at: new Date().toISOString() }).in("id", dead);
  } catch (e) { console.warn("[chat-cloud] links not checked:", e?.message || e); }
}

/** Public read of a shared chat (works signed out). null if missing or revoked; throws when it could not be read. */
export async function fetchShared(id) {
  const client = await sb();
  if (!client) throw new Error("not loaded");
  const { data, error } = await client.rpc("get_shared_chat", { p_id: String(id || "") });
  if (error) throw new Error(error.message);
  return data;
}

// ---- Feedback ---------------------------------------------------------------

export async function sendFeedback({ threadId, ts, rating, reason, reply }) {
  try {
    const client = await sb();
    if (!client) return false;
    const { error } = await client.from("chat_feedback").insert({
      thread_id: threadId || null, msg_ts: ts || null, rating, reason: reason || null,
      reply: String(reply || "").slice(0, 4000),
    });
    return !error;
  } catch { return false; }
}
