#!/usr/bin/env node
// The bell after a first read that failed: coming back to the page reads again,
// and live notes are heard from then on. Runs js/features/notifications.js with
// a stand-in for the database.
// Run: node scripts/test-inbox-read.mjs
import { register } from "node:module";

const hook = `export async function load(url, ctx, next) {
  if (/\\/js\\/db\\/supabase\\.js$/.test(url)) return { format: "module", shortCircuit: true, source: "export const sb = async () => globalThis.client; export const sbSignedIn = async () => !!globalThis.client;" };
  return next(url, /\\/js\\/.+\\.js$/.test(url) ? { ...ctx, format: "module" } : ctx);
}`;
register("data:text/javascript," + encodeURIComponent(hook));

const on = new EventTarget();
globalThis.window = { addEventListener: on.addEventListener.bind(on) };
console.warn = () => {};
let bad = 0;
const same = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; console.error(`FAIL ${name}: got ${a}, want ${b}`); } };
const wait = () => new Promise((r) => setTimeout(r, 5));
const focus = async () => { on.dispatchEvent(new Event("focus")); await wait(); };

let down = true, reads = 0, channels = 0, signedIn = true;
const rows = [{ id: "a", title: "Buy 10 TCS filled", read_at: null }, { id: "b", title: "An order expires soon", read_at: null }];
const read = async () => { reads++; return down ? { data: null, error: { message: "offline" } } : { data: rows, error: null }; };
const ch = { on: () => ch, subscribe: () => ch };
const client = {
  auth: { getSession: async () => ({ data: { session: signedIn ? { user: { id: "u" }, access_token: "t" } : null } }) },
  realtime: { setAuth() {} }, channel: () => (channels++, ch), removeChannel() {},
  from: () => ({ select: () => ({ order: () => ({ limit: read }) }) }),
};
globalThis.client = client;

const n = await import("../js/features/notifications.js");
await n.loadInbox();
same("the first read failed", [n.inboxState(), n.unreadCount(), channels], ["failed", 0, 0]);
await focus();
same("still down: looked again", [n.inboxState(), reads], ["failed", 2]);
down = false; await focus();
same("back again: the number is there, live notes are heard", [n.inboxState(), n.unreadCount(), channels], ["ready", 2, 1]);
await focus();
same("one read for one focus", [reads, channels], [4, 1]);

// The database code itself did not load.
n.resetInbox(); globalThis.client = null;
await n.loadInbox(); same("nothing to ask", n.inboxState(), "failed");
globalThis.client = client; await focus();
same("there on the next focus", [n.inboxState(), n.unreadCount(), reads], ["ready", 2, 5]);

// Signed out: nothing is asked.
n.resetInbox(); signedIn = false; await focus();
same("signed out: no read", [n.inboxState(), n.unreadCount(), reads], ["loading", 0, 5]);

if (bad) { console.error(`${bad} fault(s)`); process.exit(1); }
console.log("the bell reads again after a failed read");
