// =============================================================================
// ADMIN · the questions before a button does something, and which row of a
// table it does it to. No page in here: scripts/test-admin-asks.mjs runs it.
// =============================================================================
import { toast } from "../components/toast.js";

/** The reason every button asks for and the log keeps, or null: then nothing happens. */
export function askReason(question = "Reason (≥ 8 chars):") {
  const said = prompt(question);
  if (said == null) return null;             // Cancel
  const reason = said.trim();
  if (reason.length >= 8) return reason;
  toast({ kind: "error", message: "The reason needs 8 letters. Nothing was done." });
  return null;
}

/** What a reset takes away, all of it, and from whom. He types the username to say yes. */
export const resetQuestion = (u) => `Reset ${u.displayName ? `${u.displayName} (@${u.username})` : `@${u.username}`}?

These go for good, there is no way back:
- holdings, trades and dividends
- waiting orders
- the watchlist
- all messages with Saathi
- money sent to and received from friends
- the value graph

The cash goes back to the starting money. The account and the login stay.

Type the username (${u.username}) to go on:`;

/** The key of one row of the table browser: every column of the primary key. null: it cannot be picked. */
export function keyOf(row, columns) {
  const pk = (columns || []).filter((c) => c.key).map((c) => c.name);
  if (!pk.length || pk.some((c) => row[c] == null)) return null;
  return Object.fromEntries(pk.map((c) => [c, row[c]]));
}
export const keyWords = (key) => Object.entries(key).map(([c, v]) => `${c} = ${v}`).join("\n");

/** What was typed for a cell, as its column needs it. The word null empties it. Throws on text that is no JSON. */
export function cellValue(typed, type = "") {
  if (typed.trim() === "null") return null;
  const list = type.endsWith("[]");   // shown as JSON too: ["a","b"]
  if (list || /^jsonb?$/.test(type)) {
    let v; try { v = JSON.parse(typed); } catch { /* said below */ }
    if (v === undefined || (list && !Array.isArray(v))) throw new Error(`This column takes ${list ? 'a list, for example ["a", "b"]' : 'JSON, for example {"on": true}'}. Nothing was changed.`);
    return v;
  }
  return typed;
}
export const cellText = (v) => (v == null ? "null" : typeof v === "object" ? JSON.stringify(v) : String(v));
